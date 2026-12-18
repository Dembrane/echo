/**
 * Incremental placement of new Popcorns and Conversations into an existing spec (spec 4.8).
 *
 * Pure function. Never mutates its input, never changes existing codes, keeps both spanning
 * trees connected as single trees, appends to view orders/bins, fills measures for new nodes,
 * and leaves chapters, prose sources and signals untouched.
 */

import {
  CONVERSATION_MAX,
  type Dimension,
  type Measure,
  type Neighbor,
  POPCORN_MAX,
  type SpecConversation,
  type SpecPopcorn,
  TRIANGLE_POSITIONS,
  type TrianglePosition,
  type ViewSpec,
} from "./contract";
import { cosineDistance, meanVector, round4 } from "./geometry";
import {
  aggregateConversationCategory,
  aggregateConversationScale,
  aggregateConversationTriangle,
} from "./signal";
import { buildSubsetTrees } from "./subset-trees";
import type { PlaceNewNodes, ScoreAnswer } from "./types";
import { formatTimeBinKey } from "./views";

const SCALE_LABEL_MAP: Readonly<Record<string, number | null>> = {
  "-2": -1,
  "-1": -0.5,
  "0": 0,
  "1": 0.5,
  "2": 1,
  off: null,
};
const TRIANGLE_SET = new Set<string>(TRIANGLE_POSITIONS);

