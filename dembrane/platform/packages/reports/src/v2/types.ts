/**
 * The shapes between Report v2.1's pipeline steps and the fixed signatures every track builds
 * against (builder spec 6.3). Pure types: the functions named here live in the files named on
 * each signature.
 */
import type { TreeEdge } from "@dembrane/verify";
import type {
  Chapter,
  Demographic,
  EntityMode,
  PublicReportV2Artifact,
  ReceiptKind,
  ReportV2Artifact,
  ReportV2Spec,
  Signal,
  ThemePosition,
  TrianglePosition,
} from "./contract";
import type { ReportV2ArtifactV1 } from "./contract-v1";
import type { ThemeGroup } from "./themes";

export type { TreeEdge };

// Source: what a build reads (source.ts, Track B).

/** One eligible Popcorn, as source.ts reads it. */
export interface SourcePopcorn {
  /** The conversation's project; absent means the report's own project. */
  projectId?: string;
  /** The receipt item's id inside the conversation's receipt. */
  popcornId: string;
  /** The conversation's database id. */
  conversationId: string;
  kind: ReceiptKind;
  phrase: string;
  /** Host-only; never sent to a model. */
  quote: string | null;
  rev: number;
  importanceRank: number | null;
  /** The participant approved it. False: still pending (ungated, non-anonymised rows only). */
  verified: boolean;
}

/** One eligible conversation, with text already chosen by the gate rule. */
export interface SourceConversation {
  /** The conversation's project; absent means the report's own project. */
  projectId?: string;
  /** The conversation's database id. */
  conversationId: string;
  /** ISO timestamp. */
  createdAt: string;
  /** ISO timestamp: `recording_started_at ?? created_at`. */
  recordedAt: string;
  /** "" when there is none. */
  title: string;
  summary: string | null;
  provenance: "verified" | "host";
  tags: string[];
  demographics: Demographic[];
  /** The abridged transcript (abridge.ts), set only during a report run, before writing. */
  abridged?: string | null;
}

/** Everything one report is built from. Conversations and Popcorns are in build order. */
export interface SourceSnapshot {
  projectId: string;
  projectName: string;
  /** Verify was on in every project covered by the report. */
  verifyEnabled?: boolean;
  /** `contextForPrompt(project.context)`; null when the project has none. */
  projectContext: string | null;
  language: string;
  conversations: SourceConversation[];
  popcorns: SourcePopcorn[];
  /** The projects have more Popcorns or Conversations than the caps let in. */
  capped: boolean;
  /**
   * Every project of a report of 2+ projects, the report's own first, by database id. Absent on
   * a one-project report.
   */
  projects?: { id: string; name: string }[];
}

/**
 * Vectors from the embedding service, by text (`embeddingTexts` lists the texts), or null when
 * there was no AI budget or embedding failed. All or nothing: when this is null or misses any
 * listed text, `buildSkeleton` computes lexical vectors and sets `meta.vectorSource: "lexical"`.
 */
export type Embeddings = ReadonlyMap<string, readonly number[]> | null;

// Live: what a read joins the spec with (3.7).

/** Everything the eligibility read returns, keyed by node id. Map order is live order. */
export interface LiveSnapshot {
  /** Fallback for reports created before the setting was saved with the spec. */
  verifyEnabled?: boolean;
  popcorns: ReadonlyMap<
    string,
    {
      /** The Conversation node id. */
      conversationId: string;
      kind: ReceiptKind;
      phrase: string;
      quote: string | null;
      rev: number;
      importanceRank: number | null;
      /** The participant approved it; false while it is pending. */
      verified: boolean;
    }
  >;
  conversations: ReadonlyMap<
    string,
    {
      dbId: string;
      /** The project node id; set only when the read covered 2+ projects. */
      projectId?: string;
      title: string;
      summary: string | null;
      provenance: "verified" | "host";
      textKey: string;
      tags: string[];
      demographics: Demographic[];
      /** ISO. */
      createdAt: string;
      /** ISO: `recording_started_at ?? created_at`. */
      recordedAt: string;
    }
  >;
}

