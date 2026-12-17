import { beforeEach, describe, expect, test } from "bun:test";
import { type Access, type Policy, type Principal, roleHas } from "@dembrane/access";
import { ConflictError, ForbiddenError, NotFoundError } from "@dembrane/core";
import type { Env } from "@dembrane/http";
import type { JobSink } from "@dembrane/queue";
import { Hono } from "hono";
import type { ReportV2Readiness, ReportV2Spec } from "./contract";
import { tinyArtifact, tinyPublicArtifact, tinySpec } from "./fixtures/tiny";
import { reportV2Routes } from "./routes";
import type { PublicReportV2Row, ReportV2DetailRow, ReportV2Storage } from "./storage";
import type { HydratedReport, LiveSnapshot } from "./types";

const projectId = "00000000-0000-4000-8000-000000000001";
const popcornId = tinySpec.popcorns[0]!.id;
const convNodeId = tinySpec.popcorns[0]!.conversationId;
const convDbId = tinySpec.host.conversationIds[convNodeId]!;

let storedRow: ReportV2DetailRow | null = null;
let publicRow: PublicReportV2Row | null = null;
const mockReadiness: ReportV2Readiness = {
  eligible_popcorns: 12,
  conversations: {
    total: 5,
    recording: 1,
    unverified: 1,
    upgrading: 0,
    awaiting_gate: 1,
    unfinished: 3,
  },
};
let mockLive: LiveSnapshot = { popcorns: new Map(), conversations: new Map() };
let mockHydrated: HydratedReport = {
  artifact: tinyArtifact,
  withdrawn: 0,
  edited: 0,
  proseDropped: 0,
  newPopcorns: 0,
  newConversations: 0,
};
const enqueuedCalls: { job: string; payload: unknown; opts: unknown }[] = [];

function buildApp(
  opts: {
    enableReportV2?: boolean;
    role?: "observer" | "external" | "member" | "admin";
    extra?: Policy[];
    limitedTo?: Set<Policy>;
  } = {},
) {
  const access = {
    project: async (_who: unknown, id: string, policy: Policy) => {
      if (id !== projectId) throw new NotFoundError("project.not_found");
      const { role = "member", extra = [], limitedTo } = opts;
      if ((limitedTo && !limitedTo.has(policy)) || !roleHas(role, policy, extra))
        throw new ForbiddenError("access.forbidden");
      return { project: { id, workspaceId: "workspace" }, role, extra, limitedTo };
    },
  } as unknown as Access;
  const queue: JobSink = {
    enqueue: async (def, payload, enqueueOpts) => {
      enqueuedCalls.push({ job: def.name, payload, opts: enqueueOpts });
      return "job-id";
    },
  };
  const principal = {
    kind: "user",
    sub: "00000000-0000-4000-8000-000000000099",
    appUserId: "00000000-0000-4000-8000-000000000099",
    directusUserId: "00000000-0000-4000-8000-000000000099",
    email: "host@example.com",
    platformRole: null,
    orgs: new Map(),
    scopes: null,
  } as unknown as Principal;

  const fakeStorage: ReportV2Storage = {
    hasActiveDraft: async () => false,
    projectLanguage: async () => "en",
    createDraftAndEnqueue: async () => ({ id: 99, status: "draft" }),
    listByProject: async () => (storedRow ? [storedRow] : []),
    detailInProject: async () => storedRow,
    saveExtended: async () => true,
    publishedPublic: async () => publicRow,
  };

  const app = new Hono<Env>();
  app.use("*", async (c, next) => {
    c.set("principal", principal as never);
    await next();
  });
  app.onError((err, c) => {
    if (err instanceof ForbiddenError) return c.json({ error: err.code }, 403);
    if (err instanceof NotFoundError) return c.json({ error: err.code }, 404);
    if (err instanceof ConflictError) return c.json({ error: err.code }, 409);
    return c.json({ error: String(err) }, 500);
  });
  app.route(
    "/",
    reportV2Routes({
      db: {} as import("@dembrane/db").Db,
      access,
      queue,
      enableReportV2: opts.enableReportV2 ?? true,
      ops: {
        storage: fakeStorage,
        countEligiblePopcorns: async () => 10,
        readReadiness: async () => mockReadiness,
        readLiveSnapshot: async () => mockLive,
        hydrateReportV2: () => mockHydrated,
        toPublicArtifact: () => tinyPublicArtifact,
      },
    }),
  );
  return app;
}

