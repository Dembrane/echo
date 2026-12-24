import { type Access, type ProjectAccess, roleHas } from "@dembrane/access";
import { BadRequestError, ConflictError, NotFoundError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { clientIp, type Env, projectFor, requireUser, type Signed } from "@dembrane/http";
import { p } from "@dembrane/legacy-shape";
import type { JobSink } from "@dembrane/queue";
import type { RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import {
  POPCORN_MAX,
  PROJECT_MAX,
  type PublicReportV2,
  type ReportV2Artifact,
  type ReportV2Detail,
  type ReportV2Readiness,
  type ReportV2Summary,
  STORY_FROM,
} from "./contract";
import { hydrateReportV2 } from "./hydrate";
import { extendReportV2 } from "./jobs";
import { otherProjectIds } from "./keys";
import { toPublicArtifact, verifiedLive } from "./public";
import type { ViewPlan } from "./saved-views";
import { countEligiblePopcorns, readLiveSnapshot, readReadiness } from "./source";
import { type ReportV2Storage, reportV2Storage, toIsoOrNull } from "./storage";
import { parseStored } from "./stored";

const { model, optional, nullable, str, int, required, literal, list } = p;

/** 120 reads per 10 minutes per IP on the public Report v2 endpoint (6.2). */
export const PUBLIC_REPORT_V2_LIMIT = {
  name: "participant_report_v2",
  capacity: 120,
  windowSeconds: 600,
} as const;

export interface ReportV2RoutesOps {
  readonly storage?: ReportV2Storage;
  readonly countEligiblePopcorns?: typeof countEligiblePopcorns;
  readonly readReadiness?: typeof readReadiness;
  readonly readLiveSnapshot?: typeof readLiveSnapshot;
  readonly hydrateReportV2?: typeof hydrateReportV2;
  readonly toPublicArtifact?: typeof toPublicArtifact;
}

export interface ReportV2RoutesDeps {
  readonly db: Db;
  readonly access: Access;
  readonly queue?: JobSink;
  readonly limiter?: RateLimiter;
  readonly enableReportV2?: boolean;
  readonly now?: () => Date;
  /** Test seam to avoid process-global module mocks. */
  readonly ops?: ReportV2RoutesOps;
}

/** Shared by the room and the public link. Each read checks the version is
 * still published and hydrates it with the current consented material. */
export async function publishedReport(
  db: Db,
  projectId: string,
  reportId: number,
  ops?: ReportV2RoutesOps,
): Promise<PublicReportV2> {
  const store = ops?.storage ?? reportV2Storage(db);
  const getLiveSnapshot = ops?.readLiveSnapshot ?? readLiveSnapshot;
  const hydrate = ops?.hydrateReportV2 ?? hydrateReportV2;
  const toPublic = ops?.toPublicArtifact ?? toPublicArtifact;
  const row = await store.publishedPublic(projectId, reportId);
  if (!row) throw new NotFoundError("participant.report_not_found");

  const spec = parseStored(row.content);
  if (!spec) throw new NotFoundError("participant.report_not_found");
  // A map of several projects is never public (decision B); publishing refuses it too.
  if (spec.projects) throw new NotFoundError("participant.report_not_found");

  const live = await getLiveSnapshot(db, projectId);
  const hydrated = hydrate(spec, verifiedLive(live));
  const publicArtifact = toPublic(hydrated.artifact);

  return {
    id: Number(row.id),
    project_id: row.project_id,
    show_portal_link: row.is_share_gate_pending ? false : Boolean(row.show_portal_link),
    artifact: publicArtifact,
  };
}

/** Both entry points use the same project lock, worker, budget and private draft. */
async function startDraft(
  d: ReportV2RoutesDeps,
  projectId: string,
  who: Signed,
  input: {
    language: string | null;
    user_instructions: string | null;
    story_from: (typeof STORY_FROM)[number];
    savedViews?: ViewPlan;
  },
  others: string[],
) {
  const store = d.ops?.storage ?? reportV2Storage(d.db);
  const countEligible = d.ops?.countEligiblePopcorns ?? countEligiblePopcorns;
  const now = d.now ?? (() => new Date());
  if (await store.hasActiveDraft(projectId)) {
    throw new ConflictError("report.already_generating");
  }
  let eligibleCount = input.savedViews ? Object.keys(input.savedViews.revisions).length : 0;
  for (const id of input.savedViews ? [] : [projectId, ...others]) {
    eligibleCount += await countEligible(d.db, id, 3);
  }
  if (eligibleCount < 3) {
    throw new ConflictError("report.v2_too_few_popcorns");
  }
  if (!d.queue) {
    throw new Error("reportV2Routes requires queue to create a report");
  }
  const language =
    input.language?.trim() || (await store.projectLanguage(projectId))?.trim() || "en";
  const userInstructions = input.user_instructions?.trim() || null;
  return store.createDraftAndEnqueue(
    {
      projectId,
      language,
      userInstructions,
      storyFrom: input.story_from,
      otherProjectIds: others,
      ...(input.savedViews && { savedViews: input.savedViews }),
      userCreated: who.directusUserId,
      nowIso: now().toISOString(),
    },
    d.queue,
  );
}

export function mapReportBuilder(d: ReportV2RoutesDeps) {
  return async (
    projectId: string,
    who: Signed,
    request: ViewPlan & { instructions: string | null },
  ) => {
    if (!d.enableReportV2) throw new NotFoundError("report.not_found");
    await projectFor(d.access, who, projectId, "report:generate");
    const { instructions, ...savedViews } = request;
    return startDraft(
      d,
      projectId,
      who,
      {
        language: null,
        user_instructions: instructions,
        story_from: "verified",
        savedViews,
      },
      [],
    );
  };
}

/**
 * Dashboard (3.9, 6.1) and public (6.2) HTTP routes for Report v2. Mounted by `reportRoutes`.
 */
export function reportV2Routes(d: ReportV2RoutesDeps) {
  const store = d.ops?.storage ?? reportV2Storage(d.db);
  const getReadiness = d.ops?.readReadiness ?? readReadiness;
  const getLiveSnapshot = d.ops?.readLiveSnapshot ?? readLiveSnapshot;
  const hydrate = d.ops?.hydrateReportV2 ?? hydrateReportV2;
  const app = new Hono<Env>();

  // History can outlive a workspace membership or a project move. Check every
  // source again before returning content or scheduling work on a saved map.
  async function checkSources(
    who: Signed,
    owner: ProjectAccess,
    ids: readonly string[],
    policy: "report:view" | "report:generate",
  ) {
    for (const id of ids) {
      const other = await projectFor(d.access, who, id, policy);
      if (other.project.workspaceId !== owner.project.workspaceId) {
        throw new NotFoundError("project.not_found");
      }
    }
  }

  app.post("/api/v2/projects/:project_id/reports-v2", async (c) => {
    const who = requireUser(c);
    if (!d.enableReportV2) throw new NotFoundError("report.not_found");
    const projectId = c.req.param("project_id");
    const owner = await projectFor(d.access, who, projectId, "report:generate");
    const { body } = await p.validate(c.req, {
      body: model({
        language: optional(nullable(str()), null),
        user_instructions: optional(nullable(str()), null),
        story_from: optional(literal(...STORY_FROM), "all"),
        project_ids: optional(nullable(list(str())), null),
      }),
    });
    // Decision B: other projects of the same workspace, each one the caller may report on.
    const others = [...new Set(body.data.project_ids ?? [])].filter((id) => id !== projectId);
    if (others.length > PROJECT_MAX - 1) {
      throw new BadRequestError("request.invalid");
    }
    await checkSources(who, owner, others, "report:generate");
    const created = await startDraft(d, projectId, who, body.data, others);
    return c.json(created, 202);
  });

  app.get("/api/v2/projects/:project_id/reports-v2", async (c) => {
    const who = requireUser(c);
    const projectId = c.req.param("project_id");
    const access = await projectFor(d.access, who, projectId, "report:view");
    const rows = await store.listByProject(projectId);
    const summaries: ReportV2Summary[] = rows.map((r) => ({
      id: Number(r.id),
      status: r.status,
      date_created: toIsoOrNull(r.date_created),
      date_updated: toIsoOrNull(r.date_updated),
      language: r.language ?? null,
      error_code: r.error_code ?? null,
    }));
    // Older clients expect an array. The editor asks for the resolved project
    // permissions in the same request, including when there are no reports.
    if (c.req.query("include") !== "permissions") return c.json(summaries);
    const allows = (policy: "report:generate" | "report:publish" | "project:update") =>
      (!access.limitedTo || access.limitedTo.has(policy)) &&
      roleHas(access.role, policy, access.extra);
    const publish = allows("report:publish");
    return c.json({
      reports: summaries,
      permissions: {
        generate: !!d.enableReportV2 && allows("report:generate"),
        publish,
        manage: allows("project:update"),
      },
    });
  });

  // Registered before /reports-v2/:report_id so "readiness" does not fail the integer check.
  app.get("/api/v2/projects/:project_id/reports-v2/readiness", async (c) => {
    const who = requireUser(c);
    const projectId = c.req.param("project_id");
    await projectFor(d.access, who, projectId, "report:view");
    const readiness: ReportV2Readiness = await getReadiness(d.db, projectId);
    return c.json(readiness);
  });

  app.get("/api/v2/projects/:project_id/reports-v2/:report_id", async (c) => {
    const who = requireUser(c);
    const { path } = await p.validate(c.req, {
      path: { project_id: required(str()), report_id: required(int()) },
    });
    const owner = await projectFor(d.access, who, path.project_id, "report:view");
    const row = await store.detailInProject(path.project_id, path.report_id);
    if (!row) throw new NotFoundError("report.not_found");

    let artifact: ReportV2Artifact | null = null;
    let revoked = 0;
    let edited = 0;
    let proseDropped = 0;
    let newPopcorns = 0;
    let newConversations = 0;
    let canAdd = false;

    if (row.status === "archived" || row.status === "published") {
      const spec = parseStored(row.content);
      if (spec) {
        const others = otherProjectIds(spec, path.project_id);
        await checkSources(who, owner, others, "report:view");
        const live = await getLiveSnapshot(d.db, path.project_id, others);
        const hydrated = hydrate(spec, live);
        artifact = hydrated.artifact;
        revoked = hydrated.withdrawn;
        edited = hydrated.edited;
        proseDropped = hydrated.proseDropped;
        newPopcorns = hydrated.newPopcorns;
        newConversations = hydrated.newConversations;
        canAdd =
          !spec.chapters.some((ch) => ch.stage.savedView) &&
          !spec.meta.capped &&
          spec.popcorns.length < POPCORN_MAX;
      }
    }

    const detail: ReportV2Detail = {
      id: Number(row.id),
      status: row.status,
      date_created: toIsoOrNull(row.date_created),
      date_updated: toIsoOrNull(row.date_updated),
      language: row.language ?? null,
      error_code: row.error_code ?? null,
      show_portal_link: Boolean(row.show_portal_link),
      error_message: row.error_message ?? null,
      artifact,
      revoked,
      edited,
      prose_dropped: proseDropped,
      new_popcorns: newPopcorns,
      new_conversations: newConversations,
      can_add: canAdd,
    };
    return c.json(detail);
  });

  app.post("/api/v2/projects/:project_id/reports-v2/:report_id/add-popcorns", async (c) => {
    const who = requireUser(c);
    const { path } = await p.validate(c.req, {
      path: { project_id: required(str()), report_id: required(int()) },
    });
    const owner = await projectFor(d.access, who, path.project_id, "report:generate");
    const row = await store.detailInProject(path.project_id, path.report_id);
    if (!row || (row.status !== "archived" && row.status !== "published")) {
      throw new NotFoundError("report.not_found");
    }

    // The old extension action changes a version in place. A draft author
    // needs publication rights before that change can reach a live map.
    if (row.status === "published")
      await projectFor(d.access, who, path.project_id, "report:publish");
    const spec = parseStored(row.content);
    if (!spec) throw new NotFoundError("report.not_found");

    // A report built from saved views has a fixed selection.
    if (spec.chapters.some((ch) => ch.stage.savedView))
      throw new ConflictError("report.v2_nothing_to_add");
    const canAdd = !spec.meta.capped && spec.popcorns.length < POPCORN_MAX;
    if (!canAdd) {
      throw new ConflictError("report.v2_report_full");
    }

    const others = otherProjectIds(spec, path.project_id);
    await checkSources(who, owner, others, "report:generate");
    const live = await getLiveSnapshot(d.db, path.project_id, others);
    const hydrated = hydrate(spec, live);
    if (hydrated.newPopcorns === 0) {
      throw new ConflictError("report.v2_nothing_to_add");
    }

    if (!d.queue) {
      throw new Error("reportV2Routes requires queue to extend a report");
    }
    await d.queue.enqueue(
      extendReportV2,
      { projectId: path.project_id, reportId: path.report_id, targetStatus: row.status },
      { singletonKey: String(path.report_id) },
    );
    return c.json({ id: path.report_id }, 202);
  });

  app.get("/api/participant/:project_id/report-v2/:report_id", async (c) => {
    if (d.limiter) {
      await d.limiter.check(PUBLIC_REPORT_V2_LIMIT, clientIp(c));
    }
    const projectId = c.req.param("project_id");
    const rawReportId = c.req.param("report_id");
    if (!/^\d+$/.test(rawReportId)) {
      throw new NotFoundError("participant.report_not_found");
    }
    const reportId = Number(rawReportId);
    if (!Number.isSafeInteger(reportId) || reportId <= 0) {
      throw new NotFoundError("participant.report_not_found");
    }
    const payload = await publishedReport(d.db, projectId, reportId, d.ops);
    // Every load must apply the current publication and consent checks.
    c.header("Cache-Control", "private, no-store");
    return c.json(payload);
  });

  return app;
}
