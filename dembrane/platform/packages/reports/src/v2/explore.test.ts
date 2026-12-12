/// <reference path="../text-modules.d.ts" />
import { describe, expect, test } from "bun:test";
import type { Completer, CompletionRequest } from "@dembrane/llm";
import { POPCORN_RUBRIC } from "@dembrane/projects";
import {
  buildPlanUserPrompt,
  buildProposeUserPrompt,
  buildScoreUserPrompt,
  buildWriteChapterUserPrompt,
  buildWriteKindUserPrompt,
  buildWriteThemeUserPrompt,
  PLAN_JSON_SCHEMA,
  planStory,
  proposeViews,
  scoreBatch,
  writeChapter,
  writeKind,
  writeTheme,
} from "./explore";
import { tinySpec } from "./fixtures/tiny";
import { conversationNodeId, popcornNodeId } from "./keys";
import { withoutHeadcounts } from "./positions";
import type { MeasuredCandidate, PlanSeeds, Scope, SourceSnapshot } from "./types";

const quietLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => quietLogger,
} as unknown as import("@dembrane/observability").Logger;

function fakeCompleter(
  respond: (req: CompletionRequest) => string,
  tokens = 120,
): { completer: Completer; requests: CompletionRequest[] } {
  const requests: CompletionRequest[] = [];
  const completer: Completer = {
    async complete(req) {
      requests.push(req);
      return {
        text: respond(req),
        finishReason: "stop",
        usage: {
          prompt_tokens: Math.floor(tokens / 2),
          completion_tokens: Math.ceil(tokens / 2),
          total_tokens: tokens,
        },
        sources: [],
      };
    },
    modelIdentity: (group) => `fake/${group}`,
  };
  return { completer, requests };
}

const SECRET_QUOTE = "SECRET_VERBATIM_QUOTE_FROM_TRANSCRIPT_991";
const SECRET_DEMOGRAPHIC_VALUE = "SECRET_NEIGHBORHOOD_DEMOGRAPHIC_882";
const SECRET_DEMOGRAPHIC_KEY = "secret_demo_key";
const SECRET_SUMMARY = "SECRET_CONV_SUMMARY_773";

function makeSourceForTinySpec(): SourceSnapshot {
  const projectId = "00000000-0000-4000-8000-000000000001";
  const convDbIds = Object.values(tinySpec.host.conversationIds);
  const convDbByNodeId = new Map(Object.entries(tinySpec.host.conversationIds));

  // Build conversations matching tinySpec node ids by matching popcornNodeId/conversationNodeId?
  // Note: tinySpec uses literal fixture ids, so build a spec + source whose ids match cleanly via keys.ts.
  const c1 = convDbIds[0] ?? "00000000-0000-4000-8000-000000000011";
  const c2 = convDbIds[1] ?? "00000000-0000-4000-8000-000000000012";
  void convDbByNodeId;

  return {
    projectId,
    projectName: "Evening Transit Study",
    projectContext: "City consultation on night buses and safe cycling routes.",
    language: "en",
    capped: false,
    conversations: [
      {
        conversationId: c1,
        title: "Night shift nurses",
        summary: SECRET_SUMMARY,
        provenance: "verified",
        tags: ["night-shift", "buses"],
        demographics: [
          { key: SECRET_DEMOGRAPHIC_KEY, label: "Area", value: SECRET_DEMOGRAPHIC_VALUE },
        ],
        createdAt: "2026-10-01T10:00:00.000Z",
        recordedAt: "2026-10-01T09:00:00.000Z",
      },
      {
        conversationId: c2,
        title: "Parents near station",
        summary: "Summary two",
        provenance: "verified",
        tags: ["buses"],
        demographics: [{ key: SECRET_DEMOGRAPHIC_KEY, label: "Area", value: "Northside" }],
        createdAt: "2026-10-03T10:00:00.000Z",
        recordedAt: "2026-10-03T09:00:00.000Z",
      },
    ],
    popcorns: [
      {
        conversationId: c1,
        popcornId: "p1",
        kind: "need",
        phrase: "Extend the last bus past midnight",
        quote: SECRET_QUOTE,
        rev: 1,
        importanceRank: 1,
        verified: true,
      },
      {
        conversationId: c1,
        popcornId: "p2",
        kind: "idea",
        phrase: "Add sheltered bike racks at stops",
        quote: "Another quote",
        rev: 1,
        importanceRank: 2,
        verified: true,
      },
      {
        conversationId: c2,
        popcornId: "p3",
        kind: "objection",
        phrase: "Do not cut daytime frequency to fund night lines",
        quote: "Third quote",
        rev: 1,
        importanceRank: 1,
        verified: true,
      },
    ],
  };
}

