/**
 * Read-time hydration of a stored ReportV2Spec against the live eligible snapshot (spec 3.7).
 *
 * Pure function. Joins structure, generated text and frozen codes with live participant text,
 * reconnects trees after withdrawals, drops only prose blocks whose sources were withdrawn or
 * edited, refreshes deterministic chapter facts, and counts unincluded live Popcorns.
 */

import {
  ARTIFACT_VERSION,
  type Camera,
  type Chapter,
  type ConversationNode,
  type Dimension,
  type KindSummary,
  type Measure,
  type Neighbor,
  type PopcornNode,
  RECEIPT_KINDS,
  type ReceiptKind,
  type ReportV2Artifact,
  type Stage,
  type StageFilter,
  type Theme,
  type ViewSpec,
} from "./contract";
import { round4, treeCenter } from "./geometry";
import { liveSubsetTrees } from "./subset-trees";
import { fallbackThemeTitle } from "./themes";
import type { HydrateReportV2 } from "./types";

const BASE_VIEW_IDS = new Set(["mst", "themes", "kinds", "conversations"]);
const MIN_VIEW_POPCORNS = 3;

/**
 * Removes a set of nodes from a tree while keeping the remaining nodes as one symmetric tree:
 * for each removed node, all other neighbours reconnect to its nearest neighbour (spec 3.7).
 */
