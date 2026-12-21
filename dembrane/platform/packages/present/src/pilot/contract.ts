/**
 * The small, read-only projection used for rehearsal and the signed-in room.
 * Keys are opaque and local to the project. Only a participant-approved title
 * may replace the numbered label. A point's origin never grants room access.
 * Synced to the shared viewer by scripts/sync-report-v2-contract.mjs.
 */
export interface PilotConversation {
  id: string;
  number: number;
  title: string | null;
  recordedAt: string | null;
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
  /** Only the private view can carry a supporting passage. */
  evidence: string | null;
  roomEligible: boolean;
}

export interface PilotSnapshot {
  audience: "host" | "room";
  conversations: PilotConversation[];
  points: PilotPoint[];
  truncated: boolean;
  /** Private only. Existing phrases no longer matched the accepted transcript. */
  staleConversations?: number;
}

/** Host-only, drawn from stored results. Never part of a room snapshot. */
export type StakeholderRung = "voiced" | "named" | "inferred" | "unknown";

export interface StakeholderData {
  conversationCount: number;
  stakeholders: { id: string; name: string; rung: StakeholderRung }[];
  relations: { id: string; between: [string, string]; label: string; quoteIds: string[] }[];
  quotes: { id: string; conversationId: string; conversationNumber: number; text: string }[];
}
