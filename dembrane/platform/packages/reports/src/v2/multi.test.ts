/**
 * Decision B: one map across projects. Ids follow each conversation's own project, privacy rules
 * stay per project, caps share fairly between projects, and the routes check every project.
 */
import { describe, expect, test } from "bun:test";
import type { Access, Principal } from "@dembrane/access";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@dembrane/core";
import type { Env } from "@dembrane/http";
import type { Completer, CompletionRequest } from "@dembrane/llm";
import type { JobSink } from "@dembrane/queue";
import { Hono } from "hono";
import { ABRIDGE_MAX, abridgeCandidates, abridgeConversation } from "./abridge";
import { CONVERSATION_MAX, type ReportV2Spec } from "./contract";
import { multiArtifact, multiSpec } from "./fixtures/multi";
import { tinyArtifact, tinyPublicArtifact } from "./fixtures/tiny";
import { generateReportV2Workflow } from "./jobs";
import { conversationNodeId, popcornNodeId, projectNodeId } from "./keys";
import { reportV2Routes } from "./routes";
import {
  capEligible,
  eligibleAcrossProjects,
  type RawConversationRow,
  type RawPopcornRow,
} from "./source";
import type { ReportV2DetailRow, ReportV2Storage } from "./storage";
import type { LiveSnapshot, SourceConversation, SourceSnapshot } from "./types";
import { validateSpec } from "./validate";

const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b1";
const a1 = "00000000-0000-4000-8000-00000000a001";
const b1 = "00000000-0000-4000-8000-00000000b001";

const quietLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => quietLogger,
} as unknown as import("@dembrane/observability").Logger;

function conv(projectId: string, conversationId: string, title: string, day: string) {
  return {
    projectId,
    conversationId,
    createdAt: `${day}T10:00:00.000Z`,
    recordedAt: `${day}T10:00:00.000Z`,
    title,
    summary: null,
    provenance: "verified" as const,
    tags: [],
    demographics: [],
  };
}

function twoProjectSource(): SourceSnapshot {
  const pop = (projectId: string, conversationId: string, popcornId: string, phrase: string) => ({
    projectId,
    conversationId,
    popcornId,
    kind: "need" as const,
    phrase,
    quote: "QUOTE_NEVER_IN_PROMPT",
    rev: 1,
    importanceRank: Number(popcornId.slice(1)),
    verified: true,
  });
  return {
    projectId: A,
    projectName: "Library hours",
    projectContext: null,
    language: "en",
    capped: false,
    conversations: [
      conv(A, a1, "Evening readers", "2026-11-02"),
      conv(B, b1, "Dog walkers", "2026-11-04"),
    ],
    popcorns: [
      pop(A, a1, "p1", "Open the library until nine"),
      pop(A, a1, "p2", "Keep the reading room quiet"),
      pop(B, b1, "p1", "Light the path to the library at night"),
      pop(B, b1, "p2", "Keep the park gate open late"),
    ],
    projects: [
      { id: A, name: "Library hours" },
      { id: B, name: "Park renewal" },
    ],
  };
}

const B_TRANSCRIPT =
  "Well, um, the path by the pond is pitch dark after four, and we walk there every evening.";

