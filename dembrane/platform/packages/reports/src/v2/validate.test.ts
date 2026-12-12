import { describe, expect, test } from "bun:test";
import { REF_PATTERN, type ReportV2Spec } from "./contract";
import { frontDoorSpec } from "./fixtures/front-door";
import frontDoorRecording from "./fixtures/front-door-explore.json";
import { largeSpec } from "./fixtures/large";
import { buildLargeExploreRecording } from "./fixtures/large-source";
import { tinySpec } from "./fixtures/tiny";
import { validateSpec } from "./validate";

describe("validateSpec", () => {
  test("tiny, front-door, and large specs validate cleanly", () => {
    for (const spec of [tinySpec, frontDoorSpec, largeSpec]) {
      const res = validateSpec(spec);
      expect(res.errors).toEqual([]);
      expect(res.ok).toBe(true);
    }
  });

  test("catches duplicate codes", () => {
    const broken: ReportV2Spec = structuredClone(tinySpec);
    broken.popcorns[1]!.code = broken.popcorns[0]!.code;
    const res = validateSpec(broken);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("duplicate code"))).toBe(true);
  });

  test("catches disconnected spanning tree and asymmetric edge", () => {
    const broken: ReportV2Spec = structuredClone(tinySpec);
    broken.popcorns[0]!.mstNeighbors = [];
    const res = validateSpec(broken);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("disconnected"))).toBe(true);
    expect(res.errors.some((e) => e.includes("not symmetric"))).toBe(true);
  });

  test("catches AI block without source ids", () => {
    const broken: ReportV2Spec = structuredClone(tinySpec);
    const aiChapter = broken.chapters.find((c) => c.author === "ai")!;
    aiChapter.sourcePopcornIds = [];
    aiChapter.sourceConversationIds = [];
    const res = validateSpec(broken);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('author "ai" requires at least one source id'))).toBe(
      true,
    );
  });

  test("catches invalid highlightEdge not in mstNeighbors, echoes, or similar", () => {
    const broken: ReportV2Spec = structuredClone(tinySpec);
    const pA = broken.popcorns[0]!;
    // Pick a popcorn that is neither an mstNeighbor nor an echo of pA.
    const nonNeighbor = broken.popcorns.find(
      (p) =>
        p.id !== pA.id &&
        !pA.mstNeighbors.some((n) => n.id === p.id) &&
        !pA.echoes.some((e) => e.id === p.id) &&
        !p.echoes.some((e) => e.id === pA.id),
    )!;
    broken.chapters[0]!.stage.highlightEdges = [{ a: pA.id, b: nonNeighbor.id, label: null }];
    const res = validateSpec(broken);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("highlightEdge"))).toBe(true);
  });

  test("catches unresolved [[ref|Label]] in prose", () => {
    const broken: ReportV2Spec = structuredClone(tinySpec);
    broken.chapters[0]!.body = "Ref to [[99.9|missing]] node.";
    const res = validateSpec(broken);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("unresolved ref"))).toBe(true);
  });

  test("kind summary refs must be Popcorns the writer was shown, kinds unique and in order", () => {
    const broken: ReportV2Spec = structuredClone(frontDoorSpec);
    const need = broken.kindSummaries.find((k) => k.kind === "need")!;
    const otherCode = broken.popcorns.find((p) => !need.sourcePopcornIds.includes(p.id))!.code;
    need.synthesis = `Cites [[${otherCode}|another kind]] and [[t1|a theme]].`;
    broken.kindSummaries.push({ ...need });
    const errors = validateSpec(broken).errors;
    expect(errors.filter((e) => e.includes("is not one of its source Popcorns"))).toHaveLength(4);
    expect(errors.some((e) => e.includes("need is repeated or out of order"))).toBe(true);
  });

  test("every ref in the fixture kind summaries points at a Popcorn of that kind", () => {
    for (const spec of [tinySpec, frontDoorSpec, largeSpec]) {
      const written = spec.kindSummaries.filter((k) => k.synthesis !== null);
      expect(written.length).toBeGreaterThan(0);
      const codeById = new Map(spec.popcorns.map((p) => [p.id, p.code]));
      for (const k of written) {
        const own = new Set(k.sourcePopcornIds.map((id) => codeById.get(id)));
        const refs = [...`${k.lead} ${k.synthesis}`.matchAll(REF_PATTERN)].map((m) => m[1]);
        expect(refs.length).toBeGreaterThan(0);
        for (const ref of refs) expect(own.has(ref)).toBe(true);
      }
    }
    // The sanitiser drops a bad ref silently, so the recorded text must survive unchanged.
    for (const k of frontDoorSpec.kindSummaries) {
      const recorded = frontDoorRecording.prose.kinds[k.kind];
      expect(k.lead).toBe(recorded?.lead ?? null);
      expect(k.synthesis).toBe(recorded?.synthesis ?? null);
    }
    const large = buildLargeExploreRecording().prose.kinds;
    for (const k of largeSpec.kindSummaries)
      expect(k.synthesis).toBe(large[k.kind]?.synthesis ?? null);
  });

  test("catches invalid entityMode on view and missing measure keys", () => {
    const broken: ReportV2Spec = structuredClone(tinySpec);
    broken.chapters[0]!.viewId = "kinds";
    broken.chapters[0]!.stage.entityMode = "conversations";
    const m = broken.measures[0]!;
    if (m.type === "scale") {
      delete m.scores[broken.popcorns[0]!.id];
    }
    const res = validateSpec(broken);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("entityMode conversations is not supported"))).toBe(
      true,
    );
    expect(res.errors.some((e) => e.includes("missing node"))).toBe(true);
  });

  test("catches invalid 2D grid dimension combination", () => {
    const broken: ReportV2Spec = structuredClone(tinySpec);
    broken.views.push({
      id: "bad_grid",
      type: "grid",
      title: "Bad grid",
      origin: "explored",
      entityModes: ["popcorns"],
      x: { kind: "score", measureId: "m1" },
      y: { kind: "group", by: "theme" },
    });
    const res = validateSpec(broken);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("invalid grid combination"))).toBe(true);
  });
});
