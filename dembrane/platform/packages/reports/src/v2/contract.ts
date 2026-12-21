/**
 * Report v2.1: the stored spec (`ReportV2Spec`, `version: 2`) and the wire artifact the viewer
 * receives (`ReportV2Artifact`, `version: 2`). This file is the single source of truth for both
 * sides: frontend/scripts/sync-report-v2-contract.mjs copies it into the frontend (zod -> zod4).
 * It imports only zod, so the copy builds without the platform.
 *
 * The spec stores structure, generated text and frozen codes, never participant text; read-time
 * hydration (hydrate.ts) joins it with the live eligible text. A stored `version: 1` row is a
 * v2.0 artifact snapshot (contract-v1.ts), upcast by stored.ts. Builder spec section 3.
 */
import { z } from "zod";

export const REPORT_V2_KIND = "report_v2" as const;
/** Stored spec and wire artifact. A stored `version: 1` row is a v2.0 artifact snapshot. */
export const SPEC_VERSION = 2 as const;
export const ARTIFACT_VERSION = 2 as const;
/**
 * What one report holds. The reader's map shows the finest layer with at most 1,000 cards
 * (SCREEN_ITEM_MAX in the frontend's model/screen.ts), so a report this big opens on its
 * conversations. Not tied to the portal map's MAP_NODE_MAX.
 */
export const POPCORN_MAX = 3000;
export const CONVERSATION_MAX = 1000;
/** Projects one report can cover: the project it belongs to and up to eleven more (decision B). */
export const PROJECT_MAX = 12;
export const THEME_MAX = 7;
/**
 * "Write the story from": which Popcorns the writers read. "unchecked" puts what participants
 * have not confirmed yet first. The map is the same in every setting.
 */
export const STORY_FROM = ["all", "verified", "unchecked"] as const;
export type StoryFrom = (typeof STORY_FROM)[number];
export const MEASURE_MAX = 8;
export const VIEW_MAX = 16;
export const CHAPTER_MAX = 24;
/** A group with fewer distinct conversations than this is never shown on its own in public. */
export const MIN_GROUP = 3;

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
/** "projects": projects, their conversations and their Popcorns; only on a report of 2+ projects. */
export const ENTITY_MODES = ["popcorns", "conversations", "both", "projects"] as const;
export const CHAPTER_TEMPLATES = [
  "selection",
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
  "categories",
  "matrix",
  "timeline",
  "triangle",
  "bridge",
  "spotlight",
  "finale",
] as const;
/** Where a Popcorn sits between three poles: a corner, an edge midpoint, or the centre. */
export const TRIANGLE_POSITIONS = ["a", "b", "c", "ab", "ac", "bc", "abc"] as const;
/** The ids of the four base views. The two v2.0 tension ids stay valid view ids too. */
export const BASE_VIEW_IDS = ["mst", "themes", "kinds", "conversations"] as const;
/** The group key of a node with no group, and of the merged small groups (3.8). */
export const GROUP_NONE = "_none" as const;
export const GROUP_SMALL = "_small" as const;

const NodeId = z.string().regex(/^[A-Za-z0-9_-]{12}$/);
const ConversationCode = z.string().regex(/^\d{2,3}$/);
const ProjectCode = z.string().regex(/^P\d{1,2}$/);
const PopcornCode = z.string().regex(/^\d{2,3}\.\d{1,2}$/);
const ThemeId = z.string().regex(/^t[1-7]$/);
/** The six v2.0 ids stay valid: mst, themes, kinds, conversations, tension_1d, tension_2d. */
const ViewId = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/);
const MeasureId = z.string().regex(/^m[1-9]$/);
const BucketId = z.string().regex(/^b[1-9]$/);
const Score = z.number().min(-1).max(1);
const Label = z.string().min(1).max(60);

/** Cosine distance, 0 to 1, rounded to 4 decimals. */
const Neighbor = z.object({ id: NodeId, distance: z.number().min(0).max(1) });
const Point = z.object({ x: z.number(), y: z.number(), below: z.boolean().optional() });
const Demographic = z.object({ key: z.string(), label: z.string(), value: z.string() });

