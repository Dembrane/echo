import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { and, eq, isNull, ne, or } from "drizzle-orm";
import { connectionForEmail, ownerKeepsPassword } from "./domains";
import { revokeAccessOfUsers } from "./revoke-agents";

const { app_user, auth_session, auth_user, org_membership } = schema;

/** What the account just gave up: two-step verification, or an organisation's owner role. */
export type BackupLoss = "two_step" | { readonly ownerOf: string };

/**
 * Ends the password sessions of an account that must use Microsoft and is not, or is no
 * longer, an owner's way back in, and for that owner the access of outside agents too, as
 * switching the requirement on does. Call after the change that can take the backup away, in
 * its transaction. Reads the account as it now stands, so it does nothing to an account that
 * Microsoft does not hold.
 */
export async function endLapsedBackup(
  db: Pick<Db, "select" | "delete" | "update">,
  userId: string,
  lost: BackupLoss,
  now = new Date(),
): Promise<void> {
  const [user] = await db
    .select({ email: auth_user.email })
    .from(auth_user)
    .where(eq(auth_user.id, userId))
    .limit(1);
  const connection = user && (await connectionForEmail(db, user.email));
  if (!user || !connection?.enforced) return;
  if (await ownerKeepsPassword(db, connection, user.email)) return;
  await db
    .delete(auth_session)
    .where(
      and(
        eq(auth_session.userId, userId),
        or(isNull(auth_session.ssoTenantId), ne(auth_session.ssoTenantId, connection.tenantId)),
      ),
    );
  // Only an owner's: anyone else's agent access was granted behind Microsoft.
  const wasOwner =
    lost === "two_step"
      ? await owns(db, userId, connection.orgId)
      : lost.ownerOf === connection.orgId;
  if (wasOwner) await revokeAccessOfUsers(db, [userId], now);
}

async function owns(db: Pick<Db, "select">, userId: string, orgId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: org_membership.id })
    .from(org_membership)
    .innerJoin(app_user, eq(app_user.id, org_membership.user_id))
    .where(
      and(
        eq(app_user.directus_user_id, userId),
        eq(org_membership.org_id, orgId),
        eq(org_membership.role, "owner"),
        isNull(org_membership.deleted_at),
      ),
    )
    .limit(1);
  return Boolean(row);
}
