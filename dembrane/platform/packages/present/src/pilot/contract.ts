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
