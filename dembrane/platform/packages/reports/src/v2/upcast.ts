/**
 * A stored v2.0 artifact snapshot (`version: 1`) to a v2.1 spec, field by field (builder spec
 * 3.6). Text fields are dropped: hydration reads them live. Every generated block of a v2.0 row
 * is marked as written from every node, so one withdrawal or edit still returns the whole report
 * to standard text, exactly the v2.0 rule.
 */
import type { Chapter, Measure, ReportV2Spec, ViewSpec } from "./contract";
import type { ChapterV1, LayoutV1, ReportV2ArtifactV1 } from "./contract-v1";
import type { UpcastV1 } from "./types";

type EntityModeV2 = ViewSpec["entityModes"][number];

function modes(entityModes: readonly ("popcorns" | "conversations")[]): EntityModeV2[] {
  return entityModes.includes("popcorns") && entityModes.includes("conversations")
    ? ["popcorns", "conversations", "both"]
    : [...entityModes];
}

function upcastLayouts(layouts: LayoutV1[]): { views: ViewSpec[]; measures: Measure[] } {
  const views: ViewSpec[] = [];
  const measures: Measure[] = [];
  const t1 = layouts.find((l) => l.id === "tension_1d");
  const t2 = layouts.find((l) => l.id === "tension_2d");
  // m1 is the x axis of both tension views: tension_1d's axis, or tension_2d's x when alone.
  if (t1?.id === "tension_1d") {
    const scores: Record<string, number | null> = {};
    for (const [id, s] of Object.entries(t1.scores)) scores[id] = s ? s.x : null;
    measures.push({ type: "scale", id: "m1", ...t1.axis, scores });
  } else if (t2?.id === "tension_2d") {
    const scores: Record<string, number | null> = {};
    for (const [id, s] of Object.entries(t2.scores)) scores[id] = s ? s.x : null;
    const { left, right, horizon } = t2.axes;
    measures.push({ type: "scale", id: "m1", left, right, horizon, scores });
  }
  if (t2?.id === "tension_2d") {
    const scores: Record<string, number | null> = {};
    for (const [id, s] of Object.entries(t2.scores)) scores[id] = s ? s.y : null;
    const { bottom, top, horizon } = t2.axes;
    measures.push({ type: "scale", id: "m2", left: bottom, right: top, horizon, scores });
  }

  for (const l of layouts) {
    const base = {
      id: l.id,
      title: null,
      origin: l.id === "tension_1d" || l.id === "tension_2d" ? "explored" : "base",
      entityModes: modes(l.entityModes),
      ...(l.coords ? { coords: structuredClone(l.coords) } : {}),
    } as const;
    switch (l.id) {
      case "mst":
        views.push({ ...base, type: "tree" });
        break;
      case "themes":
        views.push({
          ...base,
          type: "grid",
          x: { kind: "group", by: "theme", order: [...l.order] },
        });
        break;
      case "kinds":
        views.push({
          ...base,
          type: "grid",
          x: { kind: "group", by: "kind", order: [...l.order] },
        });
        break;
      case "conversations":
        views.push({ ...base, type: "frames", order: [...l.order] });
        break;
      case "tension_1d":
        views.push({ ...base, type: "grid", x: { kind: "score", measureId: "m1" } });
        break;
      case "tension_2d":
        views.push({
          ...base,
          type: "grid",
          x: { kind: "score", measureId: "m1" },
          y: { kind: "score", measureId: "m2" },
        });
        break;
    }
  }
  return { views, measures };
}

function upcastChapter(c: ChapterV1, allPopcorns: string[], allConversations: string[]): Chapter {
  const ai = c.title !== null || c.body !== null;
  return {
    id: c.id,
    template: c.template,
    facts: { ...c.facts },
    title: c.title,
    body: c.body,
    author: ai ? "ai" : "template",
    viewId: c.layoutId,
    stage: {
      entityMode: c.entityMode,
      colorBy: "theme",
      filter: {},
      focusIds: [...c.focusIds],
      highlightThemeId: c.highlightThemeId,
      spotlightIds: c.callouts.map((x) => x.id),
      highlightEdges: [],
      belowHorizon: "dim",
      camera: { ...c.camera },
    },
    sourcePopcornIds: ai ? allPopcorns : [],
    sourceConversationIds: ai ? allConversations : [],
  };
}

export const upcastV1: UpcastV1 = (a: ReportV2ArtifactV1): ReportV2Spec => {
  const allPopcorns = a.popcorns.map((p) => p.id);
  const allConversations = a.conversations.map((c) => c.id);
  const aiThemes = a.meta.ai.themes;
  const { views, measures } = upcastLayouts(a.layouts);
  return {
    version: 2,
    meta: {
      title: a.meta.title,
      language: a.meta.language,
      generatedAt: a.meta.generatedAt,
      capped: a.meta.capped,
      vectorSource: a.meta.vectorSource,
      rootId: a.meta.rootId,
      conversationRootId: a.meta.conversationRootId,
    },
    popcorns: a.popcorns.map((p) => ({
      id: p.id,
      code: p.code,
      conversationId: p.conversationId,
      rev: p.rev,
      themeId: p.themeId,
      mstNeighbors: p.mstNeighbors.map((n) => ({ ...n })),
      echoes: p.echoes.map((n) => ({ ...n })),
    })),
    conversations: a.conversations.map((c) => ({
      id: c.id,
      code: c.code,
      textKey: c.textKey,
      popcornIds: [...c.popcornIds],
      themeIds: [...c.themeIds],
      primaryThemeId: c.primaryThemeId,
      mstNeighbors: c.mstNeighbors.map((n) => ({ ...n })),
      similar: c.similar.map((n) => ({ ...n })),
    })),
    themes: a.themes.map((t) => ({
      id: t.id,
      colorToken: t.colorToken,
      popcornIds: [...t.popcornIds],
      title: aiThemes ? t.title : null,
      lead: aiThemes ? t.lead : null,
      synthesis: aiThemes ? t.synthesis : null,
      author: aiThemes ? "ai" : "template",
      sourcePopcornIds: aiThemes ? allPopcorns : [],
      sourceConversationIds: aiThemes ? allConversations : [],
    })),
    // v2.0 had no kind summaries; hydration adds empty entries for the kinds present.
    kindSummaries: [],
    measures,
    views,
    chapters: a.chapters.map((c) => upcastChapter(c, allPopcorns, allConversations)),
    host: {
      conversationIds: { ...(a.host?.conversationIds ?? {}) },
      explore: { candidates: [], usage: { calls: 0, tokens: 0 } },
    },
  };
};
