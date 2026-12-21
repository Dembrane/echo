/**
 * Public projection for Report v2.1 (spec 3.8).
 *
 * Unverified Popcorns leave before hydration (`verifiedLive`), so the withdrawal path removes them
 * with every theme membership, tree edge, echo and prose block that refers to them.
 *
 * Allowlist rebuild: removes quotes, demographics, host section, time of day on createdAt and
 * recordedAt, demographic views (and their chapters), and merges tag groups with fewer than
 * MIN_GROUP distinct conversations into the dimension's `merged` array.
 */

import {
  type Camera,
  type Chapter,
  type ConversationNode,
  type Dimension,
  type Measure,
  MIN_GROUP,
  type PopcornNode,
  type PublicReportV2Artifact,
  type Stage,
  type StageFilter,
  type Theme,
  type ViewSpec,
} from "./contract";
import { liveSubsetTrees } from "./subset-trees";
import type { LiveSnapshot, ToPublicArtifact } from "./types";

/** Demographic views are host-only until per-cell suppression is added (spec 3.8). */
export const PUBLIC_DEMOGRAPHIC_VIEWS = false;

function toUtcDay(iso: string): string {
  return iso.slice(0, 10);
}

function copyPoint(p: { x: number; y: number }): { x: number; y: number } {
  return { x: p.x, y: p.y };
}

function copyCamera(camera: Camera): Camera {
  if (camera.type === "closeup") return { type: "closeup", id: camera.id };
  if (camera.type === "fit_focus") return { type: "fit_focus" };
  return { type: "fit_all" };
}

function usesDemographic(view: ViewSpec): boolean {
  if (view.type !== "grid") return false;
  if (view.x.kind === "group" && view.x.by === "demographic") return true;
  if (view.y && view.y.kind === "group" && view.y.by === "demographic") return true;
  return false;
}

