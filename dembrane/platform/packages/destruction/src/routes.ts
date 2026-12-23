import { ForbiddenError, isUuid } from "@dembrane/core";
import { type Ctx, type Env, requireUser, riskGuard, v } from "@dembrane/http";
import { Hono } from "hono";
import type { BulkFilters } from "./bulk";
import type { RecordFilters } from "./records";
import { type Caller, type DestructionDeps, destructionService } from "./service";
import { MAX_GRACE_DAYS, METADATA_MODES, type Target } from "./types";

const TYPES = ["conversation", "project", "workspace", "audio"] as const;
const WORKSPACE_TYPES = ["conversation", "project"] as const;
const LANGUAGES = ["en", "nl"] as const;

const uuid = () => v.refine(v.str(), (s) => (isUuid(s) ? null : "Input should be a valid UUID"));
const instant = () =>
  v.refine(v.str(), (s) =>
    /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s))
      ? null
      : "Input should be a valid datetime",
  );

const Filters = {
  project_ids: v.withDefault(v.list(uuid()), []),
  tag_ids: v.withDefault(v.list(uuid()), []),
  ended_before: v.optional(instant()),
};
const LogQuery = {
  from: v.optional(instant()),
  to: v.optional(instant()),
  type: v.optional(v.literal(TYPES)),
  batch_id: v.optional(uuid()),
  page: v.withDefault(v.int({ ge: 1 }), 1),
};

const caller = (c: Ctx): Caller => {
  const who = requireUser(c);
  if (!who.appUserId) throw new ForbiddenError("access.not_onboarded");
  return who as Caller;
};

const bulk = (b: {
  project_ids: string[];
  tag_ids: string[];
  ended_before: string | null;
}): BulkFilters => ({
  projectIds: b.project_ids,
  tagIds: b.tag_ids,
  endedBefore: b.ended_before,
});

const filters = (q: {
  from: string | null;
  to: string | null;
  type: string | null;
  batch_id: string | null;
}): RecordFilters => ({ from: q.from, to: q.to, type: q.type, batchId: q.batch_id });

const file = (c: Ctx, body: string | Uint8Array, type: string, name: string) =>
  c.body(typeof body === "string" ? body : new Uint8Array(body), 200, {
    "content-type": type,
    "content-disposition": `attachment; filename="${name}"`,
    "cache-control": "no-store",
  });

const csvFile = (c: Ctx, body: string) =>
  file(c, body, "text/csv; charset=utf-8", "dembrane-deletion-log.csv");

const pdfFile = (c: Ctx, body: Uint8Array, batch: string) =>
  file(c, body, "application/pdf", `dembrane-deletion-statement-${batch.slice(0, 8)}.pdf`);

/**
 * /api/v2/workspaces/:id/deletion and /api/v2/orgs/:id/deletion: recently deleted, restore,
 * destroy now, bulk delete, settings, the deletion log, its CSV and the statement. And per
 * project, what was built partly on destroyed data.
 */
