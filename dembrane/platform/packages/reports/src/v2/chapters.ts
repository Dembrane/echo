/**
 * Deterministic chapter structure (spec 3.3, 4.2, 4.6).
 *
 * Produces the deterministic base chapters (intro, hub, branch (up to 2), outliers, themes,
 * kinds, conversations, range, finale) with `title: null`, `body: null`, `author: "template"`,
 * and no participant text in stored facts (hydration populates live titles in refreshChapterFacts).
 */
import {
  type Chapter,
  RECEIPT_KINDS,
  type ReceiptKind,
  type SpecConversation,
  type SpecPopcorn,
  type SpecTheme,
  type Stage,
} from "./contract";
import { treeCenter } from "./geometry";

/** Default stage settings: every view chapter starts from this and overrides only what it needs. */
export function defaultStage(overrides?: Partial<Stage>): Stage {
  return {
    entityMode: "popcorns",
    colorBy: "theme",
    filter: {},
    focusIds: [],
    highlightThemeId: null,
    spotlightIds: [],
    highlightEdges: [],
    belowHorizon: "dim",
    camera: { type: "fit_all" },
    ...overrides,
  };
}

export interface BuildChaptersInput {
  readonly popcorns: readonly SpecPopcorn[];
  readonly popcornKinds: ReadonlyMap<string, ReceiptKind>;
  readonly conversations: readonly SpecConversation[];
  readonly themes: readonly SpecTheme[];
  readonly rootId: string;
}

/**
 * Builds the deterministic base chapter list for `ReportV2Spec`.
 * Each chapter carries `title: null`, `body: null`, `author: "template"`, and empty source arrays.
 */
