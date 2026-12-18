/**
 * Deterministic theme partitioning and fallback titles (spec 3.4, 3.7).
 *
 * Without AI, themes are connected branches of the Popcorn spanning tree, formed by even cuts
 * (buildThemes). With AI, the groups come from model clusters (cluster.ts) and Popcorns that fit
 * no cluster have no theme.
 */
import type { TreeEdge } from "@dembrane/verify";
import { type SpecTheme, THEME_COLOR_TOKENS, THEME_MAX } from "./contract";
import { cosineDistance, meanVector } from "./geometry";
import { tokenize } from "./lexical";

export interface ThemePartitionResult {
  readonly themes: SpecTheme[];
  /** Popcorn node id to theme id ("t1".."t7"). A Popcorn in no theme is absent. */
  readonly popcornTheme: Map<string, string>;
  /** Conversation node id to ordered theme ids (most Popcorns first). */
  readonly conversationThemes: Map<string, string[]>;
  /** Theme id to conversation node ids touching that theme. */
  readonly themeConversations: Map<string, string[]>;
}

/**
 * Two most distinctive words of a theme compared against the rest of the report,
 * formatted as `"word1, word2"`. Needs no translation because words come from participants.
 */
export function fallbackThemeTitle(
  themePhrases: readonly string[],
  otherPhrases: readonly string[],
): string {
  const totalDocs = themePhrases.length + otherPhrases.length;
  if (themePhrases.length === 0) return "Theme";

  const inDocFreq = new Map<string, number>();
  const outDocFreq = new Map<string, number>();

  for (const phrase of themePhrases) {
    const seen = new Set(tokenize(phrase));
    for (const w of seen) inDocFreq.set(w, (inDocFreq.get(w) ?? 0) + 1);
  }
  for (const phrase of otherPhrases) {
    const seen = new Set(tokenize(phrase));
    for (const w of seen) outDocFreq.set(w, (outDocFreq.get(w) ?? 0) + 1);
  }

  const half = totalDocs / 2;
  let candidates = [...inDocFreq.keys()].filter(
    (w) => (inDocFreq.get(w) ?? 0) + (outDocFreq.get(w) ?? 0) <= half,
  );
  if (candidates.length === 0) {
    candidates = [...inDocFreq.keys()];
  }
  const substantive = candidates.filter((w) => w.length >= 4);
  if (substantive.length >= 2) {
    candidates = substantive;
  }

  if (candidates.length === 0) {
    const firstWord = themePhrases[0]?.trim().split(/\s+/)[0] ?? "Theme";
    return firstWord.slice(0, 80) || "Theme";
  }

  const inN = themePhrases.length;
  const outN = Math.max(1, otherPhrases.length);

  const scored = candidates.map((word) => {
    const inCount = inDocFreq.get(word) ?? 0;
    const outCount = outDocFreq.get(word) ?? 0;
    const inRate = inCount / inN;
    const outRate = otherPhrases.length > 0 ? outCount / outN : 0;
    const diff = inRate - outRate;
    const idf = Math.log((totalDocs + 1) / (inCount + outCount + 1)) + 1;
    const score = diff > 0 ? diff * idf : diff;
    return { word, score, inCount };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.inCount - a.inCount ||
      b.word.length - a.word.length ||
      (a.word < b.word ? -1 : a.word > b.word ? 1 : 0),
  );

  const picked = scored.slice(0, 2).map((s) => s.word);
  return picked.join(", ").slice(0, 80);
}

/**
 * For each edge of a forest, the number of nodes on its `a` and `b` sides once the edge is cut:
 * one traversal per call, so a cut costs linear time and memory, not a traversal per edge.
 */
function sideSizes(n: number, activeEdges: readonly TreeEdge[]): { a: number; b: number }[] {
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const e of activeEdges) {
    adj[e.a]?.push(e.b);
    adj[e.b]?.push(e.a);
  }
  const parent = new Int32Array(n).fill(-1);
  const below = new Int32Array(n).fill(1);
  const compSize = new Int32Array(n);
  const visited = new Uint8Array(n);
  const order: number[] = [];
  for (let root = 0; root < n; root++) {
    if (visited[root]) continue;
    const from = order.length;
    visited[root] = 1;
    order.push(root);
    for (let i = from; i < order.length; i++) {
      const u = order[i] as number;
      for (const v of adj[u] ?? []) {
        if (visited[v]) continue;
        visited[v] = 1;
        parent[v] = u;
        order.push(v);
      }
    }
    for (let i = order.length - 1; i > from; i--) {
      const u = order[i] as number;
      below[parent[u] as number] = (below[parent[u] as number] as number) + (below[u] as number);
    }
    for (let i = from; i < order.length; i++) compSize[order[i] as number] = order.length - from;
  }
  return activeEdges.map((e) => {
    const childIsA = parent[e.a] === e.b;
    const child = childIsA ? e.a : e.b;
    const sub = below[child] as number;
    const rest = (compSize[child] as number) - sub;
    return childIsA ? { a: sub, b: rest } : { a: rest, b: sub };
  });
}

