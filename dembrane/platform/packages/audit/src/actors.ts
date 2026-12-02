import type { Db } from "@dembrane/db";
import { type Column, type SQL, sql } from "drizzle-orm";

/** A person as an entry names them: the address they had at the time. */
export interface Identity {
  readonly accountId: string;
  readonly appUserId: string | null;
  readonly email: string;
  readonly isStaff: boolean;
}

const TTL_MS = 30_000;
const CACHE_MAX = 5_000;

/** `keep` says whether a loaded value may be reused; one that may change soon is not. */
function remember<T>(now: () => number, keep: (value: T) => boolean = () => true) {
  const cache = new Map<string, { value: T; until: number }>();
  return async (key: string, load: () => Promise<T>): Promise<T> => {
    const hit = cache.get(key);
    if (hit && hit.until > now()) return hit.value;
    const value = await load();
    if (!keep(value)) return value;
    if (cache.size >= CACHE_MAX) cache.clear();
    cache.set(key, { value, until: now() + TTL_MS });
    return value;
  };
}

/**
 * A person's name as it reads now: the trail stores none. From their app user, or from the
 * sign-in account for someone who has no app user yet.
 */
export const currentName = (appUserId: SQL | Column, accountId: SQL | Column) => sql<
  string | null
>`coalesce(
  (select nullif(trim(display_name), '') from app_user where id = ${appUserId}),
  (select nullif(trim(name), '') from auth_user where id = ${accountId}))`;

/** Who a request came from, including the sign-in requests that have no session yet. */
export function actorLookup(db: Db, now: () => number = Date.now) {
  // Someone not yet onboarded gets an app user any moment, so they are looked up each time.
  const identities = remember<Identity | null>(now, (who) => Boolean(who?.appUserId));

  const identity = async (where: ReturnType<typeof sql>): Promise<Identity | null> => {
    const [row] = (await db.execute(sql`
      select u.id::text as account_id, u.email, a.id::text as app_user_id, r.name as role
      from auth_user u
      left join app_user a on a.directus_user_id = u.id
      left join directus_users d on d.id = u.id
      left join directus_roles r on r.id = d.role
      where ${where} limit 1`)) as unknown as {
      account_id: string;
      email: string;
      app_user_id: string | null;
      role: string | null;
    }[];
    return row
      ? {
          accountId: row.account_id,
          appUserId: row.app_user_id,
          email: row.email,
          isStaff: row.role === "Administrator",
        }
      : null;
  };

  const one = async (query: ReturnType<typeof sql>): Promise<string | null> => {
    const [row] = (await db.execute(query)) as unknown as { v: string }[];
    return row?.v ?? null;
  };

  return {
    byAccount: (accountId: string) =>
      identities(accountId, () => identity(sql`u.id = ${accountId}::uuid`)),

    /** Only an address that has an account names anyone; other typed text is never stored. */
    byEmail: (email: string) =>
      identity(sql`u.email = ${email.trim().toLowerCase().slice(0, 320)}`),

    sessionOwner: (token: string) =>
      one(sql`select user_id::text as v from auth_session where token = ${token} limit 1`),

    /** The account a pending second step or password reset belongs to. */
    verificationOwner: async (identifier: string) => {
      const value = await one(
        sql`select value as v from auth_verification where identifier = ${identifier} limit 1`,
      );
      return value && /^[0-9a-f-]{36}$/i.test(value) ? value : null;
    },

    /**
     * The organisations whose trail records what a person does outside any one object
     * (signing in, changing their password): those they are a member of, and those whose
     * workspaces they can open. dembrane staff reach customer workspaces for support and
     * demos, so only their own organisation hears about their account.
     */
    organisationsOf: async (appUserId: string, isStaff: boolean) => {
      const viaWorkspace = isStaff
        ? sql``
        : sql`
            union
            select w.org_id::text from workspace_membership m
            join workspace w on w.id = m.workspace_id and w.deleted_at is null
            where m.user_id = ${appUserId}::uuid and m.deleted_at is null
              and m.source <> 'staff_support'
              and (m.expires_at is null or m.expires_at > now())`;
      const rows = (await db.execute(sql`
          select org_id::text as org_id from org_membership
          where user_id = ${appUserId}::uuid and deleted_at is null
          ${viaWorkspace}`)) as unknown as { org_id: string }[];
      return rows.map((r) => r.org_id);
    },
  };
}

export type ActorLookup = ReturnType<typeof actorLookup>;
