import { ForbiddenError } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { StaffPolicy } from "./staff";

const {
  app_user,
  directus_users,
  directus_roles,
  staff_key_grant: binding,
  staff_policy_grant: grant,
} = schema;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type StaffCredential = { id: string; kind: "staff_api_key" | "legacy" };

/** Call in the transaction that creates the credential. A named scope
 * must be held by its principal at issue. Revoking or replacing a grant
 * retires exactly that scope without changing the original key record. */
export async function bindStaffKeyGrants(
  tx: Tx,
  key: StaffCredential,
  userId: string,
  scopes: readonly StaffPolicy[],
  now: Date,
) {
  const policies = [...new Set(scopes)];
  const rows = await tx
    .select({ id: grant.id })
    .from(grant)
    .innerJoin(app_user, eq(app_user.id, grant.appUserId))
    .innerJoin(directus_users, eq(directus_users.id, app_user.directus_user_id))
    .innerJoin(directus_roles, eq(directus_roles.id, directus_users.role))
    .where(
      and(
        eq(directus_users.id, userId),
        eq(directus_users.status, "active"),
        eq(directus_roles.name, "Administrator"),
        inArray(grant.policy, policies),
        isNull(grant.revokedAt),
        or(isNull(grant.expiresAt), gt(grant.expiresAt, now)),
      ),
    )
    .for("share", { of: grant });
  if (!policies.length || rows.length !== policies.length)
    throw new ForbiddenError("access.staff_only", {
      message: "The key holder must currently hold every requested permission",
    });
  const credential = key.kind === "legacy" ? { sessionId: key.id } : { keyId: key.id };
  await tx.insert(binding).values(rows.map((row) => ({ ...credential, grantId: row.id })));
}

/** Filter the holder's own grant rows by the precise key or CLI session. */
export function boundGrant(key: StaffCredential) {
  const field = key.kind === "legacy" ? binding.sessionId : binding.keyId;
  return sql`exists (select 1 from ${binding} where ${binding.grantId}=${grant.id} and ${field}=${key.id}::uuid)`;
}
