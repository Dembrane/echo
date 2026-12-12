import { describe, expect, test } from "bun:test";
import { spanningTree } from "@dembrane/verify";
import {
  buildTreeGeometry,
  computeEchoes,
  computeSimilarConversations,
  cosineDistance,
  meanVector,
  primTree,
  round4,
  treeCenter,
} from "./geometry";

describe("geometry", () => {
  test("buildTreeGeometry produces a symmetric tree with rounded distances and deterministic centre", () => {
    const nodes = [
      { id: "node-aaaa-04", vector: [0, 1, 0] },
      { id: "node-aaaa-01", vector: [1, 0, 0] },
      { id: "node-aaaa-02", vector: [0.8, 0.6, 0] },
      { id: "node-aaaa-03", vector: [0.6, 0.8, 0] },
    ];
    const geo = buildTreeGeometry(nodes);
    expect(geo.sortedIds).toEqual(["node-aaaa-01", "node-aaaa-02", "node-aaaa-03", "node-aaaa-04"]);
    expect(geo.edges.length).toBe(3);

    // Every edge must be symmetric with identical 4-decimal distance.
    for (const [id, list] of geo.neighbors) {
      for (const edge of list) {
        const back = geo.neighbors.get(edge.id)?.find((n) => n.id === id);
        expect(back).toBeDefined();
        expect(back?.distance).toBe(edge.distance);
        expect(edge.distance).toBe(round4(edge.distance));
      }
    }

    // Path 01 - 02 - 03 - 04: 02 and 03 both have eccentricity 2 and degree 2; lower id 02 wins.
    expect(geo.rootId).toBe("node-aaaa-02");
  });

  test("treeCenter breaks eccentricity ties by degree then lower id", () => {
    const neighbors = new Map([
      [
        "b",
        [
          { id: "a", distance: 0.2 },
          { id: "c", distance: 0.2 },
          { id: "d", distance: 0.2 },
        ],
      ],
      ["a", [{ id: "b", distance: 0.2 }]],
      ["c", [{ id: "b", distance: 0.2 }]],
      ["d", [{ id: "b", distance: 0.2 }]],
    ]);
    expect(treeCenter(["a", "b", "c", "d"], neighbors)).toBe("b");
  });

  test("computeEchoes picks up to 4 nearest Popcorns strictly from other conversations", () => {
    const popcorns = [
      { id: "p1", conversationId: "c1", vector: [1, 0] },
      { id: "p2", conversationId: "c1", vector: [1, 0] }, // same conv, must be excluded for p1
      { id: "p3", conversationId: "c2", vector: [0.99, 0.14] },
      { id: "p4", conversationId: "c3", vector: [0.9, 0.44] },
      { id: "p5", conversationId: "c4", vector: [0.7, 0.71] },
      { id: "p6", conversationId: "c5", vector: [0.4, 0.92] },
      { id: "p7", conversationId: "c6", vector: [0, 1] },
    ];
    const echoes = computeEchoes(popcorns, 4);
    const p1Echoes = echoes.get("p1")!;
    expect(p1Echoes.map((e) => e.id)).toEqual(["p3", "p4", "p5", "p6"]);
    expect(p1Echoes.some((e) => e.id === "p2")).toBe(false);
    for (let i = 1; i < p1Echoes.length; i++) {
      expect(p1Echoes[i]!.distance).toBeGreaterThanOrEqual(p1Echoes[i - 1]!.distance);
    }
  });

  test("computeSimilarConversations picks up to 3 nearest other conversations", () => {
    const convs = [
      { id: "c1", vector: [1, 0] },
      { id: "c2", vector: [0.95, 0.31] },
      { id: "c3", vector: [0.7, 0.71] },
      { id: "c4", vector: [0.2, 0.98] },
      { id: "c5", vector: [0, 1] },
    ];
    const sim = computeSimilarConversations(convs, 3);
    expect(sim.get("c1")!.map((s) => s.id)).toEqual(["c2", "c3", "c4"]);
  });

  test("meanVector normalises the average and cosineDistance stays in [0, 1]", () => {
    const m = meanVector([
      [1, 0],
      [0, 1],
    ]);
    expect(m[0]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(m[1]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(cosineDistance([1, 0], [1, 0])).toBe(0);
    expect(cosineDistance([1, 0], [0, 1])).toBe(1);
    expect(cosineDistance([0, 0], [1, 0])).toBe(1);
  });

  test("primTree gives the portal map's tree and edge order, ties included", () => {
    let seed = 11;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const dense = Array.from({ length: 120 }, () => Array.from({ length: 6 }, () => rnd() - 0.5));
    // Repeated phrases (distance 0) and word vectors with nothing in common (distance 1) tie often.
    const tied = Array.from({ length: 80 }, (_, i) =>
      Array.from({ length: 10 }, (_, k) => (k === i % 10 || (i % 7 === 0 && k === 3) ? 1 : 0)),
    );
    for (const vectors of [dense, tied, [[1, 0]], [], [[], [1, 0], []]]) {
      expect(primTree(vectors)).toEqual(spanningTree(vectors));
    }
  });

  test("echoes and similar conversations keep the nearest few, ties by lower id", () => {
    const echoes = computeEchoes(
      [
        { id: "e", conversationId: "c2", vector: [1, 0] },
        { id: "d", conversationId: "c2", vector: [1, 0] },
        { id: "b", conversationId: "c3", vector: [0, 1] },
        { id: "a", conversationId: "c1", vector: [1, 0] },
      ],
      1,
    );
    expect(echoes.get("a")).toEqual([{ id: "d", distance: 0 }]);
    expect(echoes.get("b")).toEqual([{ id: "a", distance: 1 }]);
    expect(computeSimilarConversations([{ id: "x", vector: [1, 0] }], 3).get("x")).toEqual([]);
  });
});