describe("a map across two projects", () => {
  test("a Popcorn and an abridged transcript of the second project reach the writer with their own ids", async () => {
    const prompts: { system: string; user: string }[] = [];
    const abridgeReads: string[][] = [];
    let saved: ReportV2Spec | null = null;
    const completer: Completer = {
      async complete(req: CompletionRequest) {
        prompts.push({ system: String(req.system), user: String(req.user) });
        if (req.system?.includes("You shorten one conversation transcript")) {
          return {
            text: JSON.stringify({ passages: [1] }),
            finishReason: "stop",
            usage: { total_tokens: 10 },
            sources: [],
          };
        }
        if (req.system?.includes("for one theme")) {
          return {
            text: JSON.stringify({ title: "Evenings", lead: "Lead.", synthesis: "Synthesis." }),
            finishReason: "stop",
            usage: { total_tokens: 10 },
            sources: [],
          };
        }
        throw new Error("no answer in this test");
      },
      modelIdentity: (g) => `fake/${g}`,
    };
    const run = generateReportV2Workflow({
      db: {} as import("@dembrane/db").Db,
      store: {
        report: async () => ({
          id: 7,
          project_id: A,
          kind: "report_v2",
          status: "draft",
          deleted_at: null,
        }),
        startRun: async () => true,
        archiveDraft: async (_id: number, content: string) => {
          saved = JSON.parse(content) as ReportV2Spec;
          return true;
        },
      } as unknown as import("../storage").ReportsStorage,
      completer,
      vectors: { embed: async () => {}, cached: async () => new Map() },
      logger: quietLogger,
      now: () => new Date("2026-11-30T12:00:00.000Z"),
      budgetLeft: async () => true,
      ops: {
        runStep: async <R>(_name: string, fn: () => Promise<R>) => fn(),
        emitProgress: async () => {},
        markError: async () => true,
        budgetLeft: async () => true,
        readSourceSnapshot: async (_db, projectId, _language, others) => {
          expect(projectId).toBe(A);
          expect(others).toEqual([B]);
          return twoProjectSource();
        },
        reportAbridgement: async (_db, projectIds, id, code, ctx) => {
          abridgeReads.push([...projectIds]);
          if (id !== b1) return { answer: null, usage: { calls: 0, tokens: 0 } };
          const { answer, usage } = await abridgeConversation(B_TRANSCRIPT, code, ctx);
          return { answer: answer?.text ?? null, usage };
        },
      },
    });
    await run({
      projectId: A,
      reportId: 7,
      language: "en",
      userInstructions: "",
      storyFrom: "all",
      otherProjectIds: [B],
    });

    expect(abridgeReads.length).toBeGreaterThan(0);
    for (const ids of abridgeReads) expect(ids).toEqual([A, B]);

    const spec = saved as ReportV2Spec | null;
    if (!spec) throw new Error("the report was not saved");
    expect(validateSpec(spec).ok).toBe(true);
    const bPopcornId = popcornNodeId(B, b1, "p1");
    const bConvId = conversationNodeId(B, b1);
    const bPopcorn = spec.popcorns.find((p) => p.id === bPopcornId);
    expect(bPopcorn?.conversationId).toBe(bConvId);
    expect(spec.conversations.find((c) => c.id === bConvId)?.projectId).toBe(projectNodeId(B));
    expect(spec.projects?.map((p) => [p.code, p.name])).toEqual([
      ["P1", "Library hours"],
      ["P2", "Park renewal"],
    ]);
    expect(spec.host.projectIds).toEqual({ [projectNodeId(A)]: A, [projectNodeId(B)]: B });

    const bCode = bPopcorn?.code ?? "";
    const bConvCode = spec.conversations.find((c) => c.id === bConvId)?.code ?? "";
    const themeWriter = prompts.filter((p) => p.system.includes("for one theme"));
    const withB = themeWriter.find((p) => p.user.includes(`- ${bCode} [need]: `));
    expect(withB?.user).toContain("Light the path to the library at night");
    expect(withB?.user).toContain(`- ${bConvCode} (2026-11-04, Park renewal): Dog walkers`);
    expect(
      themeWriter.some((p) =>
        p.user.includes(
          `- ${bConvCode} (2026-11-04, Park renewal): Well, um, the path by the pond is pitch dark after four`,
        ),
      ),
    ).toBe(true);
    // The theme that read it keeps the second project's Popcorn as a source.
    expect(spec.themes.some((t) => t.sourcePopcornIds.includes(bPopcornId))).toBe(true);
    for (const p of prompts) expect(p.user).not.toContain("QUOTE_NEVER_IN_PROMPT");
  });
});