// 3.2 Measures, dimensions and views.

/** One scored reading of every node. Views point at measures by id. */
export const Measure = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("scale"),
    id: MeasureId,
    left: Label,
    right: Label,
    horizon: Label,
    /** Every Popcorn and Conversation id. null: below the horizon. */
    scores: z.record(NodeId, Score.nullable()),
  }),
  z.object({
    type: z.literal("triangle"),
    id: MeasureId,
    /** Poles a (top), b (bottom left), c (bottom right). */
    poles: z.tuple([Label, Label, Label]),
    horizon: Label,
    positions: z.record(NodeId, z.enum(TRIANGLE_POSITIONS).nullable()),
  }),
  z.object({
    type: z.literal("categories"),
    id: MeasureId,
    title: Label,
    buckets: z
      .array(z.object({ id: BucketId, label: Label, description: z.string().max(160) }))
      .min(3)
      .max(6),
    /** null: fits none of the buckets. */
    assignments: z.record(NodeId, BucketId.nullable()),
  }),
]);

export const GROUP_BY = [
  "theme",
  "kind",
  "conversation",
  "tag",
  "demographic",
  "category",
  "project",
] as const;
export const TIME_BINS = ["session", "day", "week", "month"] as const;

export const GroupDimension = z.object({
  kind: z.literal("group"),
  by: z.enum(GROUP_BY),
  /** by "category": the categories measure. */
  measureId: MeasureId.optional(),
  /** by "demographic": the demographic row's key. */
  key: z.string().max(80).optional(),
  /** Group keys in display order; a group not listed follows in its natural order. */
  order: z.array(z.string().max(80)).max(24).optional(),
  /** Public projection only: group keys shown together as one "Smaller groups" group (3.8). */
  merged: z.array(z.string().max(80)).max(24).optional(),
});
export const ScoreDimension = z.object({ kind: z.literal("score"), measureId: MeasureId });
export const TimeDimension = z.object({
  kind: z.literal("time"),
  bin: z.enum(TIME_BINS),
  /** Oldest first. key: "2026-11-18", "2026-W47", "2026-11", or a conversation code. */
  bins: z
    .array(z.object({ key: z.string().max(12), conversationIds: z.array(NodeId).min(1) }))
    .min(2)
    .max(24),
});
export const Dimension = z.discriminatedUnion("kind", [
  GroupDimension,
  ScoreDimension,
  TimeDimension,
]);

export const SIGNAL_METRICS = ["coverage", "lift", "bins", "largest"] as const;
/** What one check measured. Kept on every explored view, for the host's "Views tested" list. */
export const Signal = z.object({
  holds: z.boolean(),
  /** The headline number, for example coverage 0.64. */
  metric: z.enum(SIGNAL_METRICS),
  value: z.number(),
  metrics: z.record(z.string(), z.number()),
});

const viewBase = {
  id: ViewId,
  /** null on a base view: the viewer names it in the reader's language. */
  title: z.string().min(1).max(80).nullable(),
  origin: z.enum(["base", "explored", "host"]),
  /** The building blocks this view can show. */
  entityModes: z.array(z.enum(ENTITY_MODES)).min(1),
  signal: Signal.optional(),
  /** Optional stored positions, in map units. Used verbatim when present. The builder writes none. */
  coords: z.record(NodeId, Point).optional(),
};

/**
 * Valid grid combinations (validateSpec rejects the rest): group; time; score; score x score;
 * group x group (two different dimensions); time x group theme. Edges are drawn only in `tree`.
 */
export const ViewSpec = z.discriminatedUnion("type", [
  /** The spanning trees. Edges are drawn. */
  z.object({ type: z.literal("tree"), ...viewBase }),
  /** One frame per conversation. order: conversation ids, oldest first. */
  z.object({ type: z.literal("frames"), ...viewBase, order: z.array(NodeId) }),
  z.object({ type: z.literal("grid"), ...viewBase, x: Dimension, y: Dimension.optional() }),
  z.object({ type: z.literal("triangle"), ...viewBase, measureId: MeasureId }),
]);

