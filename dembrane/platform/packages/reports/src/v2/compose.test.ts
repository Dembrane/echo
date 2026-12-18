import { describe, expect, test } from "bun:test";
import { buildSkeleton } from "./build";
import {
  chapterScope,
  composeStory,
  kindScope,
  planChapters,
  sanitiseProse,
  themeScope,
} from "./compose";
import {
  FRONT_DOOR_REFERENCE_DATE,
  liveSnapshotFromSource,
  loadFrontDoorSource,
} from "./fixture-cli";
import { frontDoorSpec } from "./fixtures/front-door";
import { LARGE_REFERENCE_DATE, loadLargeSource } from "./fixtures/large-source";
import { checkSignals } from "./signal";
import type { Candidate } from "./types";
import { validateSpec } from "./validate";
import { applyViews, deterministicCandidates } from "./views";

describe("compose", () => {
  test("sanitiseProse replaces em/en dashes, lowercases dembrane, strips out-of-scope refs, and clamps", () => {
    const scope = {
      popcornIds: [frontDoorSpec.popcorns[0]!.id],
      conversationIds: [frontDoorSpec.conversations[0]!.id],
      withSummaries: false,
    };
    const inCode = frontDoorSpec.popcorns[0]!.code;
    const outCode = frontDoorSpec.popcorns[10]!.code;

    const raw = `Dembrane \u2014 keeping [[${inCode}|in-scope]], [[t1|theme ref]], and dropping [[${outCode}|out-of-scope]].`;
    const cleaned = sanitiseProse(raw, frontDoorSpec, undefined, scope);
    expect(cleaned).toBe(
      `dembrane, keeping [[${inCode}|in-scope]], [[t1|theme ref]], and dropping out-of-scope.`,
    );

    const cut = sanitiseProse("one two three four five six", new Set(), 12);
    expect(cut.length).toBeLessThanOrEqual(12);
    expect(cut).toBe("one two");
  });

  test("planChapters without an answer builds chapters for every explored view and bridge, before finale", () => {
    const source = loadLargeSource();
    const skeleton = buildSkeleton(source, null, LARGE_REFERENCE_DATE);
    const det = deterministicCandidates(skeleton, source);
    const checked = checkSignals(skeleton, source, det, new Map());
    const withViews = applyViews(skeleton, checked);
    const bridges = det.filter(
      (c): c is Extract<Candidate, { type: "bridge" }> => c.type === "bridge",
    );

    const chapters = planChapters(withViews, source, null, { bridges, spotlights: [] });
    expect(chapters[chapters.length - 1]!.template).toBe("finale");
    expect(chapters.some((c) => c.template === "matrix")).toBe(true);
    expect(chapters.some((c) => c.template === "timeline")).toBe(true);
    expect(chapters.some((c) => c.template === "bridge")).toBe(true);
    expect(chapters.some((c) => c.template === "spotlight")).toBe(false);
    expect(chapters.every((c) => c.author === "template")).toBe(true);
  });

  test("themeScope and chapterScope obey caps, round-robin order, and never return empty", () => {
    const source = loadFrontDoorSource();
    const tScope = themeScope(frontDoorSpec, source, "t1");
    expect(tScope.popcornIds.length).toBeGreaterThan(0);
    expect(tScope.popcornIds.length).toBeLessThanOrEqual(60);
    expect(tScope.withSummaries).toBe(false);

    for (const ch of frontDoorSpec.chapters) {
      const cScope = chapterScope(frontDoorSpec, source, ch);
      expect(cScope.popcornIds.length).toBeGreaterThan(0);
      expect(cScope.popcornIds.length).toBeLessThanOrEqual(40);
    }
  });

  test("composeStory writes AI blocks with exact source ids and strips out-of-scope refs", () => {
    const source = loadFrontDoorSource();
    const skeleton = buildSkeleton(source, null, FRONT_DOOR_REFERENCE_DATE);
    const tScope = themeScope(skeleton, source, "t1");
    const cScope = chapterScope(skeleton, source, skeleton.chapters[0]!);
    const kind = skeleton.kindSummaries[0]!.kind;
    const kScope = kindScope(skeleton, source, kind);
    const codeOf = (id: string) => skeleton.popcorns.find((p) => p.id === id)!.code;
    const ownCode = codeOf(kScope.popcornIds[0]!);
    const otherCode = skeleton.popcorns.find((p) => !kScope.popcornIds.includes(p.id))!.code;

    const updated = composeStory(skeleton, skeleton.chapters, {
      themes: new Map([
        [
          "t1",
          {
            title: "Dembrane \u2014 spoken formats",
            lead: "Lead sentence.",
            synthesis: "Synthesis with [[99.9|unknown ref]] stripped.",
            scope: tScope,
          },
        ],
      ]),
      chapters: new Map([
        [
          "intro",
          {
            title: "Intro title",
            body: "Body with [[t1|theme one]].",
            scope: cScope,
          },
        ],
      ]),
      kinds: new Map([
        [
          kind,
          {
            lead: "Lead \u2014 sentence.",
            synthesis: `Keeps [[${ownCode}|own]], drops [[${otherCode}|other]] and [[t1|theme]].`,
            scope: kScope,
          },
        ],
      ]),
    });

    const t1 = updated.themes.find((t) => t.id === "t1")!;
    expect(t1.author).toBe("ai");
    expect(t1.title).toBe("dembrane, spoken formats");
    expect(t1.synthesis).toBe("Synthesis with unknown ref stripped.");
    expect(t1.sourcePopcornIds).toEqual(tScope.popcornIds);
    expect(t1.sourceConversationIds).toEqual(tScope.conversationIds);

    const intro = updated.chapters.find((c) => c.id === "intro")!;
    expect(intro.author).toBe("ai");
    expect(intro.body).toBe("Body with [[t1|theme one]].");
    expect(intro.sourcePopcornIds).toEqual(cScope.popcornIds);

    const k = updated.kindSummaries.find((s) => s.kind === kind)!;
    expect(k.lead).toBe("Lead, sentence.");
    expect(k.synthesis).toBe(`Keeps [[${ownCode}|own]], drops other and theme.`);
    expect(k.sourcePopcornIds).toEqual(kScope.popcornIds);
    const other = updated.kindSummaries.find((s) => s.kind !== kind)!;
    expect(other.lead).toBeNull();
    expect(validateSpec(updated).ok).toBe(true);
  });

  test("kindScope takes only that kind's Popcorns and no conversations", () => {
    const source = loadFrontDoorSource();
    const skeleton = buildSkeleton(source, null, FRONT_DOOR_REFERENCE_DATE);
    const live = liveSnapshotFromSource(source);
    expect(skeleton.kindSummaries.length).toBeGreaterThan(0);
    for (const { kind } of skeleton.kindSummaries) {
      const scope = kindScope(skeleton, source, kind);
      expect(scope.popcornIds.length).toBeGreaterThan(0);
      expect(scope.conversationIds).toEqual([]);
      for (const id of scope.popcornIds) expect(live.popcorns.get(id)?.kind).toBe(kind);
    }
  });
});

