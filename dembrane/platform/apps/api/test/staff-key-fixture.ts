import { staffKeyClaims } from "@dembrane/accounts";
import { newId } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { sql } from "drizzle-orm";

/** Session doubles still use real, stable key-to-grant rows in PostgreSQL.
 * Some tests intentionally present expired, nonexistent or forbidden scopes. */
export function sessionIds(db: Db) {
  const keys = new Map<string, string>();
  return async (user: string, agent: string | null) => {
    const claims = staffKeyClaims(agent, new Date());
    if (!claims) return `s-${user}`;
    const name = `${user}:${agent}`;
    const existing = keys.get(name);
    if (existing) return existing;
    const id = newId();
    await db.insert(schema.auth_session).values({
      id,
      userId: user,
      token: newId(),
      userAgent: agent,
      expiresAt: claims.until,
    });
    for (const policy of claims.scope) {
      await db.execute(sql`INSERT INTO staff_key_grant(session_id,grant_id)
        SELECT ${id},g.id FROM staff_policy_grant g JOIN app_user u ON u.id=g.app_user_id
        WHERE u.directus_user_id=${user} AND g.revoked_at IS NULL AND g.policy=${policy}
          AND (g.expires_at IS NULL OR g.expires_at>now())`);
    }
    keys.set(name, id);
    return id;
  };
}