function convRow(id: string, overrides: Partial<RawConversationRow> = {}): RawConversationRow {
  return {
    conversation_id: id,
    created_at: "2026-11-01T10:00:00.000Z",
    recording_started_at: null,
    is_anonymized: false,
    landscape_status: null,
    host_title: "Host title",
    host_summary: "Host summary",
    verified_title: null,
    verified_summary: null,
    demographics: [],
    tags: [],
    ...overrides,
  };
}

function popcornRow(
  conversationId: string,
  popcornId: string,
  status: string,
  landscape: string | null = null,
): RawPopcornRow {
  return {
    conversation_id: conversationId,
    popcorn_id: popcornId,
    kind: "idea",
    phrase: `Phrase ${popcornId}`,
    quote: null,
    rev: 1,
    importance_rank: 1,
    status,
    landscape_status: landscape,
  };
}

describe("privacy rules stay per project", () => {
  test("anonymize_transcripts and gating follow each conversation's own project", () => {
    const aOpen = "00000000-0000-4000-8000-00000000a011";
    const aGated = "00000000-0000-4000-8000-00000000a012";
    const bOpen = "00000000-0000-4000-8000-00000000b011";
    const out = eligibleAcrossProjects([
      {
        id: A,
        anonymizeTranscripts: false,
        rawConversations: [
          convRow(aOpen),
          convRow(aGated, { landscape_status: "accepted", verified_title: "Approved title" }),
        ],
        rawPopcorns: [
          popcornRow(aOpen, "p1", "pending"),
          popcornRow(aGated, "p1", "approved", "accepted"),
          popcornRow(aGated, "p2", "pending", "accepted"),
        ],
      },
      {
        id: B,
        anonymizeTranscripts: true,
        rawConversations: [convRow(bOpen, { verified_title: "Approved title" })],
        rawPopcorns: [popcornRow(bOpen, "p1", "pending"), popcornRow(bOpen, "p2", "approved")],
      },
    ]);
    const byId = new Map(out.conversations.map((c) => [c.conversationId, c]));
    // Project A, ungated: host text and the pending Popcorn, unverified.
    expect(byId.get(aOpen)).toMatchObject({
      projectId: A,
      title: "",
      provenance: "host",
    });
    // Project A, gated: approved text and Popcorns only.
    expect(byId.get(aGated)).toMatchObject({ title: "Approved title", provenance: "verified" });
    // Project B anonymises: approved text only, never the host's, and no pending Popcorn.
    expect(byId.get(bOpen)).toMatchObject({
      projectId: B,
      title: "Approved title",
      provenance: "verified",
    });
    expect(out.popcorns.map((p) => `${p.projectId}:${p.conversationId}:${p.popcornId}`)).toEqual([
      `${A}:${aOpen}:p1`,
      `${A}:${aGated}:p1`,
      `${B}:${bOpen}:p2`,
    ]);
    expect(out.popcorns.find((p) => p.conversationId === aOpen)?.verified).toBe(false);
  });
});