test("a crowded theme samples the full period and keeps a lone objection without growing the budget", () => {
  const base = loadLargeSource();
  const conversations = Array.from({ length: 105 }, (_, i) => ({
    ...base.conversations[0]!,
    conversationId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    title: `Group ${i}`,
  }));
  const popcorns = conversations.map((c, i) => ({
    ...base.popcorns[0]!,
    popcornId: `op-${i}`,
    conversationId: c.conversationId,
    kind: i === 1 ? ("objection" as const) : ("idea" as const),
    verified: true,
  }));
  const source = { ...base, conversations, popcorns };
  const spec = buildSkeleton(source, null, LARGE_REFERENCE_DATE);
  spec.themes = [
    { ...frontDoorSpec.themes[0]!, id: "t1", popcornIds: spec.popcorns.map((p) => p.id) },
  ];
  const scope = themeScope(spec, source, "t1");
  expect(scope.popcornIds.length).toBe(60);
  expect(new Set(scope.conversationIds).size).toBe(60);
  expect(scope.popcornIds).toContain(spec.popcorns[0]!.id);
  expect(scope.popcornIds).toContain(spec.popcorns[1]!.id);
  expect(scope.popcornIds).toContain(spec.popcorns.at(-1)!.id);
  expect(scope).toEqual(themeScope(spec, source, "t1"));
});
