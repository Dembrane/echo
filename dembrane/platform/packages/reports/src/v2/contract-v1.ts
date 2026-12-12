/**
 * FROZEN. The v2.0 artifact (`version: 1`), exactly as stored before v2.1. Platform only:
 * parseStored (stored.ts) reads old rows through it and upcastV1 (upcast.ts) turns them into
 * a v2.1 spec. Never synced to the frontend; never change it.
 *
 * The original header follows.
 * The Report v2 artifact: one JSON document per `project_report` row of kind `report_v2`,
 * stored as text in `content`. This file is the single source of truth for both sides:
 * frontend/scripts/sync-report-v2-contract.mjs copies it into the frontend (zod -> zod4).
 * It imports only zod, so the copy builds without the platform.
 *
 * The server stores meaning (tree edges, membership, orders, tension scores); the browser
 * turns it into positions. `layoutCoords` and layout `coords` are optional overrides.
 */
import { z } from "zod";

export const REPORT_V2_KIND = "report_v2" as const;
export const ARTIFACT_VERSION = 1 as const;
export const POPCORN_MAX = 300; // = MAP_NODE_MAX; see 5.6
export const CONVERSATION_MAX = 150;
export const THEME_MAX = 7;

/** Same list as RECEIPT_KINDS in @dembrane/projects; contract.test.ts asserts they match. */
export const RECEIPT_KINDS = [
  "need",
  "observation",
  "distinction",
  "practice",
  "idea",
  "objection",
  "question",
  "decision",
  "todo",
] as const;
/** --app-tag-<token> in src/colors.ts. Given to themes in this order. */
export const THEME_COLOR_TOKENS = [
  "blue",
  "green",
  "mauve",
  "amber",
  "cyan",
  "coral",
  "lime",
] as const;
export const LAYOUT_IDS = [
  "mst",
  "themes",
  "kinds",
  "conversations",
  "tension_1d",
  "tension_2d",
] as const;
export const ENTITY_MODES = ["popcorns", "conversations"] as const;
export const CHAPTER_TEMPLATES = [
  "intro",
  "hub",
  "branch",
  "outliers",
  "themes",
  "kinds",
  "conversations",
  "range",
  "tension_1d",
  "tension_2d",
  "finale",
] as const;

const NodeId = z.string().regex(/^[A-Za-z0-9_-]{12}$/);
const ConversationCode = z.string().regex(/^\d{2,3}$/);
const PopcornCode = z.string().regex(/^\d{2,3}\.\d{1,2}$/);
const ThemeId = z.string().regex(/^t[1-7]$/);
const Score = z.number().min(-1).max(1);

/** Cosine distance, 0 to 1, rounded to 4 decimals. */
const Neighbor = z.object({ id: NodeId, distance: z.number().min(0).max(1) });
const Point = z.object({ x: z.number(), y: z.number(), below: z.boolean().optional() });
const Demographic = z.object({ key: z.string(), label: z.string(), value: z.string() });
const LayoutCoords = z.partialRecord(z.enum(LAYOUT_IDS), Point);

export const PopcornNode = z.object({
  id: NodeId,
  code: PopcornCode,
  /** The parent Conversation node's id. Not a database id. */
  conversationId: NodeId,
  kind: z.enum(RECEIPT_KINDS),
  phrase: z.string().min(1).max(400),
  /** The verbatim quote. Null in the public projection. */
  quote: z.string().max(1000).nullable(),
  /** The receipt item's revision when the report was built; the read-time check compares it. */
  rev: z.number().int().min(1),
  themeId: ThemeId,
  importanceRank: z.number().int().nullable(),
  /** The parent conversation's project tags. */
  tags: z.array(z.string()),
  /** The parent conversation's approved demographics rows. Empty in the public projection. */
  demographics: z.array(Demographic),
  /** The node's edges in the Popcorn spanning tree. Symmetric. The only store of the tree. */
  mstNeighbors: z.array(Neighbor),
  /** The nearest Popcorns from other conversations, nearest first. */
  echoes: z.array(Neighbor).max(4),
  /** Optional stored positions. The generator does not write them; see 3.3. */
  layoutCoords: LayoutCoords.optional(),
});

export const ConversationNode = z.object({
  id: NodeId,
  code: ConversationCode,
  /** "" when there is none; the viewer then shows "Conversation 04". */
  title: z.string().max(300),
  summary: z.string().max(6000).nullable(),
  /** verified: from approved receipt items. host: from conversation.title and summary (ungated rows only). */
  provenance: z.enum(["verified", "host"]),
  /** A 12-character hash of the title and summary as built; the read-time check compares it (4.3). */
  textKey: NodeId,
  /** Ordered as their codes. */
  popcornIds: z.array(NodeId),
  /** Every theme its Popcorns touch, most Popcorns first. */
  themeIds: z.array(ThemeId).min(1),
  primaryThemeId: ThemeId,
  tags: z.array(z.string()),
  demographics: z.array(Demographic),
  /** Host: ISO timestamp. Public: "YYYY-MM-DD" in UTC. */
  createdAt: z.string(),
  /** Edges in the Conversation spanning tree. Symmetric. */
  mstNeighbors: z.array(Neighbor),
  /** The nearest other conversations, nearest first. */
  similar: z.array(Neighbor).max(3),
  layoutCoords: LayoutCoords.optional(),
});

