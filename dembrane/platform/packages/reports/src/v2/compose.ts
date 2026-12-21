/**
 * Story planning, prompt scoping, prose sanitisation and story composition (spec 4.6).
 */
import { defaultStage } from "./chapters";
import {
  CHAPTER_MAX,
  type Chapter,
  ColorBy,
  type Dimension,
  type Measure,
  RECEIPT_KINDS,
  REF_PATTERN,
  type ReceiptKind,
  type ReportV2Spec,
  type Stage,
  type StageFilter,
  type ViewSpec,
} from "./contract";
import { buildSourceNodeMaps, evaluateMatrixCells, resolveMatrixDimension } from "./signal";
import type {
  ChapterScope,
  ComposeStory,
  DimensionRef,
  KindScope,
  PlanChapters,
  Scope,
  SourceConversation,
  SourcePopcorn,
  SourceSnapshot,
  ThemeScope,
} from "./types";

const MAX_PLANNED_CHAPTERS = 8;
const MAX_THEME_SCOPE_POPCORNS = 60;
const MAX_CHAPTER_SCOPE_POPCORNS = 40;
const MAX_PER_GROUP_POPCORNS = 6;
const RECEIPT_KIND_SET = new Set<string>(RECEIPT_KINDS);

function truncateAtWordBoundary(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const slice = text.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(" ");
  if (lastSpace >= maxLength * 0.5) {
    return slice.slice(0, lastSpace).trimEnd();
  }
  return slice.trimEnd();
}

/** Builds the set of valid `[[ref|Label]]` targets for a spec, optionally restricted to a `Scope`. */
export function validRefsForScope(
  spec: Pick<ReportV2Spec, "popcorns" | "conversations" | "themes">,
  scope?: Scope,
): Set<string> {
  const refs = new Set<string>();
  for (const t of spec.themes) refs.add(t.id);
  if (scope) {
    const allowedPopcorns = new Set(scope.popcornIds);
    const allowedConvs = new Set(scope.conversationIds);
    for (const p of spec.popcorns) {
      if (allowedPopcorns.has(p.id)) refs.add(p.code);
    }
    for (const c of spec.conversations) {
      if (allowedConvs.has(c.id)) refs.add(c.code);
    }
  } else {
    for (const p of spec.popcorns) refs.add(p.code);
    for (const c of spec.conversations) refs.add(c.code);
  }
  return refs;
}

/**
 * Sanitises generated prose (spec 4.6):
 * - em and en dashes become ", "
 * - "dembrane" is lowercased wherever capitalised
 * - unresolved or out-of-scope `[[ref|Label]]` becomes its plain `Label` (theme refs always allowed)
 * - cuts at `maxLength` on a word boundary when provided
 */
function isRefSet(
  target: ReadonlySet<string> | Pick<ReportV2Spec, "popcorns" | "conversations" | "themes">,
): target is ReadonlySet<string> {
  return target instanceof Set;
}

export function sanitiseProse(
  text: string,
  target: ReadonlySet<string> | Pick<ReportV2Spec, "popcorns" | "conversations" | "themes">,
  maxLength?: number,
  scope?: Scope,
): string {
  const validRefs = isRefSet(target) ? target : validRefsForScope(target, scope);
  let out = text.replace(/[ \t]*[\u2014\u2013][ \t]*/g, ", ");
  out = out.replace(/\bdembrane\b/gi, "dembrane");
  out = out.replace(REF_PATTERN, (full, ref: string, label: string) =>
    validRefs.has(ref) ? full : label,
  );
  out = out.trim();
  if (maxLength !== undefined && out.length > maxLength) {
    out = truncateAtWordBoundary(out, maxLength);
  }
  return out;
}

function isHostOnlyView(view: ViewSpec): boolean {
  if (view.type !== "grid") return false;
  if (view.x.kind === "group" && view.x.by === "demographic") return true;
  if (view.y && view.y.kind === "group" && view.y.by === "demographic") return true;
  return false;
}

function dimToRef(dim: Dimension): DimensionRef | null {
  if (dim.kind !== "group") return null;
  if (dim.by === "theme" || dim.by === "kind" || dim.by === "tag") return dim.by;
  if (dim.by === "demographic" && dim.key) return `demographic:${dim.key}`;
  if (dim.by === "category" && dim.measureId) return `category:${dim.measureId}`;
  return null;
}

function dimLabel(
  dim: Dimension,
  measureById: ReadonlyMap<string, Measure>,
  source: SourceSnapshot,
): string {
  if (dim.kind !== "group") return dim.kind;
  if (dim.by === "theme") return "theme";
  if (dim.by === "kind") return "kind";
  if (dim.by === "tag") return "tag";
  if (dim.by === "conversation") return "conversation";
  if (dim.by === "category" && dim.measureId) {
    const m = measureById.get(dim.measureId);
    return m && m.type === "categories" ? m.title : "category";
  }
  if (dim.by === "demographic" && dim.key) {
    for (const c of source.conversations) {
      const d = c.demographics.find((x) => x.key === dim.key);
      if (d?.label) return d.label;
    }
    return dim.key;
  }
  return dim.by;
}

