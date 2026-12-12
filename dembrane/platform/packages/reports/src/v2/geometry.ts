/**
 * Trees, centres, echoes and conversation positions (architecture 5.3).
 *
 * Every tree is built over nodes sorted by id so ties break the same way as the portal map.
 * Memory grows with the number of nodes, never with the number of pairs: a report holds up to
 * 3,000 Popcorns, and a list of every pair would be 4.5 million entries.
 */
import type { TreeEdge } from "@dembrane/verify";
import type { Neighbor } from "./contract";
import { normaliseVector } from "./lexical";

export const round4 = (n: number): number => {
  const rounded = Math.round(n * 10_000) / 10_000;
  return rounded === 0 ? 0 : rounded;
};

/** Cosine distance in [0, 1], matching packages/verify/src/receipt/map.ts. */
export function cosineDistance(x: readonly number[], y: readonly number[]): number {
  let dot = 0;
  let nx = 0;
  let ny = 0;
  const len = Math.min(x.length, y.length);
  for (let k = 0; k < len; k++) {
    const p = x[k] ?? 0;
    const q = y[k] ?? 0;
    dot += p * q;
    nx += p * p;
    ny += q * q;
  }
  const d = 1 - dot / (Math.sqrt(nx) * Math.sqrt(ny));
  return Number.isFinite(d) ? Math.min(1, Math.max(0, d)) : 1;
}

/** Normalised mean of one or more vectors. */
export function meanVector(vectors: readonly (readonly number[])[]): number[] {
  const first = vectors[0];
  if (!first || first.length === 0) return [];
  const dim = first.length;
  const sum = new Array<number>(dim).fill(0);
  for (const v of vectors) {
    const norm = normaliseVector(v);
    for (let i = 0; i < dim; i++) {
      sum[i] = (sum[i] ?? 0) + (norm[i] ?? 0);
    }
  }
  return normaliseVector(sum);
}

export interface NodeVector {
  readonly id: string;
  readonly vector: readonly number[];
}

export interface TreeGeometry {
  /** Node ids sorted ascending, matching the indices used in `edges`. */
  readonly sortedIds: readonly string[];
  /** Spanning tree edges over `sortedIds`. */
  readonly edges: readonly TreeEdge[];
  /** Symmetric neighbour list per node id, distances rounded to 4 decimals. */
  readonly neighbors: Map<string, Neighbor[]>;
  /** Tree centre (least eccentricity in hops; ties: more neighbours, then lower id). */
  readonly rootId: string;
}

/**
 * Builds a spanning tree over nodes sorted by id, symmetric `mstNeighbors` with distances
 * rounded to 4 decimals, and the tree centre `rootId`.
 */
