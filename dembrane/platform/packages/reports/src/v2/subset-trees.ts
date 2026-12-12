import type { SpecConversation, SpecTheme, SubsetTrees } from "./contract";
import { buildTreeGeometry, round4 } from "./geometry";

type Conversation = Pick<SpecConversation, "id" | "popcornIds" | "projectId">;
type Theme = Pick<SpecTheme, "id" | "popcornIds">;

function groups(conversations: readonly Conversation[], themes: readonly Theme[]) {
  const members = new Map<string, string[]>();
  for (const t of themes) members.set(t.id, t.popcornIds);
  for (const c of conversations) {
    members.set(c.id, c.popcornIds);
    if (!c.projectId) continue;
    const project = members.get(c.projectId) ?? [];
    project.push(...c.popcornIds);
    members.set(c.projectId, project);
  }
  return members;
}

/** Recompute the MST on each group's own vectors. Cutting paths from the global tree
 * would route connections through Popcorns that are absent from this group. */
export function buildSubsetTrees(
  conversations: readonly Conversation[],
  themes: readonly Theme[],
  vectors: ReadonlyMap<string, readonly number[]>,
): SubsetTrees {
  const trees: SubsetTrees = {};
  for (const [id, ids] of groups(conversations, themes)) {
    if (!ids.length || ids.some((p) => !vectors.has(p))) continue;
    const { rootId, sortedIds, edges } = buildTreeGeometry(
      ids.map((p) => ({ id: p, vector: vectors.get(p) ?? [] })),
    );
    trees[id] = {
      rootId,
      edges: edges.map(({ a, b, distance }) => [
        sortedIds[a] as string,
        sortedIds[b] as string,
        round4(distance),
      ]),
    };
  }
  return trees;
}

/** Only an intact tree may be shown. An edited or withdrawn member invalidates that
 * group's distances until the next build. Check connectivity even on legacy imports. */
export function liveSubsetTrees(
  trees: SubsetTrees,
  conversations: readonly Conversation[],
  themes: readonly Theme[],
  changed: ReadonlySet<string> = new Set(),
): SubsetTrees {
  const out: SubsetTrees = {};
  for (const [id, ids] of groups(conversations, themes)) {
    const tree = trees[id];
    if (!tree || tree.edges.length !== ids.length - 1 || ids.some((p) => changed.has(p))) continue;
    const adj = new Map(ids.map((p) => [p, [] as string[]]));
    for (const [a, b] of tree.edges) {
      adj.get(a)?.push(b);
      adj.get(b)?.push(a);
    }
    const seen = new Set([tree.rootId]);
    for (const p of seen) {
      for (const next of adj.get(p) ?? []) seen.add(next);
    }
    if (seen.size !== ids.length || !ids.every((p) => seen.has(p))) continue;
    out[id] = {
      rootId: tree.rootId,
      edges: tree.edges.map(([a, b, distance]) => [a, b, distance]),
    };
  }
  return out;
}