function sortNeighbors(list: Neighbor[]): Neighbor[] {
  return [...list].sort(
    (a, b) => a.distance - b.distance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

function parseScoreAnswers(
  labels: readonly ScoreAnswer[] | undefined,
  codeToPopcornId: ReadonlyMap<string, string>,
): Map<string, Map<string, string>> {
  const byMeasure = new Map<string, Map<string, string>>();
  if (!labels) return byMeasure;
  for (const ans of labels) {
    for (const item of ans.items) {
      const pid = codeToPopcornId.get(item.code);
      if (!pid) continue;
      const vals = [item.v0, item.v1, item.v2, item.v3];
      for (let i = 0; i < ans.keys.length && i < vals.length; i++) {
        const mid = ans.keys[i];
        const raw = vals[i];
        if (!mid || raw === undefined) continue;
        let m = byMeasure.get(mid);
        if (!m) {
          m = new Map();
          byMeasure.set(mid, m);
        }
        m.set(pid, raw.trim());
      }
    }
  }
  return byMeasure;
}

/**
 * Adds live Popcorns not yet in `spec` (in live order, cut to `POPCORN_MAX` and `CONVERSATION_MAX`)
 * and their new conversations (spec 4.8).
 */
export const placeNewNodes: PlaceNewNodes = (spec, live, vectors, labels) => {
  const existingPopcornIds = new Set(spec.popcorns.map((p) => p.id));
  const existingConvIds = new Set(spec.conversations.map((c) => c.id));

  // Select new Popcorns in live order, respecting POPCORN_MAX and CONVERSATION_MAX.
  const acceptedPopcornIds: string[] = [];
  const acceptedNewConvIds = new Set<string>();
  const acceptedNewConvOrder: string[] = [];
  let popcornCount = spec.popcorns.length;
  let convCount = spec.conversations.length;
  let hitCap = spec.meta.capped;

  for (const [pid, liveP] of live.popcorns) {
    if (existingPopcornIds.has(pid)) continue;
    if (popcornCount >= POPCORN_MAX) {
      hitCap = true;
      break;
    }
    if (!live.conversations.has(liveP.conversationId)) continue;

    if (
      !existingConvIds.has(liveP.conversationId) &&
      !acceptedNewConvIds.has(liveP.conversationId)
    ) {
      if (convCount >= CONVERSATION_MAX) {
        hitCap = true;
        continue;
      }
      acceptedNewConvIds.add(liveP.conversationId);
      acceptedNewConvOrder.push(liveP.conversationId);
      convCount++;
    }

    acceptedPopcornIds.push(pid);
    popcornCount++;
  }

  if (acceptedPopcornIds.length === 0) return spec;

  // Compute next codes without touching any existing code.
  let maxConvNum = 0;
  const convCodeById = new Map<string, string>();
  const maxPopSuffixByConv = new Map<string, number>();

  for (const c of spec.conversations) {
    convCodeById.set(c.id, c.code);
    const num = Number.parseInt(c.code, 10);
    if (Number.isFinite(num) && num > maxConvNum) maxConvNum = num;
    maxPopSuffixByConv.set(c.id, 0);
  }
  for (const p of spec.popcorns) {
    const suffix = Number.parseInt(p.code.split(".")[1] ?? "0", 10);
    const prev = maxPopSuffixByConv.get(p.conversationId) ?? 0;
    if (Number.isFinite(suffix) && suffix > prev) {
      maxPopSuffixByConv.set(p.conversationId, suffix);
    }
  }

  for (const cid of acceptedNewConvOrder) {
    maxConvNum++;
    const code = String(maxConvNum).padStart(2, "0");
    convCodeById.set(cid, code);
    maxPopSuffixByConv.set(cid, 0);
  }

  // Clone existing Popcorns so we can append new symmetric tree edges without mutating `spec`.
  const popcornNeighbors = new Map<string, Neighbor[]>(
    spec.popcorns.map((p) => [p.id, p.mstNeighbors.map((n) => ({ ...n }))]),
  );
  const existingPopcornById = new Map(spec.popcorns.map((p) => [p.id, p]));
  const existingPopcornIdList = spec.popcorns.map((p) => p.id);

  const newPopcorns: SpecPopcorn[] = [];
  const newPopcornsByConv = new Map<string, string[]>();
  const newPopcornCodeToId = new Map<string, string>();

  for (const pid of acceptedPopcornIds) {
    const liveP = live.popcorns.get(pid);
    if (!liveP) continue;
    const convCode = convCodeById.get(liveP.conversationId) ?? "01";
    const nextSuffix = (maxPopSuffixByConv.get(liveP.conversationId) ?? 0) + 1;
    maxPopSuffixByConv.set(liveP.conversationId, nextSuffix);
    const code = `${convCode}.${nextSuffix}`;
    newPopcornCodeToId.set(code, pid);

    // Nearest existing Popcorn by cosine distance (attaching as leaf keeps the tree one tree).
    const vec = vectors.get(pid) ?? [];
    let bestId = existingPopcornIdList[0] ?? "";
    let bestDist = Number.POSITIVE_INFINITY;
    for (const eid of existingPopcornIdList) {
      const d = cosineDistance(vec, vectors.get(eid) ?? []);
      if (d < bestDist || (d === bestDist && eid < bestId)) {
        bestDist = d;
        bestId = eid;
      }
    }
    const dist = round4(Number.isFinite(bestDist) ? bestDist : 1);
    const anchor = existingPopcornById.get(bestId);
    // A new Popcorn shares its anchor's theme, also when that is none of the above.
    const themeId = anchor ? anchor.themeId : (spec.themes[0]?.id ?? null);

    if (bestId) {
      popcornNeighbors.get(bestId)?.push({ id: pid, distance: dist });
      popcornNeighbors.set(pid, [{ id: bestId, distance: dist }]);
    } else {
      popcornNeighbors.set(pid, []);
    }

    newPopcorns.push({
      id: pid,
      code,
      conversationId: liveP.conversationId,
      rev: liveP.rev,
      themeId,
      mstNeighbors: bestId ? [{ id: bestId, distance: dist }] : [],
      echoes: [], // filled below across all Popcorns (existing + new)
    });

    const list = newPopcornsByConv.get(liveP.conversationId);
    if (list) list.push(pid);
    else newPopcornsByConv.set(liveP.conversationId, [pid]);
  }

  // Compute echoes for new Popcorns (up to 4 nearest from other conversations); existing echoes untouched.
  const allPopcornsForEcho = [
    ...spec.popcorns.map((p) => ({ id: p.id, conversationId: p.conversationId })),
    ...newPopcorns.map((p) => ({ id: p.id, conversationId: p.conversationId })),
  ];
  for (const np of newPopcorns) {
    const vec = vectors.get(np.id) ?? [];
    const cands: Neighbor[] = [];
    for (const other of allPopcornsForEcho) {
      if (other.id === np.id || other.conversationId === np.conversationId) continue;
      cands.push({
        id: other.id,
        distance: round4(cosineDistance(vec, vectors.get(other.id) ?? [])),
      });
    }
    np.echoes = sortNeighbors(cands).slice(0, 4);
  }

  const finalPopcorns: SpecPopcorn[] = [
    ...spec.popcorns.map((p) => ({
      ...p,
      mstNeighbors: sortNeighbors(popcornNeighbors.get(p.id) ?? []),
      echoes: p.echoes.map((e) => ({ ...e })),
    })),
    ...newPopcorns.map((p) => ({
      ...p,
      mstNeighbors: sortNeighbors(popcornNeighbors.get(p.id) ?? []),
    })),
  ];
  const popcornThemeById = new Map(finalPopcorns.map((p) => [p.id, p.themeId]));

  // Theme rank for deterministic conversation themeIds ordering.
  const themeOrder = new Map(spec.themes.map((t, idx) => [t.id, idx]));
  const firstThemeId = spec.themes[0]?.id ?? "t1";
  const themesForPopcorns = (pids: readonly string[], fallback: readonly string[]): string[] => {
    if (pids.length === 0) return fallback.length > 0 ? [...fallback] : [firstThemeId];
    const counts = new Map<string, number>();
    for (const pid of pids) {
      const tid = popcornThemeById.get(pid);
      if (tid) counts.set(tid, (counts.get(tid) ?? 0) + 1);
    }
    const ordered = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || (themeOrder.get(a[0]) ?? 0) - (themeOrder.get(b[0]) ?? 0))
      .map(([tid]) => tid);
    // Every Popcorn in none of the above: keep the conversation's stored themes.
    if (ordered.length > 0) return ordered;
    return fallback.length > 0 ? [...fallback] : [firstThemeId];
  };

  // Compute vectors for existing and new conversations (mean of their Popcorns).
  const convNeighbors = new Map<string, Neighbor[]>(
    spec.conversations.map((c) => [c.id, c.mstNeighbors.map((n) => ({ ...n }))]),
  );
  const existingConvVectors = new Map<string, number[]>();
  for (const c of spec.conversations) {
    const memberVecs = c.popcornIds
      .map((pid) => vectors.get(pid))
      .filter((v): v is readonly number[] => v !== undefined && v.length > 0);
    existingConvVectors.set(c.id, meanVector(memberVecs));
  }

  const newConvVectors = new Map<string, number[]>();
  const newConversations: SpecConversation[] = [];
  const existingConvIdList = spec.conversations.map((c) => c.id);

  for (const cid of acceptedNewConvOrder) {
    const liveC = live.conversations.get(cid);
    if (!liveC) continue;
    const pids = newPopcornsByConv.get(cid) ?? [];
    const memberVecs = pids
      .map((pid) => vectors.get(pid))
      .filter((v): v is readonly number[] => v !== undefined && v.length > 0);
    const cvec = meanVector(memberVecs);
    newConvVectors.set(cid, cvec);

    // Attach to nearest existing conversation as leaf (keeps conversation tree one tree).
    let bestId = existingConvIdList[0] ?? "";
    let bestDist = Number.POSITIVE_INFINITY;
    for (const eid of existingConvIdList) {
      const d = cosineDistance(cvec, existingConvVectors.get(eid) ?? []);
      if (d < bestDist || (d === bestDist && eid < bestId)) {
        bestDist = d;
        bestId = eid;
      }
    }
    const dist = round4(Number.isFinite(bestDist) ? bestDist : 1);
    if (bestId) {
      convNeighbors.get(bestId)?.push({ id: cid, distance: dist });
      convNeighbors.set(cid, [{ id: bestId, distance: dist }]);
    } else {
      convNeighbors.set(cid, []);
    }

    const themeIds = themesForPopcorns(pids, []);
    newConversations.push({
      id: cid,
      code: convCodeById.get(cid) ?? "01",
      ...(liveC.projectId ? { projectId: liveC.projectId } : {}),
      textKey: liveC.textKey,
      popcornIds: pids,
      themeIds,
      primaryThemeId: themeIds[0] ?? firstThemeId,
      mstNeighbors: bestId ? [{ id: bestId, distance: dist }] : [],
      similar: [],
    });
  }

  // Similar conversations for new conversations (3 nearest across all conversations).
  const allConvVectors = new Map<string, number[]>([
    ...existingConvVectors.entries(),
    ...newConvVectors.entries(),
  ]);
  for (const nc of newConversations) {
    const cvec = allConvVectors.get(nc.id) ?? [];
    const cands: Neighbor[] = [];
    for (const [otherId, ovec] of allConvVectors) {
      if (otherId === nc.id) continue;
      cands.push({ id: otherId, distance: round4(cosineDistance(cvec, ovec)) });
    }
    nc.similar = sortNeighbors(cands).slice(0, 3);
  }

  const touchedConvIds = new Set<string>(newPopcornsByConv.keys());
  const finalConversations: SpecConversation[] = [
    ...spec.conversations.map((c) => {
      const added = newPopcornsByConv.get(c.id);
      const popcornIds = added ? [...c.popcornIds, ...added] : [...c.popcornIds];
      const themeIds = added ? themesForPopcorns(popcornIds, c.themeIds) : [...c.themeIds];
      return {
        ...c,
        popcornIds,
        themeIds,
        primaryThemeId: themeIds[0] ?? c.primaryThemeId,
        mstNeighbors: sortNeighbors(convNeighbors.get(c.id) ?? []),
        similar: c.similar.map((s) => ({ ...s })),
      };
    }),
    ...newConversations.map((c) => ({
      ...c,
      mstNeighbors: sortNeighbors(convNeighbors.get(c.id) ?? []),
    })),
  ];

  // Update themes' popcornIds with new members (no prose changes).
  const newPopcornsByTheme = new Map<string, string[]>();
  for (const np of newPopcorns) {
    if (!np.themeId) continue;
    const list = newPopcornsByTheme.get(np.themeId);
    if (list) list.push(np.id);
    else newPopcornsByTheme.set(np.themeId, [np.id]);
  }
  const finalThemes = spec.themes.map((t) => {
    const added = newPopcornsByTheme.get(t.id);
    // New evidence was never assessed against this theme's proposition.
    if (!added) return { ...t };
    const { position: _position, ...base } = t;
    return { ...base, popcornIds: [...t.popcornIds, ...added] };
  });

  // Update views (frames.order, time bins, group orders).
  const newKinds = new Set<string>();
  for (const pid of acceptedPopcornIds) {
    const liveP = live.popcorns.get(pid);
    if (liveP) newKinds.add(liveP.kind);
  }
  const newTags = new Set<string>();
  const newDemoValuesByKey = new Map<string, Set<string>>();
  for (const cid of acceptedNewConvOrder) {
    const liveC = live.conversations.get(cid);
    if (!liveC) continue;
    for (const tag of liveC.tags) if (tag) newTags.add(tag);
    for (const d of liveC.demographics) {
      const val = d.value.trim();
      if (!val) continue;
      let set = newDemoValuesByKey.get(d.key);
      if (!set) {
        set = new Set();
        newDemoValuesByKey.set(d.key, set);
      }
      set.add(val);
    }
  }

  const updateDimension = (dim: Dimension): Dimension => {
    if (dim.kind === "score") return { ...dim };
    if (dim.kind === "time") {
      const bins = dim.bins.map((b) => ({ key: b.key, conversationIds: [...b.conversationIds] }));
      for (const cid of acceptedNewConvOrder) {
        const liveC = live.conversations.get(cid);
        if (!liveC) continue;
        const binKey = formatTimeBinKey(liveC.recordedAt, dim.bin, convCodeById.get(cid) ?? "01");
        const existing = bins.find((b) => b.key === binKey);
        if (existing) {
          existing.conversationIds.push(cid);
        } else if (bins.length < 24) {
          bins.push({ key: binKey, conversationIds: [cid] });
          bins.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        }
      }
      return { kind: "time", bin: dim.bin, bins };
    }
    if (!dim.order) return { ...dim };
    const order = [...dim.order];
    const seen = new Set(order);
    const appendMissing = (items: Iterable<string>) => {
      for (const item of items) {
        if (!seen.has(item) && order.length < 24) {
          seen.add(item);
          order.push(item);
        }
      }
    };
    if (dim.by === "kind") appendMissing(newKinds);
    else if (dim.by === "conversation") appendMissing(acceptedNewConvOrder);
    else if (dim.by === "tag") appendMissing(newTags);
    else if (dim.by === "demographic" && dim.key) {
      appendMissing(newDemoValuesByKey.get(dim.key) ?? []);
    }
    return { ...dim, order };
  };

  const finalViews: ViewSpec[] = spec.views.map((v) => {
    if (v.type === "frames") {
      return { ...v, order: [...v.order, ...acceptedNewConvOrder] };
    }
    if (v.type === "grid") {
      return {
        ...v,
        x: updateDimension(v.x),
        ...(v.y ? { y: updateDimension(v.y) } : {}),
      };
    }
    return { ...v };
  });

  // Update measures for new Popcorns and recompute conversations that gained Popcorns.
  const parsedLabels = parseScoreAnswers(labels, newPopcornCodeToId);
  const convById = new Map(finalConversations.map((c) => [c.id, c]));

  const finalMeasures: Measure[] = spec.measures.map((m) => {
    const rawMap = parsedLabels.get(m.id);

    if (m.type === "scale") {
      const scores: Record<string, number | null> = { ...m.scores };
      for (const np of newPopcorns) {
        const raw = rawMap?.get(np.id);
        scores[np.id] =
          raw !== undefined && raw in SCALE_LABEL_MAP ? (SCALE_LABEL_MAP[raw] ?? null) : null;
      }
      for (const cid of touchedConvIds) {
        const conv = convById.get(cid);
        if (conv) scores[cid] = aggregateConversationScale(conv.popcornIds, scores);
      }
      return { ...m, scores };
    }

    if (m.type === "triangle") {
      const positions: Record<string, TrianglePosition | null> = { ...m.positions };
      for (const np of newPopcorns) {
        const raw = rawMap?.get(np.id);
        positions[np.id] =
          raw !== undefined && raw !== "off" && TRIANGLE_SET.has(raw)
            ? (raw as TrianglePosition)
            : null;
      }
      for (const cid of touchedConvIds) {
        const conv = convById.get(cid);
        if (conv) positions[cid] = aggregateConversationTriangle(conv.popcornIds, positions);
      }
      return { ...m, positions };
    }

    const validBuckets = new Set(m.buckets.map((b) => b.id));
    const assignments: Record<string, string | null> = { ...m.assignments };
    for (const np of newPopcorns) {
      const raw = rawMap?.get(np.id);
      assignments[np.id] = raw !== undefined && validBuckets.has(raw) ? raw : null;
    }
    for (const cid of touchedConvIds) {
      const conv = convById.get(cid);
      if (conv) assignments[cid] = aggregateConversationCategory(conv.popcornIds, assignments);
    }
    return { ...m, assignments };
  });

  // Update host.conversationIds with new conversations.
  const hostConversationIds: Record<string, string> = { ...spec.host.conversationIds };
  for (const cid of acceptedNewConvOrder) {
    const liveC = live.conversations.get(cid);
    if (liveC) hostConversationIds[cid] = liveC.dbId;
  }

  return {
    ...spec,
    meta: {
      ...spec.meta,
      capped: hitCap,
    },
    popcorns: finalPopcorns,
    conversations: finalConversations,
    themes: finalThemes,
    subsetTrees: buildSubsetTrees(finalConversations, finalThemes, vectors),
    measures: finalMeasures,
    views: finalViews,
    host: {
      ...spec.host,
      conversationIds: hostConversationIds,
    },
  };
};
