import { z } from "zod";

/**
 * The small, read-only projection used for saved views and the signed-in room.
 * Keys are opaque and local to the project. Only a participant-approved title
 * may replace the numbered label. A point's origin never grants room access.
 * Synced to the shared viewer by scripts/sync-report-v2-contract.mjs.
 */
export interface PilotConversation {
  id: string;
  number: number;
  title: string | null;
  /** Approved receipt text for a conversation with no key points. */
  summary?: string;
  /** Private reference for Ask while only the approved title or summary is available. */
  revision?: string;
  recordedAt: string | null;
  /** Private timing for the host's playable timeline. */
  durationSeconds?: number;
}

export interface PilotPoint {
  id: string;
  /** Position within this conversation before filtering or selecting one story step. */
  number?: number;
  /** Changes with the wording or its supporting version. */
  revision: string;
  conversationId: string;
  phrase: string;
  origin: "present" | "receipt";
  /** Receipt kind when known. An unclassified live phrase has no kind. */
  kind: string | null;
  verified: boolean;
  verbatim: boolean;
  /** Precise timing, when supplied, stays on the private instrument. */
  spokenAt?: string;
  /** Existing translations of this phrase. These are never verbatim evidence. */
  translations?: { language: string; text: string }[];
  /** Only the private view can carry a supporting passage. */
  evidence: string | null;
  /** The closest paragraph by shared words, not a citation for this phrase. */
  possibleSource?: true;
  roomEligible: boolean;
}

export interface PilotSnapshot {
  audience: "host" | "room";
  conversations: PilotConversation[];
  points: PilotPoint[];
  truncated: boolean;
  /** The host may explicitly open the room on approved conversations. */
  canOpenConversations?: true;
  /** Private only. Permission is checked again on every report request. */
  canBuildReport?: true;
  /** Host only, before any results and while the project admits participants. */
  joinUrl?: string;
  /** Private only. Existing phrases no longer matched the accepted transcript. */
  staleConversations?: number;
  /** Only the host sees the reason. No counts or identities reach the room. */
  awaiting?: "first" | "recording" | "reading";
}

/** Host-only, drawn from stored results. Never part of a room snapshot. */
export type StakeholderRung = "voiced" | "named" | "inferred" | "unknown";

export interface StakeholderData {
  conversationCount: number;
  stakeholders: {
    id: string;
    name: string;
    rung: StakeholderRung;
    role?: string;
    stake?: string;
  }[];
  relations: {
    id: string;
    between: [string, string];
    label: string;
    keyword?: string;
    quoteIds: string[];
    detail?: string;
    sentiment?: number;
    intensity?: number;
    unowned?: boolean;
    aspects?: { kind: string; note: string; quoteIds: string[] }[];
  }[];
  quotes: { id: string; conversationId: string; conversationNumber: number; text: string }[];
}

// Host annotations and pointers only. Reopening a story must use the current
// source permissions, even when the host asks for an earlier version.
export const MAP_LAYOUTS = [
  "columns",
  "timeline",
  "connections",
  "frames",
  "popcorn",
  "local",
] as const;
const pointId = z.string().regex(/^[A-Za-z0-9_-]{12}$/);
const digest = z.string().regex(/^[A-Za-z0-9_-]{20}$/);
/** Resolve the selection when a host sends a question. No words or database ids
 * are needed to identify which conversations to bring into the chat. */
export const MapFocus = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("conversations"),
    refs: z
      .array(z.strictObject({ id: pointId, revision: digest }))
      .min(1)
      .max(1000),
  }),
  z.strictObject({
    type: z.literal("points"),
    refs: z
      .array(z.strictObject({ id: pointId, revision: digest }))
      .min(1)
      .max(3000),
  }),
  z.strictObject({
    type: z.literal("passages"),
    ids: z.array(digest).min(1).max(3000),
  }),
]);
export type MapFocus = z.infer<typeof MapFocus>;
const plain = (length: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(length)
    .refine((s) => !s.includes("\0"));
export const MapStoryStep = z
  .strictObject({
    stepId: z.string().regex(/^[a-z0-9-]{1,40}$/),
    entity: z.enum(["points", "conversations"]),
    layout: z.enum(MAP_LAYOUTS),
    playback: z.boolean(),
    ids: z.array(pointId).min(1).max(3000),
    revisions: z
      .array(z.string().regex(/^[A-Za-z0-9_-]{20}$/))
      .min(1)
      .max(3000),
    selectedId: pointId.nullable(),
    title: plain(120).nullable(),
    body: plain(1200).nullable(),
  })
  .refine(
    (step) =>
      step.ids.length === step.revisions.length && new Set(step.ids).size === step.ids.length,
  );
export type MapStoryStep = z.infer<typeof MapStoryStep>;
export const MapStoryWrite = z
  .strictObject({
    baseVersion: z.number().int().min(0).max(2_147_483_646),
    title: plain(160),
    steps: z.array(MapStoryStep).min(1).max(24),
  })
  .refine(({ steps }) => new Set(steps.map((s) => s.stepId)).size === steps.length);
export type MapStoryWrite = z.infer<typeof MapStoryWrite>;

export interface MapStorySummary {
  id: string;
  version: number;
  title: string;
  stepCount: number;
  createdAt: string;
}

export interface MapStory extends MapStorySummary {
  steps: MapStoryStep[];
}

/** What a line on the Map stands for, read from the words at both ends. */
export const LINK_KINDS = ["duplicate", "strong", "long_shot", "negation"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];
export const MapLinksRequest = z.strictObject({
  entity: z.enum(["points", "conversations"]),
  pairs: z
    .array(z.tuple([pointId, pointId]))
    .min(1)
    .max(3000),
});
export type MapLinksRequest = z.infer<typeof MapLinksRequest>;
/** Host-only, in the order of the request. Null when a link has not been read. */
export interface MapLinkKinds {
  kinds: (LinkKind | null)[];
  /** More links are waiting. Ask again for the next ones. */
  more: boolean;
}