/** Extracts connected components as arrays of node indices. */
function connectedComponents(n: number, activeEdges: readonly TreeEdge[]): number[][] {
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const e of activeEdges) {
    adj[e.a]?.push(e.b);
    adj[e.b]?.push(e.a);
  }
  const visited = new Uint8Array(n);
  const comps: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    const comp: number[] = [];
    const stack = [i];
    visited[i] = 1;
    while (stack.length > 0) {
      const u = stack.pop();
      if (u === undefined) continue;
      comp.push(u);
      for (const v of adj[u] ?? []) {
        if (!visited[v]) {
          visited[v] = 1;
          stack.push(v);
        }
      }
    }
    comp.sort((a, b) => a - b);
    comps.push(comp);
  }
  return comps;
}

/** Popcorn node ids of one theme; `title` when a model named it. */
export interface ThemeGroup {
  readonly ids: readonly string[];
  readonly title?: string;
}

export interface BuildThemesInput {
  /** Popcorn ids sorted ascending (matching the indices in `edges`). */
  readonly sortedPopcornIds: readonly string[];
  /** Popcorn spanning tree edges over `sortedPopcornIds`. */
  readonly edges: readonly TreeEdge[];
  /** Popcorn metadata in build order (code order). */
  readonly popcorns: readonly {
    readonly id: string;
    readonly code: string;
    readonly conversationId: string;
    readonly phrase: string;
    readonly vector: readonly number[];
  }[];
  /** Conversations in build order (code order). */
  readonly conversations: readonly {
    readonly id: string;
    readonly code: string;
    readonly popcornIds: readonly string[];
    readonly vector: readonly number[];
  }[];
}

/**
 * Partitions the Popcorn spanning tree into themes with even cuts and assigns each conversation
 * to its ordered themes. Each cut removes the edge with the highest `distance * smaller / total`
 * of the theme it splits, among edges that leave both sides with at least `minSize` Popcorns.
 * Produces structural `SpecTheme` objects (`title: null`, `author: "template"`).
 */
export function buildThemes(input: BuildThemesInput): ThemePartitionResult {
  const { sortedPopcornIds, edges } = input;
  const n = sortedPopcornIds.length;
  const targetK = Math.min(THEME_MAX, Math.max(1, Math.round(Math.sqrt(n / 3))));
  const minSize = Math.max(3, Math.floor(n / (targetK * 3)));

  const activeEdges: TreeEdge[] = [...edges];
  let componentCount = 1;

  while (componentCount < targetK) {
    // Deterministic order, so the first of equal scores wins.
    const candidates = activeEdges
      .map((edge, idx) => ({ edge, idx }))
      .sort(
        (x, y) => y.edge.distance - x.edge.distance || x.edge.a - y.edge.a || x.edge.b - y.edge.b,
      );

    const sides = sideSizes(n, activeEdges);
    let cutIdx = -1;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const c of candidates) {
      const sizeA = sides[c.idx]?.a ?? 0;
      if (sizeA < minSize) continue;
      const sizeB = sides[c.idx]?.b ?? 0;
      if (sizeB < minSize) continue;
      const score = c.edge.distance * (Math.min(sizeA, sizeB) / (sizeA + sizeB));
      if (score > bestScore) {
        bestScore = score;
        cutIdx = c.idx;
      }
    }

    if (cutIdx === -1) break;
    activeEdges.splice(cutIdx, 1);
    componentCount++;
  }

  const groups = connectedComponents(n, activeEdges).map((indices) => ({
    ids: indices.map((idx) => sortedPopcornIds[idx]).filter((id): id is string => id !== undefined),
  }));
  return themesFromGroups(groups, input);
}