function makeAlignedSpec(source: SourceSnapshot) {
  const c1Id = conversationNodeId(source.projectId, source.conversations[0]!.conversationId);
  const c2Id = conversationNodeId(source.projectId, source.conversations[1]!.conversationId);
  const p1Id = popcornNodeId(source.projectId, source.popcorns[0]!.conversationId, "p1");
  const p2Id = popcornNodeId(source.projectId, source.popcorns[1]!.conversationId, "p2");
  const p3Id = popcornNodeId(source.projectId, source.popcorns[2]!.conversationId, "p3");

  return {
    ...tinySpec,
    meta: { ...tinySpec.meta, rootId: p1Id, conversationRootId: c1Id },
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
        colorToken: "blue" as const,
        popcornIds: [p1Id, p2Id],
        title: null,
        lead: null,
        synthesis: null,
        author: "template" as const,
        sourcePopcornIds: [],
        sourceConversationIds: [],
      },
      {
        id: "t2",
        colorToken: "green" as const,
        popcornIds: [p3Id],
        title: null,
        lead: null,
        synthesis: null,
        author: "template" as const,
        sourcePopcornIds: [],
        sourceConversationIds: [],
      },
    ],
    views: [
      ...tinySpec.views,
      {
        id: "demo_matrix",
        type: "grid" as const,
        title: "Themes by Secret Area",
        origin: "host" as const,
        entityModes: ["conversations" as const],
        x: { kind: "group" as const, by: "theme" as const },
        y: { kind: "group" as const, by: "demographic" as const, key: SECRET_DEMOGRAPHIC_KEY },
      },
    ],
    host: {
      conversationIds: {
        [c1Id]: source.conversations[0]!.conversationId,
        [c2Id]: source.conversations[1]!.conversationId,
      },
      explore: { candidates: [], usage: { calls: 0, tokens: 0 } },
    },
  };
}

