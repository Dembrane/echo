/**
 * Scoring aggregation, embedding pre-filter/fallback, and signal checks (spec 4.4, 4.5).
 *
 * Every numeric threshold of spec 4.4 and 4.5 is a named constant at the top of this file.
 */
import {
  MIN_GROUP,
  type ReportV2Spec,
  type Signal,
  TRIANGLE_POSITIONS,
  type TrianglePosition,
} from "./contract";
import { cosineDistance, round4 } from "./geometry";
import type {
  AggregateLabels,
  AnchorTexts,
  Candidate,
  CandidateValues,
  CheckedCandidate,
  CheckSignals,
  DimensionRef,
  MeasuredCandidate,
  MeasureValues,
  PrefilterOff,
  SourceConversation,
  SourcePopcorn,
  SourceSnapshot,
} from "./types";
import { cacheGroupOrder, cacheTimelineBins, computeTimeBins } from "./views";

// --- Named thresholds (spec 4.4 and 4.5) ---

/** Quantile of least-relevant Popcorns pre-filtered to "off" when embeddings exist (4.4). */
export const PREFILTER_OFF_QUANTILE = 0.2;
/** Quantile below which the categories embedding fallback leaves a Popcorn unassigned (4.4). */
export const CATEGORIES_FALLBACK_OFF_QUANTILE = 0.2;

/** Scale check thresholds (4.5). */
export const SCALE_MIN_LABELLED = 0.8;
export const SCALE_MIN_ON_AXIS = 0.4;
export const SCALE_MIN_SIDE = 0.1;
export const SCALE_MIN_DISTINCT_SCORES = 3;

/** 2D scale check thresholds (4.5). */
export const SCALE_2D_MIN_BOTH = 0.3;
export const SCALE_2D_MAX_ABS_CORR = 0.85;
export const SCALE_2D_MIN_QUADRANTS = 3;
export const SCALE_2D_QUADRANT_MIN_COUNT = 2;
export const SCALE_2D_QUADRANT_MIN_SHARE = 0.05;

/** Triangle check thresholds (4.5). */
export const TRIANGLE_MIN_LABELLED = 0.8;
export const TRIANGLE_MIN_PLACED = 0.4;
export const TRIANGLE_MIN_POLE_WEIGHT = 0.15;
export const TRIANGLE_MAX_SINGLE_POSITION = 0.6;

/** Categories check thresholds (4.5). */
export const CATEGORIES_MIN_LABELLED = 0.8;
export const CATEGORIES_MIN_BUCKET_SIZE = 3;
export const CATEGORIES_MIN_BUCKETS = 3;
export const CATEGORIES_MAX_BUCKET_SHARE = 0.6;
export const CATEGORIES_MAX_UNASSIGNED = 0.25;

/** Matrix check thresholds (4.5). */
export const MATRIX_MIN_POPCORNS = 20;
export const MATRIX_MIN_GROUP_POPCORNS = 3;
export const MATRIX_MIN_GROUP_CONVERSATIONS = MIN_GROUP;
export const MATRIX_MIN_GROUPS_PER_SIDE = 2;
export const MATRIX_MIN_CELL_SUPPORT = 4;
export const MATRIX_MIN_CELL_LIFT = 1.5;

/** Timeline check thresholds (4.5). */
export const TIMELINE_MIN_BIN_POPCORNS = 3;
export const TIMELINE_MIN_QUALIFYING_BINS = 3;

const SCALE_LABEL_MAP: Readonly<Record<string, number | null>> = {
  "-2": -1,
  "-1": -0.5,
  "0": 0,
  "1": 0.5,
  "2": 1,
  off: null,
};

const TRIANGLE_SET = new Set<string>(TRIANGLE_POSITIONS);

/** Tracks which Popcorn node ids received an explicit label (including "off"/"other") per MeasureValues. */
const labelledPopcornsByValues = new WeakMap<MeasureValues, ReadonlySet<string>>();

/** Canonical anchor text for a category bucket (label plus description). */
export function bucketAnchorText(bucket: { label: string; description: string }): string {
  const desc = bucket.description.trim();
  return desc ? `${bucket.label}: ${desc}` : bucket.label;
}

/**
 * Lists the distinct anchor texts to embed for all measured candidates (spec 4.4):
 * pole labels for scale/triangle, and label plus description for category buckets.
 */