// 3.3 Chapters and stage directives.

export const ColorBy = z.string().regex(/^(theme|conversation|kind|none|project|category:m[1-9])$/);

export const Camera = z.discriminatedUnion("type", [
  z.object({ type: z.literal("fit_all") }),
  /** Fit focusIds, spotlightIds, the highlighted theme and the ends of highlightEdges. */
  z.object({ type: z.literal("fit_focus") }),
  z.object({ type: z.literal("closeup"), id: NodeId }),
]);

export const HighlightEdge = z.object({
  a: NodeId,
  b: NodeId,
  label: z.string().min(1).max(48).nullable(),
});

export const StageFilter = z
  .object({
    themeIds: z.array(ThemeId).max(7),
    kinds: z.array(z.enum(RECEIPT_KINDS)).max(9),
    conversationIds: z.array(NodeId).max(24),
    tags: z.array(z.string().max(80)).max(12),
    buckets: z.array(z.object({ measureId: MeasureId, bucketId: BucketId })).max(6),
  })
  .partial();

// A saved view contains report node references only. The private view's
// name, notes, search string and revision identifiers never reach a reader.
export const SavedReportView = z.strictObject({
  layout: z.enum(["columns", "timeline", "connections", "frames", "popcorn", "local"]),
  ids: z.array(NodeId).min(1).max(POPCORN_MAX),
  playback: z.boolean(),
  selectedId: NodeId.nullable(),
});

export const Stage = z.object({
  savedView: SavedReportView.optional(),
  entityMode: z.enum(ENTITY_MODES),
  colorBy: ColorBy,
  /** Nodes that match stay lit, the rest dim. Facets combine with AND, values with OR. */
  filter: StageFilter,
  focusIds: z.array(NodeId).max(24),
  highlightThemeId: ThemeId.nullable(),
  /** Cards the map enlarges so they can be read. Replaces v2.0 `callouts`. */
  spotlightIds: z.array(NodeId).max(6),
  /** Each pair is an existing tree edge, echo or similar pair. label: at most 48 characters. */
  highlightEdges: z.array(HighlightEdge).max(8),
  /** Nodes below a horizon: drawn dimmed, or not drawn. */
  belowHorizon: z.enum(["dim", "hide"]),
  camera: Camera,
});

export const AUTHORS = ["template", "ai", "host"] as const;

export const Chapter = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  /** What the chapter shows; also the key of its fallback copy. */
  template: z.enum(CHAPTER_TEMPLATES),
  /** Numbers and names the fallback copy uses, for example { popcorns: 42, conversations: 12 }. */
  facts: z.record(z.string(), z.union([z.number(), z.string()])),
  /** Null: the viewer writes title and body from template and facts, in the reader's language. */
  title: z.string().max(120).nullable(),
  body: z.string().max(1200).nullable(),
  /** template: no generated text. ai: written by the builder. host: written by a host (phase 3). */
  author: z.enum(AUTHORS),
  viewId: ViewId,
  stage: Stage,
  /** Every Popcorn whose text the writer of title and body was shown. Empty for template. */
  sourcePopcornIds: z.array(NodeId).max(POPCORN_MAX),
  /** Every Conversation whose title or summary the writer was shown. */
  sourceConversationIds: z.array(NodeId).max(CONVERSATION_MAX),
});

// 3.4 The stored spec. No participant text: no phrase, quote, title, summary, tag or demographic.

export const SpecPopcorn = z.object({
  id: NodeId,
  code: PopcornCode,
  conversationId: NodeId,
  /** The receipt item's revision when the report was built. */
  rev: z.number().int().min(1),
  /** null: fits none of the themes ("none of the above"), drawn grey below the horizon. */
  themeId: ThemeId.nullable(),
  mstNeighbors: z.array(Neighbor),
  echoes: z.array(Neighbor).max(4),
});

/** One project of a report that covers several (decision B). Absent on a one-project report. */
export const ReportProject = z.object({
  /** `projectNodeId` of the project's database id. */
  id: NodeId,
  /** "P1" is the project the report belongs to, then the others in the order they were added. */
  code: ProjectCode,
  /** The project's name when built. */
  name: z.string().max(200),
});

