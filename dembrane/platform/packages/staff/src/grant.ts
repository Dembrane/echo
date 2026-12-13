import { DrizzleStaffAudit } from "@dembrane/access";
import { type Db, schema } from "@dembrane/db";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { changeRoleGrants, lockStaffGrants } from "./access-matrix-storage";

const {
  app_user,
  auth_session,
  directus_users,
  directus_roles,
  directus_access,
  directus_policies,
  directus_settings,
  staff_api_key,
  workspace_membership,
} = schema;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export const STAFF_ROLE = "Administrator";
export const STAFF_DOMAIN = "@dembrane.com";

export class GrantError extends Error {}

async function byEmail(tx: Tx, email: string) {
  const rows = await tx
    .select({
      id: directus_users.id,
      status: directus_users.status,
      role: directus_roles.name,
    })
    .from(directus_users)
    .leftJoin(directus_roles, eq(directus_roles.id, directus_users.role))
    .where(sql`lower(${directus_users.email}) = ${email.trim().toLowerCase()}`)
    .limit(2)
    .for("update", { of: directus_users });
  if (rows.length !== 1 || !rows[0]) throw new GrantError(`expected one user for ${email}`);
  return rows[0];
}

function staffAddress(email: string) {
  if (!/^[^@\s]+@dembrane\.com$/i.test(email.trim()))
    throw new GrantError(`staff must have a ${STAFF_DOMAIN} address`);
}

/** Changing a role never grants policies. The first grant requires a separate CLI command. */
export function staffGrants(db: Db) {
  const change = (cmd: "grant" | "revoke" | "bootstrap", email: string, by: string) =>
    db.transaction(async (tx) => {
      await lockStaffGrants(tx);
      if (cmd !== "revoke") staffAddress(email);
      const actor = await byEmail(tx, by);
      if (actor.role !== STAFF_ROLE || actor.status !== "active")
        throw new GrantError(`--by ${by} is not staff`);
      const user = await byEmail(tx, email);
      const now = new Date();
      const who = { directusUserId: actor.id, isStaff: true };
      const unchanged = { changed: false, userId: user.id };
      if (cmd === "revoke" && user.id === actor.id)
        throw new GrantError("staff cannot revoke themselves");
      if (cmd !== "revoke" && user.status !== "active")
        throw new GrantError(`${email} is ${user.status}`);

      const event =
        cmd === "grant"
          ? user.role === STAFF_ROLE
            ? "check"
            : "join"
          : cmd === "revoke"
            ? "leave"
            : "bootstrap";
      const changedGrants = await changeRoleGrants(tx, event, actor.id, user.id, now);
      if (typeof changedGrants === "string") throw new GrantError(changedGrants);
      if (event === "check") return unchanged;
      let removed = 0;
      if (cmd === "grant") {
        const [admin] = await tx
          .select({ id: directus_roles.id })
          .from(directus_roles)
          .where(eq(directus_roles.name, STAFF_ROLE))
          .limit(1);
        if (!admin) throw new GrantError(`no ${STAFF_ROLE} role in this database`);
        await tx
          .update(directus_users)
          .set({ role: admin.id })
          .where(eq(directus_users.id, user.id));
      } else if (cmd === "revoke") {
        const direct = await tx
          .delete(directus_access)
          .where(
            and(
              eq(directus_access.user, user.id),
              inArray(
                directus_access.policy,
                tx
                  .select({ id: directus_policies.id })
                  .from(directus_policies)
                  .where(eq(directus_policies.admin_access, true)),
              ),
            ),
          )
          .returning({ id: directus_access.id });
        removed = direct.length;
        if (user.role !== STAFF_ROLE && !removed && !changedGrants) return unchanged;
        if (user.role === STAFF_ROLE) {
          const [settings] = await tx
            .select({ role: directus_settings.public_registration_role })
            .from(directus_settings)
            .limit(1);
          const [fallback] = settings?.role
            ? await tx
                .select({ name: directus_roles.name })
                .from(directus_roles)
                .where(eq(directus_roles.id, settings.role))
            : [];
          if (fallback?.name === STAFF_ROLE)
            throw new GrantError("unsafe public registration role");
          await tx
            .update(directus_users)
            .set({ role: settings?.role ?? null })
            .where(eq(directus_users.id, user.id));
        }
      }
      // A change of role or initial bootstrap requires a fresh sign-in. Credentials
      // issued under a former role must never revive when someone comes back.
      await tx.delete(auth_session).where(eq(auth_session.userId, user.id));
      await tx
        .update(staff_api_key)
        .set({ revokedAt: now, revokedBy: actor.id })
        .where(and(eq(staff_api_key.principalUserId, user.id), isNull(staff_api_key.revokedAt)));
      await tx
        .delete(workspace_membership)
        .where(
          and(
            inArray(
              workspace_membership.user_id,
              tx
                .select({ id: app_user.id })
                .from(app_user)
                .where(eq(app_user.directus_user_id, user.id)),
            ),
            eq(workspace_membership.source, "staff_support"),
          ),
        );
      await new DrizzleStaffAudit(tx).record(who, {
        permission: "staff:grant",
        action: `staff.${cmd}`,
        targetType: "user",
        targetId: user.id,
        detail: { from_role: user.role, direct_policies: removed, changed_grants: changedGrants },
      });
      return { changed: true, userId: user.id };
    });

  return {
    /** Everyone who passes the staff gate, plus old direct admin-policy grants the gate ignores. */
    async list() {
      const staff = await db
        .select({ id: directus_users.id, email: directus_users.email })
        .from(directus_users)
        .innerJoin(directus_roles, eq(directus_roles.id, directus_users.role))
        .where(eq(directus_roles.name, STAFF_ROLE))
        .orderBy(asc(directus_users.email));
      const direct = await db
        .select({ id: directus_users.id, email: directus_users.email })
        .from(directus_access)
        .innerJoin(directus_policies, eq(directus_policies.id, directus_access.policy))
        .innerJoin(directus_users, eq(directus_users.id, directus_access.user))
        .where(and(eq(directus_policies.admin_access, true), isNotNull(directus_access.user)))
        .orderBy(asc(directus_users.email));
      return { staff, directPolicyOnly: direct.filter((d) => !staff.some((s) => s.id === d.id)) };
    },

    grant: (email: string, by: string) => change("grant", email, by),
    revoke: (email: string, by: string) => change("revoke", email, by),
    bootstrap: (email: string) => change("bootstrap", email, email),
  };
}
