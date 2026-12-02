/**
 * The landscape gate on `conversation`.
 *
 * Null `landscape_status` marks a legacy conversation, a conversation in an `off` project, or a
 * host upload: it enters room producers from its transcript, unchanged from before. A non-null
 * `landscape_status` marks a gated participant conversation: it enters room producers only once
 * `landscape_entered_at` is set, and then contributes `landscape_text`, never its raw transcript
 * or summary.
 *
 * Host-private reads (search, Ask, reports) are not gated: the host owns every conversation
 * in the project and sees pending, held and host-rejected ones; they drop soft-deleted rows only.
 */

export const LANDSCAPE_STATUSES = ["pending", "accepted", "rejected"] as const;
export type LandscapeStatus = (typeof LANDSCAPE_STATUSES)[number];

export const LANDSCAPE_REVIEWS = [
  "auto_approved",
  "held",
  "host_approved",
  "host_rejected",
] as const;
export type LandscapeReview = (typeof LANDSCAPE_REVIEWS)[number];

export interface LandscapeGateRow {
  readonly landscape_status: string | null;
  readonly landscape_entered_at: string | Date | null;
}

/** Whether a conversation may enter room producers (Map, Popcorn, Canvas, Explore). */
export const inLandscapeRoom = (c: LandscapeGateRow): boolean =>
  c.landscape_status === null || c.landscape_entered_at !== null;

/** SQL predicate matching `inLandscapeRoom` for a conversation table or alias. */
export const inRoomSql = (alias: string): string => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) {
    throw new Error(`Invalid SQL table alias: ${alias}`);
  }
  return `(${alias}.landscape_status IS NULL OR ${alias}.landscape_entered_at IS NOT NULL)`;
};

/** Whether a room producer reads `landscape_text` rather than `conversation_chunk.transcript` or `summary`. */
export const usesAcceptedText = (c: { readonly landscape_status: string | null }): boolean =>
  c.landscape_status !== null;