export const SpecConversation = z.object({
  id: NodeId,
  code: ConversationCode,
  /** The project node id; set only on a report of 2+ projects. */
  projectId: NodeId.optional(),
  /** Hash of the title and summary the report was built from. */
  textKey: NodeId,
  popcornIds: z.array(NodeId),
  themeIds: z.array(ThemeId).min(1),
  primaryThemeId: ThemeId,
  mstNeighbors: z.array(Neighbor),
  similar: z.array(Neighbor).max(3),
});

/** Optional for older reports. The first supporting Popcorn is the proposal.
 * All ids are verified evidence in this theme. Counts are never model output. */
export const ThemePosition = z.object({
  support: z.array(NodeId).min(1).max(60),
  oppose: z.array(NodeId).max(60),
  complete: z.boolean(),
});
export type ThemePosition = z.infer<typeof ThemePosition>;

export const SpecTheme = z.object({
  position: ThemePosition.optional(),
  id: ThemeId,
  colorToken: z.enum(THEME_COLOR_TOKENS),
  popcornIds: z.array(NodeId).min(1),
  /** Null: hydration computes the fallback title from the live phrases. */
  title: z.string().min(1).max(80).nullable(),
  lead: z.string().max(300).nullable(),
  synthesis: z.string().max(2400).nullable(),
  author: z.enum(AUTHORS),
  sourcePopcornIds: z.array(NodeId).max(POPCORN_MAX),
  sourceConversationIds: z.array(NodeId).max(CONVERSATION_MAX),
});

/** A summary of what the room said, seen from one Popcorn kind, across every theme. */
export const KindSummary = z.object({
  kind: z.enum(RECEIPT_KINDS),
  /** One sentence. Null without AI. */
  lead: z.string().max(300).nullable(),
  /** Two or three paragraphs split by a blank line, with [[ref|Label]]. Null without AI. */
  synthesis: z.string().max(2400).nullable(),
});

/** The stored form keeps the Popcorns its writer was shown, so hydration can drop stale text. */
export const SpecKindSummary = KindSummary.extend({
  sourcePopcornIds: z.array(NodeId).max(POPCORN_MAX),
});

export const EXPLORE_CANDIDATE_TYPES = [
  "scale",
  "scale_2d",
  "triangle",
  "categories",
  "matrix",
  "timeline",
  "bridge",
] as const;
/** One candidate the builder tested. Host-only. */
export const ExploreCandidate = z.object({
  title: z.string().max(80),
  type: z.enum(EXPLORE_CANDIDATE_TYPES),
  signal: Signal,
});

export const HostSection = z.object({
  /** Conversation node id to the conversation's database id. */
  conversationIds: z.record(NodeId, z.uuid()),
  /** Project node id to the project's database id; set only on a report of 2+ projects. */
  projectIds: z.record(NodeId, z.uuid()).optional(),
  explore: z.object({
    candidates: z.array(ExploreCandidate).max(24),
    /** Model calls made and tokens used, summed from `Completion.usage`. */
    usage: z.object({ calls: z.number().int(), tokens: z.number().int() }),
  }),
});

/** One tree per non-empty theme, conversation or project, keyed by its map id.
 * Store one copy of each undirected edge. Embeddings stay on the server. */
const SubsetTrees = z.record(
  z.union([ThemeId, NodeId]),
  z.object({
    rootId: NodeId,
    edges: z.array(z.tuple([NodeId, NodeId, z.number().min(0).max(1)])).max(POPCORN_MAX - 1),
  }),
);
export type SubsetTrees = z.infer<typeof SubsetTrees>;

