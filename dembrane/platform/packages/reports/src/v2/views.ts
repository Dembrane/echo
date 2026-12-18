/**
 * Candidate views and view application for Report v2.1 (spec 4.3, 4.5).
 *
 * Pure functions: deterministicCandidates (code-only views), validateProposal (sanitises and
 * keys the propose model answer), and applyViews (materialises measures and views onto the spec).
 */
import {
  type Dimension,
  type ExploreCandidate,
  MEASURE_MAX,
  type Measure,
  MIN_GROUP,
  REF_PATTERN,
  type ReportV2Spec,
  type TIME_BINS,
  VIEW_MAX,
  type ViewSpec,
} from "./contract";

type TimeBin = (typeof TIME_BINS)[number];

import type {
  ApplyViews,
  Candidate,
  CheckedCandidate,
  DeterministicCandidates,
  DimensionRef,
  SourceSnapshot,
  ValidateProposal,
} from "./types";

const MAX_BRIDGES = 3;
const MAX_TENSIONS = 3;
const MAX_CATEGORISATIONS = 2;
const MAX_PROPOSED_MATRICES = 2;
const MAX_SPOTLIGHTS = 3;
const MAX_EXPLORE_CANDIDATES = 24;

export interface ComputedTimeBins {
  readonly bin: TimeBin;
  readonly bins: { key: string; conversationIds: string[] }[];
}

// Internal caches populated when `source` is in hand (`deterministicCandidates` / `checkSignals`),
// so `applyViews(spec, checked)` can write exact time bins and group order without needing `source`.
const timelineCacheByCandidate = new WeakMap<Candidate, ComputedTimeBins>();
const timelineCacheBySpec = new WeakMap<ReportV2Spec, ComputedTimeBins>();
const groupOrderCacheByCandidate = new WeakMap<
  Candidate,
  { xOrder?: string[]; yOrder?: string[] }
>();

/** @internal */
export function cacheTimelineBins(
  candidate: Candidate,
  spec: ReportV2Spec,
  bins: ComputedTimeBins,
): void {
  timelineCacheByCandidate.set(candidate, bins);
  timelineCacheBySpec.set(spec, bins);
}

/** @internal */
export function cacheGroupOrder(
  candidate: Candidate,
  orders: { xOrder?: string[]; yOrder?: string[] },
): void {
  groupOrderCacheByCandidate.set(candidate, orders);
}