export function buildChapters(input: BuildChaptersInput): Chapter[] {
  const { popcorns, popcornKinds, conversations, themes, rootId } = input;
  const popcornById = new Map(popcorns.map((p) => [p.id, p]));
  const popcornNeighbors = new Map(popcorns.map((p) => [p.id, p.mstNeighbors]));
  const themeConvCount = new Map<string, number>();
  for (const conv of conversations) {
    for (const tid of conv.themeIds) {
      themeConvCount.set(tid, (themeConvCount.get(tid) ?? 0) + 1);
    }
  }

  const chapters: Chapter[] = [];

  // 1. intro (always)
  chapters.push({
    id: "intro",
    template: "intro",
    facts: {
      popcorns: popcorns.length,
      conversations: conversations.length,
      themes: themes.length,
    },
    title: null,
    body: null,
    author: "template",
    viewId: "mst",
    stage: defaultStage(),
    sourcePopcornIds: [],
    sourceConversationIds: [],
  });

  // 2. hub (always)
  const root = popcornById.get(rootId) ?? popcorns[0];
  if (root) {
    const sortedEdges = [...root.mstNeighbors].sort(
      (a, b) => a.distance - b.distance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    const focusIds = [root.id, ...root.mstNeighbors.map((n) => n.id)].slice(0, 24);
    const hubConvCount = new Set(
      focusIds
        .map((id) => popcornById.get(id)?.conversationId)
        .filter((cid): cid is string => cid !== undefined),
    ).size;
    chapters.push({
      id: "hub",
      template: "hub",
      facts: {
        code: root.code,
        neighbors: root.mstNeighbors.length,
        conversations: hubConvCount,
      },
      title: null,
      body: null,
      author: "template",
      viewId: "mst",
      stage: defaultStage({
        focusIds,
        spotlightIds: [root.id],
        highlightEdges: sortedEdges.slice(0, 8).map((n) => ({
          a: root.id,
          b: n.id,
          label: null,
        })),
        camera: { type: "fit_focus" },
      }),
      sourcePopcornIds: [],
      sourceConversationIds: [],
    });
  }

  // 3, 4. branch (one per theme, up to 2: largest, then second)
  for (const theme of themes.slice(0, 2)) {
    const centralId = treeCenter(theme.popcornIds, popcornNeighbors);
    const central = popcornById.get(centralId) ?? popcornById.get(theme.popcornIds[0] ?? "");
    chapters.push({
      id: `branch-${theme.id}`,
      template: "branch",
      facts: {
        theme: theme.title ?? "",
        themeId: theme.id,
        popcorns: theme.popcornIds.length,
        conversations: themeConvCount.get(theme.id) ?? 0,
        ...(central ? { code: central.code } : {}),
      },
      title: null,
      body: null,
      author: "template",
      viewId: "mst",
      stage: defaultStage({
        focusIds: central ? [central.id] : [],
        highlightThemeId: theme.id,
        spotlightIds: central ? [central.id] : [],
        camera: { type: "fit_focus" },
      }),
      sourcePopcornIds: [],
      sourceConversationIds: [],
    });
  }

  // 5. outliers (at least 8 Popcorns)
  if (popcorns.length >= 8) {
    const leaves = popcorns
      .filter((p) => p.mstNeighbors.length === 1)
      .sort((a, b) => {
        const da = a.mstNeighbors[0]?.distance ?? 0;
        const db = b.mstNeighbors[0]?.distance ?? 0;
        return db - da || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      });

    const picked: SpecPopcorn[] = [];
    const seenConvs = new Set<string>();
    for (const leaf of leaves) {
      if (picked.length >= 5) break;
      if (seenConvs.has(leaf.conversationId)) continue;
      seenConvs.add(leaf.conversationId);
      picked.push(leaf);
    }

    if (picked.length > 0) {
      chapters.push({
        id: "outliers",
        template: "outliers",
        facts: {
          count: picked.length,
          conversations: seenConvs.size,
        },
        title: null,
        body: null,
        author: "template",
        viewId: "mst",
        stage: defaultStage({
          focusIds: picked.map((p) => p.id),
          spotlightIds: picked.map((p) => p.id),
          camera: { type: "fit_focus" },
        }),
        sourcePopcornIds: [],
        sourceConversationIds: [],
      });
    }
  }

  // 6. themes (at least 2 themes)
  if (themes.length >= 2) {
    chapters.push({
      id: "themes",
      template: "themes",
      facts: {
        themes: themes.length,
        popcorns: popcorns.length,
      },
      title: null,
      body: null,
      author: "template",
      viewId: "themes",
      stage: defaultStage(),
      sourcePopcornIds: [],
      sourceConversationIds: [],
    });
  }

  // 7. kinds (at least 2 kinds present)
  const kindCounts = new Map<ReceiptKind, number>();
  for (const p of popcorns) {
    const kind = popcornKinds.get(p.id);
    if (kind) kindCounts.set(kind, (kindCounts.get(kind) ?? 0) + 1);
  }
  const presentKinds = RECEIPT_KINDS.filter((k) => (kindCounts.get(k) ?? 0) > 0);
  if (presentKinds.length >= 2) {
    const topKind = [...presentKinds].sort(
      (a, b) =>
        (kindCounts.get(b) ?? 0) - (kindCounts.get(a) ?? 0) ||
        RECEIPT_KINDS.indexOf(a) - RECEIPT_KINDS.indexOf(b),
    )[0];
    if (topKind) {
      chapters.push({
        id: "kinds",
        template: "kinds",
        facts: {
          kinds: presentKinds.length,
          topKind,
          topCount: kindCounts.get(topKind) ?? 0,
        },
        title: null,
        body: null,
        author: "template",
        viewId: "kinds",
        stage: defaultStage(),
        sourcePopcornIds: [],
        sourceConversationIds: [],
      });
    }
  }

  // 8. conversations (at least 2 conversations)
  if (conversations.length >= 2) {
    chapters.push({
      id: "conversations",
      template: "conversations",
      facts: {
        conversations: conversations.length,
        popcorns: popcorns.length,
      },
      title: null,
      body: null,
      author: "template",
      viewId: "conversations",
      stage: defaultStage({ entityMode: "conversations" }),
      sourcePopcornIds: [],
      sourceConversationIds: [],
    });
  }

  // 9. range (a conversation touching 2 or more themes)
  const widest = [...conversations]
    .filter((c) => c.themeIds.length >= 2)
    .sort(
      (a, b) =>
        b.themeIds.length - a.themeIds.length ||
        b.popcornIds.length - a.popcornIds.length ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )[0];

  if (widest) {
    chapters.push({
      id: "range",
      template: "range",
      facts: {
        code: widest.code,
        title: "",
        themes: widest.themeIds.length,
        popcorns: widest.popcornIds.length,
      },
      title: null,
      body: null,
      author: "template",
      viewId: "mst",
      stage: defaultStage({
        focusIds: widest.popcornIds.slice(0, 24),
        camera: { type: "fit_focus" },
      }),
      sourcePopcornIds: [],
      sourceConversationIds: [],
    });
  }

  // 10. finale (always)
  chapters.push({
    id: "finale",
    template: "finale",
    facts: {
      popcorns: popcorns.length,
      conversations: conversations.length,
    },
    title: null,
    body: null,
    author: "template",
    viewId: "mst",
    stage: defaultStage(),
    sourcePopcornIds: [],
    sourceConversationIds: [],
  });

  return chapters;
}