export function pruneTree(
  nodes: readonly { id: string; mstNeighbors: readonly Neighbor[] }[],
  removedIds: ReadonlySet<string>,
): Map<string, Neighbor[]> {
  const adj = new Map<string, Map<string, number>>();
  for (const node of nodes) {
    const m = new Map<string, number>();
    for (const edge of node.mstNeighbors) m.set(edge.id, edge.distance);
    adj.set(node.id, m);
  }

  // Process removals in deterministic id order.
  const orderedRemoved = [...removedIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const r of orderedRemoved) {
    const rNeighbors = adj.get(r);
    if (!rNeighbors) continue;

    const sorted = [...rNeighbors.entries()]
      .filter(([id]) => id !== r && adj.has(id))
      .sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

    adj.delete(r);
    for (const [neighborId] of sorted) {
      adj.get(neighborId)?.delete(r);
    }

    const anchor = sorted[0];
    if (anchor && sorted.length > 1) {
      const [anchorId, anchorDist] = anchor;
      const anchorAdj = adj.get(anchorId);
      if (anchorAdj) {
        for (let i = 1; i < sorted.length; i++) {
          const entry = sorted[i];
          if (!entry) continue;
          const [otherId, otherDist] = entry;
          const otherAdj = adj.get(otherId);
          if (!otherAdj) continue;
          const d = round4(Math.min(1, anchorDist + otherDist));
          if (!anchorAdj.has(otherId)) {
            anchorAdj.set(otherId, d);
            otherAdj.set(anchorId, d);
          }
        }
      }
    }
  }

  const out = new Map<string, Neighbor[]>();
  for (const [id, map] of adj) {
    const list: Neighbor[] = [...map.entries()]
      .map(([nid, distance]) => ({ id: nid, distance }))
      .sort((a, b) => a.distance - b.distance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    out.set(id, list);
  }
  return out;
}

function pruneDimension(
  dim: Dimension,
  survivingThemeIds: ReadonlySet<string>,
  remainingConvIds: ReadonlySet<string>,
  presentKinds: ReadonlySet<ReceiptKind>,
): Dimension | null {
  if (dim.kind === "score") {
    return { kind: "score", measureId: dim.measureId };
  }
  if (dim.kind === "time") {
    const bins = dim.bins
      .map((b) => ({
        key: b.key,
        conversationIds: b.conversationIds.filter((cid) => remainingConvIds.has(cid)),
      }))
      .filter((b) => b.conversationIds.length > 0);
    if (bins.length < 2) return null;
    return { kind: "time", bin: dim.bin, bins };
  }
  let order = dim.order ? [...dim.order] : undefined;
  if (order) {
    if (dim.by === "theme") order = order.filter((id) => survivingThemeIds.has(id));
    else if (dim.by === "conversation") order = order.filter((id) => remainingConvIds.has(id));
    else if (dim.by === "kind") order = order.filter((k) => presentKinds.has(k as ReceiptKind));
  }
  return {
    kind: "group",
    by: dim.by,
    ...(dim.measureId !== undefined ? { measureId: dim.measureId } : {}),
    ...(dim.key !== undefined ? { key: dim.key } : {}),
    ...(order !== undefined ? { order } : {}),
    ...(dim.merged !== undefined ? { merged: [...dim.merged] } : {}),
  };
}

function isPlacedOnDimension(
  p: PopcornNode,
  dim: Dimension,
  measureById: ReadonlyMap<string, Measure>,
  timeConvSets: WeakMap<Dimension, Set<string>>,
): boolean {
  if (dim.kind === "score") {
    const m = measureById.get(dim.measureId);
    if (!m || m.type !== "scale") return false;
    const score = m.scores[p.id];
    return score !== null && score !== undefined;
  }
  if (dim.kind === "time") {
    let set = timeConvSets.get(dim);
    if (!set) {
      set = new Set<string>();
      for (const b of dim.bins) {
        for (const cid of b.conversationIds) set.add(cid);
      }
      timeConvSets.set(dim, set);
    }
    return set.has(p.conversationId);
  }
  switch (dim.by) {
    case "theme":
    case "kind":
    case "conversation":
    case "project":
      return true;
    case "tag":
      return p.tags.length > 0;
    case "demographic":
      return (
        dim.key !== undefined &&
        p.demographics.some((d) => d.key === dim.key && d.value.trim() !== "")
      );
    case "category": {
      const m = dim.measureId ? measureById.get(dim.measureId) : undefined;
      if (!m || m.type !== "categories") return false;
      const bid = m.assignments[p.id];
      return bid !== null && bid !== undefined;
    }
  }
}

function countPlacedPopcorns(
  view: ViewSpec,
  popcorns: readonly PopcornNode[],
  measureById: ReadonlyMap<string, Measure>,
): number {
  if (view.type === "triangle") {
    const m = measureById.get(view.measureId);
    if (!m || m.type !== "triangle") return 0;
    let count = 0;
    for (const p of popcorns) {
      const pos = m.positions[p.id];
      if (pos !== null && pos !== undefined) count++;
    }
    return count;
  }
  if (view.type === "grid") {
    const timeConvSets = new WeakMap<Dimension, Set<string>>();
    let count = 0;
    for (const p of popcorns) {
      if (!isPlacedOnDimension(p, view.x, measureById, timeConvSets)) continue;
      if (view.y && !isPlacedOnDimension(p, view.y, measureById, timeConvSets)) continue;
      count++;
    }
    return count;
  }
  return popcorns.length;
}

export interface RefreshChapterFactsContext {
  readonly popcorns: readonly PopcornNode[];
  readonly conversations: readonly ConversationNode[];
  readonly themes: readonly Theme[];
  readonly popcornById: ReadonlyMap<string, PopcornNode>;
  readonly convByCode: ReadonlyMap<string, ConversationNode>;
  readonly themeById: ReadonlyMap<string, Theme>;
  readonly popcornTree: ReadonlyMap<string, Neighbor[]>;
  readonly rootId: string;
  readonly withdrawn: number;
}

/**
 * Refreshes the deterministic facts (and structural stage anchors when nodes were withdrawn)
 * of a hydrated chapter so live titles and counts stay accurate and withdrawn text never lingers.
 */
export function refreshChapterFacts(
  ch: Chapter,
  stage: Stage,
  ctx: RefreshChapterFactsContext,
): { facts: Chapter["facts"]; stage: Stage } {
  const {
    popcorns,
    conversations,
    themes,
    popcornById,
    convByCode,
    themeById,
    popcornTree,
    rootId,
    withdrawn,
  } = ctx;
  const facts: Record<string, number | string> = { ...ch.facts };
  let nextStage = stage;

  if (stage.savedView) {
    facts.popcorns = stage.savedView.ids.length;
    facts.conversations = new Set(
      stage.savedView.ids.map((id) => popcornById.get(id)?.conversationId),
    ).size;
  } else if (ch.template === "intro") {
    facts.popcorns = popcorns.length;
    facts.conversations = conversations.length;
    facts.themes = themes.length;
  } else if (ch.template === "hub") {
    const rootPopcorn = popcornById.get(rootId);
    if (rootPopcorn) {
      if (withdrawn > 0) {
        const sortedEdges = [...rootPopcorn.mstNeighbors].sort(
          (a, b) => a.distance - b.distance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        );
        const focusIds = [rootPopcorn.id, ...rootPopcorn.mstNeighbors.map((n) => n.id)].slice(
          0,
          24,
        );
        const hubConvCount = new Set(
          focusIds
            .map((id) => popcornById.get(id)?.conversationId)
            .filter((cid): cid is string => cid !== undefined),
        ).size;
        nextStage = {
          ...nextStage,
          focusIds,
          spotlightIds: [rootPopcorn.id],
          highlightEdges: sortedEdges.slice(0, 8).map((n) => ({
            a: rootPopcorn.id,
            b: n.id,
            label: null,
          })),
        };
        facts.code = rootPopcorn.code;
        facts.neighbors = rootPopcorn.mstNeighbors.length;
        facts.conversations = hubConvCount;
      } else {
        const hubConvCount = new Set(
          nextStage.focusIds
            .map((id) => popcornById.get(id)?.conversationId)
            .filter((cid): cid is string => cid !== undefined),
        ).size;
        facts.code = rootPopcorn.code;
        facts.neighbors = rootPopcorn.mstNeighbors.length;
        facts.conversations = hubConvCount;
      }
    }
  } else if (ch.template === "branch" && ch.stage.highlightThemeId) {
    const t = themeById.get(ch.stage.highlightThemeId);
    if (t) {
      facts.theme = t.title;
      facts.popcorns = t.popcornIds.length;
      facts.conversations = t.conversationIds.length;
      if (withdrawn > 0 || nextStage.focusIds.length === 0) {
        const centralId = treeCenter(t.popcornIds, popcornTree);
        const central = popcornById.get(centralId);
        if (central) {
          facts.code = central.code;
          nextStage = {
            ...nextStage,
            focusIds: [central.id],
            spotlightIds: [central.id],
          };
        }
      }
    }
  } else if (ch.template === "outliers") {
    facts.count = nextStage.focusIds.length;
    facts.conversations = new Set(
      nextStage.focusIds
        .map((id) => popcornById.get(id)?.conversationId)
        .filter((cid): cid is string => cid !== undefined),
    ).size;
  } else if (ch.template === "themes") {
    facts.themes = themes.length;
    facts.popcorns = popcorns.length;
  } else if (ch.template === "kinds") {
    const kindCounts = new Map<ReceiptKind, number>();
    for (const p of popcorns) {
      kindCounts.set(p.kind, (kindCounts.get(p.kind) ?? 0) + 1);
    }
    const presentKinds = RECEIPT_KINDS.filter((k) => (kindCounts.get(k) ?? 0) > 0);
    const topKind = [...presentKinds].sort(
      (a, b) =>
        (kindCounts.get(b) ?? 0) - (kindCounts.get(a) ?? 0) ||
        RECEIPT_KINDS.indexOf(a) - RECEIPT_KINDS.indexOf(b),
    )[0];
    facts.kinds = presentKinds.length;
    if (topKind) {
      facts.topKind = topKind;
      facts.topCount = kindCounts.get(topKind) ?? 0;
    }
  } else if (ch.template === "conversations") {
    facts.conversations = conversations.length;
    facts.popcorns = popcorns.length;
  } else if (ch.template === "range") {
    const convCode = typeof facts.code === "string" ? facts.code : "";
    const conv = convByCode.get(convCode);
    facts.title = conv ? conv.title : "";
    facts.popcorns = nextStage.focusIds.length;
    facts.themes = conv ? conv.themeIds.length : 0;
  } else if (ch.template === "finale") {
    facts.popcorns = popcorns.length;
    facts.conversations = conversations.length;
  }

  return { facts, stage: nextStage };
}

/**
 * Hydrates a stored `ReportV2Spec` against the live eligible snapshot (spec 3.7, steps 1 to 11).
 */
export const hydrateReportV2: HydrateReportV2 = (spec, live) => {
  const curated = spec.chapters.some((ch) => ch.stage.savedView);
  // 1. Withdrawn.
  const withdrawnConvIds = new Set<string>();
  const withdrawnPopcornIds = new Set<string>();

  for (const c of spec.conversations) {
    const current = live.conversations.get(c.id);
    if (!current || (curated && current.provenance !== "verified")) {
      withdrawnConvIds.add(c.id);
    }
  }
  for (const p of spec.popcorns) {
    const current = live.popcorns.get(p.id);
    if (withdrawnConvIds.has(p.conversationId) || !current || (curated && !current.verified)) {
      withdrawnPopcornIds.add(p.id);
    }
  }

  const withdrawn = withdrawnPopcornIds.size + withdrawnConvIds.size;

  // 2. Edited.
  const editedConvIds = new Set<string>();
  const editedPopcornIds = new Set<string>();

  for (const c of spec.conversations) {
    if (withdrawnConvIds.has(c.id)) continue;
    const liveConv = live.conversations.get(c.id);
    if (liveConv && liveConv.textKey !== c.textKey) {
      editedConvIds.add(c.id);
    }
  }
  for (const p of spec.popcorns) {
    if (withdrawnPopcornIds.has(p.id)) continue;
    const livePop = live.popcorns.get(p.id);
    if (livePop && livePop.rev !== p.rev) {
      editedPopcornIds.add(p.id);
    }
  }

  const edited = editedPopcornIds.size + editedConvIds.size;
  const affectedPopcornIds = new Set<string>([...withdrawnPopcornIds, ...editedPopcornIds]);
  const affectedConvIds = new Set<string>([...withdrawnConvIds, ...editedConvIds]);

  // 3. Trees.
  const popcornTree =
    withdrawnPopcornIds.size > 0
      ? pruneTree(spec.popcorns, withdrawnPopcornIds)
      : new Map(spec.popcorns.map((p) => [p.id, p.mstNeighbors.map((n) => ({ ...n }))]));

  const convTree =
    withdrawnConvIds.size > 0
      ? pruneTree(spec.conversations, withdrawnConvIds)
      : new Map(spec.conversations.map((c) => [c.id, c.mstNeighbors.map((n) => ({ ...n }))]));

  // 4. Nodes.
  const remainingPopcorns: PopcornNode[] = [];
  for (const p of spec.popcorns) {
    if (withdrawnPopcornIds.has(p.id)) continue;
    const liveP = live.popcorns.get(p.id);
    const liveC = live.conversations.get(p.conversationId);
    if (!liveP || !liveC) continue;
    remainingPopcorns.push({
      id: p.id,
      code: p.code,
      conversationId: p.conversationId,
      kind: liveP.kind,
      phrase: liveP.phrase,
      quote: liveP.quote,
      rev: liveP.rev,
      themeId: p.themeId,
      importanceRank: liveP.importanceRank,
      verified: liveP.verified,
      tags: [...liveC.tags],
      demographics: liveC.demographics.map((d) => ({ ...d })),
      mstNeighbors: popcornTree.get(p.id) ?? [],
      echoes: p.echoes
        .filter((e) => !withdrawnPopcornIds.has(e.id))
        .map((e) => ({ id: e.id, distance: e.distance })),
    });
  }

  const remainingPopcornIds = new Set(remainingPopcorns.map((p) => p.id));
  const popcornById = new Map(remainingPopcorns.map((p) => [p.id, p]));

  // 5. Themes (drop withdrawn members; drop empty themes) + Conversations.
  const survivingThemeDrafts = spec.themes
    .map((t) => ({
      ...t,
      popcornIds: t.popcornIds.filter((id) => remainingPopcornIds.has(id)),
    }))
    .filter((t) => t.popcornIds.length > 0);

  const survivingThemeIds = new Set(survivingThemeDrafts.map((t) => t.id));
  const themeOrder = new Map(survivingThemeDrafts.map((t, i) => [t.id, i]));
  const firstThemeId = survivingThemeDrafts[0]?.id ?? "t1";

  const remainingConversations: ConversationNode[] = [];
  for (const c of spec.conversations) {
    if (withdrawnConvIds.has(c.id)) continue;
    const liveC = live.conversations.get(c.id);
    if (!liveC) continue;
    const popcornIds = c.popcornIds.filter((id) => remainingPopcornIds.has(id));

    let themeIds: string[] = [];
    if (popcornIds.length > 0) {
      const counts = new Map<string, number>();
      for (const pid of popcornIds) {
        const tid = popcornById.get(pid)?.themeId;
        if (tid && survivingThemeIds.has(tid)) {
          counts.set(tid, (counts.get(tid) ?? 0) + 1);
        }
      }
      themeIds = [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || (themeOrder.get(a[0]) ?? 0) - (themeOrder.get(b[0]) ?? 0))
        .map(([tid]) => tid);
    }
    // No Popcorns, or every Popcorn in none of the above: keep the stored themes.
    if (themeIds.length === 0) themeIds = c.themeIds.filter((tid) => survivingThemeIds.has(tid));
    if (themeIds.length === 0) themeIds = [firstThemeId];

    remainingConversations.push({
      id: c.id,
      code: c.code,
      ...(c.projectId ? { projectId: c.projectId } : {}),
      title: liveC.title,
      summary: liveC.summary,
      provenance: liveC.provenance,
      textKey: liveC.textKey,
      popcornIds,
      themeIds,
      primaryThemeId: themeIds[0] ?? firstThemeId,
      tags: [...liveC.tags],
      demographics: liveC.demographics.map((d) => ({ ...d })),
      createdAt: liveC.createdAt,
      recordedAt: liveC.recordedAt,
      mstNeighbors: convTree.get(c.id) ?? [],
      similar: c.similar
        .filter((s) => !withdrawnConvIds.has(s.id))
        .map((s) => ({ id: s.id, distance: s.distance })),
    });
  }

  const remainingConvIds = new Set(remainingConversations.map((c) => c.id));
  const remainingNodeIds = new Set<string>([...remainingPopcornIds, ...remainingConvIds]);
  const convById = new Map(remainingConversations.map((c) => [c.id, c]));
  const convByCode = new Map(remainingConversations.map((c) => [c.code, c]));

  // Recompute tree centres when anything was removed.
  const rootId =
    withdrawnPopcornIds.size > 0 && remainingPopcorns.length > 0
      ? treeCenter(
          remainingPopcorns.map((p) => p.id),
          popcornTree,
        )
      : spec.meta.rootId;

  const conversationRootId =
    withdrawnConvIds.size > 0 && remainingConversations.length > 0
      ? treeCenter(
          remainingConversations.map((c) => c.id),
          convTree,
        )
      : spec.meta.conversationRootId;

  // 6. Prose blocks (themes).
  let proseDropped = 0;
  const hasAffectedSource = (srcPopcorns: readonly string[], srcConvs: readonly string[]) =>
    srcPopcorns.some((id) => affectedPopcornIds.has(id)) ||
    srcConvs.some((id) => affectedConvIds.has(id));

  const themes: Theme[] = survivingThemeDrafts.map((t) => {
    const memberSet = new Set(t.popcornIds);
    const conversationIds = remainingConversations
      .filter((c) => c.themeIds.includes(t.id))
      .map((c) => c.id);

    const computeFallback = () => {
      const themePhrases: string[] = [];
      const otherPhrases: string[] = [];
      for (const p of remainingPopcorns) {
        if (memberSet.has(p.id)) themePhrases.push(p.phrase);
        else otherPhrases.push(p.phrase);
      }
      return fallbackThemeTitle(themePhrases, otherPhrases);
    };

    const shouldDrop =
      t.author === "ai" && hasAffectedSource(t.sourcePopcornIds, t.sourceConversationIds);

    if (shouldDrop) {
      proseDropped++;
      return {
        id: t.id,
        title: computeFallback(),
        lead: null,
        synthesis: null,
        author: "template",
        colorToken: t.colorToken,
        popcornIds: t.popcornIds,
        conversationIds,
      };
    }

    const title = t.title ?? computeFallback();
    // Withdrawals must never turn a previous tie into a majority by shrinking
    // the denominator. A reopened decision can lose approval without a new rev.
    const position =
      t.position &&
      !withdrawn &&
      [...t.position.support, ...t.position.oppose].every(
        (id) => memberSet.has(id) && live.popcorns.get(id)?.verified,
      ) &&
      (!t.position.complete || t.popcornIds.every((id) => live.popcorns.get(id)?.verified))
        ? t.position
        : undefined;
    return {
      ...(position && { position }),
      id: t.id,
      title,
      lead: t.lead,
      synthesis: t.synthesis,
      author: t.author,
      colorToken: t.colorToken,
      popcornIds: t.popcornIds,
      conversationIds,
    };
  });

  const themeById = new Map(themes.map((t) => [t.id, t]));

  // 6b. Kind summaries: one per kind still present, in RECEIPT_KINDS order. A summary whose
  // writer saw a withdrawn or edited Popcorn returns to no text, like a theme block.
  const liveKinds = new Set<ReceiptKind>(remainingPopcorns.map((p) => p.kind));
  const storedKinds = new Map(spec.kindSummaries.map((k) => [k.kind, k]));
  const kindSummaries: KindSummary[] = RECEIPT_KINDS.filter((k) => liveKinds.has(k)).map((kind) => {
    const stored = storedKinds.get(kind);
    if (!stored || (stored.lead === null && stored.synthesis === null)) {
      return { kind, lead: null, synthesis: null };
    }
    if (hasAffectedSource(stored.sourcePopcornIds, [])) {
      proseDropped++;
      return { kind, lead: null, synthesis: null };
    }
    return { kind, lead: stored.lead, synthesis: stored.synthesis };
  });

  // 7. Measures (remove withdrawn ids).
  const measures: Measure[] = spec.measures.map((m) => {
    if (m.type === "scale") {
      const scores: Record<string, number | null> = {};
      for (const [id, val] of Object.entries(m.scores)) {
        if (remainingNodeIds.has(id)) scores[id] = val;
      }
      return { type: "scale", id: m.id, left: m.left, right: m.right, horizon: m.horizon, scores };
    }
    if (m.type === "triangle") {
      const positions: Record<string, (typeof m.positions)[string]> = {};
      for (const [id, val] of Object.entries(m.positions)) {
        if (remainingNodeIds.has(id)) positions[id] = val;
      }
      return {
        type: "triangle",
        id: m.id,
        poles: [m.poles[0], m.poles[1], m.poles[2]],
        horizon: m.horizon,
        positions,
      };
    }
    const assignments: Record<string, string | null> = {};
    for (const [id, val] of Object.entries(m.assignments)) {
      if (remainingNodeIds.has(id)) assignments[id] = val;
    }
    return {
      type: "categories",
      id: m.id,
      title: m.title,
      buckets: m.buckets.map((b) => ({ ...b })),
      assignments,
    };
  });
  const measureById = new Map(measures.map((m) => [m.id, m]));

  // 8. Views.
  const presentKinds = new Set<ReceiptKind>(remainingPopcorns.map((p) => p.kind));
  const views: ViewSpec[] = [];

  for (const view of spec.views) {
    const coords = view.coords
      ? Object.fromEntries(
          Object.entries(view.coords)
            .filter(([id]) => remainingNodeIds.has(id))
            .map(([id, pt]) => [id, { ...pt }]),
        )
      : undefined;
    const base = {
      id: view.id,
      title: view.title,
      origin: view.origin,
      entityModes: [...view.entityModes],
      ...(view.signal ? { signal: { ...view.signal, metrics: { ...view.signal.metrics } } } : {}),
      ...(coords ? { coords } : {}),
    };

    if (view.type === "tree") {
      views.push({ type: "tree", ...base });
      continue;
    }
    if (view.type === "frames") {
      views.push({
        type: "frames",
        ...base,
        order: view.order.filter((cid) => remainingConvIds.has(cid)),
      });
      continue;
    }

    let candidateView: ViewSpec | null = null;
    if (view.type === "triangle") {
      candidateView = { type: "triangle", ...base, measureId: view.measureId };
    } else {
      const x = pruneDimension(view.x, survivingThemeIds, remainingConvIds, presentKinds);
      const y = view.y
        ? pruneDimension(view.y, survivingThemeIds, remainingConvIds, presentKinds)
        : undefined;
      if (x && (!view.y || y)) {
        candidateView = { type: "grid", ...base, x, ...(y ? { y } : {}) };
      }
    }

    if (!candidateView) continue;
    const isBase = BASE_VIEW_IDS.has(view.id) || view.origin === "base";
    if (
      !isBase &&
      countPlacedPopcorns(candidateView, remainingPopcorns, measureById) < MIN_VIEW_POPCORNS
    ) {
      continue;
    }
    views.push(candidateView);
  }

  const survivingViewIds = new Set(views.map((v) => v.id));

  // Helper to check if a highlightEdge pair is still in hydrated mstNeighbors, echoes or similar.
  const edgeStillExists = (a: string, b: string): boolean => {
    const pa = popcornById.get(a);
    const pb = popcornById.get(b);
    if (pa && pb) {
      return (
        pa.mstNeighbors.some((n) => n.id === b) ||
        pb.mstNeighbors.some((n) => n.id === a) ||
        pa.echoes.some((e) => e.id === b) ||
        pb.echoes.some((e) => e.id === a)
      );
    }
    const ca = convById.get(a);
    const cb = convById.get(b);
    if (ca && cb) {
      return (
        ca.mstNeighbors.some((n) => n.id === b) ||
        cb.mstNeighbors.some((n) => n.id === a) ||
        ca.similar.some((s) => s.id === b) ||
        cb.similar.some((s) => s.id === a)
      );
    }
    return false;
  };

  // 9. Stages, chapter prose blocks, and refreshChapterFacts.
  const chapters: Chapter[] = [];
  for (const ch of spec.chapters) {
    if (!survivingViewIds.has(ch.viewId)) continue;
    const saved = ch.stage.savedView;
    const savedIds = saved?.ids.filter((id) => remainingPopcornIds.has(id));
    // A withdrawn selection cannot turn into an overview of unrelated points.
    if (
      saved &&
      (!savedIds?.length ||
        (saved.selectedId &&
          !savedIds.some(
            (id) =>
              (ch.stage.entityMode === "conversations"
                ? popcornById.get(id)?.conversationId
                : id) === saved.selectedId,
          )))
    )
      continue;
    if (ch.stage.highlightThemeId !== null && !survivingThemeIds.has(ch.stage.highlightThemeId)) {
      continue;
    }

    const filter: StageFilter = {};
    if (ch.stage.filter.themeIds) {
      const kept = ch.stage.filter.themeIds.filter((tid) => survivingThemeIds.has(tid));
      if (kept.length > 0) filter.themeIds = kept;
    }
    if (ch.stage.filter.kinds) {
      filter.kinds = [...ch.stage.filter.kinds];
    }
    if (ch.stage.filter.conversationIds) {
      const kept = ch.stage.filter.conversationIds.filter((cid) => remainingConvIds.has(cid));
      if (kept.length > 0) filter.conversationIds = kept;
    }
    if (ch.stage.filter.tags) {
      filter.tags = [...ch.stage.filter.tags];
    }
    if (ch.stage.filter.buckets) {
      const kept = ch.stage.filter.buckets.filter((b) => measureById.has(b.measureId));
      if (kept.length > 0) filter.buckets = kept.map((b) => ({ ...b }));
    }

    const camera: Camera =
      ch.stage.camera.type === "closeup" && !remainingNodeIds.has(ch.stage.camera.id)
        ? { type: "fit_all" }
        : { ...ch.stage.camera };

    const stage: Stage = {
      entityMode: ch.stage.entityMode,
      ...(saved && savedIds ? { savedView: { ...saved, ids: savedIds } } : {}),
      colorBy:
        ch.stage.colorBy.startsWith("category:") &&
        !measureById.has(ch.stage.colorBy.slice("category:".length))
          ? "theme"
          : ch.stage.colorBy,
      filter,
      focusIds: ch.stage.focusIds.filter((id) => remainingNodeIds.has(id)),
      highlightThemeId: ch.stage.highlightThemeId,
      spotlightIds: ch.stage.spotlightIds.filter((id) => remainingNodeIds.has(id)),
      highlightEdges: ch.stage.highlightEdges
        .filter(
          (e) =>
            remainingNodeIds.has(e.a) && remainingNodeIds.has(e.b) && edgeStillExists(e.a, e.b),
        )
        .map((e) => ({ a: e.a, b: e.b, label: e.label })),
      belowHorizon: ch.stage.belowHorizon,
      camera,
    };

    const refreshed = refreshChapterFacts(ch, stage, {
      popcorns: remainingPopcorns,
      conversations: remainingConversations,
      themes,
      popcornById,
      convByCode,
      themeById,
      popcornTree,
      rootId,
      withdrawn,
    });

    const shouldDropProse =
      ch.author === "ai" &&
      (hasAffectedSource(ch.sourcePopcornIds, ch.sourceConversationIds) ||
        (saved !== undefined && hasAffectedSource(saved.ids, [])));

    if (shouldDropProse) {
      proseDropped++;
      chapters.push({
        id: ch.id,
        template: ch.template,
        facts: refreshed.facts,
        title: null,
        body: null,
        author: "template",
        viewId: ch.viewId,
        stage: refreshed.stage,
        sourcePopcornIds: [],
        sourceConversationIds: [],
      });
    } else {
      chapters.push({
        id: ch.id,
        template: ch.template,
        facts: refreshed.facts,
        title: ch.title,
        body: ch.body,
        author: ch.author,
        viewId: ch.viewId,
        stage: refreshed.stage,
        sourcePopcornIds: ch.sourcePopcornIds.filter((id) => remainingPopcornIds.has(id)),
        sourceConversationIds: ch.sourceConversationIds.filter((id) => remainingConvIds.has(id)),
      });
    }
  }

  // 10. Meta.
  const ai = {
    themes: themes.some((t) => t.author === "ai" || t.lead !== null || t.synthesis !== null),
    views: views.some((v) => v.origin === "explored"),
    story: chapters.some((c) => c.author === "ai"),
  };

  const hostConversationIds: Record<string, string> = {};
  for (const [cid, dbId] of Object.entries(spec.host.conversationIds)) {
    if (remainingConvIds.has(cid)) hostConversationIds[cid] = dbId;
  }

  const artifact: ReportV2Artifact = {
    version: ARTIFACT_VERSION,
    meta: {
      title: spec.meta.title,
      verifyEnabled: spec.meta.verifyEnabled ?? live.verifyEnabled,
      language: spec.meta.language,
      generatedAt: spec.meta.generatedAt,
      counts: {
        popcorns: remainingPopcorns.length,
        conversations: remainingConversations.length,
        themes: themes.length,
      },
      capped: spec.meta.capped,
      vectorSource: spec.meta.vectorSource,
      ai,
      rootId,
      conversationRootId,
    },
    popcorns: remainingPopcorns,
    conversations: remainingConversations,
    ...(spec.subsetTrees && {
      subsetTrees: liveSubsetTrees(
        spec.subsetTrees,
        remainingConversations,
        themes,
        affectedPopcornIds,
      ),
    }),
    ...(spec.projects ? { projects: spec.projects.map((pr) => ({ ...pr })) } : {}),
    themes,
    kindSummaries,
    measures,
    views,
    chapters,
    host: {
      conversationIds: hostConversationIds,
      explore: {
        candidates: spec.host.explore.candidates.map((c) => ({
          title: c.title,
          type: c.type,
          signal: { ...c.signal, metrics: { ...c.signal.metrics } },
        })),
        usage: { ...spec.host.explore.usage },
      },
    },
  };

  // 11. New nodes.
  let newPopcorns = 0;
  let newConversations = 0;
  if (!curated && !spec.meta.capped) {
    const specPopcornIds = new Set(spec.popcorns.map((p) => p.id));
    const specConvIds = new Set(spec.conversations.map((c) => c.id));
    const unseenConvIds = new Set<string>();
    for (const [pid, liveP] of live.popcorns) {
      if (!specPopcornIds.has(pid)) {
        newPopcorns++;
        if (!specConvIds.has(liveP.conversationId)) {
          unseenConvIds.add(liveP.conversationId);
        }
      }
    }
    newConversations = unseenConvIds.size;
  }

  return {
    artifact,
    withdrawn,
    edited,
    proseDropped,
    newPopcorns,
    newConversations,
  };
};