export const ReportV2Spec = z.object({
  version: z.literal(SPEC_VERSION),
  meta: z.object({
    /** The project's name when built. */
    title: z.string().max(200),
    /** Verify was enabled in every source project at generation. Absent on older specs. */
    verifyEnabled: z.boolean().optional(),
    language: z.string(),
    generatedAt: z.string(),
    capped: z.boolean(),
    vectorSource: z.enum(["embedding", "lexical"]),
    rootId: NodeId,
    conversationRootId: NodeId,
  }),
  popcorns: z.array(SpecPopcorn).max(POPCORN_MAX),
  conversations: z.array(SpecConversation).max(CONVERSATION_MAX),
  /** Set only on a report of 2+ projects, the owning project first. */
  projects: z.array(ReportProject).min(2).max(PROJECT_MAX).optional(),
  themes: z.array(SpecTheme).max(THEME_MAX),
  subsetTrees: SubsetTrees.optional(),
  /** One per kind with at least one Popcorn, in RECEIPT_KINDS order. */
  kindSummaries: z.array(SpecKindSummary).max(RECEIPT_KINDS.length).default([]),
  measures: z.array(Measure).max(MEASURE_MAX),
  views: z.array(ViewSpec).min(1).max(VIEW_MAX),
  chapters: z.array(Chapter).min(2).max(CHAPTER_MAX),
  host: HostSection,
});

// 3.5 The wire artifact: spec structure plus live text, built by hydrateReportV2.

export const PopcornNode = z.object({
  id: NodeId,
  code: PopcornCode,
  /** The parent Conversation node's id. Not a database id. */
  conversationId: NodeId,
  kind: z.enum(RECEIPT_KINDS),
  phrase: z.string().min(1).max(400),
  /** The verbatim quote. Null in the public projection. */
  quote: z.string().max(1000).nullable(),
  /** The receipt item's live revision. */
  rev: z.number().int().min(1),
  /** null: fits none of the themes ("none of the above"), drawn grey below the horizon. */
  themeId: ThemeId.nullable(),
  importanceRank: z.number().int().nullable(),
  /**
   * The participant approved it. False: still pending, shown to the host only. Read live on
   * every hydration; an artifact written before this field existed holds approved Popcorns only.
   */
  verified: z.boolean().default(true),
  /** The parent conversation's project tags. */
  tags: z.array(z.string()),
  /** The parent conversation's approved demographics rows. Empty in the public projection. */
  demographics: z.array(Demographic),
  /** The node's edges in the Popcorn spanning tree. Symmetric. The only store of the tree. */
  mstNeighbors: z.array(Neighbor),
  /** The nearest Popcorns from other conversations, nearest first. */
  echoes: z.array(Neighbor).max(4),
});

export const ConversationNode = z.object({
  id: NodeId,
  code: ConversationCode,
  /** The project node id; set only on a report of 2+ projects. */
  projectId: NodeId.optional(),
  /** "" when there is none; the viewer then shows "Conversation 04". */
  title: z.string().max(300),
  summary: z.string().max(6000).nullable(),
  /** verified: from approved receipt items. host: from conversation.summary (ungated rows only), never its title. */
  provenance: z.enum(["verified", "host"]),
  /** A 12-character hash of the live title and summary. */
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
  /** `recording_started_at ?? created_at`. Host: ISO timestamp. Public: "YYYY-MM-DD" in UTC. */
  recordedAt: z.string(),
  /** Edges in the Conversation spanning tree. Symmetric. */
  mstNeighbors: z.array(Neighbor),
  /** The nearest other conversations, nearest first. */
  similar: z.array(Neighbor).max(3),
});

export const Theme = z.object({
  position: ThemePosition.optional(),
  id: ThemeId,
  title: z.string().min(1).max(80),
  /** One sentence. Null without AI. */
  lead: z.string().max(300).nullable(),
  /** Two or three paragraphs split by a blank line, with [[ref|Label]]. Null without AI. */
  synthesis: z.string().max(2400).nullable(),
  author: z.enum(AUTHORS),
  colorToken: z.enum(THEME_COLOR_TOKENS),
  popcornIds: z.array(NodeId).min(1),
  conversationIds: z.array(NodeId).min(1),
});