describe("explore prompt privacy and read/write limits", () => {
  test("no prompt ever contains a quote, demographic value, demographic dimension, or host-only view", () => {
    const source = makeSourceForTinySpec();
    const spec = makeAlignedSpec(source);
    const p1Id = spec.popcorns[0]!.id;
    const p3Id = spec.popcorns[2]!.id;
    const c1Id = spec.conversations[0]!.id;

    const proposeUser = buildProposeUserPrompt(spec, source, "nl-NL", "Highlight night shifts");
    expect(proposeUser).toContain("Extend the last bus past midnight");
    expect(proposeUser).toContain("Night shift nurses");
    expect(proposeUser).toContain("night-shift: 1 conversations");
    expect(proposeUser).toContain("buses: 2 conversations");
    expect(proposeUser).toContain("2026-10-01 to 2026-10-03");
    expect(proposeUser).not.toContain(SECRET_QUOTE);
    expect(proposeUser).not.toContain(SECRET_DEMOGRAPHIC_VALUE);
    expect(proposeUser).not.toContain(SECRET_DEMOGRAPHIC_KEY);
    expect(proposeUser).not.toContain("demographic:");
    // Propose sees conversation titles, never summaries.
    expect(proposeUser).not.toContain(SECRET_SUMMARY);

    const candidate: MeasuredCandidate = {
      type: "scale",
      key: "s1",
      title: "Night vs Day",
      left: "Night service",
      right: "Daytime frequency",
      horizon: "About bus scheduling trade-offs",
    };
    const scoreUser = buildScoreUserPrompt(
      [candidate],
      [{ id: p1Id, code: "01.1", kind: "need", phrase: source.popcorns[0]!.phrase }],
    );
    expect(scoreUser).toContain("01.1");
    expect(scoreUser).toContain("Extend the last bus past midnight");
    expect(scoreUser).not.toContain(SECRET_QUOTE);
    expect(scoreUser).not.toContain(SECRET_DEMOGRAPHIC_VALUE);
    expect(scoreUser).not.toContain(SECRET_SUMMARY);
    expect(scoreUser).not.toContain("Night shift nurses");

    const seeds: PlanSeeds = {
      bridges: [{ type: "bridge", key: "br1", a: p1Id, b: p3Id }],
      spotlights: [{ id: p3Id, why: "Sharp funding trade-off" }],
    };
    const planUser = buildPlanUserPrompt(spec, source, seeds, "en", "");
    expect(planUser).toContain("br1");
    expect(planUser).toContain("02.1");
    // Host-only view never reaches plan.
    expect(planUser).not.toContain("demo_matrix");
    expect(planUser).not.toContain("Themes by Secret Area");
    expect(planUser).not.toContain(SECRET_QUOTE);
    expect(planUser).not.toContain(SECRET_DEMOGRAPHIC_VALUE);
    expect(planUser).not.toContain(SECRET_DEMOGRAPHIC_KEY);

    const scopeWithoutSummary: Scope = {
      popcornIds: [p1Id],
      conversationIds: [c1Id],
      withSummaries: false,
    };
    const themeUser = buildWriteThemeUserPrompt(spec, source, "t1", scopeWithoutSummary, "en", "");
    expect(themeUser).toContain("01.1");
    expect(themeUser).not.toContain("01.2");
    expect(themeUser).not.toContain("02.1");
    expect(themeUser).not.toContain(SECRET_SUMMARY);
    expect(themeUser).not.toContain(SECRET_QUOTE);
    expect(themeUser).not.toContain(SECRET_DEMOGRAPHIC_VALUE);

    expect(themeUser).not.toContain("ABRIDGED_TRANSCRIPTS");

    // Abridged transcripts appear only for the scope's abridgedIds, oldest first, with dates.
    const c2Id = spec.conversations[1]!.id;
    const abridgedSource: SourceSnapshot = {
      ...source,
      conversations: source.conversations.map((c, i) => ({
        ...c,
        abridged: i === 0 ? "we need the late bus" : "the late bus came back",
      })),
    };
    const withAbridged = buildWriteThemeUserPrompt(
      spec,
      abridgedSource,
      "t1",
      { ...scopeWithoutSummary, conversationIds: [c2Id, c1Id], abridgedIds: [c2Id, c1Id] },
      "en",
      "",
    );
    const block = withAbridged.slice(withAbridged.indexOf("ABRIDGED_TRANSCRIPTS"));
    expect(block.indexOf("(2026-10-01): we need the late bus")).toBeGreaterThan(-1);
    expect(block.indexOf("(2026-10-01)")).toBeLessThan(block.indexOf("(2026-10-03)"));
    expect(withAbridged).toContain("(2026-10-03): Parents near station");

    // An unverified Popcorn is marked, and the setting reaches the writer only when it is not "all".
    const uncheckedSource: SourceSnapshot = {
      ...source,
      popcorns: source.popcorns.map((sp, i) => (i === 0 ? { ...sp, verified: false } : sp)),
    };
    const uncheckedUser = buildWriteThemeUserPrompt(
      spec,
      uncheckedSource,
      "t1",
      scopeWithoutSummary,
      "en",
      "",
      "unchecked",
    );
    expect(uncheckedUser).toContain("01.1 [");
    expect(uncheckedUser).toContain(", unchecked]:");
    expect(uncheckedUser).toContain("STORY_FROM");
    expect(themeUser).not.toContain("STORY_FROM");

    // A kind prompt holds only its scope's Popcorns, never conversation titles or summaries.
    const kindUser = buildWriteKindUserPrompt(
      spec,
      source,
      "need",
      { popcornIds: [p1Id], conversationIds: [c1Id], withSummaries: true },
      "en",
      "",
    );
    expect(kindUser).toContain("01.1");
    expect(kindUser).toContain(POPCORN_RUBRIC.need);
    expect(kindUser).not.toContain(POPCORN_RUBRIC.idea);
    expect(kindUser).not.toContain("02.1");
    expect(kindUser).not.toContain("CONVERSATIONS");
    expect(kindUser).not.toContain(SECRET_SUMMARY);
    expect(kindUser).not.toContain(SECRET_QUOTE);
    expect(kindUser).not.toContain(SECRET_DEMOGRAPHIC_VALUE);

    const scopeWithSummary: Scope = {
      popcornIds: [p1Id],
      conversationIds: [c1Id],
      withSummaries: true,
    };
    const chapterUser = buildWriteChapterUserPrompt(
      spec,
      source,
      spec.chapters[0]!,
      scopeWithSummary,
      new Map([["t1", "Night buses"]]),
      "en",
      "",
    );
    expect(chapterUser).toContain(SECRET_SUMMARY);
    expect(chapterUser).not.toContain("02.1");
    expect(chapterUser).not.toContain(SECRET_QUOTE);
    expect(chapterUser).not.toContain(SECRET_DEMOGRAPHIC_VALUE);
  });
});

