/**
 * The Popcorn map (portal map spec, section 2): the project's approved Popcorns as nodes and
 * a spanning tree by meaning. The server holds the vectors; the phone gets nodes and edges.
 */
import { createHash } from "node:crypto";
import { isReceiptKind, type ReceiptKind } from "@dembrane/projects";

export const MAP_NODE_MAX = 300;
/** New phrases embedded by one read; the rest wait for the next read. */
export const MAP_EMBED_MAX_NEW = 64;
/** How long one read waits for new embeddings. */
export const MAP_EMBED_WAIT_MS = 6_000;
/** Whether other tables' quotes are sent. Decision 1 in section 6. */
export const MAP_OTHERS_QUOTES = false;

export interface PopcornMapNode {
  /** Opaque. Not a popcorn id, not derived from anything a client can reverse. */
  id: string;
  kind: ReceiptKind;
  phrase: string;
  /** From the caller's conversation. */
  mine: boolean;
  /** Null for other tables' nodes while MAP_OTHERS_QUOTES is false. */
  quote: string | null;
  /** The conversation's creation day, "YYYY-MM-DD" in UTC. Never a time. */
  date: string | null;
}
export interface PopcornMapEdge {
  source: string;
  target: string;
  /** Cosine distance, 0 to 1. */
  distance: number;
}
export interface PopcornMapView {
  /** Sorted by id, so the order says nothing about who said what. */
  nodes: PopcornMapNode[];
  /** A spanning tree: nodes.length - 1 edges, or none below two nodes. */
  edges: PopcornMapEdge[];
  /** Ordered distances between visible nodes, for rebuilding a tree without sending searches. */
  pairs?: string;
  /** The caller's node the walkthrough zooms to; null when none is theirs. */
  focus: string | null;
  /** The project has more approved Popcorns than the map shows. */
  capped: boolean;
  /** "own" when the host switched cross-pollination off: only the caller's Popcorns are on the map. */
  scope: "project" | "own";
}

/** One approved Popcorn as storage reads it (projectPopcorns). */
export type PopcornRow = {
  conversation_id: string;
  /** "YYYY-MM-DD", UTC. */
  date: string | null;
  popcorn_id: string;
  phrase: string | null;
  kind: string | null;
  quote: string | null;
  importance_rank: number | null;
};

/** A row that can be drawn, with its node id. */
export interface MapEntry {
  id: string;
  row: PopcornRow & { phrase: string; kind: ReceiptKind };
}

export const nodeId = (projectId: string, conversationId: string, popcornId: string) =>
  createHash("sha256")
    .update(`${projectId}:${conversationId}:${popcornId}`)
    .digest("base64url")
    .slice(0, 12);

/**
 * The rows the map draws, sorted by node id. Rows arrive the caller's first, so the cap keeps
 * every one of theirs; the sort makes the order (and the tree's tie order) the same for every caller.
 */
export function mapEntries(
  rows: readonly PopcornRow[],
  projectId: string,
): { entries: MapEntry[]; capped: boolean } {
  const valid = rows.filter(
    (r): r is MapEntry["row"] => isReceiptKind(r.kind) && !!r.phrase?.trim(),
  );
  const entries = valid
    .slice(0, MAP_NODE_MAX)
    .map((row) => ({ id: nodeId(projectId, row.conversation_id, row.popcorn_id), row }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { entries, capped: valid.length > MAP_NODE_MAX };
}

export interface TreeEdge {
  a: number;
  b: number;
  distance: number;
}

function cosineDistance(x: readonly number[], y: readonly number[]): number {
  let dot = 0;
  let nx = 0;
  let ny = 0;
  for (let k = 0; k < x.length; k++) {
    const p = x[k] as number;
    const q = y[k] as number;
    dot += p * q;
    nx += p * p;
    ny += q * q;
  }
  const d = 1 - dot / (Math.sqrt(nx) * Math.sqrt(ny));
  return Number.isFinite(d) ? Math.min(1, Math.max(0, d)) : 1;
}

/**
 * Kruskal over every pair of nodes with a vector, by cosine distance, ties in pair order
 * (the dashboard's buildMST). A node without a vector hangs at distance 1 off the previous
 * node with one, else off the node before it. Always one tree of n - 1 edges.
 */
export function spanningTree(vectors: readonly (readonly number[] | null)[]): TreeEdge[] {
  return connect(vectors, orderedPairs(vectors));
}

function orderedPairs(vectors: readonly (readonly number[] | null)[]): TreeEdge[] {
  const n = vectors.length;
  const pairs: TreeEdge[] = [];
  for (let a = 0; a < n; a++) {
    const va = vectors[a];
    if (!va) continue;
    for (let b = a + 1; b < n; b++) {
      const vb = vectors[b];
      if (vb) pairs.push({ a, b, distance: cosineDistance(va, vb) });
    }
  }
  // Array.prototype.sort is stable, so equal distances keep pair order.
  return pairs.sort((x, y) => x.distance - y.distance);
}

/**
 * The full tree alone cannot tell a phone which two results are closest once
 * a connecting node is filtered out. Send only distances for approved points
 * already on this map, in the same order used by Kruskal, before rounding.
 * Each little-endian word holds two 9-bit positions (cap 300), then distance
 * in ten-thousandths (14 bits). At the cap this adds at most 179,400 bytes
 * before base64, with no vectors, private text or additional embedding calls.
 */
function packPairs(pairs: readonly TreeEdge[]): string {
  const packed = Buffer.alloc(pairs.length * 4);
  pairs.forEach(({ a, b, distance }, i) => {
    packed.writeUInt32LE((a | (b << 9) | (Math.round(distance * 10_000) << 18)) >>> 0, i * 4);
  });
  return packed.toString("base64");
}

function connect(
  vectors: readonly (readonly number[] | null)[],
  pairs: readonly TreeEdge[],
): TreeEdge[] {
  const n = vectors.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i] as number] as number;
      i = parent[i] as number;
    }
    return i;
  };
  const edges: TreeEdge[] = [];
  for (const e of pairs) {
    const ra = find(e.a);
    const rb = find(e.b);
    if (ra === rb) continue;
    parent[ra] = rb;
    edges.push(e);
    if (edges.length === n - 1) break;
  }
  // Nodes before the first vector form a chain from node 0, which the first vector joins.
  let previous = -1;
  for (let i = 1; i < n; i++) {
    if (vectors[i - 1]) previous = i - 1;
    if (vectors[i] && previous >= 0) continue;
    edges.push({ a: previous >= 0 ? previous : i - 1, b: i, distance: 1 });
  }
  return edges;
}