function makeArchivedRow(spec: ReportV2Spec): ReportV2DetailRow {
  return {
    id: 42,
    status: "archived",
    content: JSON.stringify(spec),
    language: "en",
    show_portal_link: true,
    date_created: "2026-10-01T10:00:00.000Z",
    date_updated: "2026-10-01T10:05:00.000Z",
    error_code: null,
    error_message: null,
  };
}

describe("reportV2Routes", () => {
  beforeEach(() => {
    enqueuedCalls.length = 0;
    storedRow = makeArchivedRow(tinySpec);
    publicRow = {
      id: 42,
      project_id: projectId,
      content: JSON.stringify(tinySpec),
      show_portal_link: true,
      is_share_gate_pending: false,
    };
    mockLive = {
      popcorns: new Map([
        [
          popcornId,
          {
            conversationId: convNodeId,
            kind: "need",
            phrase: "Later buses",
            quote: "we need later buses",
            rev: 1,
            importanceRank: 1,
            verified: true,
          },
        ],
      ]),
      conversations: new Map([
        [
          convNodeId,
          {
            dbId: convDbId,
            title: "Night shift",
            summary: null,
            provenance: "verified",
            textKey: "aaaaaaaaaaaa",
            tags: [],
            demographics: [],
            createdAt: "2026-10-01T10:00:00.000Z",
            recordedAt: "2026-10-01T10:00:00.000Z",
          },
        ],
      ]),
    };
    mockHydrated = {
      artifact: tinyArtifact,
      withdrawn: 1,
      edited: 2,
      proseDropped: 1,
      newPopcorns: 3,
      newConversations: 1,
    };
  });

  test("GET readiness works before :report_id even when flag is disabled", async () => {
    const app = buildApp({ enableReportV2: false });
    const res = await app.request(`/api/v2/projects/${projectId}/reports-v2/readiness`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(mockReadiness);
  });

  test("the editor can ask for effective project permissions even before the first map", async () => {
    storedRow = null;
    const url = `/api/v2/projects/${projectId}/reports-v2`;
    const external = buildApp({ role: "external" });
    expect(await (await external.request(url)).json()).toEqual([]);
    const permissions = async (app: ReturnType<typeof buildApp>) =>
      ((await (await app.request(`${url}?include=permissions`)).json()) as { permissions: unknown })
        .permissions;
    expect(await permissions(external)).toEqual({ generate: true, publish: false, manage: true });
    expect(await permissions(buildApp({ role: "external", extra: ["report:publish"] }))).toEqual({
      generate: true,
      publish: true,
      manage: true,
    });
    expect(
      await permissions(buildApp({ role: "admin", limitedTo: new Set(["report:view"]) })),
    ).toEqual({ generate: false, publish: false, manage: false });
    expect(await permissions(buildApp({ role: "observer" }))).toEqual({
      generate: false,
      publish: false,
      manage: false,
    });
    expect(await permissions(buildApp({ enableReportV2: false }))).toEqual({
      generate: false,
      publish: true,
      manage: true,
    });
  });

  test("a private draft author cannot extend a public map in place", async () => {
    storedRow = { ...makeArchivedRow(tinySpec), status: "published" };
    const url = `/api/v2/projects/${projectId}/reports-v2/42/add-popcorns`;
    const author = buildApp({ role: "external" });
    const submit = (app: ReturnType<typeof buildApp>) => app.request(url, { method: "POST" });
    expect((await submit(author)).status).toBe(403);
    expect(enqueuedCalls).toHaveLength(0);
    expect((await submit(buildApp())).status).toBe(202);
    expect(enqueuedCalls[0]?.payload).toEqual({
      projectId,
      reportId: 42,
      targetStatus: "published",
    });
    storedRow = makeArchivedRow(tinySpec);
    expect((await submit(author)).status).toBe(202);
    expect(enqueuedCalls[1]?.payload).toEqual({
      projectId,
      reportId: 42,
      targetStatus: "archived",
    });
  });

  test("GET detail returns hydrated counters and can_add", async () => {
    const app = buildApp();
    const res = await app.request(`/api/v2/projects/${projectId}/reports-v2/42`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.revoked).toBe(1);
    expect(body.edited).toBe(2);
    expect(body.prose_dropped).toBe(1);
    expect(body.new_popcorns).toBe(3);
    expect(body.new_conversations).toBe(1);
    expect(body.can_add).toBe(true);
  });

  test("POST add-popcorns enforces report_full, nothing_to_add, and enqueues with singletonKey", async () => {
    const app = buildApp();

    // Capped report -> 409 report.v2_report_full
    storedRow = makeArchivedRow({ ...tinySpec, meta: { ...tinySpec.meta, capped: true } });
    let res = await app.request(`/api/v2/projects/${projectId}/reports-v2/42/add-popcorns`, {
      method: "POST",
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("report.v2_report_full");

    // Nothing to add -> 409 report.v2_nothing_to_add
    storedRow = makeArchivedRow(tinySpec);
    mockHydrated = { ...mockHydrated, newPopcorns: 0, newConversations: 0 };
    res = await app.request(`/api/v2/projects/${projectId}/reports-v2/42/add-popcorns`, {
      method: "POST",
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("report.v2_nothing_to_add");

    // Has new popcorns -> 202 { id: 42 } and enqueues extendReportV2 with singletonKey "42"
    mockHydrated = { ...mockHydrated, newPopcorns: 2, newConversations: 1 };
    res = await app.request(`/api/v2/projects/${projectId}/reports-v2/42/add-popcorns`, {
      method: "POST",
    });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: 42 });
    expect(enqueuedCalls).toEqual([
      {
        job: "reports.extend-v2",
        payload: { projectId, reportId: 42, targetStatus: "archived" },
        opts: { singletonKey: "42" },
      },
    ]);
  });

  test("history and extension recheck access to every source of a private map", async () => {
    const app = buildApp();
    storedRow = makeArchivedRow({
      ...tinySpec,
      projects: [
        { id: "aaaaaaaaaaaa", code: "P1", name: "First" },
        { id: "bbbbbbbbbbbb", code: "P2", name: "Second" },
      ],
      host: {
        ...tinySpec.host,
        projectIds: {
          aaaaaaaaaaaa: projectId,
          bbbbbbbbbbbb: "00000000-0000-4000-8000-000000000002",
        },
      },
    });
    const path = `/api/v2/projects/${projectId}/reports-v2/42`;
    expect((await app.request(path)).status).toBe(404);
    expect((await app.request(`${path}/add-popcorns`, { method: "POST" })).status).toBe(404);
    expect(enqueuedCalls).toHaveLength(0);
    publicRow = { ...publicRow!, content: storedRow.content };
    expect((await app.request(`/api/participant/${projectId}/report-v2/42`)).status).toBe(404);
  });

  test("GET public report-v2 hydrates spec and projects to public artifact", async () => {
    const app = buildApp();
    const res = await app.request(`/api/participant/${projectId}/report-v2/42`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = (await res.json()) as { id: number; artifact: Record<string, unknown> };
    expect(body.id).toBe(42);
    expect("host" in body.artifact).toBe(false);
  });
});