describe("explore model groups, thinkingBudget, timeouts and usage", () => {
  test("proposeViews uses multi_modal_pro, 180s timeout and tracks usage", async () => {
    const source = makeSourceForTinySpec();
    const spec = makeAlignedSpec(source);
    const { completer, requests } = fakeCompleter(
      () =>
        JSON.stringify({
          tensions: [
            {
              title: "Night vs Day",
              left: "Night service",
              right: "Daytime frequency",
              horizon: "Scheduling trade-offs",
            },
          ],
          triangle: null,
          categorisations: [],
          pair_tensions: false,
          matrices: [{ title: "Themes by Kind", x: "theme", y: "kind" }],
          spotlights: [{ code: "02.1", why: "Clear trade-off" }],
        }),
      250,
    );

    const res = await proposeViews(spec, source, {
      completer,
      logger: quietLogger,
      language: "en",
      userInstructions: "",
      reportId: 1,
    });

    expect(res.answer?.tensions).toHaveLength(1);
    expect(res.usage).toEqual({ calls: 1, tokens: 250 });
    expect(requests[0]?.group).toBe("multi_modal_pro");
    expect(requests[0]?.thinkingBudget).toBe(1024);
    expect(requests[0]?.maxTokens).toBe(6144);
    expect(requests[0]?.timeoutMs).toBe(180_000);
  });

  test("scoreBatch uses text_fast, thinkingBudget 0, 60s timeout and enforces prefilteredOff", async () => {
    const source = makeSourceForTinySpec();
    const spec = makeAlignedSpec(source);
    const p1Id = spec.popcorns[0]!.id;
    const p2Id = spec.popcorns[1]!.id;

    const candidates: MeasuredCandidate[] = [
      {
        type: "scale",
        key: "s1",
        title: "Night vs Day",
        left: "Night",
        right: "Day",
        horizon: "Scheduling",
      },
    ];

    const { completer, requests } = fakeCompleter(
      () =>
        JSON.stringify({
          items: [{ code: "01.1", v0: "-2" }],
        }),
      80,
    );

    // p2 is prefiltered off for all candidates -> skipped from model call, emitted as "off".
    const prefilteredOff = new Map<string, ReadonlySet<string>>([["s1", new Set([p2Id])]]);
    const res = await scoreBatch(
      candidates,
      [
        { id: p1Id, code: "01.1", kind: "need", phrase: source.popcorns[0]!.phrase },
        { id: p2Id, code: "01.2", kind: "idea", phrase: source.popcorns[1]!.phrase },
      ],
      {
        completer,
        logger: quietLogger,
        language: "en",
        userInstructions: "",
        reportId: 1,
      },
      prefilteredOff,
    );

    expect(requests[0]?.group).toBe("text_fast");
    expect(requests[0]?.thinkingBudget).toBe(0);
    expect(requests[0]?.timeoutMs).toBe(60_000);
    expect(String(requests[0]?.user)).toContain("01.1");
    expect(String(requests[0]?.user)).not.toContain("01.2");
    expect(res.usage).toEqual({ calls: 1, tokens: 80 });
    expect(res.answer?.keys).toEqual(["s1"]);
    expect(res.answer?.items).toEqual([
      { code: "01.2", v0: "off" },
      { code: "01.1", v0: "-2" },
    ]);
  });

  test("writeTheme and writeChapter sanitise em dashes, Dembrane case, and out-of-scope refs", async () => {
    const source = makeSourceForTinySpec();
    const spec = makeAlignedSpec(source);
    const p1Id = spec.popcorns[0]!.id;
    const c1Id = spec.conversations[0]!.id;
    const scope: Scope = { popcornIds: [p1Id], conversationIds: [c1Id], withSummaries: false };

    const { completer, requests } = fakeCompleter((req) => {
      if (req.system?.includes("for one theme")) {
        return JSON.stringify({
          title: "Night buses \u2014 Dembrane",
          lead: "See [[01.1|late bus]] and [[02.1|out of scope]] in [[t2|other theme]].",
          synthesis: "Residents asked for later buses \u2014 especially [[01.1|midnight service]].",
        });
      }
      return JSON.stringify({
        title: "Opening \u2014 Dembrane map",
        body: "Start with [[01.1|late bus]] and ignore [[99.9|unknown]].",
      });
    }, 100);

    const ctx = {
      completer,
      logger: quietLogger,
      language: "en",
      userInstructions: "",
      reportId: 1,
    };

    const themeRes = await writeTheme(spec, source, "t1", scope, ctx);
    expect(themeRes.answer?.title).toBe("Night buses, dembrane");
    expect(themeRes.answer?.lead).toBe(
      "See [[01.1|late bus]] and out of scope in [[t2|other theme]].",
    );
    expect(themeRes.answer?.synthesis).not.toContain("\u2014");
    expect(requests[0]?.timeoutMs).toBe(90_000);

    const chapterRes = await writeChapter(
      spec,
      source,
      spec.chapters[0]!,
      scope,
      new Map([["t1", "Night buses"]]),
      ctx,
    );
    expect(chapterRes.answer?.title).toBe("Opening, dembrane map");
    expect(chapterRes.answer?.body).toBe("Start with [[01.1|late bus]] and ignore unknown.");
    expect(requests[1]?.timeoutMs).toBe(90_000);
  });

  test("writeKind keeps refs to its own Popcorns only, never themes or conversations", async () => {
    const source = makeSourceForTinySpec();
    const spec = makeAlignedSpec(source);
    const scope: Scope = {
      popcornIds: [spec.popcorns[0]!.id],
      conversationIds: [],
      withSummaries: false,
    };
    const { completer, requests } = fakeCompleter(() =>
      JSON.stringify({
        lead: "Needs \u2014 from [[01.1|late bus]] and [[01|a conversation]].",
        synthesis: "Also [[02.1|out of scope]] and [[t1|a theme]] in Dembrane.",
      }),
    );
    const res = await writeKind(spec, source, "need", scope, {
      completer,
      logger: quietLogger,
      language: "en",
      userInstructions: "",
      reportId: 1,
    });
    expect(res.answer?.lead).toBe("Needs, from [[01.1|late bus]] and a conversation.");
    expect(res.answer?.synthesis).toBe("Also out of scope and a theme in dembrane.");
    expect(requests[0]?.timeoutMs).toBe(90_000);
    expect(requests[0]?.group).toBe("multi_modal_pro");
  });

  test("planStory uses multi_modal_pro and 120s timeout and returns null on malformed output", async () => {
    const source = makeSourceForTinySpec();
    const spec = makeAlignedSpec(source);
    const { completer, requests } = fakeCompleter(() => "not json at all", 40);

    const res = await planStory(
      spec,
      source,
      { bridges: [], spotlights: [] },
      {
        completer,
        logger: quietLogger,
        language: "en",
        userInstructions: "",
        reportId: 1,
      },
    );

    expect(requests[0]?.group).toBe("multi_modal_pro");
    expect(requests[0]?.timeoutMs).toBe(120_000);
    expect(res.answer).toBeNull();
    expect(res.usage).toEqual({ calls: 1, tokens: 40 });
  });
});