describe("caps share between projects", () => {
  const convs = (projectId: string, n: number): SourceConversation[] =>
    Array.from({ length: n }, (_, i) =>
      conv(
        projectId,
        `${projectId.slice(0, 30)}${String(i).padStart(6, "0")}`,
        `C${i}`,
        "2026-11-01",
      ),
    );

  test("conversations are capped round-robin per project, so a small project keeps all of its", () => {
    const big = convs(A, CONVERSATION_MAX);
    const small = convs(B, 3);
    const out = capEligible([
      { conversations: big, popcorns: [] },
      { conversations: small, popcorns: [] },
    ]);
    // Conversations without Popcorns or summary drop out once capped; give each a summary.
    expect(out.capped).toBe(true);
    const withSummary = capEligible([
      { conversations: big.map((c) => ({ ...c, summary: "s" })), popcorns: [] },
      { conversations: small.map((c) => ({ ...c, summary: "s" })), popcorns: [] },
    ]);
    expect(withSummary.capped).toBe(true);
    expect(withSummary.conversations).toHaveLength(CONVERSATION_MAX);
    expect(withSummary.conversations.filter((c) => c.projectId === B)).toHaveLength(3);
    expect(withSummary.conversations.filter((c) => c.projectId === A)).toHaveLength(
      CONVERSATION_MAX - 3,
    );
  });

  test("under the caps nothing is cut and capped stays false", () => {
    const out = capEligible([
      { conversations: convs(A, 4).map((c) => ({ ...c, summary: "s" })), popcorns: [] },
      { conversations: convs(B, 2).map((c) => ({ ...c, summary: "s" })), popcorns: [] },
    ]);
    expect(out.capped).toBe(false);
    expect(out.conversations).toHaveLength(6);
  });

  test("abridged transcripts are picked round-robin per project", () => {
    const big = convs(A, ABRIDGE_MAX + 10);
    const small = convs(B, 2);
    const source: SourceSnapshot = {
      ...twoProjectSource(),
      conversations: [...big, ...small],
      popcorns: [...big, ...big].map((c, i) => ({
        projectId: A,
        conversationId: c.conversationId,
        popcornId: `p${i}`,
        kind: "idea",
        phrase: "x",
        quote: null,
        rev: 1,
        importanceRank: 1,
        verified: true,
      })),
    };
    const picked = abridgeCandidates(source);
    expect(picked).toHaveLength(ABRIDGE_MAX);
    for (const c of small) expect(picked).toContain(c.conversationId);
  });
});