/** Formats an ISO timestamp into a UTC day, ISO week (`YYYY-Www`), or month (`YYYY-MM`) key. */
export function formatTimeBinKey(iso: string, bin: TimeBin, fallbackCode = "01"): string {
  if (bin === "session") return fallbackCode;
  const day = iso.slice(0, 10);
  if (bin === "day") return day;
  if (bin === "month") return iso.slice(0, 7);

  // ISO 8601 week in UTC.
  const date = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return day;
  const weekday = date.getUTCDay() || 7; // Mon=1 .. Sun=7
  date.setUTCDate(date.getUTCDate() + 4 - weekday);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

/**
 * Computes time bins from `source.conversations[].recordedAt` according to spec 4.3:
 * >= 2 UTC days required; <= 14 distinct days -> day; else <= 16 ISO weeks -> week;
 * else <= 24 months -> month; else null.
 */
export function computeTimeBins(
  spec: ReportV2Spec,
  source: SourceSnapshot,
): ComputedTimeBins | null {
  const convNodeByDbId = new Map<string, string>();
  for (const [nodeId, dbId] of Object.entries(spec.host.conversationIds)) {
    convNodeByDbId.set(dbId, nodeId);
  }

  const convItems: { nodeId: string; recordedAt: string }[] = [];
  for (const sc of source.conversations) {
    const nodeId = convNodeByDbId.get(sc.conversationId);
    if (nodeId) convItems.push({ nodeId, recordedAt: sc.recordedAt });
  }
  if (convItems.length < 2) return null;

  const groupBy = (bin: TimeBin) => {
    const map = new Map<string, string[]>();
    for (const item of convItems) {
      const key = formatTimeBinKey(item.recordedAt, bin);
      const list = map.get(key);
      if (list) list.push(item.nodeId);
      else map.set(key, [item.nodeId]);
    }
    const keys = [...map.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return keys.map((key) => ({ key, conversationIds: map.get(key) ?? [] }));
  };

  const dayBins = groupBy("day");
  if (dayBins.length < 2) return null;
  if (dayBins.length <= 14) return { bin: "day", bins: dayBins };

  const weekBins = groupBy("week");
  if (weekBins.length >= 2 && weekBins.length <= 16) return { bin: "week", bins: weekBins };

  const monthBins = groupBy("month");
  if (monthBins.length >= 2 && monthBins.length <= 24) return { bin: "month", bins: monthBins };

  return null;
}

function sanitiseLabel(raw: string, maxLength: number): string {
  let out = raw.replace(/[ \t]*[\u2014\u2013][ \t]*/g, ", ");
  out = out.replace(/\bdembrane\b/gi, "dembrane");
  out = out.replace(REF_PATTERN, (_full, _ref: string, label: string) => label);
  out = out.replace(/\s+/g, " ").trim();
  if (out.length > maxLength) {
    const slice = out.slice(0, maxLength);
    const lastSpace = slice.lastIndexOf(" ");
    out = (lastSpace >= maxLength * 0.5 ? slice.slice(0, lastSpace) : slice).trim();
  }
  return out;
}

function countQualifyingTags(source: SourceSnapshot): number {
  const tagConvs = new Map<string, number>();
  for (const c of source.conversations) {
    const seen = new Set(c.tags);
    for (const tag of seen) {
      tagConvs.set(tag, (tagConvs.get(tag) ?? 0) + 1);
    }
  }
  let qualifying = 0;
  for (const count of tagConvs.values()) {
    if (count >= MIN_GROUP) qualifying++;
  }
  return qualifying;
}

function bestDemographicKey(source: SourceSnapshot): { key: string; label: string } | null {
  const byKey = new Map<
    string,
    { label: string; convs: Set<string>; values: Map<string, Set<string>> }
  >();
  for (const c of source.conversations) {
    for (const d of c.demographics) {
      const val = d.value.trim();
      if (!val) continue;
      let entry = byKey.get(d.key);
      if (!entry) {
        entry = { label: d.label || d.key, convs: new Set(), values: new Map() };
        byKey.set(d.key, entry);
      }
      entry.convs.add(c.conversationId);
      let vset = entry.values.get(val);
      if (!vset) {
        vset = new Set();
        entry.values.set(val, vset);
      }
      vset.add(c.conversationId);
    }
  }

  let best: { key: string; label: string; count: number } | null = null;
  for (const [key, entry] of byKey) {
    let qualifyingValues = 0;
    for (const vset of entry.values.values()) {
      if (vset.size >= MIN_GROUP) qualifyingValues++;
    }
    if (qualifyingValues < 2) continue;
    const count = entry.convs.size;
    if (best === null || count > best.count || (count === best.count && key < best.key)) {
      best = { key, label: entry.label, count };
    }
  }
  return best ? { key: best.key, label: best.label } : null;
}

/**
 * Deterministic candidate views generated purely from code, with or without AI (spec 4.3).
 */
export const deterministicCandidates: DeterministicCandidates = (spec, source) => {
  const candidates: Candidate[] = [];

  // 1. Matrix theme by kind (always).
  candidates.push({
    type: "matrix",
    key: "mx_theme_kind",
    title: "Themes by kind",
    x: "theme",
    y: "kind",
  });

  // 2. Matrix theme by tag (when >= 2 tags each sit on >= 3 conversations).
  if (countQualifyingTags(source) >= 2) {
    candidates.push({
      type: "matrix",
      key: "mx_theme_tag",
      title: "Themes by tag",
      x: "theme",
      y: "tag",
    });
  }

  // 3. Host-only matrix theme by demographic (top key with >= 2 values each >= 3 conversations).
  const demo = bestDemographicKey(source);
  if (demo) {
    candidates.push({
      type: "matrix",
      key: "mx_theme_demo",
      title: sanitiseLabel(`Themes by ${demo.label}`, 80) || "Themes by demographic",
      x: "theme",
      y: `demographic:${demo.key}`,
    });
  }

  // 4. Timeline (>= 2 UTC days).
  const timeBins = computeTimeBins(spec, source);
  if (timeBins) {
    // Use 2D time x theme when compact enough and multi-theme; 1D timeline when > 8 bins.
    const byTheme = spec.themes.length >= 2 && timeBins.bins.length <= 8;
    const timelineCandidate: Candidate = {
      type: "timeline",
      key: "tl1",
      title: "Over time",
      byTheme,
    };
    cacheTimelineBins(timelineCandidate, spec, timeBins);
    candidates.push(timelineCandidate);
  }

  // 5. Bridges: mutual echoes across different themes and different conversations, nearest first, max 3.
  const popcornById = new Map(spec.popcorns.map((p) => [p.id, p]));
  const bridgePairs: { a: string; b: string; distance: number }[] = [];
  const seenPairs = new Set<string>();

  for (const p of spec.popcorns) {
    for (const echo of p.echoes) {
      const other = popcornById.get(echo.id);
      if (!other) continue;
      // A bridge joins two themes: Popcorns in none of the above do not count.
      if (!p.themeId || !other.themeId) continue;
      if (other.themeId === p.themeId || other.conversationId === p.conversationId) continue;
      const reverse = other.echoes.find((e) => e.id === p.id);
      if (!reverse) continue;
      const a = p.id < other.id ? p.id : other.id;
      const b = p.id < other.id ? other.id : p.id;
      const pairKey = `${a}:${b}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      bridgePairs.push({ a, b, distance: Math.min(echo.distance, reverse.distance) });
    }
  }

  bridgePairs.sort(
    (u, v) =>
      u.distance - v.distance ||
      (u.a < v.a ? -1 : u.a > v.a ? 1 : 0) ||
      (u.b < v.b ? -1 : u.b > v.b ? 1 : 0),
  );

  for (let i = 0; i < Math.min(MAX_BRIDGES, bridgePairs.length); i++) {
    const pair = bridgePairs[i];
    if (!pair) continue;
    candidates.push({
      type: "bridge",
      key: `br${i + 1}`,
      a: pair.a,
      b: pair.b,
    });
  }

  return candidates;
};

/**
 * Trims, sanitises, validates and keys the `propose` model answer (spec 4.3).
 */
export const validateProposal: ValidateProposal = (spec, source, answer) => {
  const candidates: Candidate[] = [];
  const validDimRefs = new Set<DimensionRef>(["theme", "kind"]);
  if (countQualifyingTags(source) >= 2) validDimRefs.add("tag");

  // 1. Tensions (scales), max 3.
  const keptScales: Extract<Candidate, { type: "scale" }>[] = [];
  for (const raw of answer.tensions.slice(0, MAX_TENSIONS)) {
    const title = sanitiseLabel(raw.title, 80);
    const left = sanitiseLabel(raw.left, 60);
    const right = sanitiseLabel(raw.right, 60);
    const horizon = sanitiseLabel(raw.horizon, 60);
    if (!title || !left || !right || !horizon) continue;
    const cand: Extract<Candidate, { type: "scale" }> = {
      type: "scale",
      key: `s${keptScales.length + 1}`,
      title,
      left,
      right,
      horizon,
    };
    keptScales.push(cand);
    candidates.push(cand);
  }

  // 2. Triangle, max 1.
  if (answer.triangle) {
    const title = sanitiseLabel(answer.triangle.title, 80);
    const a = sanitiseLabel(answer.triangle.a, 60);
    const b = sanitiseLabel(answer.triangle.b, 60);
    const c = sanitiseLabel(answer.triangle.c, 60);
    const horizon = sanitiseLabel(answer.triangle.horizon, 60);
    if (title && a && b && c && horizon) {
      candidates.push({
        type: "triangle",
        key: "tr1",
        title,
        poles: [a, b, c],
        horizon,
      });
    }
  }

  // 3. Categorisations, max 2.
  const keptCats: Extract<Candidate, { type: "categories" }>[] = [];
  for (const raw of answer.categorisations.slice(0, MAX_CATEGORISATIONS)) {
    const title = sanitiseLabel(raw.title, 80);
    if (!title) continue;
    const buckets: { label: string; description: string }[] = [];
    for (const b of raw.buckets.slice(0, 6)) {
      const label = sanitiseLabel(b.label, 60);
      const description = sanitiseLabel(b.description, 160);
      if (!label) continue;
      buckets.push({ label, description });
    }
    if (buckets.length < 3 || buckets.length > 6) continue;
    const key = `c${keptCats.length + 1}`;
    const cand: Extract<Candidate, { type: "categories" }> = {
      type: "categories",
      key,
      title,
      buckets,
    };
    keptCats.push(cand);
    candidates.push(cand);
    validDimRefs.add(`category:${key}`);
  }

  // 4. Pair tensions -> scale_2d if first two scales exist.
  if (answer.pair_tensions && keptScales.length >= 2) {
    const s1 = keptScales[0];
    const s2 = keptScales[1];
    if (s1 && s2) {
      candidates.push({
        type: "scale_2d",
        key: "s12",
        title: sanitiseLabel(`${s1.title} / ${s2.title}`, 80) || "Two tensions",
        x: s1.key,
        y: s2.key,
      });
    }
  }

  // 5. Matrices, max 2 (never demographic; refs must be in offered list and distinct).
  let matrixIdx = 0;
  for (const raw of answer.matrices.slice(0, MAX_PROPOSED_MATRICES)) {
    const title = sanitiseLabel(raw.title, 80);
    const x = raw.x.trim();
    const y = raw.y.trim();
    if (!title || !x || !y || x === y) continue;
    if (x.startsWith("demographic:") || y.startsWith("demographic:")) continue;
    if (!validDimRefs.has(x) || !validDimRefs.has(y)) continue;
    matrixIdx++;
    candidates.push({
      type: "matrix",
      key: `x${matrixIdx}`,
      title,
      x,
      y,
    });
  }

  // 6. Spotlights, max 3 (resolve Popcorn codes).
  const popcornByCode = new Map(spec.popcorns.map((p) => [p.code, p.id]));
  const seenSpotlightIds = new Set<string>();
  const spotlights: { id: string; why: string }[] = [];
  for (const raw of answer.spotlights.slice(0, MAX_SPOTLIGHTS)) {
    const id = popcornByCode.get(raw.code.trim());
    if (!id || seenSpotlightIds.has(id)) continue;
    seenSpotlightIds.add(id);
    spotlights.push({ id, why: sanitiseLabel(raw.why, 200) });
  }

  return { candidates, spotlights };
};

function candidateExploreTitle(
  c: Candidate,
  popcornById: ReadonlyMap<string, ReportV2Spec["popcorns"][number]>,
): string {
  if (c.type === "bridge") {
    const codeA = popcornById.get(c.a)?.code ?? c.a;
    const codeB = popcornById.get(c.b)?.code ?? c.b;
    return `Bridge ${codeA} and ${codeB}`.slice(0, 80);
  }
  return c.title.slice(0, 80);
}

function buildGroupDimension(
  ref: DimensionRef,
  measureIdByKey: ReadonlyMap<string, string>,
  spec: ReportV2Spec,
  order?: string[],
): Dimension | null {
  if (ref === "theme") {
    return { kind: "group", by: "theme", order: spec.themes.map((t) => t.id) };
  }
  if (ref === "kind") {
    const kindsView = spec.views.find((v) => v.id === "kinds");
    const kindOrder =
      kindsView && kindsView.type === "grid" && kindsView.x.kind === "group" && kindsView.x.order
        ? [...kindsView.x.order]
        : undefined;
    return { kind: "group", by: "kind", ...(kindOrder ? { order: kindOrder } : {}) };
  }
  if (ref === "tag") {
    return {
      kind: "group",
      by: "tag",
      ...(order && order.length > 0 ? { order: order.slice(0, 24) } : {}),
    };
  }
  if (ref.startsWith("demographic:")) {
    const key = ref.slice("demographic:".length);
    if (!key) return null;
    return {
      kind: "group",
      by: "demographic",
      key,
      ...(order && order.length > 0 ? { order: order.slice(0, 24) } : {}),
    };
  }
  if (ref.startsWith("category:")) {
    const candKey = ref.slice("category:".length);
    const measureId = measureIdByKey.get(candKey);
    if (!measureId) return null;
    return {
      kind: "group",
      by: "category",
      measureId,
      ...(order && order.length > 0 ? { order: order.slice(0, 24) } : {}),
    };
  }
  return null;
}

function uniqueViewId(desired: string, used: Set<string>): string {
  const clean = desired
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .replace(/_+$/g, "")
    .slice(0, 24);
  const base = clean || "view";
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  for (let i = 2; i < 100; i++) {
    const suffix = `_${i}`;
    const candidate = `${base.slice(0, 24 - suffix.length)}${suffix}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  return `v_${used.size}`;
}

/**
 * Adds one measure per kept measured candidate and one view per kept candidate (in order:
 * categories, scale, scale_2d, triangle, matrix, timeline), and records every tested candidate
 * in `host.explore.candidates` (spec 4.5).
 */
export const applyViews: ApplyViews = (spec, checked) => {
  const popcornById = new Map(spec.popcorns.map((p) => [p.id, p]));
  const allNodeIds = [...spec.popcorns.map((p) => p.id), ...spec.conversations.map((c) => c.id)];

  // Record every tested candidate in host.explore.candidates.
  const exploreCandidates: ExploreCandidate[] = [
    ...spec.host.explore.candidates,
    ...checked.map((entry) => ({
      title: candidateExploreTitle(entry.candidate, popcornById),
      type: entry.candidate.type,
      signal: {
        holds: entry.signal.holds,
        metric: entry.signal.metric,
        value: entry.signal.value,
        metrics: { ...entry.signal.metrics },
      },
    })),
  ].slice(0, MAX_EXPLORE_CANDIDATES);

  const measures: Measure[] = [...spec.measures];
  const views: ViewSpec[] = [...spec.views];
  const usedViewIds = new Set(views.map((v) => v.id));

  let nextMeasureNum = measures.length + 1;
  const measureIdByKey = new Map<string, string>();
  const keptByType = {
    categories: [] as CheckedCandidate[],
    scale: [] as CheckedCandidate[],
    scale_2d: [] as CheckedCandidate[],
    triangle: [] as CheckedCandidate[],
    matrix: [] as CheckedCandidate[],
    timeline: [] as CheckedCandidate[],
  };

  for (const entry of checked) {
    if (!entry.signal.holds) continue;
    if (entry.candidate.type === "bridge") continue;
    keptByType[entry.candidate.type].push(entry);
  }

  const ensureCompleteRecord = <T>(raw: Record<string, T | null>): Record<string, T | null> => {
    const out: Record<string, T | null> = {};
    for (const id of allNodeIds) {
      out[id] = id in raw ? (raw[id] ?? null) : null;
    }
    return out;
  };

  const copySignal = (s: CheckedCandidate["signal"]) => ({
    holds: s.holds,
    metric: s.metric,
    value: s.value,
    metrics: { ...s.metrics },
  });

  // 1. Categories
  let catCount = 0;
  for (const entry of keptByType.categories) {
    if (
      entry.candidate.type !== "categories" ||
      !entry.values ||
      entry.values.type !== "categories"
    ) {
      continue;
    }
    if (measures.length >= MEASURE_MAX || views.length >= VIEW_MAX) break;

    const assignments = ensureCompleteRecord(entry.values.assignments);
    // Keep only buckets that still hold Popcorns (signal check emptied buckets with < 3 Popcorns).
    const usedBuckets = new Set<string>();
    for (const p of spec.popcorns) {
      const bid = assignments[p.id];
      if (bid) usedBuckets.add(bid);
    }
    const buckets = entry.candidate.buckets
      .map((b, idx) => ({
        id: `b${idx + 1}`,
        label: b.label,
        description: b.description,
      }))
      .filter((b) => usedBuckets.has(b.id));
    if (buckets.length < 3) continue;

    const measureId = `m${nextMeasureNum++}`;
    measures.push({
      type: "categories",
      id: measureId,
      title: entry.candidate.title,
      buckets,
      assignments,
    });
    measureIdByKey.set(entry.candidate.key, measureId);

    catCount++;
    const viewId = uniqueViewId(
      catCount === 1 ? "categories" : `categories_${catCount}`,
      usedViewIds,
    );
    views.push({
      type: "grid",
      id: viewId,
      title: entry.candidate.title,
      origin: "explored",
      entityModes: ["popcorns", "conversations", "both"],
      signal: copySignal(entry.signal),
      x: { kind: "group", by: "category", measureId, order: buckets.map((b) => b.id) },
    });
  }

  // 2. Scale (1D tension)
  let scaleCount = 0;
  for (const entry of keptByType.scale) {
    if (entry.candidate.type !== "scale" || !entry.values || entry.values.type !== "scale") {
      continue;
    }
    if (measures.length >= MEASURE_MAX || views.length >= VIEW_MAX) break;

    const measureId = `m${nextMeasureNum++}`;
    measures.push({
      type: "scale",
      id: measureId,
      left: entry.candidate.left,
      right: entry.candidate.right,
      horizon: entry.candidate.horizon,
      scores: ensureCompleteRecord(entry.values.scores),
    });
    measureIdByKey.set(entry.candidate.key, measureId);

    scaleCount++;
    const viewId = uniqueViewId(
      scaleCount === 1 ? "tension_1d" : `tension_1d_${scaleCount}`,
      usedViewIds,
    );
    views.push({
      type: "grid",
      id: viewId,
      title: entry.candidate.title,
      origin: "explored",
      entityModes: ["popcorns", "conversations", "both"],
      signal: copySignal(entry.signal),
      x: { kind: "score", measureId },
    });
  }

  // 3. Scale 2D
  for (const entry of keptByType.scale_2d) {
    if (entry.candidate.type !== "scale_2d") continue;
    if (views.length >= VIEW_MAX) break;
    const mx = measureIdByKey.get(entry.candidate.x);
    const my = measureIdByKey.get(entry.candidate.y);
    if (!mx || !my || mx === my) continue;

    const viewId = uniqueViewId("tension_2d", usedViewIds);
    views.push({
      type: "grid",
      id: viewId,
      title: entry.candidate.title,
      origin: "explored",
      entityModes: ["popcorns", "conversations", "both"],
      signal: copySignal(entry.signal),
      x: { kind: "score", measureId: mx },
      y: { kind: "score", measureId: my },
    });
  }

  // 4. Triangle
  for (const entry of keptByType.triangle) {
    if (entry.candidate.type !== "triangle" || !entry.values || entry.values.type !== "triangle") {
      continue;
    }
    if (measures.length >= MEASURE_MAX || views.length >= VIEW_MAX) break;

    const measureId = `m${nextMeasureNum++}`;
    measures.push({
      type: "triangle",
      id: measureId,
      poles: [entry.candidate.poles[0], entry.candidate.poles[1], entry.candidate.poles[2]],
      horizon: entry.candidate.horizon,
      positions: ensureCompleteRecord(entry.values.positions),
    });
    measureIdByKey.set(entry.candidate.key, measureId);

    const viewId = uniqueViewId("triangle", usedViewIds);
    views.push({
      type: "triangle",
      id: viewId,
      title: entry.candidate.title,
      origin: "explored",
      entityModes: ["popcorns", "conversations"],
      signal: copySignal(entry.signal),
      measureId,
    });
  }

  // 5. Matrix
  for (const entry of keptByType.matrix) {
    if (entry.candidate.type !== "matrix") continue;
    if (views.length >= VIEW_MAX) break;

    const cachedOrder = groupOrderCacheByCandidate.get(entry.candidate);
    const xDim = buildGroupDimension(entry.candidate.x, measureIdByKey, spec, cachedOrder?.xOrder);
    const yDim = buildGroupDimension(entry.candidate.y, measureIdByKey, spec, cachedOrder?.yOrder);
    if (!xDim || !yDim) continue;

    const shortRef = (ref: string) =>
      ref.replace(/^category:/, "cat_").replace(/^demographic:/, "demo_");
    const slug = `matrix_${shortRef(entry.candidate.x)}_${shortRef(entry.candidate.y)}`.replace(
      /[^a-z0-9_]+/gi,
      "_",
    );
    const viewId = uniqueViewId(slug, usedViewIds);
    views.push({
      type: "grid",
      id: viewId,
      title: entry.candidate.title,
      origin: "explored",
      entityModes: ["popcorns", "conversations"],
      signal: copySignal(entry.signal),
      x: xDim,
      y: yDim,
    });
  }

  // 6. Timeline
  for (const entry of keptByType.timeline) {
    if (entry.candidate.type !== "timeline") continue;
    if (views.length >= VIEW_MAX) break;

    const cached = timelineCacheByCandidate.get(entry.candidate) ?? timelineCacheBySpec.get(spec);
    const bins = cached
      ? cached.bins.map((b) => ({ key: b.key, conversationIds: [...b.conversationIds] }))
      : spec.conversations.slice(0, 24).map((c) => ({ key: c.code, conversationIds: [c.id] }));
    if (bins.length < 2) continue;

    const binKind: TimeBin = cached ? cached.bin : "session";
    const viewId = uniqueViewId("timeline", usedViewIds);
    views.push({
      type: "grid",
      id: viewId,
      title: entry.candidate.title,
      origin: "explored",
      entityModes: entry.candidate.byTheme
        ? ["popcorns", "conversations"]
        : ["popcorns", "conversations", "both"],
      signal: copySignal(entry.signal),
      x: { kind: "time", bin: binKind, bins },
      ...(entry.candidate.byTheme
        ? { y: { kind: "group", by: "theme", order: spec.themes.map((t) => t.id) } }
        : {}),
    });
  }

  return {
    ...spec,
    measures,
    views,
    host: {
      ...spec.host,
      conversationIds: { ...spec.host.conversationIds },
      explore: {
        candidates: exploreCandidates,
        usage: { ...spec.host.explore.usage },
      },
    },
  };
};