describe("plan answer format", () => {
  // Vertex refuses the plan schema (400) when the per-chapter lists carry item limits.
  test("limits the number of chapters but not the lists inside a chapter", () => {
    const chapters = (PLAN_JSON_SCHEMA as { properties: { chapters: Record<string, unknown> } })
      .properties.chapters;
    expect(chapters.maxItems).toBe(8);
    const fields = (chapters.items as { properties: Record<string, Record<string, unknown>> })
      .properties;
    for (const name of ["focus_codes", "spotlight_codes", "filter_kinds", "filter_theme_ids"]) {
      expect(fields[name]?.maxItems).toBeUndefined();
    }
  });

  test("logs a refused request as an error and a rate limit as a warning", async () => {
    const levels: string[] = [];
    const logger = {
      ...quietLogger,
      warn: () => levels.push("warn"),
      error: () => levels.push("error"),
    } as unknown as import("@dembrane/observability").Logger;
    const source = makeSourceForTinySpec();
    const spec = makeAlignedSpec(source);
    for (const statusCode of [400, 429]) {
      const completer: Completer = {
        async complete() {
          throw Object.assign(new Error("refused"), { statusCode });
        },
      } as unknown as Completer;
      const res = await planStory(
        spec,
        source,
        { bridges: [], spotlights: [] },
        {
          completer,
          logger,
          language: "en",
          userInstructions: "",
          reportId: 1,
        },
      );
      expect(res.answer).toBeNull();
    }
    expect(levels).toEqual(["error", "warn"]);
  });
});

