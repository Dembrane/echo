import { schema } from "@dembrane/db";
import { and, asc, eq, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import type { Conn } from "../db";

const {
  app_user,
  auth_user,
  directus_users,
  notification,
  org,
  org_membership,
  org_sso_connection,
  org_sso_domain,
  workspace,
  workspace_membership,
} = schema;

export type ConnectionRow = typeof org_sso_connection.$inferSelect;
export type DomainRow = typeof org_sso_domain.$inferSelect;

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

export async function deleteConnection(db: Conn, orgId: string) {
  await db.delete(org_sso_connection).where(eq(org_sso_connection.orgId, orgId));
}

export async function domainsOf(db: Conn, orgId: string): Promise<DomainRow[]> {
  return db
    .select()
    .from(org_sso_domain)
    .where(eq(org_sso_domain.orgId, orgId))
    .orderBy(asc(org_sso_domain.createdAt), asc(org_sso_domain.domain));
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
        inArray(sql`lower(split_part(${auth_user.email}, '@', 2))`, [...domains]),
        sql`coalesce(${directus_users.status}, 'active') not in ('suspended', 'archived')`,
      ),
    );
  return row ?? { accounts: 0, outside: 0 };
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
