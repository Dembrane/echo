import { domainToUnicode } from "node:url";
import { schema } from "@dembrane/db";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { Conn } from "../db";

const {
  app_user,
  auth_session,
  auth_user,
  directus_users,
  notification,
  org,
  org_membership,
  org_sso_connection,
  org_sso_domain,
  org_sso_setup,
  org_sso_setup_link,
  workspace,
  workspace_membership,
} = schema;

export type ConnectionRow = typeof org_sso_connection.$inferSelect;
export type DomainRow = typeof org_sso_domain.$inferSelect;
export type SetupRow = typeof org_sso_setup.$inferSelect;
export type SetupLinkRow = typeof org_sso_setup_link.$inferSelect;

/**
 * One change to an organisation's sign-in at a time, until the transaction ends. The rows
 * below cannot be held before they exist, and a set-up must never appear beside a connection
 * that is required: stopping one removes both without asking. Taken before any row.
 */
export async function lockSignIn(db: Conn, orgId: string) {
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`sso:${orgId}`}, 0))`);
}

export async function connectionRow(db: Conn, orgId: string): Promise<ConnectionRow | null> {
  const [row] = await db
    .select()
    .from(org_sso_connection)
    .where(eq(org_sso_connection.orgId, orgId))
    .limit(1);
  return row ?? null;
}

/** The same row, held until the transaction ends, so two admins' changes happen in turn. */
export async function lockConnection(db: Conn, orgId: string): Promise<ConnectionRow | null> {
  const [row] = await db
    .select()
    .from(org_sso_connection)
    .where(eq(org_sso_connection.orgId, orgId))
    .for("update");
  return row ?? null;
}

export async function insertConnection(db: Conn, row: typeof org_sso_connection.$inferInsert) {
  await db.insert(org_sso_connection).values(row);
}

export async function updateConnection(
  db: Conn,
  orgId: string,
  patch: Partial<typeof org_sso_connection.$inferInsert>,
) {
  await db.update(org_sso_connection).set(patch).where(eq(org_sso_connection.orgId, orgId));
}

/** Takes back an admin's word about the organisation's provider: it was about this one. */
export async function forgetProviderConfirmation(db: Conn, orgId: string) {
  const { org_two_step_provider } = schema;
  await db
    .delete(org_two_step_provider)
    .where(
      and(eq(org_two_step_provider.org_id, orgId), eq(org_two_step_provider.provider, "microsoft")),
    );
}

export async function deleteConnection(db: Conn, orgId: string) {
  await db.delete(org_sso_connection).where(eq(org_sso_connection.orgId, orgId));
  await forgetProviderConfirmation(db, orgId);
}

export async function domainsOf(db: Conn, orgId: string): Promise<DomainRow[]> {
  return db
    .select()
    .from(org_sso_domain)
    .where(eq(org_sso_domain.orgId, orgId))
    .orderBy(asc(org_sso_domain.createdAt), asc(org_sso_domain.domain));
}

/** The same rows, held until the transaction ends, so none is verified while it is judged. */
export async function lockDomains(db: Conn, orgId: string): Promise<DomainRow[]> {
  return db.select().from(org_sso_domain).where(eq(org_sso_domain.orgId, orgId)).for("update");
}

export async function insertDomain(db: Conn, row: typeof org_sso_domain.$inferInsert) {
  await db.insert(org_sso_domain).values(row).onConflictDoNothing();
}

export async function updateDomain(
  db: Conn,
  id: string,
  patch: Partial<typeof org_sso_domain.$inferInsert>,
) {
  await db.update(org_sso_domain).set(patch).where(eq(org_sso_domain.id, id));
}

/**
 * Marks the domain verified, only as the row stood when its DNS record was looked up: a
 * check that ends after the token changed verifies nothing. False when nothing was written.
 */
export async function markDomainVerified(
  db: Conn,
  row: Pick<DomainRow, "id" | "token">,
  now: Date,
): Promise<boolean> {
  const written = await db
    .update(org_sso_domain)
    .set({ verifiedAt: now, lastCheckedAt: now })
    .where(
      and(
        eq(org_sso_domain.id, row.id),
        eq(org_sso_domain.token, row.token),
        isNull(org_sso_domain.verifiedAt),
      ),
    )
    .returning({ id: org_sso_domain.id });
  return written.length > 0;
}

export async function deleteDomain(db: Conn, id: string) {
  await db.delete(org_sso_domain).where(eq(org_sso_domain.id, id));
}

/** Whether another live organisation has verified the domain. */
export async function domainClaimed(db: Conn, domain: string, orgId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: org_sso_domain.id })
    .from(org_sso_domain)
    .innerJoin(org, eq(org.id, org_sso_domain.orgId))
    .where(
      and(
        eq(org_sso_domain.domain, domain),
        isNotNull(org_sso_domain.verifiedAt),
        ne(org_sso_domain.orgId, orgId),
        isNull(org.deleted_at),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** A deleted organisation holds no domain: its verification gives way to a new one. */
export async function releaseDeletedOrgDomains(db: Conn, domain: string) {
  const dead = db.select({ id: org.id }).from(org).where(isNotNull(org.deleted_at));
  await db
    .update(org_sso_domain)
    .set({ verifiedAt: null })
    .where(and(eq(org_sso_domain.domain, domain), inArray(org_sso_domain.orgId, dead)));
}

/** Whether an account's address is on one of these domains, however the domain is written. */
const onDomains = (domains: readonly string[]) =>
  inArray(sql`lower(split_part(${auth_user.email}, '@', 2))`, [
    ...new Set(domains.flatMap((d) => [d, domainToUnicode(d)])),
  ]);

/**
 * The accounts that must use Microsoft from now: every address on these domains, except the
 * owners whose password is the organisation's way back in (the rule of ownerKeepsPassword).
 */
export async function accountsHeldToMicrosoft(
  db: Conn,
  orgId: string,
  domains: readonly string[],
  ownersKeepPassword: boolean,
): Promise<string[]> {
  if (!domains.length) return [];
  const owners = db
    .select({ id: app_user.directus_user_id })
    .from(org_membership)
    .innerJoin(app_user, eq(app_user.id, org_membership.user_id))
    .where(
      and(
        eq(org_membership.org_id, orgId),
        eq(org_membership.role, "owner"),
        isNull(org_membership.deleted_at),
      ),
    );
  const rows = await db
    .select({ id: auth_user.id })
    .from(auth_user)
    .where(
      and(
        onDomains(domains),
        ownersKeepPassword
          ? sql`not (${auth_user.twoFactorEnabled} is true and ${auth_user.id} in ${owners})`
          : undefined,
      ),
    );
  return rows.map((r) => r.id);
}

/** Signs these accounts out everywhere they did not come in through this tenant. */
export async function endSessionsNotThrough(
  db: Conn,
  userIds: readonly string[],
  tenantId: string,
) {
  if (!userIds.length) return;
  await db
    .delete(auth_session)
    .where(
      and(
        inArray(auth_session.userId, [...userIds]),
        or(isNull(auth_session.ssoTenantId), ne(auth_session.ssoTenantId, tenantId)),
      ),
    );
}

/**
 * The accounts that can sign in today with an address on these domains, and how many of
 * them have no membership in the organisation or any of its workspaces.
 */
export async function accountsOnDomains(db: Conn, orgId: string, domains: readonly string[]) {
  if (!domains.length) return { accounts: 0, outside: 0 };
  const inOrg = db
    .select({ id: app_user.directus_user_id })
    .from(org_membership)
    .innerJoin(app_user, eq(app_user.id, org_membership.user_id))
    .where(and(eq(org_membership.org_id, orgId), isNull(org_membership.deleted_at)));
  const inWorkspace = db
    .select({ id: app_user.directus_user_id })
    .from(workspace_membership)
    .innerJoin(workspace, eq(workspace.id, workspace_membership.workspace_id))
    .innerJoin(app_user, eq(app_user.id, workspace_membership.user_id))
    .where(
      and(
        eq(workspace.org_id, orgId),
        isNull(workspace.deleted_at),
        isNull(workspace_membership.deleted_at),
      ),
    );
  const [row] = await db
    .select({
      accounts: sql<number>`count(*)::int`,
      outside: sql<number>`count(*) filter (where ${auth_user.id} not in ${inOrg} and ${auth_user.id} not in ${inWorkspace})::int`,
    })
    .from(auth_user)
    .leftJoin(directus_users, eq(directus_users.id, auth_user.id))
    .where(
      and(
        onDomains(domains),
        sql`coalesce(${directus_users.status}, 'active') not in ('suspended', 'archived')`,
      ),
    );
  return row ?? { accounts: 0, outside: 0 };
}

/** The owners whose password still works while Microsoft is required (ownerKeepsPassword). */
export async function ownersWithBackup(
  db: Conn,
  orgId: string,
  domains: readonly string[],
): Promise<number> {
  if (!domains.length) return 0;
  const owners = db
    .select({ id: app_user.directus_user_id })
    .from(org_membership)
    .innerJoin(app_user, eq(app_user.id, org_membership.user_id))
    .where(
      and(
        eq(org_membership.org_id, orgId),
        eq(org_membership.role, "owner"),
        isNull(org_membership.deleted_at),
      ),
    );
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(auth_user)
    .where(
      and(onDomains(domains), eq(auth_user.twoFactorEnabled, true), inArray(auth_user.id, owners)),
    );
  return row?.n ?? 0;
}

/** Connections of live organisations whose secret runs out on or before the day. */
export async function secretsExpiringBy(db: Conn, day: string): Promise<ConnectionRow[]> {
  const rows = await db
    .select({ connection: org_sso_connection })
    .from(org_sso_connection)
    .innerJoin(org, eq(org.id, org_sso_connection.orgId))
    .where(and(lte(org_sso_connection.secretExpiresOn, day), isNull(org.deleted_at)))
    .orderBy(asc(org_sso_connection.orgId));
  return rows.map((r) => r.connection);
}

/** Whether the organisation's admins already heard this about this secret. */
export async function secretNoticeSent(
  db: Conn,
  orgId: string,
  event: string,
  secret: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: notification.id })
    .from(notification)
    .where(
      and(
        eq(notification.ref_org_id, orgId),
        eq(notification.event_code, event),
        sql`${notification.params}->>'secret' = ${secret}`,
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function twoStepOn(db: Conn, directusUserId: string): Promise<boolean> {
  const [row] = await db
    .select({ on: auth_user.twoFactorEnabled })
    .from(auth_user)
    .where(eq(auth_user.id, directusUserId))
    .limit(1);
  return Boolean(row?.on);
}

export async function setupRow(db: Conn, orgId: string): Promise<SetupRow | null> {
  const [row] = await db
    .select()
    .from(org_sso_setup)
    .where(eq(org_sso_setup.orgId, orgId))
    .limit(1);
  return row ?? null;
}

/**
 * The set-up, held until the transaction ends. Changes that touch both lock in one order:
 * setup link, set-up, connection.
 */
export async function lockSetup(db: Conn, orgId: string): Promise<SetupRow | null> {
  const [row] = await db
    .select()
    .from(org_sso_setup)
    .where(eq(org_sso_setup.orgId, orgId))
    .for("update");
  return row ?? null;
}

export async function insertSetup(db: Conn, row: typeof org_sso_setup.$inferInsert) {
  await db.insert(org_sso_setup).values(row).onConflictDoNothing();
}

export async function updateSetupTenant(db: Conn, orgId: string, tenantId: string) {
  await db.update(org_sso_setup).set({ tenantId }).where(eq(org_sso_setup.orgId, orgId));
}

export async function deleteSetup(db: Conn, orgId: string) {
  await db.delete(org_sso_setup).where(eq(org_sso_setup.orgId, orgId));
}

export async function latestSetupLink(db: Conn, orgId: string): Promise<SetupLinkRow | null> {
  const [row] = await db
    .select()
    .from(org_sso_setup_link)
    .where(eq(org_sso_setup_link.orgId, orgId))
    // Ids are time ordered, which settles two links made in the same instant.
    .orderBy(desc(org_sso_setup_link.createdAt), desc(org_sso_setup_link.id))
    .limit(1);
  return row ?? null;
}

export async function setupLinkByHash(db: Conn, tokenHash: string): Promise<SetupLinkRow | null> {
  const [row] = await db
    .select()
    .from(org_sso_setup_link)
    .where(eq(org_sso_setup_link.tokenHash, tokenHash))
    .limit(1);
  return row ?? null;
}

export async function insertSetupLink(db: Conn, row: typeof org_sso_setup_link.$inferInsert) {
  await db.insert(org_sso_setup_link).values(row);
}

const openLink = (now: Date) =>
  and(
    isNull(org_sso_setup_link.usedAt),
    isNull(org_sso_setup_link.revokedAt),
    gt(org_sso_setup_link.expiresAt, now),
  );

/** When the details saved since `since` came in through a setup link. */
export async function setupLinkUsedSince(
  db: Conn,
  orgId: string,
  since: Date,
): Promise<Date | null> {
  const [row] = await db
    .select({ at: org_sso_setup_link.usedAt })
    .from(org_sso_setup_link)
    .where(and(eq(org_sso_setup_link.orgId, orgId), gte(org_sso_setup_link.usedAt, since)))
    .orderBy(desc(org_sso_setup_link.usedAt))
    .limit(1);
  return row?.at ?? null;
}

/** Marks the link used, once: false when it was used, revoked or ran out meanwhile. */
export async function claimSetupLink(db: Conn, id: string, now: Date): Promise<boolean> {
  const claimed = await db
    .update(org_sso_setup_link)
    .set({ usedAt: now })
    .where(and(eq(org_sso_setup_link.id, id), openLink(now)))
    .returning({ id: org_sso_setup_link.id });
  return claimed.length > 0;
}

/** Ends every link that could still be used; true when there was one. */
export async function revokeSetupLinks(db: Conn, orgId: string, now: Date): Promise<boolean> {
  const revoked = await db
    .update(org_sso_setup_link)
    .set({ revokedAt: now })
    .where(and(eq(org_sso_setup_link.orgId, orgId), openLink(now)))
    .returning({ id: org_sso_setup_link.id });
  return revoked.length > 0;
}

/** Domains of live organisations whose record the worker still looks for. */
export async function domainsBeingChecked(db: Conn, limit: number): Promise<DomainRow[]> {
  const rows = await db
    .select({ domain: org_sso_domain })
    .from(org_sso_domain)
    .innerJoin(org, eq(org.id, org_sso_domain.orgId))
    .where(
      and(
        isNull(org_sso_domain.verifiedAt),
        isNotNull(org_sso_domain.checkUntil),
        isNull(org_sso_domain.checkStoppedAt),
        isNull(org.deleted_at),
      ),
    )
    // Never looked for first, then the longest ago.
    .orderBy(sql`${org_sso_domain.lastCheckedAt} asc nulls first`, asc(org_sso_domain.createdAt))
    .limit(limit);
  return rows.map((r) => r.domain);
}

/** Ends the automatic checks of a window that ran out; false when it was restarted meanwhile. */
export async function stopChecking(
  db: Conn,
  row: Pick<DomainRow, "id" | "checkUntil">,
  now: Date,
): Promise<boolean> {
  const stopped = await db
    .update(org_sso_domain)
    .set({ checkStoppedAt: now })
    .where(
      and(
        eq(org_sso_domain.id, row.id),
        eq(org_sso_domain.checkUntil, row.checkUntil as Date),
        isNull(org_sso_domain.checkStoppedAt),
        isNull(org_sso_domain.verifiedAt),
      ),
    )
    .returning({ id: org_sso_domain.id });
  return stopped.length > 0;
}