export function buildTreeGeometry(nodes: readonly NodeVector[]): TreeGeometry {
  const sorted = [...nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const sortedIds = sorted.map((n) => n.id);
  const vectors = sorted.map((n) => n.vector);
  const edges = primTree(vectors);

  const neighbors = new Map<string, Neighbor[]>();
  for (const id of sortedIds) neighbors.set(id, []);

  for (const e of edges) {
    const idA = sortedIds[e.a];
    const idB = sortedIds[e.b];
    if (!idA || !idB) continue;
    const distance = Math.min(1, Math.max(0, round4(e.distance)));
    neighbors.get(idA)?.push({ id: idB, distance });
    neighbors.get(idB)?.push({ id: idA, distance });
  }

  for (const list of neighbors.values()) {
    list.sort((a, b) => a.distance - b.distance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  const rootId = treeCenter(sortedIds, neighbors);
  return { sortedIds, edges, neighbors, rootId };
}

/**
 * Finds the centre of a tree: least eccentricity in hops; ties broken by more neighbours,
 * then lexicographically lower id.
 */
export function treeCenter(
  nodeIds: readonly string[],
  neighbors: ReadonlyMap<string, readonly Neighbor[]>,
): string {
  const first = nodeIds[0];
  if (!first) return "";
  if (nodeIds.length === 1) return first;

  // Index-based BFS with arrays reused across starts: memory stays linear in the node count.
  const indexOf = new Map(nodeIds.map((id, i) => [id, i]));
  const adj: number[][] = nodeIds.map((id) =>
    (neighbors.get(id) ?? [])
      .map((edge) => indexOf.get(edge.id))
      .filter((i): i is number => i !== undefined),
  );
  const dist = new Int32Array(nodeIds.length).fill(-1);
  const queue = new Int32Array(nodeIds.length);
  let bestId = first;
  let bestEcc = Number.POSITIVE_INFINITY;
  let bestDeg = -1;

  for (let s = 0; s < nodeIds.length; s++) {
    const start = nodeIds[s] as string;
    dist.fill(-1);
    dist[s] = 0;
    queue[0] = s;
    let head = 0;
    let tail = 1;
    let maxDist = 0;
    while (head < tail) {
      const current = queue[head++] as number;
      const d = dist[current] as number;
      if (d > maxDist) maxDist = d;
      for (const next of adj[current] ?? []) {
        if (dist[next] !== -1) continue;
        dist[next] = d + 1;
        queue[tail++] = next;
      }
    }

    const deg = adj[s]?.length ?? 0;
    const better =
      maxDist < bestEcc ||
      (maxDist === bestEcc && deg > bestDeg) ||
      (maxDist === bestEcc && deg === bestDeg && start < bestId);

    if (better) {
      bestId = start;
      bestEcc = maxDist;
      bestDeg = deg;
    }
  }

  return bestId;
}

export interface PopcornVectorInput {
  readonly id: string;
  readonly conversationId: string;
  readonly vector: readonly number[];
}

/** Euclidean lengths, so each pair costs one dot product. */
function normsOf(vectors: readonly (readonly number[])[]): Float64Array {
  const norms = new Float64Array(vectors.length);
  vectors.forEach((v, i) => {
    let sum = 0;
    for (let k = 0; k < v.length; k++) {
      const x = v[k] ?? 0;
      sum += x * x;
    }
    norms[i] = Math.sqrt(sum);
  });
  return norms;
}

/** cosineDistance(vectors[i], vectors[j]) to the last bit, with the lengths computed once. */
function pairDistance(
  vectors: readonly (readonly number[])[],
  norms: Float64Array,
  i: number,
  j: number,
): number {
  const x = vectors[i] ?? [];
  const y = vectors[j] ?? [];
  const len = Math.min(x.length, y.length);
  let dot = 0;
  for (let k = 0; k < len; k++) dot += (x[k] ?? 0) * (y[k] ?? 0);
  const d = 1 - dot / ((norms[i] ?? 0) * (norms[j] ?? 0));
  return Number.isFinite(d) ? Math.min(1, Math.max(0, d)) : 1;
}

/**
 * The minimum spanning tree by cosine distance, ties broken by pair (lower index, then higher):
 * the same tree and edge order as the portal map's Kruskal (`spanningTree` in @dembrane/verify),
 * but Prim's, which keeps one best edge per node instead of a sorted list of every pair.
 */
export function primTree(vectors: readonly (readonly number[])[]): TreeEdge[] {
  const n = vectors.length;
  if (n < 2) return [];
  const norms = normsOf(vectors);
  const inTree = new Uint8Array(n);
  // Per node outside the tree: its best edge into the tree, as (distance, a, b).
  const bestD = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  const bestA = new Int32Array(n);
  const bestB = new Int32Array(n);
  const before = (d: number, a: number, b: number, w: number) =>
    d < (bestD[w] as number) ||
    (d === bestD[w] && (a < (bestA[w] as number) || (a === bestA[w] && b < (bestB[w] as number))));
  const edges: TreeEdge[] = [];
  let added = 0;
  for (let step = 1; step < n; step++) {
    inTree[added] = 1;
    let next = -1;
    for (let w = 0; w < n; w++) {
      if (inTree[w]) continue;
      const a = Math.min(added, w);
      const b = Math.max(added, w);
      const d = pairDistance(vectors, norms, a, b);
      if (before(d, a, b, w)) {
        bestD[w] = d;
        bestA[w] = a;
        bestB[w] = b;
      }
      if (next < 0 || before(bestD[w] as number, bestA[w] as number, bestB[w] as number, next)) {
        next = w;
      }
    }
    edges.push({
      a: bestA[next] as number,
      b: bestB[next] as number,
      distance: bestD[next] as number,
    });
    added = next;
  }
  return edges.sort((x, y) => x.distance - y.distance || x.a - y.a || x.b - y.b);
}

/**
 * For each node, its `limit` nearest other nodes that `skip` does not rule out, nearest first
 * (ties: lower id). Each pair is measured once and only `limit` entries are kept per node.
 */
function nearestNeighbors(
  nodes: readonly NodeVector[],
  limit: number,
  skip: (i: number, j: number) => boolean,
): Map<string, Neighbor[]> {
  const n = nodes.length;
  const vectors = nodes.map((x) => x.vector);
  const norms = normsOf(vectors);
  // Per node, its kept neighbours nearest first: indices and distances, `limit` slots each.
  const idx = new Int32Array(n * limit);
  const raw = new Float64Array(n * limit);
  const count = new Int32Array(n);
  const ahead = (d: number, j: number, slot: number) =>
    d < (raw[slot] as number) ||
    (d === raw[slot] && (nodes[j]?.id ?? "") < (nodes[idx[slot] as number]?.id ?? ""));
  const offer = (i: number, j: number, d: number) => {
    const base = i * limit;
    let at = count[i] as number;
    if (at === limit && !ahead(d, j, base + limit - 1)) return;
    if (at < limit) count[i] = at + 1;
    else at = limit - 1;
    while (at > 0 && ahead(d, j, base + at - 1)) {
      idx[base + at] = idx[base + at - 1] as number;
      raw[base + at] = raw[base + at - 1] as number;
      at--;
    }
    idx[base + at] = j;
    raw[base + at] = d;
  };
  if (limit > 0) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (skip(i, j)) continue;
        const d = pairDistance(vectors, norms, i, j);
        offer(i, j, d);
        offer(j, i, d);
      }
    }
  }
  const result = new Map<string, Neighbor[]>();
  nodes.forEach((node, i) => {
    const list: Neighbor[] = [];
    for (let s = i * limit; s < i * limit + (count[i] as number); s++) {
      list.push({
        id: nodes[idx[s] as number]?.id ?? "",
        distance: Math.min(1, Math.max(0, round4(raw[s] as number))),
      });
    }
    result.set(node.id, list);
  });
  return result;
}

/**
 * For each Popcorn, finds the nearest `limit` (default 4) Popcorns from OTHER conversations,
 * ordered nearest first (ties: lower id).
 */
export function computeEchoes(
  popcorns: readonly PopcornVectorInput[],
  limit = 4,
): Map<string, Neighbor[]> {
  return nearestNeighbors(
    popcorns,
    limit,
    (i, j) => popcorns[i]?.conversationId === popcorns[j]?.conversationId,
  );
}

/**
 * For each conversation, finds the nearest `limit` (default 3) other conversations,
 * ordered nearest first (ties: lower id).
 */
export function computeSimilarConversations(
  conversations: readonly NodeVector[],
  limit = 3,
): Map<string, Neighbor[]> {
  return nearestNeighbors(conversations, limit, () => false);
}
