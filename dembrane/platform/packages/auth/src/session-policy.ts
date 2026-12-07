import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";

// How long a person stays signed in. Each organisation may limit how long a session goes
// without the person doing anything (idle) and how long it lasts at all (absolute). Someone
// who belongs to several is held to the strictest limit of each kind. A session keeps its
// seven-day expiry: these limits are decided per request from createdAt and lastActiveAt,
// because Better Auth would push a shortened expiry straight back out when it refreshes.

export interface SessionPolicy {
  readonly idleMinutes: number | null;
  readonly absoluteMinutes: number | null;
  /** The organisation that sets every limit above; null with no limit, or when two share them. */
  readonly orgId: string | null;
}

export interface OrgSessionLimits {
  readonly orgId: string;
  readonly idleMinutes: number | null;
  readonly absoluteMinutes: number | null;
}

export type TimeoutReason = "idle" | "absolute";

export const NO_SESSION_POLICY: SessionPolicy = {
  idleMinutes: null,
  absoluteMinutes: null,
  orgId: null,
};

const shortest = (values: readonly (number | null)[]): number | null => {
  const set = values.filter((v): v is number => v !== null);
  return set.length ? Math.min(...set) : null;
};

/** The shortest limit of each kind across these organisations. */
export function strictest(rows: readonly OrgSessionLimits[]): SessionPolicy {
  const idleMinutes = shortest(rows.map((r) => r.idleMinutes));
  const absoluteMinutes = shortest(rows.map((r) => r.absoluteMinutes));
  if (idleMinutes === null && absoluteMinutes === null) return NO_SESSION_POLICY;
  const sets = rows.find(
    (r) =>
      (idleMinutes === null || r.idleMinutes === idleMinutes) &&
      (absoluteMinutes === null || r.absoluteMinutes === absoluteMinutes),
  );
  return { idleMinutes, absoluteMinutes, orgId: sets?.orgId ?? null };
}

export interface SessionClock {
  readonly createdAt: Date;
  /** Null on sessions made before this was kept: they read as active when they were made. */
  readonly lastActiveAt?: Date | null | undefined;
}

/** When each limit ends this session, or null where there is no such limit. */
export function deadlines(session: SessionClock, policy: SessionPolicy) {
  const after = (from: Date, minutes: number | null) =>
    minutes === null ? null : new Date(from.getTime() + minutes * 60_000);
  return {
    idleAt: after(session.lastActiveAt ?? session.createdAt, policy.idleMinutes),
    absoluteAt: after(session.createdAt, policy.absoluteMinutes),
  };
}

/** Why this session is over, naming the limit it passed first, or null while it stands. */
export function verdict(
  session: SessionClock,
  policy: SessionPolicy,
  now: Date,
): TimeoutReason | null {
  const { idleAt, absoluteAt } = deadlines(session, policy);
  const idle = idleAt !== null && now >= idleAt;
  const absolute = absoluteAt !== null && now >= absoluteAt;
  if (idle && absolute) return idleAt < absoluteAt ? "idle" : "absolute";
  return idle ? "idle" : absolute ? "absolute" : null;
}

/** The notification that tells every API process an organisation's limits changed. */
export const SESSION_POLICY_CHANNEL = "session-policy";
/** Short enough that a process that missed the notification still keeps to the new limits. */
const CACHE_MS = 10_000;
const CACHE_MAX = 10_000;
type Cache = Map<string, { readonly until: number; readonly policy: SessionPolicy }>;
const caches = new WeakMap<Db, Cache>();

/** Drops what is cached, so a changed policy applies on the next request to this process. */
export function forgetSessionPolicies(db: Db): void {
  caches.delete(db);
}

/** Drops the cache whenever any process announces a change on SESSION_POLICY_CHANNEL. */
export function followSessionPolicyChanges(
  db: Db,
  hub: { subscribe(channels: readonly string[], fn: () => void): () => void },
): () => void {
  return hub.subscribe([SESSION_POLICY_CHANNEL], () => forgetSessionPolicies(db));
}

/**
 * The limits a user is held to: the strictest across every organisation where they are a
 * member, or have a membership in one of its workspaces. Cached for 10 seconds per process;
 * `fresh` reads the database, for a decision that cannot be undone.
 */
export async function policyFor(
  db: Db,
  userId: string,
  opts: { fresh?: boolean } = {},
): Promise<SessionPolicy> {
  let cache = caches.get(db);
  if (!cache) {
    cache = new Map();
    caches.set(db, cache);
  }
  const hit = cache.get(userId);
  if (!opts.fresh && hit && hit.until > Date.now()) return hit.policy;
  const policy = strictest(await limitsOf(db, userId));
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(userId, { until: Date.now() + CACHE_MS, policy });
  return policy;
}

/** The policies of the live organisations this user (the sign-in id) belongs to. */
async function limitsOf(db: Db, userId: string): Promise<OrgSessionLimits[]> {
  const { app_user, org, org_membership, org_session_policy, workspace, workspace_membership } =
    schema;
  const memberOf = union(
    db
      .select({ orgId: org_membership.org_id })
      .from(org_membership)
      .innerJoin(app_user, eq(app_user.id, org_membership.user_id))
      .where(and(eq(app_user.directus_user_id, userId), isNull(org_membership.deleted_at))),
    db
      .select({ orgId: workspace.org_id })
      .from(workspace_membership)
      .innerJoin(app_user, eq(app_user.id, workspace_membership.user_id))
      .innerJoin(workspace, eq(workspace.id, workspace_membership.workspace_id))
      .where(
        and(
          eq(app_user.directus_user_id, userId),
          isNull(workspace_membership.deleted_at),
          or(
            isNull(workspace_membership.expires_at),
            gt(workspace_membership.expires_at, sql`now()`),
          ),
          isNull(workspace.deleted_at),
        ),
      ),
  );
  return db
    .select({
      orgId: org_session_policy.org_id,
      idleMinutes: org_session_policy.idle_minutes,
      absoluteMinutes: org_session_policy.absolute_minutes,
    })
    .from(org_session_policy)
    .innerJoin(org, eq(org.id, org_session_policy.org_id))
    .where(and(isNull(org.deleted_at), inArray(org_session_policy.org_id, memberOf)))
    .orderBy(asc(org_session_policy.org_id));
}

/**
 * Records that the person behind this session did something at `at`, and answers when they
 * last did. It never moves back: tabs report in any order.
 */
export async function markActive(db: Db, sessionId: string, at = new Date()): Promise<Date> {
  const s = schema.auth_session;
  const [row] = await db
    .update(s)
    .set({ lastActiveAt: sql`greatest(${s.lastActiveAt}, ${sql.param(at, s.lastActiveAt)})` })
    .where(eq(s.id, sessionId))
    .returning({ lastActiveAt: s.lastActiveAt });
  return row?.lastActiveAt ?? at;
}