// ponytail: per-process memo, recomputed after a deploy and on each API instance.
// Move the tree to a worker job when projects pass a few hundred Popcorns.
const TREE_MEMO_MAX = 64;
interface MapTree {
  edges: TreeEdge[];
  pairs?: string;
}
const treeMemo = new Map<string, { signature: string; tree: MapTree }>();

/**
 * spanningTree, kept per project while the nodes, their phrases (an edit keeps the node id)
 * and which nodes have a vector stay the same.
 */
export function memoTree(
  projectId: string,
  entries: readonly MapEntry[],
  vectors: readonly (readonly number[] | null)[],
): MapTree {
  const hash = createHash("sha256");
  entries.forEach((e, i) => {
    hash.update(`${e.id}\u0000${e.row.phrase}\u0000${vectors[i] ? "+" : "-"}\u0001`);
  });
  const signature = hash.digest("hex");
  const held = treeMemo.get(projectId);
  if (held?.signature === signature) return held.tree;
  const pairs = orderedPairs(vectors);
  const tree = {
    edges: connect(vectors, pairs),
    ...(pairs.length > 1 && { pairs: packPairs(pairs) }),
  };
  treeMemo.delete(projectId);
  treeMemo.set(projectId, { signature, tree });
  if (treeMemo.size > TREE_MEMO_MAX) treeMemo.delete(treeMemo.keys().next().value as string);
  return tree;
}

const popcornNumber = (id: string) => Number(id.replace(/^\D+/, "")) || 0;

/** The answer for `conversationId`: its own nodes carry their quote, others' only while MAP_OTHERS_QUOTES. */
export function toMapView(
  entries: readonly MapEntry[],
  o: {
    conversationId: string;
    capped: boolean;
    scope: "project" | "own";
    edges: readonly TreeEdge[];
    pairs?: string;
  },
): PopcornMapView {
  const nodes = entries.map(({ id, row }): PopcornMapNode => {
    const mine = row.conversation_id === o.conversationId;
    return {
      id,
      kind: row.kind,
      phrase: row.phrase,
      mine,
      quote: mine || MAP_OTHERS_QUOTES ? (row.quote ?? null) : null,
      date: row.date,
    };
  });
  const focus =
    entries
      .filter((e) => e.row.conversation_id === o.conversationId)
      .sort(
        (x, y) =>
          (x.row.importance_rank ?? Number.MAX_SAFE_INTEGER) -
            (y.row.importance_rank ?? Number.MAX_SAFE_INTEGER) ||
          popcornNumber(x.row.popcorn_id) - popcornNumber(y.row.popcorn_id),
      )[0]?.id ?? null;
  const edges = o.edges.map((e) => ({
    source: (entries[e.a] as MapEntry).id,
    target: (entries[e.b] as MapEntry).id,
    distance: Math.round(e.distance * 10_000) / 10_000,
  }));
  return {
    nodes,
    edges,
    focus,
    capped: o.capped,
    scope: o.scope,
    ...(o.pairs && { pairs: o.pairs }),
  };
}