function groupValueLabel(
  dim: Dimension,
  key: string,
  spec: ReportV2Spec,
  measureById: ReadonlyMap<string, Measure>,
): string {
  if (dim.kind === "group" && dim.by === "theme") {
    return spec.themes.find((t) => t.id === key)?.title ?? key;
  }
  if (dim.kind === "group" && dim.by === "project") {
    return spec.projects?.find((pr) => pr.id === key)?.name ?? key;
  }
  if (dim.kind === "group" && dim.by === "category" && dim.measureId) {
    const m = measureById.get(dim.measureId);
    if (m && m.type === "categories") {
      return m.buckets.find((b) => b.id === key)?.label ?? key;
    }
  }
  return key;
}

function makeUniqueChapterId(desired: string, used: Set<string>): string {
  const clean = desired
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  const base = clean || "chapter";
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  for (let i = 2; i < 100; i++) {
    const candidate = `${base.slice(0, 36)}-${i}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  return `${base.slice(0, 34)}-${used.size}`;
}

function buildViewChapter(
  view: ViewSpec,
  spec: ReportV2Spec,
  source: SourceSnapshot,
  measureById: ReadonlyMap<string, Measure>,
  sourcePopcornByNodeId: ReadonlyMap<string, SourcePopcorn>,
  sourceConvByNodeId: ReadonlyMap<string, SourceConversation>,
  categoryAssignmentsByMeasureId: ReadonlyMap<string, Record<string, string | null>>,
  usedIds: Set<string>,
): Chapter | null {
  const id = makeUniqueChapterId(`view-${view.id}`, usedIds);

  if (view.type === "triangle") {
    const m = measureById.get(view.measureId);
    if (!m || m.type !== "triangle") return null;
    let on = 0;
    for (const p of spec.popcorns) {
      if (m.positions[p.id] !== null && m.positions[p.id] !== undefined) on++;
    }
    return {
      id,
      template: "triangle",
      facts: { a: m.poles[0], b: m.poles[1], c: m.poles[2], on },
      title: null,
      body: null,
      author: "template",
      viewId: view.id,
      stage: defaultStage({ entityMode: view.entityModes[0] ?? "popcorns" }),
      sourcePopcornIds: [],
      sourceConversationIds: [],
    };
  }

  if (view.type !== "grid") return null;

  // 1D scale
  if (view.x.kind === "score" && !view.y) {
    const m = measureById.get(view.x.measureId);
    if (!m || m.type !== "scale") return null;
    let on = 0;
    let off = 0;
    for (const p of spec.popcorns) {
      if (m.scores[p.id] !== null && m.scores[p.id] !== undefined) on++;
      else off++;
    }
    return {
      id,
      template: "tension_1d",
      facts: { left: m.left, right: m.right, on, off },
      title: null,
      body: null,
      author: "template",
      viewId: view.id,
      stage: defaultStage(),
      sourcePopcornIds: [],
      sourceConversationIds: [],
    };
  }

  // 2D scale
  if (view.x.kind === "score" && view.y?.kind === "score") {
    const mx = measureById.get(view.x.measureId);
    const my = measureById.get(view.y.measureId);
    if (!mx || mx.type !== "scale" || !my || my.type !== "scale") return null;
    let on = 0;
    for (const p of spec.popcorns) {
      if (
        mx.scores[p.id] !== null &&
        mx.scores[p.id] !== undefined &&
        my.scores[p.id] !== null &&
        my.scores[p.id] !== undefined
      ) {
        on++;
      }
    }
    return {
      id,
      template: "tension_2d",
      facts: {
        left: mx.left,
        right: mx.right,
        bottom: my.left,
        top: my.right,
        on,
      },
      title: null,
      body: null,
      author: "template",
      viewId: view.id,
      stage: defaultStage(),
      sourcePopcornIds: [],
      sourceConversationIds: [],
    };
  }

  // Categories
  if (view.x.kind === "group" && view.x.by === "category" && !view.y && view.x.measureId) {
    const m = measureById.get(view.x.measureId);
    if (!m || m.type !== "categories") return null;
    const counts = new Map<string, number>();
    for (const p of spec.popcorns) {
      const bid = m.assignments[p.id];
      if (bid) counts.set(bid, (counts.get(bid) ?? 0) + 1);
    }
    let largestLabel = m.buckets[0]?.label ?? "";
    let largestCount = 0;
    for (const b of m.buckets) {
      const c = counts.get(b.id) ?? 0;
      if (c > largestCount) {
        largestCount = c;
        largestLabel = b.label;
      }
    }
    return {
      id,
      template: "categories",
      facts: {
        title: m.title,
        buckets: m.buckets.length,
        largest: largestLabel,
        largestCount,
      },
      title: null,
      body: null,
      author: "template",
      viewId: view.id,
      stage: defaultStage({ colorBy: `category:${m.id}` }),
      sourcePopcornIds: [],
      sourceConversationIds: [],
    };
  }

  // Timeline
  if (view.x.kind === "time") {
    return {
      id,
      template: "timeline",
      facts: {
        bins: view.x.bins.length,
        first: view.x.bins[0]?.key ?? "",
        last: view.x.bins[view.x.bins.length - 1]?.key ?? "",
      },
      title: null,
      body: null,
      author: "template",
      viewId: view.id,
      stage: defaultStage({ entityMode: view.entityModes[0] ?? "popcorns" }),
      sourcePopcornIds: [],
      sourceConversationIds: [],
    };
  }

  // Matrix (group x group)
  if (view.x.kind === "group" && view.y?.kind === "group") {
    const xRef = dimToRef(view.x);
    const yRef = dimToRef(view.y);
    let focusIds: string[] = [];
    let row = "";
    let column = "";
    let count = 0;

    if (xRef && yRef) {
      const xRes = resolveMatrixDimension(
        xRef,
        spec,
        sourcePopcornByNodeId,
        sourceConvByNodeId,
        categoryAssignmentsByMeasureId,
      );
      const yRes = resolveMatrixDimension(
        yRef,
        spec,
        sourcePopcornByNodeId,
        sourceConvByNodeId,
        categoryAssignmentsByMeasureId,
      );
      if (xRes && yRes) {
        const best = evaluateMatrixCells(
          spec.popcorns.length,
          xRes.groups,
          xRes.popcornsInGroup,
          yRes.groups,
          yRes.popcornsInGroup,
        );
        if (best) {
          row = groupValueLabel(view.x, best.row, spec, measureById);
          column = groupValueLabel(view.y, best.column, spec, measureById);
          count = best.count;
          focusIds = best.popcornIds.slice(0, 24);
        }
      }
    }

    return {
      id,
      template: "matrix",
      facts: {
        x: dimLabel(view.x, measureById, source),
        y: dimLabel(view.y, measureById, source),
        row,
        column,
        count,
      },
      title: null,
      body: null,
      author: "template",
      viewId: view.id,
      stage: defaultStage({
        entityMode: view.entityModes[0] ?? "popcorns",
        focusIds,
        camera: { type: "fit_all" },
      }),
      sourcePopcornIds: [],
      sourceConversationIds: [],
    };
  }

  return null;
}

function buildBridgeChapter(
  bridge: { key: string; a: string; b: string },
  edgeLabel: string | null,
  spec: ReportV2Spec,
  usedIds: Set<string>,
): Chapter | null {
  const pa = spec.popcorns.find((p) => p.id === bridge.a);
  const pb = spec.popcorns.find((p) => p.id === bridge.b);
  if (!pa || !pb) return null;
  const edgeExists =
    pa.mstNeighbors.some((n) => n.id === pb.id) ||
    pb.mstNeighbors.some((n) => n.id === pa.id) ||
    pa.echoes.some((e) => e.id === pb.id) ||
    pb.echoes.some((e) => e.id === pa.id);
  if (!edgeExists) return null;

  const cleanLabel = edgeLabel ? sanitiseProse(edgeLabel, new Set(), 48) || null : null;

  return {
    id: makeUniqueChapterId(`bridge-${bridge.key}`, usedIds),
    template: "bridge",
    facts: {
      codeA: pa.code,
      codeB: pb.code,
      themeA: pa.themeId ?? "",
      themeB: pb.themeId ?? "",
    },
    title: null,
    body: null,
    author: "template",
    viewId: "mst",
    stage: defaultStage({
      focusIds: [pa.id, pb.id],
      spotlightIds: [pa.id, pb.id],
      highlightEdges: [{ a: pa.id, b: pb.id, label: cleanLabel }],
      camera: { type: "fit_focus" },
    }),
    sourcePopcornIds: [],
    sourceConversationIds: [],
  };
}

function buildSpotlightChapter(
  popcornId: string,
  spec: ReportV2Spec,
  usedIds: Set<string>,
): Chapter | null {
  const p = spec.popcorns.find((x) => x.id === popcornId);
  if (!p) return null;

  const focusIds: string[] = [p.id];
  const seen = new Set<string>([p.id]);
  for (const n of p.mstNeighbors) {
    if (!seen.has(n.id) && focusIds.length < 24) {
      seen.add(n.id);
      focusIds.push(n.id);
    }
  }
  for (const e of p.echoes) {
    if (!seen.has(e.id) && focusIds.length < 24) {
      seen.add(e.id);
      focusIds.push(e.id);
    }
  }

  return {
    id: makeUniqueChapterId(`spotlight-${p.code.replace(".", "-")}`, usedIds),
    template: "spotlight",
    facts: {
      code: p.code,
      echoes: p.echoes.length,
    },
    title: null,
    body: null,
    author: "template",
    viewId: "mst",
    stage: defaultStage({
      focusIds,
      spotlightIds: [p.id],
      highlightEdges: p.echoes.slice(0, 8).map((e) => ({ a: p.id, b: e.id, label: null })),
      camera: { type: "closeup", id: p.id },
    }),
    sourcePopcornIds: [],
    sourceConversationIds: [],
  };
}

/**
 * Builds the full chapter list: deterministic chapters plus at most 8 planned chapters
 * inserted before `finale` (spec 4.6).
 */
export const planChapters: PlanChapters = (spec, source, answer, seeds) => {
  const baseChapters = spec.chapters.map((c) => ({ ...c }));
  const usedIds = new Set(baseChapters.map((c) => c.id));
  const viewById = new Map(spec.views.map((v) => [v.id, v]));
  const measureById = new Map(spec.measures.map((m) => [m.id, m]));
  const themeById = new Map(spec.themes.map((t) => [t.id, t]));
  const codeToNodeId = new Map<string, string>();
  for (const p of spec.popcorns) codeToNodeId.set(p.code, p.id);
  for (const c of spec.conversations) codeToNodeId.set(c.code, c.id);
  const popcornCodeToId = new Map(spec.popcorns.map((p) => [p.code, p.id]));
  const bridgeByKey = new Map(seeds.bridges.map((b) => [b.key, b]));

  const { sourceConvByNodeId, sourcePopcornByNodeId } = buildSourceNodeMaps(spec, source);
  const categoryAssignmentsByMeasureId = new Map<string, Record<string, string | null>>();
  for (const m of spec.measures) {
    if (m.type === "categories") categoryAssignmentsByMeasureId.set(m.id, m.assignments);
  }

  const planned: Chapter[] = [];
  const usedViews = new Set<string>();
  const usedBridges = new Set<string>();
  const usedSpotlights = new Set<string>();

  if (answer === null) {
    // Deterministic fallback: one chapter per explored view, then one per bridge, none per spotlight.
    for (const view of spec.views) {
      if (planned.length >= MAX_PLANNED_CHAPTERS) break;
      if (view.origin !== "explored") continue;
      const ch = buildViewChapter(
        view,
        spec,
        source,
        measureById,
        sourcePopcornByNodeId,
        sourceConvByNodeId,
        categoryAssignmentsByMeasureId,
        usedIds,
      );
      if (ch) {
        usedViews.add(view.id);
        planned.push(ch);
      }
    }
    for (const bridge of seeds.bridges) {
      if (planned.length >= MAX_PLANNED_CHAPTERS) break;
      const ch = buildBridgeChapter(bridge, null, spec, usedIds);
      if (ch) {
        usedBridges.add(bridge.key);
        planned.push(ch);
      }
    }
  } else {
    for (const item of answer.chapters) {
      if (planned.length >= MAX_PLANNED_CHAPTERS) break;

      let baseCh: Chapter | null = null;
      let targetView: ViewSpec | undefined;

      if (item.kind === "view") {
        const view = viewById.get(item.ref);
        if (!view || view.origin !== "explored" || usedViews.has(view.id) || isHostOnlyView(view)) {
          continue;
        }
        baseCh = buildViewChapter(
          view,
          spec,
          source,
          measureById,
          sourcePopcornByNodeId,
          sourceConvByNodeId,
          categoryAssignmentsByMeasureId,
          usedIds,
        );
        if (!baseCh) continue;
        usedViews.add(view.id);
        targetView = view;
      } else if (item.kind === "bridge") {
        const bridge = bridgeByKey.get(item.ref);
        if (!bridge || usedBridges.has(bridge.key)) continue;
        baseCh = buildBridgeChapter(bridge, item.edge_label, spec, usedIds);
        if (!baseCh) continue;
        usedBridges.add(bridge.key);
        targetView = viewById.get("mst");
      } else {
        const pid = popcornCodeToId.get(item.ref);
        if (!pid || usedSpotlights.has(pid)) continue;
        baseCh = buildSpotlightChapter(pid, spec, usedIds);
        if (!baseCh) continue;
        usedSpotlights.add(pid);
        targetView = viewById.get("mst");
      }

      // Apply validated stage overrides from the plan answer.
      const entityMode =
        targetView && targetView.entityModes.includes(item.entity_mode)
          ? item.entity_mode
          : baseCh.stage.entityMode;

      let colorBy = baseCh.stage.colorBy;
      if (ColorBy.safeParse(item.color_by).success) {
        if (item.color_by.startsWith("category:")) {
          const mid = item.color_by.slice("category:".length);
          const m = measureById.get(mid);
          colorBy = m && m.type === "categories" ? item.color_by : "theme";
        } else {
          colorBy = item.color_by;
        }
      } else {
        colorBy = "theme";
      }

      const resolveCodes = (codes: readonly string[], max: number): string[] => {
        const out: string[] = [];
        const seen = new Set<string>();
        for (const code of codes) {
          const id = codeToNodeId.get(code.trim());
          if (!id || seen.has(id)) continue;
          seen.add(id);
          out.push(id);
          if (out.length >= max) break;
        }
        return out;
      };

      const resolvedFocus = resolveCodes(item.focus_codes, 24);
      const resolvedSpotlight = resolveCodes(item.spotlight_codes, 6);

      const filter: StageFilter = {};
      const kinds = item.filter_kinds
        .filter((k): k is ReceiptKind => RECEIPT_KIND_SET.has(k))
        .slice(0, 9);
      if (kinds.length > 0) filter.kinds = [...new Set(kinds)];

      const themeIds = item.filter_theme_ids.filter((tid) => themeById.has(tid)).slice(0, 7);
      if (themeIds.length > 0) filter.themeIds = [...new Set(themeIds)];

      const stage: Stage = {
        ...baseCh.stage,
        entityMode,
        colorBy,
        filter,
        focusIds: resolvedFocus.length > 0 ? resolvedFocus : baseCh.stage.focusIds,
        spotlightIds:
          item.kind === "bridge" || item.kind === "spotlight"
            ? baseCh.stage.spotlightIds
            : resolvedSpotlight.length > 0
              ? resolvedSpotlight
              : baseCh.stage.spotlightIds,
        belowHorizon: item.below_horizon,
      };

      planned.push({ ...baseCh, stage });
    }

    // Host-only demographic views never enter the plan prompt; add their deterministic template chapter (spec 4.2).
    for (const view of spec.views) {
      if (planned.length >= MAX_PLANNED_CHAPTERS) break;
      if (view.origin !== "explored" || !isHostOnlyView(view) || usedViews.has(view.id)) continue;
      const ch = buildViewChapter(
        view,
        spec,
        source,
        measureById,
        sourcePopcornByNodeId,
        sourceConvByNodeId,
        categoryAssignmentsByMeasureId,
        usedIds,
      );
      if (ch) {
        usedViews.add(view.id);
        planned.push(ch);
      }
    }
  }

  // Insert planned chapters right before `finale`.
  const finaleIdx = baseChapters.findIndex((c) => c.template === "finale");
  const combined =
    finaleIdx === -1
      ? [...baseChapters, ...planned]
      : [...baseChapters.slice(0, finaleIdx), ...planned, ...baseChapters.slice(finaleIdx)];

  return combined.slice(0, CHAPTER_MAX);
};

function makeImportanceComparator(
  spec: ReportV2Spec,
  sourcePopcornByNodeId: ReadonlyMap<string, SourcePopcorn>,
): (a: string, b: string) => number {
  const codeById = new Map(spec.popcorns.map((p) => [p.id, p.code]));
  return (a, b) => {
    const ra = sourcePopcornByNodeId.get(a)?.importanceRank ?? Number.MAX_SAFE_INTEGER;
    const rb = sourcePopcornByNodeId.get(b)?.importanceRank ?? Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    const ca = codeById.get(a) ?? a;
    const cb = codeById.get(b) ?? b;
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  };
}

/** Include both ends of a long project, even when there are more groups than
 * places. Keep small groups intact and preserve chronological source order. */
function spreadAcross<T>(values: readonly T[], limit: number): readonly T[] {
  if (values.length <= limit) return values;
  if (limit <= 1) return values.slice(0, Math.max(0, limit));
  const selected = new Set(
    Array.from({ length: limit }, (_, i) => Math.round((i * (values.length - 1)) / (limit - 1))),
  );
  return values.filter((_, i) => selected.has(i));
}

function roundRobinTake(
  groups: readonly (readonly string[])[],
  limit: number,
  maxPerGroup?: number,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  groups = spreadAcross(groups, limit);
  const cursors = groups.map(() => 0);
  const takenPerGroup = groups.map(() => 0);

  let progressed = true;
  while (progressed && out.length < limit) {
    progressed = false;
    for (let g = 0; g < groups.length && out.length < limit; g++) {
      const list = groups[g];
      if (!list) continue;
      if (maxPerGroup !== undefined && (takenPerGroup[g] ?? 0) >= maxPerGroup) continue;
      let cursor = cursors[g] ?? 0;
      while (cursor < list.length) {
        const id = list[cursor++];
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push(id);
        takenPerGroup[g] = (takenPerGroup[g] ?? 0) + 1;
        progressed = true;
        break;
      }
      cursors[g] = cursor;
    }
  }
  return out;
}

/**
 * Scope for a theme writer call: up to 60 Popcorns taken round-robin across the theme's
 * conversations in importance order (spec 4.6).
 */
export const themeScope: ThemeScope = (spec, source, themeId) => {
  const theme = spec.themes.find((t) => t.id === themeId);
  if (!theme) return { popcornIds: [], conversationIds: [], withSummaries: false };

  const { sourcePopcornByNodeId } = buildSourceNodeMaps(spec, source);
  const cmp = makeImportanceComparator(spec, sourcePopcornByNodeId);
  const memberSet = new Set(theme.popcornIds);

  const byConv: string[][] = [];
  for (const conv of spec.conversations) {
    const members = conv.popcornIds.filter((pid) => memberSet.has(pid));
    if (members.length === 0) continue;
    members.sort(cmp);
    byConv.push(members);
  }

  const popcornIds = roundRobinTake(byConv, MAX_THEME_SCOPE_POPCORNS);
  // A single, low-ranked objection can disappear when a busy theme is
  // sampled. Prefer a confirmed one and retain its conversation as a source.
  const objections = byConv
    .flat()
    .filter((id) => sourcePopcornByNodeId.get(id)?.kind === "objection");
  const objection =
    objections.find((id) => sourcePopcornByNodeId.get(id)?.verified) ?? objections[0];
  if (
    objection &&
    popcornIds.length === MAX_THEME_SCOPE_POPCORNS &&
    !popcornIds.some(
      (id) =>
        sourcePopcornByNodeId.get(id)?.kind === "objection" &&
        (!sourcePopcornByNodeId.get(objection)?.verified ||
          sourcePopcornByNodeId.get(id)?.verified),
    )
  ) {
    const same = byConv.find((ids) => ids.includes(objection));
    const replacement = popcornIds.findLastIndex((id) => same?.includes(id) ?? false);
    popcornIds[replacement >= 0 ? replacement : popcornIds.length - 2] = objection;
  }
  const popcornById = new Map(spec.popcorns.map((p) => [p.id, p]));
  const convSet = new Set<string>();
  for (const pid of popcornIds) {
    const cid = popcornById.get(pid)?.conversationId;
    if (cid) convSet.add(cid);
  }
  const conversationIds = spec.conversations.filter((c) => convSet.has(c.id)).map((c) => c.id);

  return { popcornIds, conversationIds, withSummaries: false };
};

/**
 * Scope for a kind summary writer call: up to 60 Popcorns of that kind, taken round-robin across
 * conversations in importance order. No conversation text: only Popcorn codes may be cited.
 */
export const kindScope: KindScope = (spec, source, kind) => {
  const { sourcePopcornByNodeId } = buildSourceNodeMaps(spec, source);
  const cmp = makeImportanceComparator(spec, sourcePopcornByNodeId);
  const byConv: string[][] = [];
  for (const conv of spec.conversations) {
    const members = conv.popcornIds.filter((pid) => sourcePopcornByNodeId.get(pid)?.kind === kind);
    if (members.length === 0) continue;
    members.sort(cmp);
    byConv.push(members);
  }
  const popcornIds = roundRobinTake(byConv, MAX_THEME_SCOPE_POPCORNS);
  return { popcornIds, conversationIds: [], withSummaries: false };
};

/**
 * Scope for a chapter writer call (spec 4.6): focusIds, spotlightIds, highlightEdges ends,
 * highlighted theme members, then up to 6 per group/pole/bucket (explored) or per theme (base),
 * capped at 40 Popcorns and never empty.
 */
export const chapterScope: ChapterScope = (spec, source, chapter) => {
  const { sourceConvByNodeId, sourcePopcornByNodeId } = buildSourceNodeMaps(spec, source);
  const cmp = makeImportanceComparator(spec, sourcePopcornByNodeId);
  const popcornById = new Map(spec.popcorns.map((p) => [p.id, p]));
  const convById = new Map(spec.conversations.map((c) => [c.id, c]));
  const measureById = new Map(spec.measures.map((m) => [m.id, m]));

  const popcornIds: string[] = [];
  const seenPopcorns = new Set<string>();
  const explicitConvIds = new Set<string>();

  if (chapter.stage.savedView) {
    // Sample across conversations inside this view only. Give a dissenting
    // observation a chance even when one long conversation dominates it.
    const groups = new Map<string, string[]>();
    for (const id of chapter.stage.savedView.ids) {
      const point = popcornById.get(id);
      if (!point) continue;
      const group = groups.get(point.conversationId) ?? [];
      group.push(id);
      groups.set(point.conversationId, group);
    }
    const lists = [...groups.values()].map((list) => list.sort(cmp));
    const picked = roundRobinTake(lists, MAX_CHAPTER_SCOPE_POPCORNS, MAX_CHAPTER_SCOPE_POPCORNS);
    const dissent = chapter.stage.savedView.ids.find(
      (id) => sourcePopcornByNodeId.get(id)?.kind === "objection",
    );
    if (dissent && !picked.includes(dissent) && picked.length) picked[picked.length - 1] = dissent;
    const homes = new Set(picked.map((id) => popcornById.get(id)?.conversationId));
    return {
      popcornIds: picked,
      conversationIds: spec.conversations.filter((c) => homes.has(c.id)).map((c) => c.id),
      withSummaries: chapter.stage.entityMode === "conversations",
    };
  }

  const addPopcorn = (id: string) => {
    if (popcornIds.length >= MAX_CHAPTER_SCOPE_POPCORNS) return;
    if (!popcornById.has(id) || seenPopcorns.has(id)) return;
    seenPopcorns.add(id);
    popcornIds.push(id);
  };

  const addNode = (id: string) => {
    if (popcornById.has(id)) {
      addPopcorn(id);
    } else if (convById.has(id)) {
      explicitConvIds.add(id);
      const conv = convById.get(id);
      if (conv) {
        const sorted = [...conv.popcornIds].sort(cmp);
        for (const pid of sorted) addPopcorn(pid);
      }
    }
  };

  for (const id of chapter.stage.focusIds) addNode(id);
  for (const id of chapter.stage.spotlightIds) addNode(id);
  for (const edge of chapter.stage.highlightEdges) {
    addNode(edge.a);
    addNode(edge.b);
  }
  if (chapter.stage.highlightThemeId) {
    const theme = spec.themes.find((t) => t.id === chapter.stage.highlightThemeId);
    if (theme) {
      const sorted = [...theme.popcornIds].sort(cmp);
      for (const pid of sorted) addPopcorn(pid);
    }
  }

  const view = spec.views.find((v) => v.id === chapter.viewId);
  if (view?.origin === "explored" && popcornIds.length < MAX_CHAPTER_SCOPE_POPCORNS) {
    const buckets: string[][] = [];

    if (view.type === "triangle") {
      const m = measureById.get(view.measureId);
      if (m && m.type === "triangle") {
        const byPos = new Map<string, string[]>();
        for (const p of spec.popcorns) {
          const pos = m.positions[p.id];
          if (!pos) continue;
          const list = byPos.get(pos);
          if (list) list.push(p.id);
          else byPos.set(pos, [p.id]);
        }
        for (const list of byPos.values()) {
          list.sort(cmp);
          buckets.push(list);
        }
      }
    } else if (view.type === "grid") {
      if (view.x.kind === "score" && !view.y) {
        const m = measureById.get(view.x.measureId);
        if (m && m.type === "scale") {
          const left: string[] = [];
          const mid: string[] = [];
          const right: string[] = [];
          for (const p of spec.popcorns) {
            const s = m.scores[p.id];
            if (s === null || s === undefined) continue;
            if (s < 0) left.push(p.id);
            else if (s > 0) right.push(p.id);
            else mid.push(p.id);
          }
          left.sort(cmp);
          mid.sort(cmp);
          right.sort(cmp);
          buckets.push(left, right, mid);
        }
      } else if (view.x.kind === "score" && view.y?.kind === "score") {
        const mx = measureById.get(view.x.measureId);
        const my = measureById.get(view.y.measureId);
        if (mx && mx.type === "scale" && my && my.type === "scale") {
          const quads: string[][] = [[], [], [], []];
          for (const p of spec.popcorns) {
            const sx = mx.scores[p.id];
            const sy = my.scores[p.id];
            if (sx === null || sx === undefined || sy === null || sy === undefined) continue;
            const qi = (sx >= 0 ? 2 : 0) + (sy >= 0 ? 1 : 0);
            quads[qi]?.push(p.id);
          }
          for (const q of quads) {
            q.sort(cmp);
            if (q.length > 0) buckets.push(q);
          }
        }
      } else if (view.x.kind === "time") {
        const convToBin = new Map<string, string>();
        for (const b of view.x.bins) {
          for (const cid of b.conversationIds) convToBin.set(cid, b.key);
        }
        const byBin = new Map<string, string[]>();
        for (const p of spec.popcorns) {
          const bk = convToBin.get(p.conversationId);
          if (!bk) continue;
          const list = byBin.get(bk);
          if (list) list.push(p.id);
          else byBin.set(bk, [p.id]);
        }
        for (const b of view.x.bins) {
          const list = byBin.get(b.key);
          if (list && list.length > 0) {
            list.sort(cmp);
            buckets.push(list);
          }
        }
      } else if (view.x.kind === "group") {
        const catMap = new Map<string, Record<string, string | null>>();
        for (const m of spec.measures) {
          if (m.type === "categories") catMap.set(m.id, m.assignments);
        }
        const xRef = dimToRef(view.x);
        if (xRef) {
          const res = resolveMatrixDimension(
            xRef,
            spec,
            sourcePopcornByNodeId,
            sourceConvByNodeId,
            catMap,
          );
          if (res) {
            for (const g of res.groups) {
              const list = [...(res.popcornsInGroup.get(g) ?? [])].sort(cmp);
              if (list.length > 0) buckets.push(list);
            }
          }
        }
      }
    }

    const extra = roundRobinTake(
      buckets,
      MAX_CHAPTER_SCOPE_POPCORNS - popcornIds.length,
      MAX_PER_GROUP_POPCORNS,
    );
    for (const pid of extra) addPopcorn(pid);
  } else if (popcornIds.length === 0) {
    // Base view with no focus/spotlight/edge/theme: up to 6 Popcorns per theme in importance order.
    const groups = spec.themes.map((t) => [...t.popcornIds].sort(cmp));
    const extra = roundRobinTake(groups, MAX_CHAPTER_SCOPE_POPCORNS, MAX_PER_GROUP_POPCORNS);
    for (const pid of extra) addPopcorn(pid);
  }

  // Never empty.
  if (popcornIds.length === 0 && spec.popcorns.length > 0) {
    const allSorted = spec.popcorns.map((p) => p.id).sort(cmp);
    for (const pid of allSorted.slice(0, MAX_PER_GROUP_POPCORNS)) addPopcorn(pid);
  }

  const withSummaries =
    chapter.stage.entityMode === "conversations" || chapter.stage.entityMode === "both";

  const convSet = new Set<string>(explicitConvIds);
  for (const pid of popcornIds) {
    const cid = popcornById.get(pid)?.conversationId;
    if (cid) convSet.add(cid);
  }
  if (chapter.template === "conversations") {
    const others = spec.conversations.filter((c) => !convSet.has(c.id));
    for (const c of spreadAcross(others, MAX_THEME_SCOPE_POPCORNS - convSet.size))
      convSet.add(c.id);
  }
  const conversationIds = spec.conversations.filter((c) => convSet.has(c.id)).map((c) => c.id);

  return { popcornIds, conversationIds, withSummaries };
};

/**
 * Sets `chapters` and writes kept AI prose blocks with `author: "ai"` and their exact source ids,
 * sanitising every string against its block's scope (spec 4.6).
 */
export const composeStory: ComposeStory = (spec, chapters, prose) => {
  const nextThemes = spec.themes.map((t) => {
    const entry = prose.themes.get(t.id);
    if (!entry) return { ...t };
    const hasSources = entry.scope.popcornIds.length + entry.scope.conversationIds.length > 0;
    if (!hasSources) return { ...t };

    const title = sanitiseProse(entry.title, spec, 80, entry.scope);
    const lead = sanitiseProse(entry.lead, spec, 300, entry.scope);
    const synthesis = sanitiseProse(entry.synthesis, spec, 2400, entry.scope);
    if (!title) return { ...t };

    const { position: _old, ...base } = t;
    return {
      ...base,
      title,
      lead: lead || null,
      synthesis: synthesis || null,
      ...(entry.position && { position: entry.position }),
      author: "ai" as const,
      sourcePopcornIds: [...entry.scope.popcornIds],
      sourceConversationIds: [...entry.scope.conversationIds],
    };
  });

  const nextChapters = chapters.map((ch) => {
    const entry = prose.chapters.get(ch.id);
    if (!entry) return { ...ch };
    const hasSources = entry.scope.popcornIds.length + entry.scope.conversationIds.length > 0;
    if (!hasSources) return { ...ch };

    const title = sanitiseProse(entry.title, spec, 120, entry.scope);
    const body = sanitiseProse(entry.body, spec, 1200, entry.scope);
    if (!title && !body) return { ...ch };

    return {
      ...ch,
      title: title || null,
      body: body || null,
      author: "ai" as const,
      sourcePopcornIds: [...entry.scope.popcornIds],
      sourceConversationIds: [...entry.scope.conversationIds],
    };
  });

  const popcornCodeById = new Map(spec.popcorns.map((p) => [p.id, p.code]));
  const nextKindSummaries = spec.kindSummaries.map((k) => {
    const entry = prose.kinds.get(k.kind);
    if (!entry || entry.scope.popcornIds.length === 0) return { ...k };
    // Only this kind's Popcorns may be cited: no theme ids, no conversation codes.
    const allowed = new Set<string>();
    for (const pid of entry.scope.popcornIds) {
      const code = popcornCodeById.get(pid);
      if (code) allowed.add(code);
    }
    const lead = sanitiseProse(entry.lead, allowed, 300);
    const synthesis = sanitiseProse(entry.synthesis, allowed, 2400);
    if (!lead && !synthesis) return { ...k };
    return {
      kind: k.kind,
      lead: lead || null,
      synthesis: synthesis || null,
      sourcePopcornIds: [...entry.scope.popcornIds],
    };
  });

  return {
    ...spec,
    themes: nextThemes,
    kindSummaries: nextKindSummaries,
    chapters: nextChapters,
  };
};