describe("routes over several projects", () => {
  const WS = "00000000-0000-4000-8000-0000000000f1";
  const OTHER_WS = "00000000-0000-4000-8000-0000000000f2";
  const C = "00000000-0000-4000-8000-0000000000c1";
  const D = "00000000-0000-4000-8000-0000000000d1";

  function buildApp(state: {
    created: unknown[];
    counted: string[];
    liveReads: string[][];
    stored?: ReportV2DetailRow | null;
    publicContent?: string | null;
  }) {
    const workspaceOf: Record<string, string> = { [A]: WS, [B]: WS, [C]: OTHER_WS };
    const access = {
      project: async (_who: unknown, id: string) => {
        if (id === D) throw new ForbiddenError("access.forbidden");
        return { project: { id, workspaceId: workspaceOf[id] ?? WS }, tier: "pro" };
      },
    } as unknown as Access;
    const queue: JobSink = { enqueue: async () => "job-id" };
    const storage: ReportV2Storage = {
      hasActiveDraft: async () => false,
      projectLanguage: async () => "en",
      createDraftAndEnqueue: async (input) => {
        state.created.push(input);
        return { id: 99, status: "draft" };
      },
      listByProject: async () => [],
      detailInProject: async () => state.stored ?? null,
      saveExtended: async () => true,
      publishedPublic: async () =>
        state.publicContent
          ? {
              id: 42,
              project_id: A,
              show_portal_link: true,
              is_share_gate_pending: false,
              content: state.publicContent,
            }
          : null,
    };
    const app = new Hono<Env>();
    app.use("*", async (c, next) => {
      c.set("principal", {
        kind: "user",
        sub: "u",
        appUserId: "00000000-0000-4000-8000-000000000099",
        directusUserId: "00000000-0000-4000-8000-000000000099",
      } as unknown as Principal as never);
      await next();
    });
    app.onError((err, c) => {
      if (err instanceof NotFoundError) return c.json({ error: err.code }, 404);
      if (err instanceof ForbiddenError) return c.json({ error: err.code }, 403);
      if (err instanceof BadRequestError) return c.json({ error: err.code }, 400);
      if (err instanceof ConflictError) return c.json({ error: err.code }, 409);
      return c.json({ error: String(err) }, 500);
    });
    app.route(
      "/",
      reportV2Routes({
        db: {} as import("@dembrane/db").Db,
        access,
        queue,
        enableReportV2: true,
        ops: {
          storage,
          countEligiblePopcorns: async (_db, id) => {
            state.counted.push(id);
            return 2;
          },
          readLiveSnapshot: async (_db, id, others = []) => {
            state.liveReads.push([id, ...others]);
            return { popcorns: new Map(), conversations: new Map() } satisfies LiveSnapshot;
          },
          hydrateReportV2: () => ({
            artifact: tinyArtifact,
            withdrawn: 0,
            edited: 0,
            proseDropped: 0,
            newPopcorns: 0,
            newConversations: 0,
          }),
          toPublicArtifact: () => tinyPublicArtifact,
        },
      }),
    );
    return app;
  }

  const create = (app: Hono<Env>, projectIds: string[]) =>
    app.request(`/api/v2/projects/${A}/reports-v2`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ project_ids: projectIds }),
    });

  test("other projects in the workspace go into the job, and their Popcorns count", async () => {
    const state = { created: [] as unknown[], counted: [] as string[], liveReads: [] };
    const res = await create(buildApp(state), [B, A, B]);
    expect(res.status).toBe(202);
    expect(state.created).toHaveLength(1);
    expect(state.created[0]).toMatchObject({ projectId: A, otherProjectIds: [B] });
    // Two eligible Popcorns each: together over the minimum of three.
    expect(state.counted).toEqual([A, B]);
  });

  test("a project the caller may not report on is refused and nothing is made", async () => {
    const state = { created: [] as unknown[], counted: [] as string[], liveReads: [] };
    const res = await create(buildApp(state), [B, D]);
    expect(res.status).toBe(403);
    expect(state.created).toEqual([]);
  });

  test("a project of another workspace is refused as not found", async () => {
    const state = { created: [] as unknown[], counted: [] as string[], liveReads: [] };
    const res = await create(buildApp(state), [C]);
    expect(res.status).toBe(404);
    expect(state.created).toEqual([]);
  });

  test("the detail read joins live text from every project of the map", async () => {
    const state = {
      created: [] as unknown[],
      counted: [] as string[],
      liveReads: [] as string[][],
      stored: {
        id: 42,
        status: "archived" as const,
        content: JSON.stringify(multiSpec),
        language: "en",
        show_portal_link: false,
        date_created: null,
        date_updated: null,
        error_code: null,
        error_message: null,
      },
    };
    const [owner, ...others] = Object.values(multiSpec.host.projectIds ?? {});
    const res = await buildApp(state).request(`/api/v2/projects/${owner}/reports-v2/42`);
    expect(res.status).toBe(200);
    expect(state.liveReads).toEqual([[owner as string, ...others]]);
  });

  test("the public route never serves a map of several projects", async () => {
    const state = {
      created: [] as unknown[],
      counted: [] as string[],
      liveReads: [] as string[][],
      publicContent: JSON.stringify(multiSpec),
    };
    const res = await buildApp(state).request(`/api/participant/${A}/report-v2/42`);
    expect(res.status).toBe(404);
    expect(state.liveReads).toEqual([]);
  });
});

test("the made-up three-project fixture is a valid spec with projects as nodes", () => {
  expect(validateSpec(multiSpec)).toEqual({ ok: true, errors: [] });
  expect(multiArtifact.projects?.map((p) => p.code)).toEqual(["P1", "P2", "P3"]);
  const perProject = new Map<string, number>();
  for (const c of multiArtifact.conversations) {
    perProject.set(c.projectId ?? "", (perProject.get(c.projectId ?? "") ?? 0) + 1);
  }
  expect([...perProject.values()]).toEqual([6, 6, 6]);
  expect(multiSpec.views.find((v) => v.id === "mst")?.entityModes).toContain("projects");
  expect(multiSpec.views.find((v) => v.id === "projects")).toMatchObject({
    type: "grid",
    x: { kind: "group", by: "project" },
  });
});
