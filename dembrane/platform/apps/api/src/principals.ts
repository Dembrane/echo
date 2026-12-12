import { boundGrant, grantedStaffPolicies } from "@dembrane/access";
import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { and, eq } from "drizzle-orm";
import type { Signed } from "./deps";

const STAFF_ROLE = "Administrator";

/**
 * Maps a Better Auth user (same id as directus_users) to the app_user id memberships
 * use, and whether they are staff. A user who never onboarded has no app_user row but is
 * still signed in. Staff comes from the Directus Administrator role. A suspended or
 * archived user has no principal, whatever sessions they still hold: suspension set outside
 * the API (Directus, SQL) would otherwise leave those sessions working until they expire.
 *
 * Which named staff policies a staff member holds, and at which level, is read here on every
 * request, from staff_policy_grant: revoking one holds from the next call. No live grant means
 * no policy. The session middleware then holds staff standing to the second factor and to a
 * one-day session.
 */
export function principalLookup(db: Db) {
  return async (userId: string, credential?: Signed["apiKey"]): Promise<Signed | null> => {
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
    const isStaff = row.status === "active" && row.roleName === STAFF_ROLE;
    // Grants hang on the app user, and only a staff member's are ever read. A staff member
    // without an app user (never onboarded) holds none.
    const held =
      isStaff && row.appUserId
        ? grantedStaffPolicies(
            await db
              .select({
                policy: schema.staff_policy_grant.policy,
                access: schema.staff_policy_grant.access,
                revokedAt: schema.staff_policy_grant.revokedAt,
                expiresAt: schema.staff_policy_grant.expiresAt,
              })
              .from(schema.staff_policy_grant)
              .where(
                and(
                  eq(schema.staff_policy_grant.appUserId, row.appUserId),
                  credential ? boundGrant(credential) : undefined,
                ),
              ),
            new Date(),
          )
        : { staffPolicies: [], staffReadOnly: [] };
    return {
      appUserId: row.appUserId,
      directusUserId: userId,
      // Staff standing (the general staff exceptions: workspace limits, uploads without a
      // project) needs a live grant too: being an Administrator alone grants nothing.
      isStaff: isStaff && held.staffPolicies.length + held.staffReadOnly.length > 0,
      authKind: "session",
      ...held,
    };
  };
}