function countTagConversations(conversations: readonly ConversationNode[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const c of conversations) {
    const seen = new Set(c.tags);
    for (const tag of seen) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return counts;
}

function copyDimensionAllowlist(
  dim: Dimension,
  tagConvCounts: ReadonlyMap<string, number>,
): Dimension {
  if (dim.kind === "score") {
    return { kind: "score", measureId: dim.measureId };
  }
  if (dim.kind === "time") {
    return {
      kind: "time",
      bin: dim.bin,
      bins: dim.bins.map((b) => ({
        key: b.key,
        conversationIds: [...b.conversationIds],
      })),
    };
  }

  let merged: string[] | undefined = dim.merged ? [...dim.merged] : undefined;
  if (dim.by === "tag") {
    const small: string[] = [];
    const seen = new Set<string>();
    for (const [tag, count] of tagConvCounts) {
      if (count < MIN_GROUP && !seen.has(tag)) {
        seen.add(tag);
        small.push(tag);
      }
    }
    if (dim.order) {
      for (const tag of dim.order) {
        if ((tagConvCounts.get(tag) ?? 0) < MIN_GROUP && !seen.has(tag)) {
          seen.add(tag);
          small.push(tag);
        }
      }
    }
    small.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    merged = small.length > 0 ? small : undefined;
  }

  return {
    kind: "group",
    by: dim.by,
    ...(dim.measureId !== undefined ? { measureId: dim.measureId } : {}),
    ...(dim.key !== undefined ? { key: dim.key } : {}),
    ...(dim.order !== undefined ? { order: [...dim.order] } : {}),
    ...(merged !== undefined ? { merged } : {}),
  };
}

function copyMeasureAllowlist(m: Measure): Measure {
  if (m.type === "scale") {
    return {
      type: "scale",
      id: m.id,
      left: m.left,
      right: m.right,
      horizon: m.horizon,
      scores: Object.fromEntries(Object.entries(m.scores)),
    };
  }
  if (m.type === "triangle") {
    return {
      type: "triangle",
      id: m.id,
      poles: [m.poles[0], m.poles[1], m.poles[2]],
      horizon: m.horizon,
      positions: Object.fromEntries(Object.entries(m.positions)),
    };
  }
  return {
    type: "categories",
    id: m.id,
    title: m.title,
    buckets: m.buckets.map((b) => ({ id: b.id, label: b.label, description: b.description })),
    assignments: Object.fromEntries(Object.entries(m.assignments)),
  };
}

function copyViewAllowlist(view: ViewSpec, tagConvCounts: ReadonlyMap<string, number>): ViewSpec {
  const base = {
    id: view.id,
    title: view.title,
    origin: view.origin,
    entityModes: [...view.entityModes],
    ...(view.signal
      ? {
          signal: {
            holds: view.signal.holds,
            metric: view.signal.metric,
            value: view.signal.value,
            metrics: Object.fromEntries(Object.entries(view.signal.metrics)),
          },
        }
      : {}),
    ...(view.coords
      ? {
          coords: Object.fromEntries(
            Object.entries(view.coords).map(([id, pt]) => [id, copyPoint(pt)]),
          ),
        }
      : {}),
  };

  switch (view.type) {
    case "tree":
      return { type: "tree", ...base };
    case "frames":
      return { type: "frames", ...base, order: [...view.order] };
    case "triangle":
      return { type: "triangle", ...base, measureId: view.measureId };
    case "grid":
      return {
        type: "grid",
        ...base,
        x: copyDimensionAllowlist(view.x, tagConvCounts),
        ...(view.y ? { y: copyDimensionAllowlist(view.y, tagConvCounts) } : {}),
      };
  }
}

function copyFilterAllowlist(
  filter: StageFilter,
  measureById: ReadonlyMap<string, Measure>,
): StageFilter {
  const out: StageFilter = {};
  if (filter.themeIds) out.themeIds = [...filter.themeIds];
  if (filter.kinds) out.kinds = [...filter.kinds];
  if (filter.conversationIds) out.conversationIds = [...filter.conversationIds];
  if (filter.tags) out.tags = [...filter.tags];
  if (filter.buckets) {
    const valid = filter.buckets
      .filter((b) => measureById.has(b.measureId))
      .map((b) => ({ measureId: b.measureId, bucketId: b.bucketId }));
    if (valid.length === filter.buckets.length) {
      out.buckets = valid;
    } else {
      // A filter pointing at a removed measure falls back to an empty filter (spec 3.8).
      return {};
    }
  }
  return out;
}

function copyStageAllowlist(stage: Stage, measureById: ReadonlyMap<string, Measure>): Stage {
  let colorBy = stage.colorBy;
  if (colorBy.startsWith("category:")) {
    const mid = colorBy.slice("category:".length);
    const m = measureById.get(mid);
    if (!m || m.type !== "categories") colorBy = "theme";
  }
  return {
    entityMode: stage.entityMode,
    colorBy,
    filter: copyFilterAllowlist(stage.filter, measureById),
    ...(stage.savedView && {
      savedView: {
        layout: stage.savedView.layout,
        ids: [...stage.savedView.ids],
        playback: stage.savedView.playback,
        selectedId: stage.savedView.selectedId,
      },
    }),
    focusIds: [...stage.focusIds],
    highlightThemeId: stage.highlightThemeId,
    spotlightIds: [...stage.spotlightIds],
    highlightEdges: stage.highlightEdges.map((e) => ({ a: e.a, b: e.b, label: e.label })),
    belowHorizon: stage.belowHorizon,
    camera: copyCamera(stage.camera),
  };
}

/**
 * The live snapshot a public reader is hydrated against: approved Popcorns only. A conversation
 * that was eligible only through pending Popcorns (no summary, no approved Popcorn) leaves with
 * them, as the source read would never have admitted it.
 */
export function verifiedLive(live: LiveSnapshot): LiveSnapshot {
  const popcorns = new Map([...live.popcorns].filter(([, p]) => p.verified));
  const withPopcorn = new Set([...popcorns.values()].map((p) => p.conversationId));
  const conversations = new Map(
    [...live.conversations].filter(([id, c]) => c.summary !== null || withPopcorn.has(id)),
  );
  return { popcorns, conversations, verifyEnabled: live.verifyEnabled === true };
}

/**
 * Rebuilds a ReportV2Artifact using an explicit allowlist of public fields (spec 3.8).
 * Never mutates the input artifact. Throws on an unverified Popcorn: hydrate the public artifact
 * against `verifiedLive(live)`.
 */
export const toPublicArtifact: ToPublicArtifact = (artifact) => {
  if (artifact.popcorns.some((p) => !p.verified)) {
    throw new Error("toPublicArtifact: hydrate against verifiedLive(live) first");
  }
  const tagConvCounts = countTagConversations(artifact.conversations);

  const views: ViewSpec[] = artifact.views
    .filter((v) => PUBLIC_DEMOGRAPHIC_VIEWS || !usesDemographic(v))
    .map((v) => copyViewAllowlist(v, tagConvCounts));

  const survivingViewIds = new Set(views.map((v) => v.id));
  const measures: Measure[] = artifact.measures.map(copyMeasureAllowlist);
  const measureById = new Map(measures.map((m) => [m.id, m]));

  const chapters: Chapter[] = artifact.chapters
    .filter((ch) => survivingViewIds.has(ch.viewId))
    .map((ch) => ({
      id: ch.id,
      template: ch.template,
      facts: Object.fromEntries(Object.entries(ch.facts)),
      title: ch.title,
      body: ch.body,
      author: ch.author,
      viewId: ch.viewId,
      stage: copyStageAllowlist(ch.stage, measureById),
      sourcePopcornIds: [...ch.sourcePopcornIds],
      sourceConversationIds: [...ch.sourceConversationIds],
    }));

  const pub: PublicReportV2Artifact = {
    version: artifact.version,
    meta: {
      title: artifact.meta.title,
      verifyEnabled: artifact.meta.verifyEnabled,
      language: artifact.meta.language,
      generatedAt: artifact.meta.generatedAt,
      counts: {
        popcorns: artifact.meta.counts.popcorns,
        conversations: artifact.meta.counts.conversations,
        themes: artifact.meta.counts.themes,
      },
      capped: artifact.meta.capped,
      vectorSource: artifact.meta.vectorSource,
      ai: {
        themes: artifact.meta.ai.themes,
        views: views.some((v) => v.origin === "explored"),
        story: chapters.some((c) => c.author === "ai"),
      },
      rootId: artifact.meta.rootId,
      conversationRootId: artifact.meta.conversationRootId,
    },
    ...(artifact.subsetTrees && {
      // Project ids never leave the host projection.
      subsetTrees: liveSubsetTrees(
        artifact.subsetTrees,
        artifact.conversations.map(({ id, popcornIds }) => ({ id, popcornIds })),
        artifact.themes,
      ),
    }),
    popcorns: artifact.popcorns.map(
      (p): PopcornNode => ({
        id: p.id,
        code: p.code,
        conversationId: p.conversationId,
        kind: p.kind,
        phrase: p.phrase,
        quote: null,
        rev: p.rev,
        themeId: p.themeId,
        importanceRank: p.importanceRank,
        verified: true,
        tags: [...p.tags],
        demographics: [],
        mstNeighbors: p.mstNeighbors.map((n) => ({ id: n.id, distance: n.distance })),
        echoes: p.echoes.map((e) => ({ id: e.id, distance: e.distance })),
      }),
    ),
    conversations: artifact.conversations.map(
      (c): ConversationNode => ({
        id: c.id,
        code: c.code,
        title: c.title,
        summary: c.summary,
        provenance: c.provenance,
        textKey: c.textKey,
        popcornIds: [...c.popcornIds],
        themeIds: [...c.themeIds],
        primaryThemeId: c.primaryThemeId,
        tags: [...c.tags],
        demographics: [],
        createdAt: toUtcDay(c.createdAt),
        recordedAt: toUtcDay(c.recordedAt),
        mstNeighbors: c.mstNeighbors.map((n) => ({ id: n.id, distance: n.distance })),
        similar: c.similar.map((s) => ({ id: s.id, distance: s.distance })),
      }),
    ),
    themes: artifact.themes.map(
      (t): Theme => ({
        ...(t.position && {
          position: {
            support: [...t.position.support],
            oppose: [...t.position.oppose],
            complete: t.position.complete,
          },
        }),
        id: t.id,
        title: t.title,
        lead: t.lead,
        synthesis: t.synthesis,
        author: t.author,
        colorToken: t.colorToken,
        popcornIds: [...t.popcornIds],
        conversationIds: [...t.conversationIds],
      }),
    ),
    kindSummaries: artifact.kindSummaries.map((k) => ({
      kind: k.kind,
      lead: k.lead,
      synthesis: k.synthesis,
    })),
    measures,
    views,
    chapters,
  };

  return pub;
};