export function destructionRoutes(deps: DestructionDeps) {
  const svc = destructionService(deps);
  const app = new Hono<Env>();
  const ws = "/api/v2/workspaces/:workspace_id/deletion";
  const org = "/api/v2/orgs/:org_id/deletion";
  const wid = (c: Ctx) => c.req.param("workspace_id") ?? "";
  const oid = (c: Ctx) => c.req.param("org_id") ?? "";
  const item = async (c: Ctx, types: readonly Target["type"][]): Promise<Target> => {
    const { body } = await v.validate(c, {
      body: { type: v.literal(types), id: uuid() },
    });
    return body;
  };
  const query = async (c: Ctx) => (await v.validate(c, { query: LogQuery })).query;
  const language = async (c: Ctx) =>
    (await v.validate(c, { query: { lang: v.withDefault(v.literal(LANGUAGES), "en") } })).query
      .lang;

  app.get(`${ws}/settings`, async (c) => c.json(await svc.workspaceSettings(caller(c), wid(c))));
  app.patch(`${ws}/settings`, async (c) => {
    const who = caller(c);
    const { body } = await v.validate(c, {
      body: { metadata_on_destruction: v.literal(METADATA_MODES) },
    });
    return c.json(await svc.setMetadataMode(who, wid(c), body.metadata_on_destruction));
  });
  app.get(`${ws}/recently-deleted`, async (c) => {
    const who = caller(c);
    const { query: q } = await v.validate(c, {
      query: { page: v.withDefault(v.int({ ge: 1 }), 1) },
    });
    return c.json(await svc.recentlyDeleted(who, wid(c), q.page));
  });
  app.post(`${ws}/restore`, async (c) => {
    const who = caller(c);
    return c.json(await svc.restore(who, wid(c), await item(c, WORKSPACE_TYPES)));
  });
  app.post(`${ws}/restore-batch`, async (c) => {
    const who = caller(c);
    const { body } = await v.validate(c, { body: { batch_id: uuid() } });
    return c.json(await svc.restoreBatch(who, wid(c), body.batch_id));
  });
  app.post(`${ws}/destroy`, async (c) => {
    const who = caller(c);
    const target = await item(c, WORKSPACE_TYPES);
    const guard = await riskGuard(c, deps.dashboardUrl);
    return c.json(await svc.destroyNow(who, wid(c), target, guard), 202);
  });
  app.get(`${ws}/bulk/options`, async (c) => c.json(await svc.bulkOptions(caller(c), wid(c))));
  app.post(`${ws}/bulk/preview`, async (c) => {
    const who = caller(c);
    const { body } = await v.validate(c, { body: Filters });
    return c.json(await svc.bulkPreview(who, wid(c), bulk(body)));
  });
  app.post(`${ws}/bulk`, async (c) => {
    const who = caller(c);
    const { body } = await v.validate(c, {
      body: {
        ...Filters,
        confirm_count: v.int({ ge: 0 }),
        delete_reports: v.withDefault(v.bool(), false),
      },
    });
    return c.json(
      await svc.bulkDelete(who, wid(c), bulk(body), body.confirm_count, body.delete_reports),
    );
  });
  app.get(`${ws}/log`, async (c) => {
    const who = caller(c);
    const q = await query(c);
    return c.json(await svc.workspaceLog(who, wid(c), filters(q), q.page));
  });
  app.get(`${ws}/log.csv`, async (c) => {
    const who = caller(c);
    return csvFile(c, await svc.workspaceCsv(who, wid(c), filters(await query(c))));
  });
  app.get(`${ws}/batches/:batch_id/statement.pdf`, async (c) => {
    const who = caller(c);
    const batch = c.req.param("batch_id");
    return pdfFile(c, await svc.workspaceStatement(who, wid(c), batch, await language(c)), batch);
  });

  app.get("/api/v2/projects/:project_id/deletion-notices", async (c) =>
    c.json(await svc.notices(caller(c), c.req.param("project_id"))),
  );

  app.get(`${org}/settings`, async (c) => c.json(await svc.orgSettings(caller(c), oid(c))));
  const graceDays = v.int({ ge: 0, le: MAX_GRACE_DAYS });
  app.get(`${org}/settings/preview`, async (c) => {
    const who = caller(c);
    const { query: q } = await v.validate(c, { query: { grace_days: graceDays } });
    return c.json(await svc.gracePreview(who, oid(c), q.grace_days));
  });
  app.patch(`${org}/settings`, async (c) => {
    const who = caller(c);
    const { body } = await v.validate(c, { body: { grace_days: graceDays } });
    const guard = await riskGuard(c, deps.dashboardUrl);
    return c.json(await svc.setGraceDays(who, oid(c), body.grace_days, guard));
  });
  app.get(`${org}/workspaces`, async (c) => c.json(await svc.deletedWorkspaces(caller(c), oid(c))));
  app.post(`${org}/workspaces/:workspace_id/restore`, async (c) =>
    c.json(await svc.restoreWorkspace(caller(c), oid(c), wid(c))),
  );
  app.post(`${org}/workspaces/:workspace_id/destroy`, async (c) => {
    const who = caller(c);
    const guard = await riskGuard(c, deps.dashboardUrl);
    return c.json(await svc.destroyWorkspaceNow(who, oid(c), wid(c), guard), 202);
  });
  app.get(`${org}/log`, async (c) => {
    const who = caller(c);
    const q = await query(c);
    return c.json(await svc.orgLog(who, oid(c), filters(q), q.page));
  });
  app.get(`${org}/log.csv`, async (c) => {
    const who = caller(c);
    return csvFile(c, await svc.orgCsv(who, oid(c), filters(await query(c))));
  });
  app.get(`${org}/batches/:batch_id/statement.pdf`, async (c) => {
    const who = caller(c);
    const batch = c.req.param("batch_id");
    return pdfFile(c, await svc.orgStatement(who, oid(c), batch, await language(c)), batch);
  });

  return app;
}
