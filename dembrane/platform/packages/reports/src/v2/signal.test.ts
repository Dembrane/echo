import { describe, expect, test } from "bun:test";
import type { TrianglePosition } from "./contract";
import {
  FRONT_DOOR_REFERENCE_DATE,
  loadFrontDoorRecording,
  loadFrontDoorSource,
  skeletonFromRecording,
} from "./fixture-cli";
import {
  aggregateLabels,
  anchorTexts,
  checkSignals,
  PREFILTER_OFF_QUANTILE,
  prefilterOff,
} from "./signal";
import type { Candidate, MeasuredCandidate, MeasureValues, SourceSnapshot } from "./types";

function makeBase() {
  const source = loadFrontDoorSource();
  const spec = skeletonFromRecording(source, loadFrontDoorRecording(), FRONT_DOOR_REFERENCE_DATE);
  return { source, spec };
}

describe("signal", () => {
  test("anchorTexts deduplicates pole and bucket texts, and prefilterOff flags lowest quantile", () => {
    const cands: MeasuredCandidate[] = [
      { type: "scale", key: "s1", title: "S1", left: "Fast", right: "Slow", horizon: "Off" },
      {
        type: "triangle",
        key: "tr1",
        title: "T1",
        poles: ["Fast", "Cheap", "Good"],
        horizon: "Off",
      },
      {
        type: "categories",
        key: "c1",
        title: "C1",
        buckets: [
          { label: "One", description: "First bucket" },
          { label: "Two", description: "Second bucket" },
          { label: "Three", description: "Third bucket" },
        ],
      },
    ];
    const texts = anchorTexts(cands);
    expect(texts).toEqual([
      "Fast",
      "Slow",
      "Cheap",
      "Good",
      "One: First bucket",
      "Two: Second bucket",
      "Three: Third bucket",
    ]);

    const popcorns = new Map<string, readonly number[]>([
      ["p1", [1, 0]],
      ["p2", [0.9, 0.1]],
      ["p3", [0.8, 0.2]],
      ["p4", [0.7, 0.3]],
      ["p5", [0, 1]], // least similar to [1,0]
    ]);
    const anchors = new Map<string, readonly number[]>([
      ["Fast", [1, 0]],
      ["Slow", [0.95, 0.05]],
    ]);
    const off = prefilterOff([cands[0]!], { popcorns, anchors });
    expect(PREFILTER_OFF_QUANTILE).toBe(0.2);
    expect(off.get("s1")?.has("p5")).toBe(true);
    expect(off.get("s1")?.size).toBe(1);
  });

  test("scale: passing and failing cases", () => {
    const { spec, source } = makeBase();
    const cand: Candidate = {
      type: "scale",
      key: "s1",
      title: "S1",
      left: "L",
      right: "R",
      horizon: "H",
    };

    // Passing: all 42 labelled, 36 on axis across all 5 values, both sides >= 10%.
    const pattern = ["-2", "-1", "0", "1", "2", "off"];
    const goodAnswers = [
      {
        keys: ["s1"],
        items: spec.popcorns.map((p, i) => ({ code: p.code, v0: pattern[i % pattern.length]! })),
      },
    ];
    const goodVals = aggregateLabels(spec, [cand], goodAnswers);
    const good = checkSignals(spec, source, [cand], goodVals)[0]!;
    expect(good.signal.holds).toBe(true);
    expect(good.signal.metric).toBe("coverage");

    // Failing 1: only 2 distinct values (-2 and 2).
    const twoVals = aggregateLabels(
      spec,
      [cand],
      [
        {
          keys: ["s1"],
          items: spec.popcorns.map((p, i) => ({ code: p.code, v0: i % 2 === 0 ? "-2" : "2" })),
        },
      ],
    );
    expect(checkSignals(spec, source, [cand], twoVals)[0]!.signal.holds).toBe(false);

    // Failing 2: fewer than 80% labelled (missing batch).
    const missingBatch = aggregateLabels(
      spec,
      [cand],
      [
        {
          keys: ["s1"],
          items: spec.popcorns.slice(0, 20).map((p, i) => ({ code: p.code, v0: pattern[i % 5]! })),
        },
      ],
    );
    expect(checkSignals(spec, source, [cand], missingBatch)[0]!.signal.holds).toBe(false);
  });

  test("scale_2d: passing and failing cases (high correlation fails)", () => {
    const { spec, source } = makeBase();
    const s1: Candidate = {
      type: "scale",
      key: "s1",
      title: "S1",
      left: "L1",
      right: "R1",
      horizon: "H",
    };
    const s2: Candidate = {
      type: "scale",
      key: "s2",
      title: "S2",
      left: "L2",
      right: "R2",
      horizon: "H",
    };
    const s12: Candidate = { type: "scale_2d", key: "s12", title: "2D", x: "s1", y: "s2" };

    // Passing: independent scores across all 4 quadrants.
    const xPat = ["-2", "-1", "1", "2", "0"];
    const yPat = ["-2", "2", "-1", "1", "0"];
    const goodVals = aggregateLabels(
      spec,
      [s1, s2],
      [
        {
          keys: ["s1", "s2"],
          items: spec.popcorns.map((p, i) => ({
            code: p.code,
            v0: xPat[i % 5]!,
            v1: yPat[Math.floor(i / 2) % 5]!,
          })),
        },
      ],
    );
    const resGood = checkSignals(spec, source, [s1, s2, s12], goodVals);
    expect(resGood.find((r) => r.candidate.key === "s12")!.signal.holds).toBe(true);

    // Failing: identical scores -> |r| = 1 >= 0.85.
    const corrVals = aggregateLabels(
      spec,
      [s1, s2],
      [
        {
          keys: ["s1", "s2"],
          items: spec.popcorns.map((p, i) => ({
            code: p.code,
            v0: xPat[i % 5]!,
            v1: xPat[i % 5]!,
          })),
        },
      ],
    );
    const resFail = checkSignals(spec, source, [s1, s2, s12], corrVals);
    expect(resFail.find((r) => r.candidate.key === "s12")!.signal.holds).toBe(false);
  });

  test("triangle: passing and failing cases", () => {
    const { spec, source } = makeBase();
    const tr: Candidate = {
      type: "triangle",
      key: "tr1",
      title: "Tri",
      poles: ["A", "B", "C"],
      horizon: "H",
    };

    const balanced: TrianglePosition[] = ["a", "b", "c", "ab", "ac", "bc", "abc"];
    const goodVals = aggregateLabels(
      spec,
      [tr],
      [
        {
          keys: ["tr1"],
          items: spec.popcorns.map((p, i) => ({
            code: p.code,
            v0: balanced[i % balanced.length]!,
          })),
        },
      ],
    );
    expect(checkSignals(spec, source, [tr], goodVals)[0]!.signal.holds).toBe(true);

    // Failing: > 60% in a single position ("a").
    const skewedVals = aggregateLabels(
      spec,
      [tr],
      [
        {
          keys: ["tr1"],
          items: spec.popcorns.map((p, i) => ({
            code: p.code,
            v0: i < 30 ? "a" : i < 36 ? "b" : "c",
          })),
        },
      ],
    );
    expect(checkSignals(spec, source, [tr], skewedVals)[0]!.signal.holds).toBe(false);
  });

  test("categories: passing and failing cases (emptying small buckets and fallback)", () => {
    const { spec, source } = makeBase();
    const cat: Candidate = {
      type: "categories",
      key: "c1",
      title: "Cat",
      buckets: [
        { label: "B1", description: "One" },
        { label: "B2", description: "Two" },
        { label: "B3", description: "Three" },
        { label: "B4", description: "Four" },
      ],
    };

    // Passing: balanced across b1..b4.
    const goodVals = aggregateLabels(
      spec,
      [cat],
      [
        {
          keys: ["c1"],
          items: spec.popcorns.map((p, i) => ({ code: p.code, v0: `b${(i % 4) + 1}` })),
        },
      ],
    );
    const resGood = checkSignals(spec, source, [cat], goodVals)[0]!;
    expect(resGood.signal.holds).toBe(true);
    expect(resGood.signal.metric).toBe("largest");

    // Failing: > 60% in b1.
    const skewedVals = aggregateLabels(
      spec,
      [cat],
      [
        {
          keys: ["c1"],
          items: spec.popcorns.map((p, i) => ({
            code: p.code,
            v0: i < 30 ? "b1" : i < 36 ? "b2" : "b3",
          })),
        },
      ],
    );
    expect(checkSignals(spec, source, [cat], skewedVals)[0]!.signal.holds).toBe(false);

    // Failing: b3 and b4 each have < 3 Popcorns -> emptied -> only 2 buckets remain (< 3).
    const tinyBuckets = aggregateLabels(
      spec,
      [cat],
      [
        {
          keys: ["c1"],
          items: spec.popcorns.map((p, i) => ({
            code: p.code,
            v0: i < 20 ? "b1" : i < 39 ? "b2" : i < 41 ? "b3" : "b4",
          })),
        },
      ],
    );
    expect(checkSignals(spec, source, [cat], tinyBuckets)[0]!.signal.holds).toBe(false);
  });

  test("matrix: passing and failing cases", () => {
    const { spec, source } = makeBase();
    const mx: Candidate = {
      type: "matrix",
      key: "mx1",
      title: "Theme by kind",
      x: "theme",
      y: "kind",
    };

    // Passing on Front Door (support 4, lift ~1.53).
    const resGood = checkSignals(spec, source, [mx], new Map())[0]!;
    expect(resGood.signal.holds).toBe(true);
    expect(resGood.signal.metric).toBe("lift");
    expect(resGood.signal.value).toBeGreaterThanOrEqual(1.5);

    // Failing: n < 20 Popcorns.
    const tinySpec = { ...spec, popcorns: spec.popcorns.slice(0, 10) };
    const resFail = checkSignals(tinySpec, source, [mx], new Map())[0]!;
    expect(resFail.signal.holds).toBe(false);
  });

  test("timeline: passing and failing cases", () => {
    const { spec, source } = makeBase();
    const tl: Candidate = { type: "timeline", key: "tl1", title: "Over time", byTheme: false };

    // Passing on Front Door (12 day bins, each with >= 3 Popcorns).
    const resGood = checkSignals(spec, source, [tl], new Map())[0]!;
    expect(resGood.signal.holds).toBe(true);
    expect(resGood.signal.metric).toBe("bins");
    expect(resGood.signal.value).toBe(12);

    // Failing: all conversations collapsed onto 2 days (< 3 qualifying bins).
    const twoDaySource: SourceSnapshot = {
      ...source,
      conversations: source.conversations.map((c, idx) => ({
        ...c,
        recordedAt: idx % 2 === 0 ? "2026-11-20T10:00:00.000Z" : "2026-11-21T10:00:00.000Z",
      })),
    };
    const resFail = checkSignals(spec, twoDaySource, [tl], new Map())[0]!;
    expect(resFail.signal.holds).toBe(false);
  });

  test("bridge always holds", () => {
    const { spec, source } = makeBase();
    const br: Candidate = {
      type: "bridge",
      key: "br1",
      a: spec.popcorns[0]!.id,
      b: spec.popcorns[1]!.id,
    };
    const res = checkSignals(spec, source, [br], new Map<string, MeasureValues>())[0]!;
    expect(res.signal.holds).toBe(true);
    expect(res.signal.metric).toBe("coverage");
    expect(res.signal.value).toBe(1);
  });
});
