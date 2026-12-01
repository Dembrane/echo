import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";

// Which email domains belong to which organisation's sign-in, and what that refuses.

const { app_user, auth_user, org, org_membership, org_sso_connection, org_sso_domain } = schema;

type Reader = Pick<Db, "select">;

/**
 * A domain as it is stored and compared: lower case and in its ASCII (punycode) form. Null
 * for anything that is not a domain name with at least two labels.
 */
export function normalizeDomain(input: string): string | null {
  const raw = input.trim().toLowerCase().replace(/^@/, "").replace(/\.$/, "");
  if (!raw || /[\s/\\:@?#%[\]]/.test(raw)) return null;
  let host: string;
  try {
    host = new URL(`http://${raw}`).hostname;
  } catch {
    return null;
  }
  const labels = host.split(".");
  if (host.length > 253 || labels.length < 2) return null;
  if (!labels.every((l) => /^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(l))) return null;
  // A last label of digits is an IP address.
  return /^\d+$/.test(labels.at(-1) as string) ? null : host;
}

export function domainOfEmail(email: string): string | null {
  const at = email.lastIndexOf("@");
  return at > 0 ? normalizeDomain(email.slice(at + 1)) : null;
}

export type SsoConnection = typeof org_sso_connection.$inferSelect;

/** The connection of a live organisation. */
export async function connectionOfOrg(db: Reader, orgId: string): Promise<SsoConnection | null> {
  const [row] = await db
    .select({ connection: org_sso_connection })
    .from(org_sso_connection)
    .innerJoin(org, eq(org.id, org_sso_connection.orgId))
    .where(and(eq(org_sso_connection.orgId, orgId), isNull(org.deleted_at)))
    .limit(1);
  return row?.connection ?? null;
}

/** The connection that signs this address in: its domain is verified for a live organisation. */
export async function connectionForEmail(db: Reader, email: string): Promise<SsoConnection | null> {
  const domain = domainOfEmail(email);
  if (!domain) return null;
  const [row] = await db
    .select({ connection: org_sso_connection })
    .from(org_sso_domain)
    .innerJoin(org_sso_connection, eq(org_sso_connection.orgId, org_sso_domain.orgId))
    .innerJoin(org, eq(org.id, org_sso_domain.orgId))
    .where(
      and(
        eq(org_sso_domain.domain, domain),
        isNotNull(org_sso_domain.verifiedAt),
        isNull(org.deleted_at),
      ),
    )
    .limit(1);
  return row?.connection ?? null;
}

export async function verifiedDomainsOf(db: Reader, orgId: string): Promise<string[]> {
  const rows = await db
    .select({ domain: org_sso_domain.domain })
    .from(org_sso_domain)
    .where(and(eq(org_sso_domain.orgId, orgId), isNotNull(org_sso_domain.verifiedAt)));
  return rows.map((r) => r.domain);
}

/** Whether this address must sign in with its organisation's Microsoft account. */
export async function requiresOrgSignIn(db: Reader, email: string): Promise<boolean> {
  return Boolean((await connectionForEmail(db, email))?.enforced);
}

/**
 * Whether an enforced address may still use its password: an owner of the organisation that
 * requires Microsoft sign-in, with two-step verification on, while the organisation lets
 * owners keep it. This is the way back in when the Microsoft setup breaks.
 */
export async function ownerKeepsPassword(
  db: Reader,
  connection: Pick<SsoConnection, "orgId" | "ownersKeepPassword">,
  email: string,
): Promise<boolean> {
  if (!connection.ownersKeepPassword) return false;
  const [owner] = await db
    .select({ id: auth_user.id })
    .from(auth_user)
    .innerJoin(app_user, eq(app_user.directus_user_id, auth_user.id))
    .innerJoin(org_membership, eq(org_membership.user_id, app_user.id))
    .where(
      and(
        sql`lower(${auth_user.email}) = ${email.trim().toLowerCase()}`,
        eq(auth_user.twoFactorEnabled, true),
        eq(org_membership.org_id, connection.orgId),
        eq(org_membership.role, "owner"),
        isNull(org_membership.deleted_at),
      ),
    )
    .limit(1);
  return Boolean(owner);
}
