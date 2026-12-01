import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { and, eq, isNull, ne, or } from "drizzle-orm";
import { connectionForEmail, ownerKeepsPassword } from "./domains";

const { auth_session, auth_user } = schema;

/**
 * Ends the password sessions of an account that must use Microsoft and is not, or is no
 * longer, an owner's way back in. Call after a change that can take that away (two-step
 * switched off, the owner role given up or removed), in the change's transaction. Reads the
 * account as it now stands, so it does nothing to anyone else.
 */
export async function endLapsedBackupSessions(
  db: Pick<Db, "select" | "delete">,
  userId: string,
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
}