export const Theme = z.object({
  id: ThemeId,
  title: z.string().min(1).max(80),
  /** One sentence. Null without AI. */
  lead: z.string().max(300).nullable(),
  /** Two or three paragraphs split by a blank line, with [[ref|Label]]. Null without AI. */
  synthesis: z.string().max(2400).nullable(),
  colorToken: z.enum(THEME_COLOR_TOKENS),
  popcornIds: z.array(NodeId).min(1),
  conversationIds: z.array(NodeId).min(1),
});

const layoutBase = {
  showEdges: z.boolean(),
  /** The building blocks this layout can show. */
  entityModes: z.array(z.enum(ENTITY_MODES)).min(1),
  /** Optional stored positions for both node types, in map units. Used verbatim when present. */
  coords: z.record(NodeId, Point).optional(),
};
const AxisLabel = z.string().min(1).max(60);

export const Layout = z.discriminatedUnion("id", [
  z.object({ id: z.literal("mst"), ...layoutBase }),
  z.object({ id: z.literal("themes"), ...layoutBase, order: z.array(ThemeId) }),
  z.object({ id: z.literal("kinds"), ...layoutBase, order: z.array(z.enum(RECEIPT_KINDS)) }),
  /** order: conversation ids, oldest first. */
  z.object({ id: z.literal("conversations"), ...layoutBase, order: z.array(NodeId) }),
  z.object({
    id: z.literal("tension_1d"),
    ...layoutBase,
    axis: z.object({ left: AxisLabel, right: AxisLabel, horizon: AxisLabel }),
    /** Every Popcorn and Conversation id. null: below the horizon. */
    scores: z.record(NodeId, z.object({ x: Score }).nullable()),
  }),
  z.object({
    id: z.literal("tension_2d"),
    ...layoutBase,
    axes: z.object({
      left: AxisLabel,
      right: AxisLabel,
      top: AxisLabel,
      bottom: AxisLabel,
      horizon: AxisLabel,
    }),
    scores: z.record(NodeId, z.object({ x: Score, y: Score }).nullable()),
  }),
]);

export const Camera = z.discriminatedUnion("type", [
  z.object({ type: z.literal("fit_all") }),
  /** Fit the chapter's focus set (focusIds plus the highlighted theme's members). */
  z.object({ type: z.literal("fit_focus") }),
  z.object({ type: z.literal("closeup"), id: NodeId }),
]);

export const Chapter = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  /** What the chapter shows; also the key of its fallback copy. */
  template: z.enum(CHAPTER_TEMPLATES),
  /** Numbers and names the fallback copy uses, for example { popcorns: 42, conversations: 12 }. */
  facts: z.record(z.string(), z.union([z.number(), z.string()])),
  /** Null without AI: the viewer writes title and body from template and facts, in the reader's language. */
  title: z.string().max(120).nullable(),
  body: z.string().max(1200).nullable(),
  entityMode: z.enum(ENTITY_MODES),
  layoutId: z.enum(LAYOUT_IDS),
  focusIds: z.array(NodeId).max(24),
  highlightThemeId: ThemeId.nullable(),
  callouts: z.array(z.object({ id: NodeId, label: z.string().min(1).max(48) })).max(6),
  camera: Camera,
});

export const ReportV2ArtifactV1 = z.object({
  version: z.literal(ARTIFACT_VERSION),
  meta: z.object({
    /** The project's name. */
    title: z.string().max(200),
    language: z.string(),
    generatedAt: z.string(),
    counts: z.object({
      popcorns: z.number().int(),
      conversations: z.number().int(),
      themes: z.number().int(),
    }),
    /** The project has more Popcorns or Conversations than the report shows. */
    capped: z.boolean(),
    /** embedding: positions by meaning. lexical: by shared words, built without AI. */
    vectorSource: z.enum(["embedding", "lexical"]),
    /** Which AI stages wrote into this artifact. */
    ai: z.object({ themes: z.boolean(), tensions: z.boolean(), story: z.boolean() }),
    /** The centre of each spanning tree (least eccentricity). */
    rootId: NodeId,
    conversationRootId: NodeId,
  }),
  popcorns: z.array(PopcornNode).max(POPCORN_MAX),
  conversations: z.array(ConversationNode).max(CONVERSATION_MAX),
  themes: z.array(Theme).max(THEME_MAX),
  layouts: z.array(Layout),
  chapters: z.array(Chapter),
  /** Host-only. Removed from the public projection. */
  host: z
    .object({
      /** Conversation node id to the conversation's database id, for the live transcript read. */
      conversationIds: z.record(NodeId, z.uuid()),
    })
    .optional(),
});
export type ReportV2ArtifactV1 = z.infer<typeof ReportV2ArtifactV1>;

export type LayoutIdV1 = (typeof LAYOUT_IDS)[number];
export type LayoutV1 = z.infer<typeof Layout>;
export type ChapterV1 = z.infer<typeof Chapter>;
