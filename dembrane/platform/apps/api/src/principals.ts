import { grantedStaffPolicies } from "@dembrane/access";
import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { eq } from "drizzle-orm";
import type { Signed } from "./deps";

const STAFF_ROLE = "Administrator";

/**
 * Maps a Better Auth user (same id as directus_users) to the app_user id memberships
 * use, and whether they are staff. A user who never onboarded has no app_user row but is
 * still signed in. Staff comes from the Directus Administrator role. A suspended or
 * archived user has no principal, whatever sessions they still hold: suspension set outside
 * the API (Directus, SQL) would otherwise leave those sessions working until they expire.
 *
 * Which named staff policies a staff member holds is read here on every request, from
 * staff_policy_grant: revoking one holds from the next call. A staff member with no row
 * there at all holds every policy (grantedStaffPolicies), as before the table existed.
 */
export function principalLookup(db: Db) {
  return async (userId: string): Promise<Signed | null> => {
    const [row] = await db
      .select({
        appUserId: schema.app_user.id,
        roleName: schema.directus_roles.name,
        status: schema.directus_users.status,
      })
      .from(schema.directus_users)
      .leftJoin(schema.app_user, eq(schema.app_user.directus_user_id, schema.directus_users.id))
      .leftJoin(schema.directus_roles, eq(schema.directus_roles.id, schema.directus_users.role))
      .where(eq(schema.directus_users.id, userId))
      .limit(1);
    if (!row || row.status === "suspended" || row.status === "archived") return null;
    const isStaff = row.roleName === STAFF_ROLE;
    // Grants hang on the app user, and only a staff member's are ever read.
    const staffPolicies =
      isStaff && row.appUserId
        ? grantedStaffPolicies(
            await db
              .select({
                policy: schema.staff_policy_grant.policy,
                revokedAt: schema.staff_policy_grant.revokedAt,
                expiresAt: schema.staff_policy_grant.expiresAt,
              })
              .from(schema.staff_policy_grant)
              .where(eq(schema.staff_policy_grant.appUserId, row.appUserId)),
            new Date(),
          )
        : undefined;
    return {
      appUserId: row.appUserId,
      directusUserId: userId,
      isStaff,
      authKind: "session",
      // An empty list is kept: every grant revoked means no policy, not all of them.
      ...(staffPolicies && { staffPolicies }),
    };
  };
}