export const ReportV2Artifact = z.object({
  version: z.literal(ARTIFACT_VERSION),
  meta: z.object({
    /** The project's name. */
    title: z.string().max(200),
    /** Whether Verify was on. Individual approvals still come from the live items. */
    verifyEnabled: z.boolean().optional(),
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
    /** A theme has generated text; an explored view exists; a chapter has `author: "ai"`. */
    ai: z.object({ themes: z.boolean(), views: z.boolean(), story: z.boolean() }),
    /** The centre of each spanning tree (least eccentricity). */
    rootId: NodeId,
    conversationRootId: NodeId,
  }),
  popcorns: z.array(PopcornNode).max(POPCORN_MAX),
  conversations: z.array(ConversationNode).max(CONVERSATION_MAX),
  /** Set only on a report of 2+ projects, the owning project first. */
  projects: z.array(ReportProject).max(PROJECT_MAX).optional(),
  themes: z.array(Theme).max(THEME_MAX),
  subsetTrees: SubsetTrees.optional(),
  /** One per kind with at least one Popcorn, in RECEIPT_KINDS order. */
  kindSummaries: z.array(KindSummary).max(RECEIPT_KINDS.length).default([]),
  measures: z.array(Measure).max(MEASURE_MAX),
  views: z.array(ViewSpec).min(1).max(VIEW_MAX),
  chapters: z.array(Chapter).max(CHAPTER_MAX),
  /** Host-only. Removed from the public projection. */
  host: HostSection.optional(),
});
export type ReportV2Artifact = z.infer<typeof ReportV2Artifact>;

export const PublicReportV2Artifact = ReportV2Artifact.omit({ host: true });
export type PublicReportV2Artifact = z.infer<typeof PublicReportV2Artifact>;

// 3.9 API shapes.
export const ReportV2Summary = z.object({
  id: z.number().int(),
  status: z.enum(["draft", "archived", "published", "error"]),
  date_created: z.string().nullable(),
  date_updated: z.string().nullable(),
  language: z.string().nullable(),
  error_code: z.string().nullable(),
});
export const ReportV2Detail = ReportV2Summary.extend({
  show_portal_link: z.boolean(),
  error_message: z.string().nullable(),
  /** Null while generating or after an error. */
  artifact: ReportV2Artifact.nullable(),
  /** Nodes no longer eligible. */
  revoked: z.number().int(),
  /** Nodes whose text changed since the build. */
  edited: z.number().int(),
  /** Theme, kind summary and chapter blocks returned to standard text. */
  prose_dropped: z.number().int(),
  /** Eligible Popcorns not in the report; 0 on a capped report. */
  new_popcorns: z.number().int(),
  new_conversations: z.number().int(),
  /** False when the report is capped or already holds POPCORN_MAX Popcorns. */
  can_add: z.boolean(),
});
export const PublicReportV2 = z.object({
  id: z.number().int(),
  project_id: z.string(),
  show_portal_link: z.boolean(),
  artifact: PublicReportV2Artifact,
});

/** GET .../reports-v2/readiness: what a report made now would leave out. */
export const ReportV2Readiness = z.object({
  eligible_popcorns: z.number().int(),
  conversations: z.object({
    total: z.number().int(),
    recording: z.number().int(),
    unverified: z.number().int(),
    upgrading: z.number().int(),
    awaiting_gate: z.number().int(),
    /** Distinct conversations in any of the four states. */
    unfinished: z.number().int(),
  }),
});

// 4.9 Progress events on the report progress stream. The server also sends an English
// `message` for the logs; the dashboard ignores it and formats `detail` in the reader's language.
export const REPORT_V2_PROGRESS = [
  "collecting",
  "mapping",
  "proposing",
  "scoring",
  "checking",
  "planning",
  "writing",
] as const;
export type ReportV2Progress = (typeof REPORT_V2_PROGRESS)[number];