/**
 * Turns Popcorn groups into themes `t1..` (largest first, ties by smallest member id). Popcorns
 * in no group have no theme ("none of the above"). A conversation's themes are those of its
 * Popcorns, most first; a conversation with no themed Popcorn gets the nearest theme by mean vector.
 * A group with a `title` (a model's cluster label) becomes an "ai" theme sourced from its members.
 */
export function themesFromGroups(
  rawGroups: readonly ThemeGroup[],
  input: Pick<BuildThemesInput, "popcorns" | "conversations">,
): ThemePartitionResult {
  const { popcorns, conversations } = input;
  // Order themes by size descending; ties break by smallest member id.
  const orderedComponents = rawGroups
    .filter((g) => g.ids.length > 0)
    .map((group) => {
      const ids = [...group.ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return { ids, smallestId: ids[0] ?? "", title: group.title ?? null };
    })
    .sort(
      (a, b) =>
        b.ids.length - a.ids.length ||
        (a.smallestId < b.smallestId ? -1 : a.smallestId > b.smallestId ? 1 : 0),
    )
    .slice(0, THEME_MAX);

  const popcornById = new Map(popcorns.map((p) => [p.id, p]));
  const codeRank = new Map(popcorns.map((p, idx) => [p.id, idx]));

  const popcornTheme = new Map<string, string>();
  const themeMeans = new Map<string, number[]>();
  const themePopcornIds = new Map<string, string[]>();

  orderedComponents.forEach((comp, idx) => {
    const themeId = `t${idx + 1}`;
    // Store popcornIds in build (code) order for readability and determinism.
    const inCodeOrder = [...comp.ids].sort(
      (a, b) => (codeRank.get(a) ?? 0) - (codeRank.get(b) ?? 0),
    );
    themePopcornIds.set(themeId, inCodeOrder);
    const vecs: (readonly number[])[] = [];
    for (const id of inCodeOrder) {
      popcornTheme.set(id, themeId);
      const p = popcornById.get(id);
      if (p) vecs.push(p.vector);
    }
    themeMeans.set(themeId, meanVector(vecs));
  });

  const themeOrder = orderedComponents.map((_, idx) => `t${idx + 1}`);
  const themeRank = new Map(themeOrder.map((id, idx) => [id, idx]));

  // Assign each conversation its themes (most Popcorns first; ties by theme order).
  // Conversations without a themed Popcorn get the theme with the nearest mean vector.
  const conversationThemes = new Map<string, string[]>();
  const themeConversations = new Map<string, string[]>(themeOrder.map((id) => [id, []]));

  for (const conv of conversations) {
    const counts = new Map<string, number>();
    for (const pid of conv.popcornIds) {
      const tid = popcornTheme.get(pid);
      if (tid) counts.set(tid, (counts.get(tid) ?? 0) + 1);
    }
    let assigned: string[];
    if (counts.size > 0) {
      assigned = [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || (themeRank.get(a[0]) ?? 0) - (themeRank.get(b[0]) ?? 0))
        .map(([tid]) => tid);
    } else {
      let bestTheme = themeOrder[0] ?? "t1";
      let bestDist = Number.POSITIVE_INFINITY;
      for (const tid of themeOrder) {
        const mean = themeMeans.get(tid) ?? [];
        const d = cosineDistance(conv.vector, mean);
        if (d < bestDist) {
          bestDist = d;
          bestTheme = tid;
        }
      }
      assigned = [bestTheme];
    }

    conversationThemes.set(conv.id, assigned);
    for (const tid of assigned) {
      themeConversations.get(tid)?.push(conv.id);
    }
  }

  const themes: SpecTheme[] = themeOrder.map((themeId, idx) => {
    const popcornIds = themePopcornIds.get(themeId) ?? [];
    const title = orderedComponents[idx]?.title ?? null;
    return {
      id: themeId,
      colorToken: THEME_COLOR_TOKENS[idx] ?? "blue",
      popcornIds,
      title,
      lead: null,
      synthesis: null,
      author: title ? "ai" : "template",
      sourcePopcornIds: title ? [...popcornIds] : [],
      sourceConversationIds: [],
    };
  });

  return { themes, popcornTheme, conversationThemes, themeConversations };
}
