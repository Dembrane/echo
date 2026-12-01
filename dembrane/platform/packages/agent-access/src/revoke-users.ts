import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { and, inArray, isNull } from "drizzle-orm";

const { agent_grant, agent_token } = schema;

/**
 * Ends outside agents' access to these accounts: every grant, with its access and refresh
 * tokens. Takes the caller's transaction, so the access ends with the change that asks for it.
 */
export async function revokeAccessOfUsers(
  db: Pick<Db, "select" | "update">,
  directusUserIds: readonly string[],
  now: Date,
): Promise<void> {
  if (!directusUserIds.length) return;
  const at = now.toISOString();
  const users = inArray(agent_grant.directus_user_id, [...directusUserIds]);
  // Every grant of theirs, revoked already or not: no token of theirs stays live.
  const grants = db.select({ id: agent_grant.id }).from(agent_grant).where(users);
  await db
    .update(agent_token)
    .set({ revoked_at: at })
    .where(and(inArray(agent_token.grant_id, grants), isNull(agent_token.revoked_at)));
  await db
    .update(agent_grant)
    .set({ revoked_at: at })
    .where(and(users, isNull(agent_grant.revoked_at)));
}