describe("one claim per theme backed by verified sources", () => {
  function fixture() {
    const source = makeSourceForTinySpec();
    const spec = makeAlignedSpec(source);
    // All three belong to the same theme. 01.2 is not a position on the night bus.
    const popcornIds = spec.popcorns.map((p) => p.id);
    spec.popcorns[2]!.themeId = "t1";
    spec.themes[0]!.popcornIds = [...popcornIds];
    source.popcorns[2]!.phrase = "Keep the last bus at 11pm so daytime routes can run";
    const scope = {
      popcornIds,
      conversationIds: spec.conversations.map((c) => c.id),
      withSummaries: true,
    };
    const position = { support: ["01.1", "01.1"], oppose: ["02.1"] };
    const { completer, requests } = fakeCompleter(() =>
      JSON.stringify({
        position,
        title: "Night buses",
        lead: "Most participants agree. The night shift ends after the last bus.",
        synthesis: "The majority supports the change. [[02.1|Daytime routes]] could be cut.",
      }),
    );
    const ctx = {
      completer,
      logger: quietLogger,
      reportId: 1,
      language: "en",
      userInstructions: "",
    };
    return { spec, source, scope, position, requests, ctx };
  }
  test("ties the proposition to its exact source, keeps the counterexample and removes invented majorities", async () => {
    const { spec, source, scope, requests, ctx } = fixture();
    const read = async () => (await writeTheme(spec, source, "t1", scope, ctx)).answer;
    const answer = await read();
    expect(answer?.lead).toBe("The night shift ends after the last bus.");
    expect(answer?.synthesis).toBe("[[02.1|Daytime routes]] could be cut.");
    expect(answer?.position).toEqual({
      support: [scope.popcornIds[0]!],
      oppose: [scope.popcornIds[2]!],
      complete: true,
    });
    expect(requests[0]?.maxTokens).toBe(2048);
    expect(requests[0]?.system).toContain("even if it appears once");
    expect(requests[0]?.system).toContain("the clearest self-contained formulation");
    source.capped = true;
    expect((await read())?.position?.complete).toBe(false);
    source.capped = false;
    scope.popcornIds.splice(1, 1);
    expect((await read())?.position?.complete).toBe(false);
    expect(
      (await writeTheme(spec, source, "t1", scope, { ...ctx, storyFrom: "unchecked" })).answer
        ?.position,
    ).toBeUndefined();
  });

  test("rejects citations on both sides, the wrong kind, unchecked or outside the theme or prompt", async () => {
    const { spec, source, scope, position, ctx } = fixture();
    const read = async () => (await writeTheme(spec, source, "t1", scope, ctx)).answer?.position;
    position.oppose = ["01.1", "02.1"];
    expect(await read()).toBeUndefined();
    position.oppose = ["99.9"];
    expect(await read()).toBeUndefined();
    position.oppose = ["01.2"];
    expect(await read()).toBeUndefined(); // Only one conversation.
    position.oppose = ["02.1"];
    source.popcorns[2]!.kind = "question";
    expect(await read()).toBeUndefined();
    source.popcorns[2]!.kind = "objection";
    source.popcorns[2]!.verified = false;
    expect(await read()).toBeUndefined();
    source.popcorns[2]!.verified = true;
    const last = scope.popcornIds.pop()!;
    expect(await read()).toBeUndefined();
    scope.popcornIds.push(last);
    spec.themes[0]!.popcornIds.pop();
    expect(await read()).toBeUndefined();
  });

  test("limits long text, avoids duplicate summaries, and never sends an abridgement or host summary to a verified writer", () => {
    const { spec, source, scope } = fixture();
    const cid = scope.conversationIds[0]!;
    source.conversations[0]!.abridged = `Opening ${"evidence ".repeat(6000)}Closing`;
    source.conversations[0]!.provenance = "host";
    source.popcorns[0]!.verified = false;
    const input = { ...scope, abridgedIds: [cid] };
    const user = buildWriteThemeUserPrompt(spec, source, "t1", input, "en", "");
    expect(user.length).toBeLessThan(14000);
    expect(user).toContain("Opening evidence");
    expect(user).toContain(" … ");
    expect(user).toContain("Closing");
    expect(user).not.toContain(SECRET_SUMMARY);
    const verified = buildWriteThemeUserPrompt(spec, source, "t1", input, "en", "", "verified");
    expect(verified).not.toContain("Opening");
    expect(verified).not.toContain("ABRIDGED_TRANSCRIPTS");
    expect(verified).not.toContain(SECRET_SUMMARY);
    expect(verified).not.toContain(source.conversations[0]!.title);
    expect(verified).not.toContain(source.popcorns[0]!.phrase);
    expect(verified).toContain("Summary two");
  });

  test("blocks claims of an unsupported headcount across the eight locales without dropping the actual issue", () => {
    for (const claim of [
      "More than half agreed.",
      "Most of the participants support action.",
      "Most conversations agreed.",
      "All conversations support it.",
      "90% of participants agree.",
      "Support was 77%.",
      "3 participants opposed this.",
      "De meerderheid is voor.",
      "Die meisten Gruppen stimmen zu.",
      "La majorité est pour.",
      "La mayoría está de acuerdo.",
      "La maggioranza è favorevole.",
      "Většina souhlasí.",
      "Більшість підтримує.",
    ]) {
      expect(withoutHeadcounts(`${claim} The most difficult part costs 30% more.`)).toBe(
        "The most difficult part costs 30% more.",
      );
    }
  });
});