export interface HydratedReport {
  /** The host artifact. The public route passes it through toPublicArtifact. */
  artifact: ReportV2Artifact;
  /** Nodes in the spec that are no longer eligible. */
  withdrawn: number;
  /** Nodes whose text changed since the build. */
  edited: number;
  /** Theme and chapter blocks returned to standard text. */
  proseDropped: number;
  /** Eligible Popcorns not in the spec; 0 when meta.capped. */
  newPopcorns: number;
  /** Conversations those new Popcorns belong to that the spec lacks. */
  newConversations: number;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

// Candidates (4.3).

/** "theme", "kind", "tag", "demographic:<key>" or "category:<candidate key>". */
export type DimensionRef = string;

export type Candidate =
  | { type: "scale"; key: string; title: string; left: string; right: string; horizon: string }
  | {
      type: "triangle";
      key: string;
      title: string;
      poles: [string, string, string];
      horizon: string;
    }
  | {
      type: "categories";
      key: string;
      title: string;
      buckets: { label: string; description: string }[];
    }
  /** x, y: keys of two scale candidates. */
  | { type: "scale_2d"; key: string; title: string; x: string; y: string }
  | { type: "matrix"; key: string; title: string; x: DimensionRef; y: DimensionRef }
  | { type: "timeline"; key: string; title: string; byTheme: boolean }
  /** a, b: Popcorn node ids. */
  | { type: "bridge"; key: string; a: string; b: string };

/** The candidates a model scores: scale, triangle, categories. */
export type MeasuredCandidate = Extract<Candidate, { type: "scale" | "triangle" | "categories" }>;

/** The `propose` call's answer, parsed by its zod schema (4.3). */
export interface ProposeAnswer {
  tensions: { title: string; left: string; right: string; horizon: string }[];
  triangle: { title: string; a: string; b: string; c: string; horizon: string } | null;
  categorisations: { title: string; buckets: { label: string; description: string }[] }[];
  /** Propose the first two tensions as one 2D view. */
  pair_tensions: boolean;
  /** x, y: dimension refs from the list offered in the prompt. */
  matrices: { title: string; x: DimensionRef; y: DimensionRef }[];
  spotlights: { code: string; why: string }[];
}

/** What `validateProposal` keeps. */
export interface Proposal {
  candidates: Candidate[];
  /** Popcorn node ids, with the model's reason (for the plan prompt only). */
  spotlights: { id: string; why: string }[];
}

// Scoring (4.4).

/**
 * One `score:<pass>:<batch>` answer. `keys[i]` is the candidate key behind `v<i>`. Labels:
 * scale "-2".."2" or "off"; triangle a, b, c, ab, ac, bc, abc or "off"; categories "b1".."b6" or
 * "other". A failed batch has no entry at all.
 */
export interface ScoreAnswer {
  keys: string[];
  items: { code: string; v0?: string; v1?: string; v2?: string; v3?: string }[];
}

/** Measure values per node id (Popcorns and Conversations), before a measure id is given. */
export type MeasureValues =
  | { type: "scale"; scores: Record<string, number | null> }
  | { type: "triangle"; positions: Record<string, TrianglePosition | null> }
  | { type: "categories"; assignments: Record<string, string | null> };

/** Candidate key to its values. */
export type CandidateValues = ReadonlyMap<string, MeasureValues>;

/**
 * Only when `vectorSource` is "embedding": phrase vectors by Popcorn node id, anchor vectors by
 * anchor text (`anchorTexts`). Enables the pre-filter and the categories fallback of 4.4.
 */
export interface EmbeddingAssist {
  popcorns: ReadonlyMap<string, readonly number[]>;
  anchors: ReadonlyMap<string, readonly number[]>;
}

/** One candidate after `checkSignals`. `values` is set for a measured candidate. */
export interface CheckedCandidate {
  candidate: Candidate;
  signal: Signal;
  values?: MeasureValues;
}

// Plan and write (4.6).

export interface PlanAnswer {
  chapters: {
    kind: "view" | "bridge" | "spotlight";
    /** A view id, a bridge key, or a Popcorn code. */
    ref: string;
    entity_mode: EntityMode;
    color_by: string;
    focus_codes: string[];
    spotlight_codes: string[];
    filter_kinds: string[];
    filter_theme_ids: string[];
    below_horizon: "dim" | "hide";
    /** Bridge only. */
    edge_label: string | null;
  }[];
}

/** What `planChapters` needs besides the spec: the kept bridges and proposed spotlights. */
export interface PlanSeeds {
  bridges: Extract<Candidate, { type: "bridge" }>[];
  spotlights: { id: string; why: string }[];
}

/** What one writer call may see. The prompt is built from this and nothing else. */
export interface Scope {
  /** Exactly the Popcorns in the prompt: becomes `sourcePopcornIds`. */
  popcornIds: string[];
  /** Exactly the conversations whose title (or summary) is in the prompt. */
  conversationIds: string[];
  /** True in a conversations-mode chapter: summaries are in the prompt too. */
  withSummaries: boolean;
  /** Conversations in `conversationIds` whose abridged transcript is in the prompt. */
  abridgedIds?: string[];
}

/** The kept writer answers, already sanitised, with the scope each was written from. */
export interface Prose {
  themes: ReadonlyMap<
    string,
    { title: string; lead: string; synthesis: string; scope: Scope; position?: ThemePosition }
  >;
  chapters: ReadonlyMap<string, { title: string; body: string; scope: Scope }>;
  kinds: ReadonlyMap<ReceiptKind, { lead: string; synthesis: string; scope: Scope }>;
}

// Fixed signatures (6.3). Track A: pure functions.

/** stored.ts. The only function that turns `project_report.content` into a spec (3.6). */
export type ParseStored = (content: string | null) => ReportV2Spec | null;
/** upcast.ts. A v2.0 artifact snapshot to a v2.1 spec, field by field (3.6). */
export type UpcastV1 = (artifact: ReportV2ArtifactV1) => ReportV2Spec;
/** hydrate.ts. Spec plus live text: the host artifact and what changed (3.7). */
export type HydrateReportV2 = (spec: ReportV2Spec, live: LiveSnapshot) => HydratedReport;
/** public.ts. Allowlist rebuild for public readers, with small-group merging (3.8). */
export type ToPublicArtifact = (artifact: ReportV2Artifact) => PublicReportV2Artifact;
/** validate.ts. Runs before every save. */
export type ValidateSpec = (spec: ReportV2Spec) => ValidationResult;
/** build.ts. The texts that need a vector. */
export type EmbeddingTexts = (source: SourceSnapshot) => string[];
/** build.ts. The deterministic spec: trees, themes, base views, deterministic chapters. `now` is ISO. */
export type BuildSkeleton = (
  source: SourceSnapshot,
  embeddings: Embeddings,
  now: string,
  themeGroups?: readonly ThemeGroup[],
) => ReportV2Spec;
/** views.ts. Matrix, timeline and bridge candidates from code, with or without AI. */
export type DeterministicCandidates = (spec: ReportV2Spec, source: SourceSnapshot) => Candidate[];
/** views.ts. Trims, sanitises and keys the propose answer; drops what does not resolve. */
export type ValidateProposal = (
  spec: ReportV2Spec,
  source: SourceSnapshot,
  answer: ProposeAnswer,
) => Proposal;
/** views.ts. Adds a measure and a view per kept candidate; writes every candidate to host.explore. */
export type ApplyViews = (spec: ReportV2Spec, checked: CheckedCandidate[]) => ReportV2Spec;
/** signal.ts. The texts to embed as anchors: pole labels, bucket label plus description. */
export type AnchorTexts = (candidates: MeasuredCandidate[]) => string[];
/** signal.ts. Candidate key to the Popcorn node ids the pre-filter labels "off" in code. */
export type PrefilterOff = (
  candidates: MeasuredCandidate[],
  assist: EmbeddingAssist,
) => ReadonlyMap<string, ReadonlySet<string>>;
/** signal.ts. Labels to values for Popcorns and Conversations (4.4). */
export type AggregateLabels = (
  spec: ReportV2Spec,
  candidates: MeasuredCandidate[],
  answers: ScoreAnswer[],
  assist?: EmbeddingAssist,
) => CandidateValues;
/** signal.ts. One signal per candidate (4.5). Never throws: a throwing check drops that candidate. */
export type CheckSignals = (
  spec: ReportV2Spec,
  source: SourceSnapshot,
  candidates: Candidate[],
  values: CandidateValues,
) => CheckedCandidate[];
/** compose.ts. The whole chapter list: deterministic chapters plus at most 8 planned ones. */
export type PlanChapters = (
  spec: ReportV2Spec,
  source: SourceSnapshot,
  answer: PlanAnswer | null,
  seeds: PlanSeeds,
) => Chapter[];
export type ThemeScope = (spec: ReportV2Spec, source: SourceSnapshot, themeId: string) => Scope;
export type KindScope = (spec: ReportV2Spec, source: SourceSnapshot, kind: ReceiptKind) => Scope;
export type ChapterScope = (spec: ReportV2Spec, source: SourceSnapshot, chapter: Chapter) => Scope;
/** compose.ts. Sets `chapters` and writes kept prose with `author: "ai"` and its source ids. */
export type ComposeStory = (spec: ReportV2Spec, chapters: Chapter[], prose: Prose) => ReportV2Spec;
/**
 * place.ts. Adds the live Popcorns not in the spec (live order, cut to the caps), and their new
 * conversations. `vectors`: by Popcorn node id, every Popcorn old and new. `labels`: the add job's
 * score answers on the new Popcorns, against the stored measures (keys are measure ids).
 */
export type PlaceNewNodes = (
  spec: ReportV2Spec,
  live: LiveSnapshot,
  vectors: ReadonlyMap<string, readonly number[]>,
  labels?: ScoreAnswer[],
) => ReportV2Spec;
