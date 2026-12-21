import { beforeEach, describe, expect, test } from "bun:test";
import type { Completer, CompletionRequest } from "@dembrane/llm";
import type { ReportV2Spec } from "./contract";
import { tinyArtifact, tinySpec } from "./fixtures/tiny";
import { AI_CONCURRENCY, extendReportV2Workflow, generateReportV2Workflow } from "./jobs";
import { conversationNodeId, popcornNodeId } from "./keys";
import type { ReportV2Storage } from "./storage";
import type {
  Candidate,
  CheckedCandidate,
  LiveSnapshot,
  MeasuredCandidate,
  Prose,
  ScoreAnswer,
  SourceSnapshot,
} from "./types";

const projectId = "00000000-0000-4000-8000-000000000001";
const c1DbId = "00000000-0000-4000-8000-000000000011";
const c2DbId = "00000000-0000-4000-8000-000000000012";
const c1Id = conversationNodeId(projectId, c1DbId);
const c2Id = conversationNodeId(projectId, c2DbId);
const p1Id = popcornNodeId(projectId, c1DbId, "p1");
const p2Id = popcornNodeId(projectId, c1DbId, "p2");
const p3Id = popcornNodeId(projectId, c2DbId, "p3");
const p4Id = popcornNodeId(projectId, c2DbId, "p4");

function makeSource(): SourceSnapshot {
  return {
    projectId,
    projectName: "Transit Study",
    projectContext: "Night bus consultation.",
    language: "en",
    capped: false,
    conversations: [
      {
        conversationId: c1DbId,
        title: "Nurses",
        summary: "Summary 1",
        provenance: "verified",
        tags: ["night"],
        demographics: [],
        createdAt: "2026-10-01T10:00:00.000Z",
        recordedAt: "2026-10-01T09:00:00.000Z",
      },
      {
        conversationId: c2DbId,
        title: "Parents",
        summary: "Summary 2",
        provenance: "verified",
        tags: ["day"],
        demographics: [],
        createdAt: "2026-10-02T10:00:00.000Z",
        recordedAt: "2026-10-02T09:00:00.000Z",
      },
    ],
    popcorns: [
      {
        conversationId: c1DbId,
        popcornId: "p1",
        kind: "need",
        phrase: "Extend buses past midnight",
        quote: "QUOTE_NEVER_IN_PROMPT",
        rev: 1,
        importanceRank: 1,
        verified: true,
      },
      {
        conversationId: c1DbId,
        popcornId: "p2",
        kind: "idea",
        phrase: "Sheltered bike racks",
        quote: "QUOTE_TWO",
        rev: 1,
        importanceRank: 2,
        verified: true,
      },
      {
        conversationId: c2DbId,
        popcornId: "p3",
        kind: "objection",
        phrase: "Keep daytime frequency",
        quote: "QUOTE_THREE",
        rev: 1,
        importanceRank: 1,
        verified: true,
      },
    ],
  };
}

function makeSkeleton(): ReportV2Spec {
  return {
    ...tinySpec,
    meta: { ...tinySpec.meta, vectorSource: "embedding", rootId: p1Id, conversationRootId: c1Id },
    popcorns: [
      {
        id: p1Id,
        code: "01.1",
        conversationId: c1Id,
        rev: 1,
        themeId: "t1",
        mstNeighbors: [],
        echoes: [],
      },
      {
        id: p2Id,
        code: "01.2",
        conversationId: c1Id,
        rev: 1,
        themeId: "t1",
        mstNeighbors: [],
        echoes: [],
      },
      {
        id: p3Id,
        code: "02.1",
        conversationId: c2Id,
        rev: 1,
        themeId: "t2",
        mstNeighbors: [],
        echoes: [],
      },
    ],
    conversations: [
      {
        id: c1Id,
        code: "01",
        textKey: "aaaaaaaaaaaa",
        popcornIds: [p1Id, p2Id],
        themeIds: ["t1"],
        primaryThemeId: "t1",
        mstNeighbors: [],
        similar: [],
      },
      {
        id: c2Id,
        code: "02",
        textKey: "bbbbbbbbbbbb",
        popcornIds: [p3Id],
        themeIds: ["t2"],
        primaryThemeId: "t2",
        mstNeighbors: [],
        similar: [],
      },
    ],
    themes: [
      {
        id: "t1",
        colorToken: "blue",
        popcornIds: [p1Id, p2Id],
        title: null,
        lead: null,
        synthesis: null,
        author: "template",
        sourcePopcornIds: [],
        sourceConversationIds: [],
      },
      {
        id: "t2",
        colorToken: "green",
        popcornIds: [p3Id],
        title: null,
        lead: null,
        synthesis: null,
        author: "template",
        sourcePopcornIds: [],
        sourceConversationIds: [],
      },
    ],
    views: [
      ...tinySpec.views,
      {
        id: "host_demo",
        type: "grid",
        title: "Host only demographic matrix",
        origin: "host",
        entityModes: ["conversations"],
        x: { kind: "group", by: "theme" },
        y: { kind: "group", by: "demographic", key: "area" },
      },
    ],
    chapters: [
      ...tinySpec.chapters.slice(0, 2),
      {
        ...tinySpec.chapters[0]!,
        id: "host-demo-ch",
        template: "matrix",
        viewId: "host_demo",
        author: "template",
      },
    ],
    host: {
      conversationIds: { [c1Id]: c1DbId, [c2Id]: c2DbId },
      explore: { candidates: [], usage: { calls: 0, tokens: 0 } },
    },
  };
}

const quietLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => quietLogger,
} as unknown as import("@dembrane/observability").Logger;

describe("generateReportV2Workflow and extendReportV2Workflow", () => {
  let executedSteps: string[];
  let progressEvents: {
    type: string;
    message: string;
    detail?: Record<string, unknown> | undefined;
  }[];
  let archivedContent: string | null;
  let extendedContent: string | null;
  let lastComposeProse: Prose | null;
  let aggregatedAnswers: ScoreAnswer[];

  beforeEach(() => {
    executedSteps = [];
    progressEvents = [];
    archivedContent = null;
    extendedContent = null;
    lastComposeProse = null;
    aggregatedAnswers = [];
  });

  function makeDeps(opts: {
    completer: Completer;
    budget?: boolean;
    live?: LiveSnapshot;
    storedSpec?: ReportV2Spec;
  }): import("./jobs").GenerateV2Deps {
    const fakeV2Storage: ReportV2Storage = {
      hasActiveDraft: async () => false,
      projectLanguage: async () => "en",
      createDraftAndEnqueue: async () => ({ id: 7, status: "draft" }),
      listByProject: async () => [],
      detailInProject: async () =>
        opts.storedSpec
          ? {
              id: 7,
              status: "published",
              date_created: "2026-10-01T10:00:00.000Z",
              date_updated: "2026-10-01T10:05:00.000Z",
              language: "en",
              error_code: null,
              show_portal_link: true,
              error_message: null,
              content: JSON.stringify(opts.storedSpec),
            }
          : null,
      saveExtended: async (_id, content) => {
        extendedContent = content;
        return true;
      },
      publishedPublic: async () => null,
    };

    return {
      db: {} as import("@dembrane/db").Db,
      store: {
        report: async () => ({
          id: 7,
          project_id: projectId,
          kind: "report_v2",
          status: "draft",
          deleted_at: null,
        }),
        startRun: async () => true,
        archiveDraft: async (_id: number, content: string) => {
          archivedContent = content;
          return true;
        },
      } as unknown as import("../storage").ReportsStorage,
      completer: opts.completer,
      vectors: {
        embed: async () => {},
        cached: async (_pid: string, texts: readonly string[]) =>
          new Map(texts.map((t, i) => [t, [1, i * 0.1, 0.5]])),
      },
      logger: quietLogger,
      now: () => new Date("2026-10-10T12:00:00.000Z"),
      budgetLeft: async () => opts.budget ?? true,
      ops: {
        runStep: async <R>(name: string, fn: () => Promise<R>) => {
          executedSteps.push(name);
          return fn();
        },
        emitProgress: async (
          _reportId: number,
          type: string,
          message: string,
          detail?: Record<string, unknown>,
        ) => {
          progressEvents.push({ type, message, detail });
        },
        markError: async () => true,
        budgetLeft: async () => opts.budget ?? true,
        readSourceSnapshot: async () => makeSource(),
        readLiveSnapshot: async () =>
          opts.live ?? { popcorns: new Map(), conversations: new Map() },
        v2Storage: () => fakeV2Storage,
        embeddingTexts: (s: SourceSnapshot) => s.popcorns.map((p) => p.phrase),
        buildSkeleton: () => makeSkeleton(),
        validateSpec: () => ({ ok: true, errors: [] }),
        deterministicCandidates: (): Candidate[] => [
          { type: "timeline", key: "tl1", title: "Over time", byTheme: true },
        ],
        validateProposal: () => ({
          candidates: [
            {
              type: "scale",
              key: "s1",
              title: "Night vs Day",
              left: "Night",
              right: "Day",
              horizon: "Bus schedule",
            } satisfies MeasuredCandidate,
          ],
          spotlights: [{ id: p3Id, why: "Funding constraint" }],
        }),
        anchorTexts: () => ["Night", "Day"],
        prefilterOff: () => new Map(),
        aggregateLabels: (
          _spec: ReportV2Spec,
          _cands: MeasuredCandidate[],
          answers: ScoreAnswer[],
        ) => {
          aggregatedAnswers = [...answers];
          return new Map();
        },
        checkSignals: (_spec: ReportV2Spec, _src: SourceSnapshot, candidates: Candidate[]) =>
          candidates.map((candidate) => ({
            candidate,
            signal: {
              holds: true,
              metric: "coverage" as const,
              value: 0.72,
              metrics: { coverage: 0.72 },
            },
          })),
        applyViews: (spec: ReportV2Spec, checked: CheckedCandidate[]) => ({
          ...spec,
          host: {
            ...spec.host,
            explore: {
              ...spec.host.explore,
              candidates: checked.map((c) => ({
                title: c.candidate.type === "bridge" ? "Bridge" : c.candidate.title,
                type: c.candidate.type,
                signal: c.signal,
              })),
            },
          },
        }),
        planChapters: (spec: ReportV2Spec) => spec.chapters,
        themeScope: (spec: ReportV2Spec, _src: SourceSnapshot, themeId: string) => {
          const t = spec.themes.find((item) => item.id === themeId);
          return {
            popcornIds: t ? [...t.popcornIds] : [],
            conversationIds: [c1Id],
            withSummaries: false,
          };
        },
        chapterScope: () => ({
          popcornIds: [p1Id],
          conversationIds: [c1Id],
          withSummaries: false,
        }),
        composeStory: (spec: ReportV2Spec, chapters: ReportV2Spec["chapters"], prose: Prose) => {
          lastComposeProse = prose;
          return { ...spec, chapters };
        },
        hydrateReportV2: () => ({
          artifact: tinyArtifact,
          withdrawn: 0,
          edited: 0,
          proseDropped: 0,
          newPopcorns: 1,
          newConversations: 0,
        }),
        placeNewNodes: (spec: ReportV2Spec) => ({
          ...spec,
          popcorns: [
            ...spec.popcorns,
            {
              id: p4Id,
              code: "02.2",
              conversationId: c2Id,
              rev: 1,
              themeId: "t2",
              mstNeighbors: [],
              echoes: [],
            },
          ],
        }),
      },
    };
  }

  test("runs all 11 step names, tracks usage, emits typed progress events, and skips host-only chapters", async () => {
    expect(AI_CONCURRENCY).toBe(4);
    const seenPrompts: string[] = [];
    const completer: Completer = {
      async complete(req: CompletionRequest) {
        seenPrompts.push(String(req.user));
        if (req.system?.includes("propose ways")) {
          return {
            text: JSON.stringify({
              tensions: [
                { title: "Night vs Day", left: "Night", right: "Day", horizon: "Bus schedule" },
              ],
              triangle: null,
              categorisations: [],
              pair_tensions: false,
              matrices: [],
              spotlights: [{ code: "02.1", why: "Funding" }],
            }),
            finishReason: "stop",
            usage: { total_tokens: 100 },
            sources: [],
          };
        }
        if (req.system?.includes("score verified Popcorns")) {
          return {
            text: JSON.stringify({
              items: [
                { code: "01.1", v0: "-2" },
                { code: "01.2", v0: "-1" },
                { code: "02.1", v0: "2" },
              ],
            }),
            finishReason: "stop",
            usage: { total_tokens: 50 },
            sources: [],
          };
        }
        if (req.system?.includes("plan the extra story")) {
          return {
            text: JSON.stringify({ chapters: [] }),
            finishReason: "stop",
            usage: { total_tokens: 75 },
            sources: [],
          };
        }
        if (req.system?.includes("for one theme")) {
          return {
            text: JSON.stringify({
              title: "Transit theme",
              lead: "Short lead.",
              synthesis: "Clear synthesis.",
            }),
            finishReason: "stop",
            usage: { total_tokens: 60 },
            sources: [],
          };
        }
        if (req.system?.includes("one kind of Popcorn")) {
          return {
            text: JSON.stringify({ lead: "Kind lead.", synthesis: "Kind synthesis." }),
            finishReason: "stop",
            usage: { total_tokens: 20 },
            sources: [],
          };
        }
        return {
          text: JSON.stringify({ title: "Chapter heading", body: "Chapter body." }),
          finishReason: "stop",
          usage: { total_tokens: 40 },
          sources: [],
        };
      },
      modelIdentity: (g) => `fake/${g}`,
    };

    const run = generateReportV2Workflow(makeDeps({ completer }));
    await run({ projectId, reportId: 7, language: "en", userInstructions: "", storyFrom: "all" });

    expect(executedSteps).toEqual([
      "guard",
      "source",
      "budget",
      "embed",
      "skeleton",
      "propose",
      "score:0:0",
      "check",
      "plan",
      "abridge:01",
      "abridge:02",
      "write:theme:t1",
      "write:theme:t2",
      "write:kind:need",
      "write:kind:idea",
      "write:kind:objection",
      `write:chapter:${tinySpec.chapters[0]!.id}`,
      `write:chapter:${tinySpec.chapters[1]!.id}`,
      "save",
    ]);
    expect(executedSteps).not.toContain("write:chapter:host-demo-ch");

    expect(archivedContent).not.toBeNull();
    const saved = JSON.parse(archivedContent!) as ReportV2Spec;
    expect(saved.host.explore.usage).toEqual({ calls: 10, tokens: 485 });
    expect(lastComposeProse?.themes.size).toBe(2);
    expect([...(lastComposeProse?.kinds.keys() ?? [])]).toEqual(["need", "idea", "objection"]);
    expect(lastComposeProse?.chapters.size).toBe(2);
    expect(aggregatedAnswers).toHaveLength(1);

    const checkingEvents = progressEvents.filter((e) => e.type === "checking");
    expect(checkingEvents).toHaveLength(2);
    expect(checkingEvents.map((e) => e.detail?.kind)).toEqual(["timeline", "scale"]);

    expect(progressEvents.map((e) => e.type)).toEqual([
      "collecting",
      "mapping",
      "proposing",
      "scoring",
      "checking",
      "checking",
      "planning",
      "writing",
      "writing",
      "writing",
      "writing",
      "completed",
    ]);

    for (const prompt of seenPrompts) {
      expect(prompt).not.toContain("QUOTE_NEVER_IN_PROMPT");
      expect(prompt).not.toContain("host_demo");
    }
  });

  test("a failing completer and failed score batch still run check and save the deterministic report", async () => {
    const failingCompleter: Completer = {
      async complete(req: CompletionRequest) {
        if (req.system?.includes("propose ways")) {
          return {
            text: JSON.stringify({
              tensions: [
                { title: "Night vs Day", left: "Night", right: "Day", horizon: "Bus schedule" },
              ],
              triangle: null,
              categorisations: [],
              pair_tensions: false,
              matrices: [],
              spotlights: [],
            }),
            finishReason: "stop",
            usage: { total_tokens: 30 },
            sources: [],
          };
        }
        throw new Error("provider outage");
      },
      modelIdentity: (g) => `fake/${g}`,
    };

    const run = generateReportV2Workflow(makeDeps({ completer: failingCompleter }));
    await run({ projectId, reportId: 7, language: "en", userInstructions: "", storyFrom: "all" });

    expect(archivedContent).not.toBeNull();
    const saved = JSON.parse(archivedContent!) as ReportV2Spec;
    expect(saved.host.explore.usage).toEqual({ calls: 1, tokens: 30 });
    expect(aggregatedAnswers).toEqual([]);
    expect(executedSteps).toContain("score:0:0");
    expect(executedSteps).toContain("check");
    expect(executedSteps).toContain("save");
  });

  test("respects the host's sequence without a second plan, scoring pass or transcript", async () => {
    const prompts: string[] = [];
    const run = generateReportV2Workflow(
      makeDeps({
        completer: {
          async complete(req) {
            prompts.push(String(req.user));
            throw new Error("provider outage");
          },
          modelIdentity: (g) => `fake/${g}`,
        },
      }),
    );
    const savedViews = {
      revisions: { [p1Id]: 1, [p2Id]: 1, [p3Id]: 1 },
      views: [
        {
          entity: "points" as const,
          layout: "columns" as const,
          ids: [p3Id, p2Id, p1Id],
          playback: false,
          selectedId: null,
        },
      ],
    };
    const payload = {
      projectId,
      reportId: 7,
      language: "en",
      userInstructions: "",
      storyFrom: "verified" as const,
      savedViews,
    };
    await run(payload);
    expect(executedSteps).toContain("write:chapter:selection-1");
    expect(executedSteps.filter((s) => /^(?:abridge:|plan$|propose$|score:)/.test(s))).toEqual([]);
    expect(prompts.join(" ")).not.toContain("QUOTE_");
    expect(
      JSON.parse(archivedContent!).chapters.some(
        (ch: ReportV2Spec["chapters"][number]) => ch.stage.savedView?.layout === "columns",
      ),
    ).toBe(true);
    executedSteps.length = 0;
    prompts.length = 0;
    savedViews.revisions[p1Id] = 2;
    await run(payload);
    expect(executedSteps).toEqual(["guard", "source"]);
    expect(prompts).toEqual([]);
  });

  test('"Verified Popcorns only" abridges no transcript', async () => {
    const completer: Completer = {
      async complete() {
        throw new Error("provider outage");
      },
      modelIdentity: (g) => `fake/${g}`,
    };
    const run = generateReportV2Workflow(makeDeps({ completer }));
    await run({
      projectId,
      reportId: 7,
      language: "en",
      userInstructions: "",
      storyFrom: "verified",
    });
    expect(executedSteps).toContain("save");
    expect(executedSteps.filter((s) => s.startsWith("abridge:"))).toEqual([]);
  });

  test("extendReportV2Workflow places new Popcorns, scores stored measures, and calls saveExtended", async () => {
    const storedSpec = makeSkeleton();
    const live: LiveSnapshot = {
      popcorns: new Map([
        [
          p1Id,
          {
            conversationId: c1Id,
            kind: "need",
            phrase: "Extend buses past midnight",
            quote: null,
            rev: 1,
            importanceRank: 1,
            verified: true,
          },
        ],
        [
          p2Id,
          {
            conversationId: c1Id,
            kind: "idea",
            phrase: "Sheltered bike racks",
            quote: null,
            rev: 1,
            importanceRank: 2,
            verified: true,
          },
        ],
        [
          p3Id,
          {
            conversationId: c2Id,
            kind: "objection",
            phrase: "Keep daytime frequency",
            quote: null,
            rev: 1,
            importanceRank: 1,
            verified: true,
          },
        ],
        [
          p4Id,
          {
            conversationId: c2Id,
            kind: "idea",
            phrase: "Add weekend night shuttle",
            quote: null,
            rev: 1,
            importanceRank: 2,
            verified: true,
          },
        ],
      ]),
      conversations: new Map([
        [
          c1Id,
          {
            dbId: c1DbId,
            title: "Nurses",
            summary: null,
            provenance: "verified",
            textKey: "aaaaaaaaaaaa",
            tags: [],
            demographics: [],
            createdAt: "2026-10-01T10:00:00.000Z",
            recordedAt: "2026-10-01T09:00:00.000Z",
          },
        ],
        [
          c2Id,
          {
            dbId: c2DbId,
            title: "Parents",
            summary: null,
            provenance: "verified",
            textKey: "bbbbbbbbbbbb",
            tags: [],
            demographics: [],
            createdAt: "2026-10-02T10:00:00.000Z",
            recordedAt: "2026-10-02T09:00:00.000Z",
          },
        ],
      ]),
    };

    const completer: Completer = {
      async complete() {
        return {
          text: JSON.stringify({ items: [{ code: "02.2", v0: "-1" }] }),
          finishReason: "stop",
          usage: { total_tokens: 25 },
          sources: [],
        };
      },
      modelIdentity: (g) => `fake/${g}`,
    };

    const run = extendReportV2Workflow(makeDeps({ completer, live, storedSpec }));
    // An older job or one queued for a private map must stop before any model calls.
    await run({ projectId, reportId: 7 });
    await run({ projectId, reportId: 7, targetStatus: "archived" });
    expect(executedSteps).toEqual(["guard", "guard"]);
    expect(extendedContent).toBeNull();
    executedSteps = [];
    await run({ projectId, reportId: 7, targetStatus: "published" });

    expect(executedSteps).toEqual([
      "guard",
      "source",
      "budget",
      "vectors",
      "place",
      ...(storedSpec.measures.length > 0 ? ["score:0:0"] : []),
      "save",
    ]);
    expect(extendedContent).not.toBeNull();
    const saved = JSON.parse(extendedContent!) as ReportV2Spec;
    expect(saved.popcorns.map((item) => item.id)).toContain(p4Id);
  });
});
