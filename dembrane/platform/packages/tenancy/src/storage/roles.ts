import { type Policy, roleUnderCustom } from "@dembrane/access";
import { schema, standingRole } from "@dembrane/db";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { type Conn, isUuid } from "../db";

const { org_custom_role, workspace, workspace_membership } = schema;

export type CustomRoleRecord = typeof org_custom_role.$inferSelect;

const liveIn = (orgId: string) =>
  and(eq(org_custom_role.orgId, orgId), isNull(org_custom_role.deletedAt));

export async function liveRoles(db: Conn, orgId: string) {
  return db
    .select()
    .from(org_custom_role)
    .where(liveIn(orgId))
    .orderBy(sql`lower(${org_custom_role.name})`, asc(org_custom_role.id));
}

/**
 * One live role of this organisation, or null for a role of another one. `lock` holds the
 * row until the transaction ends: "share" while assigning it, "update" while changing or
 * deleting it, so neither happens under the other.
 */
export async function liveRole(
  db: Conn,
  orgId: string,
  roleId: string,
  lock?: "share" | "update",
): Promise<CustomRoleRecord | null> {
  if (!isUuid(roleId)) return null;
  const query = db
    .select()
    .from(org_custom_role)
    .where(and(eq(org_custom_role.id, roleId), liveIn(orgId)))
    .limit(1);
  const [row] = await (lock ? query.for(lock) : query);
  return row ?? null;
}

export async function insertRole(db: Conn, row: typeof org_custom_role.$inferInsert) {
  await db.insert(org_custom_role).values(row);
}

export async function updateRole(
  db: Conn,
  id: string,
  patch: Partial<typeof org_custom_role.$inferInsert>,
) {
  await db.update(org_custom_role).set(patch).where(eq(org_custom_role.id, id));
}

/** How many live memberships of live workspaces point at each role. */
export async function roleUsage(db: Conn, roleIds: readonly string[]) {
  if (!roleIds.length) return new Map<string, number>();
  const rows = await db
    .select({ id: workspace_membership.custom_role_id, n: sql<number>`count(*)::int` })
    .from(workspace_membership)
    .innerJoin(workspace, eq(workspace.id, workspace_membership.workspace_id))
    .where(
      and(
        inArray(workspace_membership.custom_role_id, [...roleIds]),
        isNull(workspace_membership.deleted_at),
        isNull(workspace.deleted_at),
        // A support visit never reads a custom role, whatever its row still points at.
        ne(workspace_membership.source, "staff_support"),
      ),
    )
    .groupBy(workspace_membership.custom_role_id);
  return new Map(rows.map((r) => [r.id as string, r.n]));
}

/**
 * Whether any live membership holds the role as an external. Read inside the transaction
 * that locks the role, so no assignment can land between this and the write.
 */
export async function heldByExternal(db: Conn, roleId: string) {
  const [row] = await db
    .select({ id: workspace_membership.id })
    .from(workspace_membership)
    .innerJoin(workspace, eq(workspace.id, workspace_membership.workspace_id))
    .where(
      and(
        eq(workspace_membership.custom_role_id, roleId),
        eq(standingRole, "external"),
        isNull(workspace_membership.deleted_at),
        isNull(workspace.deleted_at),
        ne(workspace_membership.source, "staff_support"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Rewrites the role stored under a custom role after its permissions changed. */
export async function storeRoleUnder(db: Conn, roleId: string, policies: readonly Policy[]) {
  for (const standing of ["member", "external"] as const)
    await db
      .update(workspace_membership)
      .set({ role: roleUnderCustom(standing, policies) })
      .where(
        and(
          eq(workspace_membership.custom_role_id, roleId),
          eq(workspace_membership.custom_role_standing, standing),
          ne(workspace_membership.source, "staff_support"),
        ),
      );
}

/** The custom roles a person holds in any live workspace of the organisation. */
export async function rolesHeldBy(db: Conn, orgId: string, userId: string) {
  return db
    .select({ id: org_custom_role.id, policies: org_custom_role.policies })
    .from(workspace_membership)
    .innerJoin(workspace, eq(workspace.id, workspace_membership.workspace_id))
    .innerJoin(org_custom_role, eq(org_custom_role.id, workspace_membership.custom_role_id))
    .where(
      and(
        eq(workspace_membership.user_id, userId),
        isNull(workspace_membership.deleted_at),
        ne(workspace_membership.source, "staff_support"),
        eq(workspace.org_id, orgId),
        isNull(workspace.deleted_at),
        liveIn(orgId),
      ),
    );
}