export const ReportV2ProgressEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("collecting"), detail: z.object({}) }),
  z.object({ type: z.literal("mapping"), detail: z.object({ by: z.enum(["meaning", "words"]) }) }),
  z.object({
    type: z.literal("proposing"),
    detail: z.object({ popcorns: z.number().int(), conversations: z.number().int() }),
  }),
  z.object({
    type: z.literal("scoring"),
    detail: z.object({
      views: z.number().int(),
      popcorns: z.number().int(),
      done: z.number().int(),
      total: z.number().int(),
    }),
  }),
  z.object({
    type: z.literal("checking"),
    detail: z.object({
      title: z.string().max(80),
      /** The candidate's type; "scale" and "triangle" decide the coverage wording. */
      kind: z.enum(EXPLORE_CANDIDATE_TYPES),
      holds: z.boolean(),
      metric: z.enum(SIGNAL_METRICS),
      value: z.number(),
    }),
  }),
  z.object({ type: z.literal("planning"), detail: z.object({ views: z.number().int() }) }),
  z.object({
    type: z.literal("writing"),
    detail: z.object({ done: z.number().int(), total: z.number().int() }),
  }),
]);
export type ReportV2ProgressEvent = z.infer<typeof ReportV2ProgressEvent>;
export type ReportV2ProgressDetail<T extends ReportV2Progress> = Extract<
  ReportV2ProgressEvent,
  { type: T }
>["detail"];

export type ReceiptKind = (typeof RECEIPT_KINDS)[number];
export type EntityMode = (typeof ENTITY_MODES)[number];
export type ChapterTemplate = (typeof CHAPTER_TEMPLATES)[number];
export type ThemeColorToken = (typeof THEME_COLOR_TOKENS)[number];
export type TrianglePosition = (typeof TRIANGLE_POSITIONS)[number];
export type Author = (typeof AUTHORS)[number];
export type ViewId = string;
export type PopcornNode = z.infer<typeof PopcornNode>;
export type ConversationNode = z.infer<typeof ConversationNode>;
export type Theme = z.infer<typeof Theme>;
export type Measure = z.infer<typeof Measure>;
export type ScaleMeasure = Extract<Measure, { type: "scale" }>;
export type TriangleMeasure = Extract<Measure, { type: "triangle" }>;
export type CategoriesMeasure = Extract<Measure, { type: "categories" }>;
export type Dimension = z.infer<typeof Dimension>;
export type GroupDimension = z.infer<typeof GroupDimension>;
export type ScoreDimension = z.infer<typeof ScoreDimension>;
export type TimeDimension = z.infer<typeof TimeDimension>;
export type Signal = z.infer<typeof Signal>;
export type ViewSpec = z.infer<typeof ViewSpec>;
export type TreeView = Extract<ViewSpec, { type: "tree" }>;
export type FramesView = Extract<ViewSpec, { type: "frames" }>;
export type GridView = Extract<ViewSpec, { type: "grid" }>;
export type TriangleView = Extract<ViewSpec, { type: "triangle" }>;
export type ColorBy = z.infer<typeof ColorBy>;
export type Camera = z.infer<typeof Camera>;
export type HighlightEdge = z.infer<typeof HighlightEdge>;
export type StageFilter = z.infer<typeof StageFilter>;
export type Stage = z.infer<typeof Stage>;
export type Chapter = z.infer<typeof Chapter>;
export type Neighbor = z.infer<typeof Neighbor>;
export type Demographic = z.infer<typeof Demographic>;
export type SpecPopcorn = z.infer<typeof SpecPopcorn>;
export type SpecConversation = z.infer<typeof SpecConversation>;
export type ReportProject = z.infer<typeof ReportProject>;
export type SpecTheme = z.infer<typeof SpecTheme>;
export type KindSummary = z.infer<typeof KindSummary>;
export type SpecKindSummary = z.infer<typeof SpecKindSummary>;
export type ExploreCandidate = z.infer<typeof ExploreCandidate>;
export type HostSection = z.infer<typeof HostSection>;
export type ReportV2Spec = z.infer<typeof ReportV2Spec>;
export type ReportV2Summary = z.infer<typeof ReportV2Summary>;
export type ReportV2Detail = z.infer<typeof ReportV2Detail>;
export type PublicReportV2 = z.infer<typeof PublicReportV2>;
export type ReportV2Readiness = z.infer<typeof ReportV2Readiness>;

/** `[[ref|Label]]` in generated text; ref is a code or a theme id. Use with matchAll. */
export const REF_PATTERN = /\[\[([a-z0-9.]{1,12})\|([^\]\n]{1,80})\]\]/g;