export const anchorTexts: AnchorTexts = (candidates) => {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (text: string) => {
    if (!text || seen.has(text)) return;
    seen.add(text);
    out.push(text);
  };

  for (const c of candidates) {
    if (c.type === "scale") {
      add(c.left);
      add(c.right);
    } else if (c.type === "triangle") {
      add(c.poles[0]);
      add(c.poles[1]);
      add(c.poles[2]);
    } else {
      for (const b of c.buckets) add(bucketAnchorText(b));
    }
  }
  return out;
};

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  return 1 - cosineDistance(a, b);
}

/**
 * For each scale and triangle candidate, returns the `PREFILTER_OFF_QUANTILE` least relevant
 * Popcorn node ids by highest cosine similarity to the candidate's anchors (spec 4.4).
 */
export const prefilterOff: PrefilterOff = (candidates, assist) => {
  const out = new Map<string, ReadonlySet<string>>();
  if (PREFILTER_OFF_QUANTILE <= 0 || assist.popcorns.size === 0) {
    for (const c of candidates) {
      if (c.type === "scale" || c.type === "triangle") out.set(c.key, new Set());
    }
    return out;
  }

  for (const c of candidates) {
    if (c.type !== "scale" && c.type !== "triangle") continue;
    const anchorLabels = c.type === "scale" ? [c.left, c.right] : [...c.poles];
    const anchorVecs = anchorLabels
      .map((t) => assist.anchors.get(t))
      .filter((v): v is readonly number[] => v !== undefined && v.length > 0);
    if (anchorVecs.length === 0) {
      out.set(c.key, new Set());
      continue;
    }

    const scored: { id: string; rel: number }[] = [];
    for (const [id, vec] of assist.popcorns) {
      let best = Number.NEGATIVE_INFINITY;
      for (const av of anchorVecs) {
        const sim = cosineSimilarity(vec, av);
        if (sim > best) best = sim;
      }
      scored.push({ id, rel: best });
    }

    scored.sort((a, b) => a.rel - b.rel || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const cut = Math.floor(scored.length * PREFILTER_OFF_QUANTILE);
    out.set(c.key, new Set(scored.slice(0, cut).map((s) => s.id)));
  }

  return out;
};

/** Computes conversation scale score from its Popcorns (mean when >= half scored, else null). */
export function aggregateConversationScale(
  popcornIds: readonly string[],
  scores: Readonly<Record<string, number | null>>,
): number | null {
  const total = popcornIds.length;
  if (total === 0) return null;
  const scored: number[] = [];
  for (const pid of popcornIds) {
    const s = scores[pid];
    if (s !== null && s !== undefined) scored.push(s);
  }
  if (scored.length * 2 < total) return null;
  const sum = scored.reduce((acc, v) => acc + v, 0);
  return round4(sum / scored.length);
}

/** Computes conversation triangle position from its Popcorns (mode; tie -> "abc"; < half -> null). */
export function aggregateConversationTriangle(
  popcornIds: readonly string[],
  positions: Readonly<Record<string, TrianglePosition | null>>,
): TrianglePosition | null {
  const total = popcornIds.length;
  if (total === 0) return null;
  const counts = new Map<TrianglePosition, number>();
  let placed = 0;
  for (const pid of popcornIds) {
    const pos = positions[pid];
    if (pos !== null && pos !== undefined) {
      placed++;
      counts.set(pos, (counts.get(pos) ?? 0) + 1);
    }
  }
  if (placed * 2 < total) return null;
  let bestPos: TrianglePosition = "abc";
  let bestCount = 0;
  let tied = false;
  for (const [pos, count] of counts) {
    if (count > bestCount) {
      bestCount = count;
      bestPos = pos;
      tied = false;
    } else if (count === bestCount) {
      tied = true;
    }
  }
  return tied ? "abc" : bestPos;
}

/** Computes conversation category bucket from its Popcorns (mode; tie -> lower id; < half -> null). */
export function aggregateConversationCategory(
  popcornIds: readonly string[],
  assignments: Readonly<Record<string, string | null>>,
): string | null {
  const total = popcornIds.length;
  if (total === 0) return null;
  const counts = new Map<string, number>();
  let assigned = 0;
  for (const pid of popcornIds) {
    const bid = assignments[pid];
    if (bid !== null && bid !== undefined) {
      assigned++;
      counts.set(bid, (counts.get(bid) ?? 0) + 1);
    }
  }
  if (assigned * 2 < total) return null;
  let bestId: string | null = null;
  let bestCount = 0;
  for (const [bid, count] of counts) {
    if (count > bestCount || (count === bestCount && bestId !== null && bid < bestId)) {
      bestCount = count;
      bestId = bid;
    }
  }
  return bestId;
}

/**
 * Turns batched model score answers into `MeasureValues` for every Popcorn and Conversation,
 * applying the categories embedding fallback on missing Popcorns when `assist` is provided (4.4).
 */
export const aggregateLabels: AggregateLabels = (spec, candidates, answers, assist) => {
  const popcornByCode = new Map(spec.popcorns.map((p) => [p.code, p.id]));
  const rawByCandidate = new Map<string, Map<string, string>>();
  for (const c of candidates) rawByCandidate.set(c.key, new Map());

  for (const ans of answers) {
    for (const item of ans.items) {
      const pid = popcornByCode.get(item.code);
      if (!pid) continue;
      const vals = [item.v0, item.v1, item.v2, item.v3];
      for (let i = 0; i < ans.keys.length && i < vals.length; i++) {
        const key = ans.keys[i];
        const raw = vals[i];
        if (!key || raw === undefined) continue;
        rawByCandidate.get(key)?.set(pid, raw.trim());
      }
    }
  }

  const out = new Map<string, MeasureValues>();

  for (const c of candidates) {
    const rawMap = rawByCandidate.get(c.key) ?? new Map<string, string>();
    const labelled = new Set<string>();

    if (c.type === "scale") {
      const scores: Record<string, number | null> = {};
      for (const p of spec.popcorns) {
        const raw = rawMap.get(p.id);
        if (raw !== undefined && raw in SCALE_LABEL_MAP) {
          labelled.add(p.id);
          scores[p.id] = SCALE_LABEL_MAP[raw] ?? null;
        } else {
          scores[p.id] = null;
        }
      }
      for (const conv of spec.conversations) {
        scores[conv.id] = aggregateConversationScale(conv.popcornIds, scores);
      }
      const mv: MeasureValues = { type: "scale", scores };
      labelledPopcornsByValues.set(mv, labelled);
      out.set(c.key, mv);
    } else if (c.type === "triangle") {
      const positions: Record<string, TrianglePosition | null> = {};
      for (const p of spec.popcorns) {
        const raw = rawMap.get(p.id);
        if (raw === "off") {
          labelled.add(p.id);
          positions[p.id] = null;
        } else if (raw !== undefined && TRIANGLE_SET.has(raw)) {
          labelled.add(p.id);
          positions[p.id] = raw as TrianglePosition;
        } else {
          positions[p.id] = null;
        }
      }
      for (const conv of spec.conversations) {
        positions[conv.id] = aggregateConversationTriangle(conv.popcornIds, positions);
      }
      const mv: MeasureValues = { type: "triangle", positions };
      labelledPopcornsByValues.set(mv, labelled);
      out.set(c.key, mv);
    } else {
      const validBucketIds = new Set(c.buckets.map((_, idx) => `b${idx + 1}`));
      const assignments: Record<string, string | null> = {};

      for (const p of spec.popcorns) {
        const raw = rawMap.get(p.id);
        if (raw === "other") {
          labelled.add(p.id);
          assignments[p.id] = null;
        } else if (raw !== undefined && validBucketIds.has(raw)) {
          labelled.add(p.id);
          assignments[p.id] = raw;
        } else {
          assignments[p.id] = null;
        }
      }

      // Categories embedding fallback for unlabelled Popcorns when assist is provided (4.4).
      if (assist && labelled.size < spec.popcorns.length) {
        const bucketAnchors = c.buckets
          .map((b, idx) => ({
            id: `b${idx + 1}`,
            vec: assist.anchors.get(bucketAnchorText(b)),
          }))
          .filter(
            (b): b is { id: string; vec: readonly number[] } =>
              b.vec !== undefined && b.vec.length > 0,
          );

        if (bucketAnchors.length > 0) {
          const allBest: { id: string; bestBucket: string; bestSim: number }[] = [];
          for (const p of spec.popcorns) {
            const pvec = assist.popcorns.get(p.id);
            if (!pvec || pvec.length === 0) continue;
            let bestBucket = bucketAnchors[0]?.id ?? "b1";
            let bestSim = Number.NEGATIVE_INFINITY;
            for (const ba of bucketAnchors) {
              const sim = cosineSimilarity(pvec, ba.vec);
              if (sim > bestSim) {
                bestSim = sim;
                bestBucket = ba.id;
              }
            }
            allBest.push({ id: p.id, bestBucket, bestSim });
          }

          if (allBest.length > 0) {
            const sorted = [...allBest].sort(
              (a, b) => a.bestSim - b.bestSim || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
            );
            const cutCount = Math.floor(sorted.length * CATEGORIES_FALLBACK_OFF_QUANTILE);
            const lowIds = new Set(sorted.slice(0, cutCount).map((e) => e.id));
            const bestById = new Map(allBest.map((e) => [e.id, e]));

            for (const p of spec.popcorns) {
              if (labelled.has(p.id)) continue;
              const entry = bestById.get(p.id);
              if (!entry) continue;
              labelled.add(p.id);
              assignments[p.id] = lowIds.has(p.id) ? null : entry.bestBucket;
            }
          }
        }
      }

      for (const conv of spec.conversations) {
        assignments[conv.id] = aggregateConversationCategory(conv.popcornIds, assignments);
      }

      const mv: MeasureValues = { type: "categories", assignments };
      labelledPopcornsByValues.set(mv, labelled);
      out.set(c.key, mv);
    }
  }

  return out;
};

function labelledCountFor(mv: MeasureValues, popcornIds: readonly string[]): number {
  const tracked = labelledPopcornsByValues.get(mv);
  if (tracked) {
    let count = 0;
    for (const id of popcornIds) {
      if (tracked.has(id)) count++;
    }
    return count;
  }
  const record =
    mv.type === "scale" ? mv.scores : mv.type === "triangle" ? mv.positions : mv.assignments;
  let count = 0;
  for (const id of popcornIds) {
    if (id in record) count++;
  }
  return count;
}

function pearsonAbs(pairs: readonly [number, number][]): number {
  const m = pairs.length;
  if (m < 2) return 1;
  let sumX = 0;
  let sumY = 0;
  for (const [x, y] of pairs) {
    sumX += x;
    sumY += y;
  }
  const meanX = sumX / m;
  const meanY = sumY / m;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (const [x, y] of pairs) {
    const dx = x - meanX;
    const dy = y - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  if (denX === 0 || denY === 0) return 1;
  return Math.abs(num / Math.sqrt(denX * denY));
}

export interface MatrixBestCell {
  readonly row: string;
  readonly column: string;
  readonly count: number;
  readonly lift: number;
  readonly popcornIds: string[];
}

/**
 * Resolves group keys for every Popcorn on a matrix dimension ref, returning the qualifying
 * groups (ordered by size descending) and each Popcorn's membership in them.
 */
export function resolveMatrixDimension(
  ref: DimensionRef,
  spec: ReportV2Spec,
  sourcePopcornByNodeId: ReadonlyMap<string, SourcePopcorn>,
  sourceConvByNodeId: ReadonlyMap<string, SourceConversation>,
  categoryValuesByKey: ReadonlyMap<string, Record<string, string | null>>,
): {
  groups: string[];
  popcornsInGroup: Map<string, Set<string>>;
} | null {
  const byGroupPopcorns = new Map<string, Set<string>>();
  const byGroupConvs = new Map<string, Set<string>>();

  const add = (group: string, pid: string, cid: string) => {
    let pset = byGroupPopcorns.get(group);
    if (!pset) {
      pset = new Set();
      byGroupPopcorns.set(group, pset);
    }
    pset.add(pid);
    let cset = byGroupConvs.get(group);
    if (!cset) {
      cset = new Set();
      byGroupConvs.set(group, cset);
    }
    cset.add(cid);
  };

  if (ref === "theme") {
    for (const p of spec.popcorns) if (p.themeId) add(p.themeId, p.id, p.conversationId);
  } else if (ref === "kind") {
    for (const p of spec.popcorns) {
      const sp = sourcePopcornByNodeId.get(p.id);
      if (sp) add(sp.kind, p.id, p.conversationId);
    }
  } else if (ref === "tag") {
    for (const p of spec.popcorns) {
      const sc = sourceConvByNodeId.get(p.conversationId);
      if (!sc) continue;
      for (const tag of sc.tags) {
        if (tag) add(tag, p.id, p.conversationId);
      }
    }
  } else if (ref.startsWith("demographic:")) {
    const key = ref.slice("demographic:".length);
    for (const p of spec.popcorns) {
      const sc = sourceConvByNodeId.get(p.conversationId);
      if (!sc) continue;
      for (const d of sc.demographics) {
        const val = d.value.trim();
        if (d.key === key && val) add(val, p.id, p.conversationId);
      }
    }
  } else if (ref.startsWith("category:")) {
    const candKey = ref.slice("category:".length);
    const assignments = categoryValuesByKey.get(candKey);
    if (!assignments) return null;
    for (const p of spec.popcorns) {
      const bid = assignments[p.id];
      if (bid) add(bid, p.id, p.conversationId);
    }
  } else {
    return null;
  }

  const byConvCount = ref === "tag" || ref.startsWith("demographic:");
  const qualifying: string[] = [];
  const filteredPopcorns = new Map<string, Set<string>>();

  for (const [group, pset] of byGroupPopcorns) {
    if (byConvCount) {
      const cCount = byGroupConvs.get(group)?.size ?? 0;
      if (cCount < MATRIX_MIN_GROUP_CONVERSATIONS) continue;
    } else {
      if (pset.size < MATRIX_MIN_GROUP_POPCORNS) continue;
    }
    qualifying.push(group);
    filteredPopcorns.set(group, pset);
  }

  qualifying.sort(
    (a, b) =>
      (filteredPopcorns.get(b)?.size ?? 0) - (filteredPopcorns.get(a)?.size ?? 0) ||
      (a < b ? -1 : a > b ? 1 : 0),
  );

  return { groups: qualifying, popcornsInGroup: filteredPopcorns };
}

/**
 * Evaluates a matrix over `x` and `y` groups and finds the best cell (highest lift with
 * support >= MATRIX_MIN_CELL_SUPPORT and lift >= MATRIX_MIN_CELL_LIFT).
 */
export function evaluateMatrixCells(
  n: number,
  xGroups: readonly string[],
  xPopcorns: ReadonlyMap<string, ReadonlySet<string>>,
  yGroups: readonly string[],
  yPopcorns: ReadonlyMap<string, ReadonlySet<string>>,
): MatrixBestCell | null {
  let best: MatrixBestCell | null = null;
  for (const rx of xGroups) {
    const xSet = xPopcorns.get(rx);
    if (!xSet || xSet.size === 0) continue;
    for (const cy of yGroups) {
      const ySet = yPopcorns.get(cy);
      if (!ySet || ySet.size === 0) continue;
      const cellPopcorns: string[] = [];
      for (const pid of xSet) {
        if (ySet.has(pid)) cellPopcorns.push(pid);
      }
      const support = cellPopcorns.length;
      if (support < MATRIX_MIN_CELL_SUPPORT) continue;
      const lift = (support * n) / (xSet.size * ySet.size);
      if (lift < MATRIX_MIN_CELL_LIFT) continue;
      if (
        best === null ||
        lift > best.lift ||
        (lift === best.lift && support > best.count) ||
        (lift === best.lift &&
          support === best.count &&
          (rx < best.row || (rx === best.row && cy < best.column)))
      ) {
        best = { row: rx, column: cy, count: support, lift, popcornIds: cellPopcorns };
      }
    }
  }
  return best;
}

/** Builds node-id keyed lookups from `SourceSnapshot` via `spec.host.conversationIds`. */
export function buildSourceNodeMaps(
  spec: ReportV2Spec,
  source: SourceSnapshot,
): {
  sourceConvByNodeId: Map<string, SourceConversation>;
  sourcePopcornByNodeId: Map<string, SourcePopcorn>;
} {
  const sourceConvByDbId = new Map(source.conversations.map((c) => [c.conversationId, c]));
  const sourceConvByNodeId = new Map<string, SourceConversation>();
  const sourcePopcornByNodeId = new Map<string, SourcePopcorn>();

  const sourcePopcornsByDbConv = new Map<string, SourcePopcorn[]>();
  for (const sp of source.popcorns) {
    const list = sourcePopcornsByDbConv.get(sp.conversationId);
    if (list) list.push(sp);
    else sourcePopcornsByDbConv.set(sp.conversationId, [sp]);
  }

  for (const conv of spec.conversations) {
    const dbId = spec.host.conversationIds[conv.id];
    if (!dbId) continue;
    const sc = sourceConvByDbId.get(dbId);
    if (sc) sourceConvByNodeId.set(conv.id, sc);

    // Match spec popcorns in this conversation to source popcorns in the same deterministic order.
    const rawPopcorns = [...(sourcePopcornsByDbConv.get(dbId) ?? [])].sort((a, b) => {
      const ra = a.importanceRank ?? Number.MAX_SAFE_INTEGER;
      const rb = b.importanceRank ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return a.popcornId < b.popcornId ? -1 : a.popcornId > b.popcornId ? 1 : 0;
    });
    for (let i = 0; i < conv.popcornIds.length && i < rawPopcorns.length; i++) {
      const pid = conv.popcornIds[i];
      const sp = rawPopcorns[i];
      if (pid && sp) sourcePopcornByNodeId.set(pid, sp);
    }
  }

  return { sourceConvByNodeId, sourcePopcornByNodeId };
}

/**
 * Checks every candidate against the rules of spec 4.5.
 * Never throws: a throwing check drops that candidate.
 */
export const checkSignals: CheckSignals = (spec, source, candidates, values) => {
  const n = spec.popcorns.length;
  const popcornIds = spec.popcorns.map((p) => p.id);
  const { sourceConvByNodeId, sourcePopcornByNodeId } = buildSourceNodeMaps(spec, source);

  // Evaluate measured candidates first so scale_2d and category matrices know which ones held.
  const resultsByKey = new Map<string, CheckedCandidate>();
  const keptCategoryAssignments = new Map<string, Record<string, string | null>>();

  const checkMeasured = (c: MeasuredCandidate): CheckedCandidate => {
    const mv = values.get(c.key);
    if (c.type === "scale") {
      if (!mv || mv.type !== "scale" || n === 0) {
        return {
          candidate: c,
          signal: {
            holds: false,
            metric: "coverage",
            value: 0,
            metrics: { labelled: 0, left: 0, right: 0, distinct: 0 },
          },
        };
      }
      const labelledShare = labelledCountFor(mv, popcornIds) / n;
      let on = 0;
      let left = 0;
      let right = 0;
      const distinct = new Set<number>();
      for (const pid of popcornIds) {
        const s = mv.scores[pid];
        if (s !== null && s !== undefined) {
          on++;
          distinct.add(s);
          if (s < 0) left++;
          else if (s > 0) right++;
        }
      }
      const coverage = on / n;
      const leftShare = left / n;
      const rightShare = right / n;
      const holds =
        labelledShare >= SCALE_MIN_LABELLED &&
        coverage >= SCALE_MIN_ON_AXIS &&
        leftShare >= SCALE_MIN_SIDE &&
        rightShare >= SCALE_MIN_SIDE &&
        distinct.size >= SCALE_MIN_DISTINCT_SCORES;
      return {
        candidate: c,
        signal: {
          holds,
          metric: "coverage",
          value: round4(coverage),
          metrics: {
            labelled: round4(labelledShare),
            left: round4(leftShare),
            right: round4(rightShare),
            distinct: distinct.size,
          },
        },
        values: mv,
      };
    }

    if (c.type === "triangle") {
      if (!mv || mv.type !== "triangle" || n === 0) {
        return {
          candidate: c,
          signal: {
            holds: false,
            metric: "coverage",
            value: 0,
            metrics: { labelled: 0, minPole: 0, maxPos: 1 },
          },
        };
      }
      const labelledShare = labelledCountFor(mv, popcornIds) / n;
      let placed = 0;
      let wa = 0;
      let wb = 0;
      let wc = 0;
      const posCounts = new Map<TrianglePosition, number>();

      for (const pid of popcornIds) {
        const pos = mv.positions[pid];
        if (!pos) continue;
        placed++;
        posCounts.set(pos, (posCounts.get(pos) ?? 0) + 1);
        if (pos === "a") wa += 1;
        else if (pos === "b") wb += 1;
        else if (pos === "c") wc += 1;
        else if (pos === "ab") {
          wa += 0.5;
          wb += 0.5;
        } else if (pos === "ac") {
          wa += 0.5;
          wc += 0.5;
        } else if (pos === "bc") {
          wb += 0.5;
          wc += 0.5;
        } else {
          wa += 1 / 3;
          wb += 1 / 3;
          wc += 1 / 3;
        }
      }

      const coverage = placed / n;
      const minPole = placed > 0 ? Math.min(wa, wb, wc) / placed : 0;
      let maxPosCount = 0;
      for (const count of posCounts.values()) {
        if (count > maxPosCount) maxPosCount = count;
      }
      const maxPos = placed > 0 ? maxPosCount / placed : 1;

      const holds =
        labelledShare >= TRIANGLE_MIN_LABELLED &&
        coverage >= TRIANGLE_MIN_PLACED &&
        minPole >= TRIANGLE_MIN_POLE_WEIGHT &&
        maxPos <= TRIANGLE_MAX_SINGLE_POSITION;

      return {
        candidate: c,
        signal: {
          holds,
          metric: "coverage",
          value: round4(coverage),
          metrics: {
            labelled: round4(labelledShare),
            minPole: round4(minPole),
            maxPos: round4(maxPos),
          },
        },
        values: mv,
      };
    }

    // categories
    if (!mv || mv.type !== "categories" || n === 0) {
      return {
        candidate: c,
        signal: {
          holds: false,
          metric: "largest",
          value: 1,
          metrics: { labelled: 0, buckets: 0, unassigned: 1 },
        },
      };
    }
    const labelledShare = labelledCountFor(mv, popcornIds) / n;
    const rawCounts = new Map<string, number>();
    for (const pid of popcornIds) {
      const bid = mv.assignments[pid];
      if (bid) rawCounts.set(bid, (rawCounts.get(bid) ?? 0) + 1);
    }

    // Empty buckets with fewer than CATEGORIES_MIN_BUCKET_SIZE Popcorns into none.
    const survivingBuckets = new Set<string>();
    for (const [bid, count] of rawCounts) {
      if (count >= CATEGORIES_MIN_BUCKET_SIZE) survivingBuckets.add(bid);
    }

    const cleanedAssignments: Record<string, string | null> = {};
    const finalCounts = new Map<string, number>();
    let unassigned = 0;
    for (const pid of popcornIds) {
      const bid = mv.assignments[pid];
      if (bid && survivingBuckets.has(bid)) {
        cleanedAssignments[pid] = bid;
        finalCounts.set(bid, (finalCounts.get(bid) ?? 0) + 1);
      } else {
        cleanedAssignments[pid] = null;
        unassigned++;
      }
    }
    for (const conv of spec.conversations) {
      cleanedAssignments[conv.id] = aggregateConversationCategory(
        conv.popcornIds,
        cleanedAssignments,
      );
    }

    let largestCount = 0;
    for (const count of finalCounts.values()) {
      if (count > largestCount) largestCount = count;
    }
    const largestShare = largestCount / n;
    const unassignedShare = unassigned / n;
    const remainingBuckets = survivingBuckets.size;

    const holds =
      labelledShare >= CATEGORIES_MIN_LABELLED &&
      remainingBuckets >= CATEGORIES_MIN_BUCKETS &&
      largestShare <= CATEGORIES_MAX_BUCKET_SHARE &&
      unassignedShare <= CATEGORIES_MAX_UNASSIGNED;

    if (holds) {
      keptCategoryAssignments.set(c.key, cleanedAssignments);
    }

    return {
      candidate: c,
      signal: {
        holds,
        metric: "largest",
        value: round4(largestShare),
        metrics: {
          labelled: round4(labelledShare),
          buckets: remainingBuckets,
          unassigned: round4(unassignedShare),
        },
      },
      values: { type: "categories", assignments: cleanedAssignments },
    };
  };

  // Pass 1: measured candidates.
  for (const c of candidates) {
    if (c.type !== "scale" && c.type !== "triangle" && c.type !== "categories") continue;
    try {
      resultsByKey.set(c.key, checkMeasured(c));
    } catch {
      // A throwing check drops that candidate (spec 4.5).
    }
  }

  // Pass 2: composite and structural candidates.
  for (const c of candidates) {
    if (c.type === "scale" || c.type === "triangle" || c.type === "categories") continue;
    try {
      if (c.type === "scale_2d") {
        const rx = resultsByKey.get(c.x);
        const ry = resultsByKey.get(c.y);
        const bothHold = Boolean(
          rx?.signal.holds &&
            ry?.signal.holds &&
            rx.values?.type === "scale" &&
            ry.values?.type === "scale",
        );
        if (
          !bothHold ||
          !rx?.values ||
          !ry?.values ||
          rx.values.type !== "scale" ||
          ry.values.type !== "scale" ||
          n === 0
        ) {
          resultsByKey.set(c.key, {
            candidate: c,
            signal: {
              holds: false,
              metric: "coverage",
              value: 0,
              metrics: { absCorr: 1, quadrants: 0 },
            },
          });
          continue;
        }
        const pairs: [number, number][] = [];
        const quads = [0, 0, 0, 0];
        for (const pid of popcornIds) {
          const sx = rx.values.scores[pid];
          const sy = ry.values.scores[pid];
          if (sx === null || sx === undefined || sy === null || sy === undefined) continue;
          pairs.push([sx, sy]);
          if (sx < 0 && sy < 0) quads[0] = (quads[0] ?? 0) + 1;
          else if (sx < 0 && sy > 0) quads[1] = (quads[1] ?? 0) + 1;
          else if (sx > 0 && sy < 0) quads[2] = (quads[2] ?? 0) + 1;
          else if (sx > 0 && sy > 0) quads[3] = (quads[3] ?? 0) + 1;
        }
        const coverage = pairs.length / n;
        const absCorr = pearsonAbs(pairs);
        const minQuad = Math.max(SCALE_2D_QUADRANT_MIN_COUNT, SCALE_2D_QUADRANT_MIN_SHARE * n);
        const qualifyingQuadrants = quads.filter((q) => q >= minQuad).length;
        const holds =
          coverage >= SCALE_2D_MIN_BOTH &&
          absCorr < SCALE_2D_MAX_ABS_CORR &&
          qualifyingQuadrants >= SCALE_2D_MIN_QUADRANTS;
        resultsByKey.set(c.key, {
          candidate: c,
          signal: {
            holds,
            metric: "coverage",
            value: round4(coverage),
            metrics: { absCorr: round4(absCorr), quadrants: qualifyingQuadrants },
          },
        });
      } else if (c.type === "matrix") {
        if (n < MATRIX_MIN_POPCORNS) {
          resultsByKey.set(c.key, {
            candidate: c,
            signal: {
              holds: false,
              metric: "lift",
              value: 0,
              metrics: { support: 0, xGroups: 0, yGroups: 0 },
            },
          });
          continue;
        }
        const xRes = resolveMatrixDimension(
          c.x,
          spec,
          sourcePopcornByNodeId,
          sourceConvByNodeId,
          keptCategoryAssignments,
        );
        const yRes = resolveMatrixDimension(
          c.y,
          spec,
          sourcePopcornByNodeId,
          sourceConvByNodeId,
          keptCategoryAssignments,
        );
        if (
          !xRes ||
          !yRes ||
          xRes.groups.length < MATRIX_MIN_GROUPS_PER_SIDE ||
          yRes.groups.length < MATRIX_MIN_GROUPS_PER_SIDE
        ) {
          resultsByKey.set(c.key, {
            candidate: c,
            signal: {
              holds: false,
              metric: "lift",
              value: 0,
              metrics: {
                support: 0,
                xGroups: xRes?.groups.length ?? 0,
                yGroups: yRes?.groups.length ?? 0,
              },
            },
          });
          continue;
        }
        cacheGroupOrder(c, { xOrder: xRes.groups, yOrder: yRes.groups });
        const best = evaluateMatrixCells(
          n,
          xRes.groups,
          xRes.popcornsInGroup,
          yRes.groups,
          yRes.popcornsInGroup,
        );
        const signal: Signal = best
          ? {
              holds: true,
              metric: "lift",
              value: round4(best.lift),
              metrics: {
                support: best.count,
                xGroups: xRes.groups.length,
                yGroups: yRes.groups.length,
              },
            }
          : {
              holds: false,
              metric: "lift",
              value: 0,
              metrics: {
                support: 0,
                xGroups: xRes.groups.length,
                yGroups: yRes.groups.length,
              },
            };
        resultsByKey.set(c.key, { candidate: c, signal });
      } else if (c.type === "timeline") {
        const computed = computeTimeBins(spec, source);
        if (!computed || computed.bins.length < 2) {
          resultsByKey.set(c.key, {
            candidate: c,
            signal: { holds: false, metric: "bins", value: 0, metrics: { totalBins: 0 } },
          });
          continue;
        }
        cacheTimelineBins(c, spec, computed);
        const popcornsPerConv = new Map(
          spec.conversations.map((cv) => [cv.id, cv.popcornIds.length]),
        );
        let qualifyingBins = 0;
        for (const b of computed.bins) {
          let count = 0;
          for (const cid of b.conversationIds) count += popcornsPerConv.get(cid) ?? 0;
          if (count >= TIMELINE_MIN_BIN_POPCORNS) qualifyingBins++;
        }
        const holds = qualifyingBins >= TIMELINE_MIN_QUALIFYING_BINS;
        resultsByKey.set(c.key, {
          candidate: c,
          signal: {
            holds,
            metric: "bins",
            value: qualifyingBins,
            metrics: { totalBins: computed.bins.length },
          },
        });
      } else if (c.type === "bridge") {
        resultsByKey.set(c.key, {
          candidate: c,
          signal: { holds: true, metric: "coverage", value: 1, metrics: {} },
        });
      }
    } catch {
      // A throwing check drops that candidate (spec 4.5).
    }
  }

  // Return in original candidate order (excluding any that threw).
  const out: CheckedCandidate[] = [];
  for (const c of candidates) {
    const res = resultsByKey.get(c.key);
    if (res) out.push(res);
  }
  return out;
};
