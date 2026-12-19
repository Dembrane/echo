import { describe, expect, test } from "bun:test";
import {
  MAP_NODE_MAX,
  type MapEntry,
  mapEntries,
  memoTree,
  type PopcornRow,
  spanningTree,
  type TreeEdge,
  toMapView,
} from "../src/receipt/map";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const MINE = "22222222-2222-4222-8222-222222222222";
const THEIRS = "33333333-3333-4333-8333-333333333333";

/** Whether `edges` join all `n` nodes into one tree. */
function connected(n: number, edges: readonly TreeEdge[]): boolean {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : find(parent[i] as number));
  for (const e of edges) parent[find(e.a)] = find(e.b);
  return new Set(parent.map((_, i) => find(i))).size === 1;
}

describe("spanningTree", () => {
  test("0, 1 and 2 nodes", () => {
    expect(spanningTree([])).toEqual([]);
    expect(spanningTree([[1, 0]])).toEqual([]);
    expect(
      spanningTree([
        [1, 0],
        [0, 1],
      ]),
    ).toEqual([{ a: 0, b: 1, distance: 1 }]);
  });

  test("four vectors give the three nearest joins", () => {
    // 0 and 1 nearly equal, 2 and 3 nearly equal, the pairs far apart.
    const edges = spanningTree([
      [1, 0, 0],
      [0.99, 0.1, 0],
      [0, 0, 1],
      [0, 0.1, 0.99],
    ]);
    expect(edges.map((e) => [e.a, e.b])).toEqual([
      [0, 1],
      [2, 3],
      [1, 3],
    ]);
    for (const e of edges) expect(e.distance).toBeGreaterThanOrEqual(0);
  });

  test("equal distances keep pair order", () => {
    const v = [1, 0];
    expect(spanningTree([v, v, v]).map((e) => [e.a, e.b])).toEqual([
      [0, 1],
      [0, 2],
    ]);
  });

  test("a node without a vector still gives n - 1 edges and one tree", () => {
    for (const vectors of [
      [[1, 0], null, [0, 1], [1, 1]],
      [null, [1, 0], [0, 1]],
      [null, null, [1, 0], null, [0, 1]],
    ]) {
      const edges = spanningTree(vectors);
      expect(edges).toHaveLength(vectors.length - 1);
      expect(connected(vectors.length, edges)).toBe(true);
      for (const e of edges) if (!vectors[e.a] || !vectors[e.b]) expect(e.distance).toBe(1);
    }
  });

  test("no vectors at all give a chain", () => {
    expect(spanningTree([null, null, null, null]).map((e) => [e.a, e.b])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
  });
});

const row = (conversation: string, n: number, extra: Partial<PopcornRow> = {}): PopcornRow => ({
  conversation_id: conversation,
  date: "2026-12-01",
  popcorn_id: `p${n}`,
  phrase: `Phrase ${conversation.slice(0, 2)} ${n}`,
  kind: "need",
  quote: `Quote ${n}`,
  importance_rank: n,
  ...extra,
});

function view(rows: PopcornRow[], conversationId = MINE) {
  const { entries, capped } = mapEntries(rows, PROJECT);
  const edges = spanningTree(entries.map(() => null));
  return toMapView(entries, { conversationId, capped, scope: "project", edges });
}

describe("toMapView", () => {
  const rows = [row(MINE, 1), row(MINE, 2), row(THEIRS, 1), row(THEIRS, 2)];

  test("ids are 12 characters, unique, and the nodes sorted by them", () => {
    const v = view(rows);
    const ids = v.nodes.map((n) => n.id);
    for (const id of ids) expect(id).toHaveLength(12);
    expect(new Set(ids).size).toBe(4);
    expect(ids).toEqual([...ids].sort());
    expect(v.edges).toHaveLength(3);
  });

  test("the answer holds no conversation id and no popcorn id", () => {
    const json = JSON.stringify(view(rows));
    expect(json).not.toContain(MINE);
    expect(json).not.toContain(THEIRS);
    expect(json).not.toContain('"p1"');
    expect(json).not.toContain("popcorn_id");
    expect(json).not.toContain("importance_rank");
  });

  test("quotes stay on the caller's nodes only; dates are days", () => {
    const v = view(rows);
    for (const n of v.nodes) {
      expect(n.quote === null).toBe(!n.mine);
      expect(n.date).toHaveLength(10);
    }
    expect(v.nodes.filter((n) => n.mine)).toHaveLength(2);
  });

  test("focus is the caller's lowest rank, then the lowest popcorn number", () => {
    const v = view([row(MINE, 3, { importance_rank: 2 }), row(MINE, 7, { importance_rank: 1 })]);
    const { entries } = mapEntries([row(MINE, 7)], PROJECT);
    expect(v.focus).toBe((entries[0] as MapEntry).id);
    const tie = view([row(MINE, 9, { importance_rank: 1 }), row(MINE, 4, { importance_rank: 1 })]);
    expect(tie.focus).toBe((mapEntries([row(MINE, 4)], PROJECT).entries[0] as MapEntry).id);
    expect(view([row(THEIRS, 1)]).focus).toBeNull();
  });

  test("rows of an unknown kind or with no phrase are skipped", () => {
    const v = view([
      row(MINE, 1, { kind: "nonsense" }),
      row(MINE, 2, { phrase: "  " }),
      row(MINE, 3),
    ]);
    expect(v.nodes).toHaveLength(1);
  });

  test("the cap keeps every node of the caller", () => {
    const many = [
      ...Array.from({ length: 5 }, (_, i) => row(MINE, i + 1)),
      ...Array.from({ length: MAP_NODE_MAX }, (_, i) => row(THEIRS, i + 1)),
    ];
    const v = view(many);
    expect(v.capped).toBe(true);
    expect(v.nodes).toHaveLength(MAP_NODE_MAX);
    expect(v.nodes.filter((n) => n.mine)).toHaveLength(5);
    expect(view(rows).capped).toBe(false);
  });
});

describe("memoTree", () => {
  test("the local search table has the same pair order as Kruskal, including non-tree links", () => {
    const { entries } = mapEntries(
      [row(MINE, 1), row(MINE, 2), row(THEIRS, 1), row(THEIRS, 2)],
      PROJECT,
    );
    const vectors = [
      [1, 0, 0],
      [1, 1, 1],
      [0, 1, 0],
      [0.3, 0.2, 1],
    ];
    const { edges, pairs } = memoTree("round-trip", entries, vectors);
    expect(edges).toEqual(spanningTree(vectors));
    // The portal's receiptMapIndex test filters the second point out of this same map.
    expect(pairs).toBe("AQb0HAACCEIBBAhCAAYocAIG3H4ABECc");
    expect(memoTree("round-trip", entries, [null, null, null, null]).pairs).toBeUndefined();
  });

  test("ordered pairs include the highest permitted positions and maximum distance", () => {
    const { entries } = mapEntries(
      Array.from({ length: MAP_NODE_MAX }, (_, i) => row(MINE, i + 1)),
      PROJECT,
    );
    const { pairs } = memoTree(
      "cap",
      entries,
      entries.map((_, i) => (i % 2 ? [0, 1] : [1, 0])),
    );
    const bytes = Buffer.from(pairs ?? "", "base64");
    expect(bytes.length).toBe((4 * MAP_NODE_MAX * (MAP_NODE_MAX - 1)) / 2);
    const last = bytes.readUInt32LE(bytes.length - 4);
    expect([last & 511, (last >>> 9) & 511, last >>> 18]).toEqual([
      MAP_NODE_MAX - 2,
      MAP_NODE_MAX - 1,
      10_000,
    ]);
  });

  test("holds the tree for the same nodes; a re-worded phrase recomputes", () => {
    const { entries } = mapEntries([row(MINE, 1), row(MINE, 2), row(THEIRS, 1)], PROJECT);
    const near = entries.map((_, i) => (i === 2 ? [0, 1] : [1, 0]));
    const first = memoTree("memo-project", entries, near);
    expect(
      memoTree(
        "memo-project",
        entries,
        near.map((v) => [...v]),
      ),
    ).toBe(first);
    const reworded = entries.map((e, i) =>
      i === 0 ? { ...e, row: { ...e.row, phrase: "Reworded" } } : e,
    );
    expect(memoTree("memo-project", reworded, near)).not.toBe(first);
    expect(memoTree("memo-project", entries, [null, null, null])).not.toBe(first);
  });
});
