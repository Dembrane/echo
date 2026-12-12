import type { StaffAccess, StaffPolicy } from "@dembrane/access";

/**
 * The state machine of one staff member's one staff policy. Every change to staff_policy_grant
 * is decided here and nowhere else: the storage (access-matrix-storage) only carries out the
 * writes `decideGrant` returns, inside the transaction that holds the grants lock. The rules
 * are written in plain English in specs/staff-policy-grant.feature and run as tests.
 *
 * States, read from the person's rows for that policy:
 *   none     never held
 *   active   an unrevoked grant that has not reached its end date
 *   expired  an unrevoked grant past its end date (counts for nothing)
 *   revoked  every grant revoked
 * Expiry is time passing, not an event: nothing is written when a grant runs out.
 */
export type GrantState = "none" | "active" | "expired" | "revoked";

export type GrantEvent =
  | {
      readonly type: "GRANT";
      readonly policy: StaffPolicy;
      readonly access: StaffAccess;
      readonly expiresAt: Date | null;
      readonly reason: string;
    }
  | { readonly type: "REVOKE"; readonly policy: StaffPolicy; readonly reason: string };

/** Every move the machine makes. A (state, event) pair missing here is a bug, and a test says so. */
export const GRANT_TRANSITIONS: readonly {
  readonly from: GrantState;
  readonly event: GrantEvent["type"];
  readonly to: GrantState;
  readonly writes: "none" | "open" | "close" | "close and open";
}[] = [
  { from: "none", event: "GRANT", to: "active", writes: "open" },
  { from: "active", event: "GRANT", to: "active", writes: "close and open" },
  { from: "expired", event: "GRANT", to: "active", writes: "close and open" },
  { from: "revoked", event: "GRANT", to: "active", writes: "open" },
  { from: "none", event: "REVOKE", to: "none", writes: "none" },
  { from: "active", event: "REVOKE", to: "revoked", writes: "close" },
  { from: "expired", event: "REVOKE", to: "revoked", writes: "close" },
  { from: "revoked", event: "REVOKE", to: "revoked", writes: "none" },
];

/** As much of a grant row as the machine decides on. */
export interface GrantRecord {
  readonly id: string;
  readonly policy: string;
  readonly access: StaffAccess;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface GrantContext {
  readonly now: Date;
  /** The target's grant rows, any policy. */
  readonly rows: readonly GrantRecord[];
  /** The person asking holds staff:grant at write level, from a signed-in session. */
  readonly actorMayGrant: boolean;
  /** Nobody but the target holds staff:grant at write level with no end date. */
  readonly targetIsOnlyGranter: boolean;
}

export type GrantRefusal =
  | "not_a_granter"
  | "reason_too_short"
  | "end_date_passed"
  | "last_grant_holder";

export type GrantWrite =
  | { readonly kind: "close"; readonly rowId: string; readonly reason: string }
  | {
      readonly kind: "open";
      readonly policy: StaffPolicy;
      readonly access: StaffAccess;
      readonly expiresAt: Date | null;
      readonly reason: string;
    };

export interface GrantDecision {
  readonly from: GrantState;
  readonly to: GrantState;
  readonly writes: readonly GrantWrite[];
}

/** The reason on a grant closed because a newer decision replaced it. */
export const REPLACED_REASON = "Replaced by a new grant";
/** Shortest reason accepted for giving or taking a policy. */
export const MIN_REASON_LENGTH = 8;

const live = (r: GrantRecord, now: Date) =>
  !r.revokedAt && (!r.expiresAt || r.expiresAt.getTime() > now.getTime());

/** The one unrevoked row of `policy` (a unique index allows one at most), if any. */
const openRow = (rows: readonly GrantRecord[], policy: StaffPolicy) =>
  rows.find((r) => r.policy === policy && !r.revokedAt);

export function grantState(
  rows: readonly GrantRecord[],
  policy: StaffPolicy,
  now: Date,
): GrantState {
  const open = openRow(rows, policy);
  if (open) return live(open, now) ? "active" : "expired";
  return rows.some((r) => r.policy === policy) ? "revoked" : "none";
}

/** Holds staff:grant at write level with no end date. */
export function grantsForGood(rows: readonly GrantRecord[], now: Date): boolean {
  return rows.some(
    (r) => r.policy === "staff:grant" && live(r, now) && r.access === "write" && !r.expiresAt,
  );
}

/**
 * Decides one event for one person's one policy: the state it moves to and the rows to write,
 * or why it is refused. Refusals come before any write, so a refused event changes nothing.
 */
export function decideGrant(event: GrantEvent, ctx: GrantContext): GrantDecision | GrantRefusal {
  if (!ctx.actorMayGrant) return "not_a_granter";
  if (event.reason.trim().length < MIN_REASON_LENGTH) return "reason_too_short";
  const from = grantState(ctx.rows, event.policy, ctx.now);
  const open = openRow(ctx.rows, event.policy);
  // staff:grant must stay with someone, for good: whatever would end the last such holding
  // (a revoke, an end date, read level) is refused.
  const endsHolding =
    event.type === "REVOKE" || event.access !== "write" || event.expiresAt !== null;
  if (
    event.policy === "staff:grant" &&
    endsHolding &&
    ctx.targetIsOnlyGranter &&
    grantsForGood(ctx.rows, ctx.now)
  )
    return "last_grant_holder";

  if (event.type === "REVOKE") {
    if (!open) return { from, to: from, writes: [] };
    return {
      from,
      to: "revoked",
      writes: [{ kind: "close", rowId: open.id, reason: event.reason }],
    };
  }
  if (event.expiresAt && event.expiresAt.getTime() <= ctx.now.getTime()) return "end_date_passed";
  return {
    from,
    to: "active",
    writes: [
      ...(open ? [{ kind: "close", rowId: open.id, reason: REPLACED_REASON } as const] : []),
      {
        kind: "open",
        policy: event.policy,
        access: event.access,
        expiresAt: event.expiresAt,
        reason: event.reason,
      },
    ],
  };
}

/** Leaving the role also closes expired grants and names retired from the catalogue.
 * Returning staff start from an empty set. The only exception to needing a granter is
 * the first grant on a fresh installation, made from the database CLI.
 */
export function decideRoleChange(
  event: "join" | "leave" | "bootstrap",
  ctx: GrantContext & { readonly hasGrantHistory: boolean },
): readonly GrantWrite[] | GrantRefusal | "already_bootstrapped" {
  if (event === "bootstrap") {
    if (ctx.hasGrantHistory) return "already_bootstrapped";
    const first = decideGrant(
      {
        type: "GRANT",
        policy: "staff:grant",
        access: "write",
        expiresAt: null,
        reason: "Initial grant administrator, appointed from the database CLI",
      },
      { ...ctx, actorMayGrant: true },
    );
    return typeof first === "string" ? first : first.writes;
  }
  if (!ctx.actorMayGrant) return "not_a_granter";
  if (ctx.targetIsOnlyGranter && grantsForGood(ctx.rows, ctx.now)) return "last_grant_holder";
  const reason = event === "leave" ? "Staff role revoked" : "Previous staff assignment ended";
  return ctx.rows.filter((r) => !r.revokedAt).map((r) => ({ kind: "close", rowId: r.id, reason }));
}
