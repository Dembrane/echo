import { schema } from "@dembrane/db";
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { Conn } from "../db";

const { workspace_invite, org_invite, app_user, auth_user, notification, workspace } = schema;

/** Not accepted, not revoked, not expired. */
const livePendingWs = (nowIso: string) =>
  and(
    isNull(workspace_invite.accepted_at),
    isNull(workspace_invite.deleted_at),
    gt(workspace_invite.expires_at, nowIso),
  );

export async function pendingWorkspaceInvites(
  db: Conn,
  workspaceIds: readonly string[],
  nowIso: string,
  opts: { projectId?: string; limit?: number } = {},
) {
  if (!workspaceIds.length) return [];
  const q = db
    .select()
    .from(workspace_invite)
    .where(
      and(
        inArray(workspace_invite.workspace_id, [...workspaceIds]),
        livePendingWs(nowIso),
        opts.projectId ? eq(workspace_invite.project_id, opts.projectId) : undefined,
      ),
    )
    .orderBy(desc(workspace_invite.created_at));
  return opts.limit ? q.limit(opts.limit) : q;
}

/** [members, externals, observers] still pending. Observers are free and sit outside the seat pool. */
export async function countPendingInvites(db: Conn, workspaceId: string, nowIso: string) {
  const rows = await db
    .select({ role: workspace_invite.role })
    .from(workspace_invite)
    .where(and(eq(workspace_invite.workspace_id, workspaceId), livePendingWs(nowIso)));
  let m = 0;
  let e = 0;
  let o = 0;
  for (const r of rows) {
    if (r.role === "observer") o++;
    else if (r.role === "external") e++;
    else m++;
  }
  return [m, e, o] as const;
}

export async function insertWorkspaceInvite(db: Conn, row: typeof workspace_invite.$inferInsert) {
  await db.insert(workspace_invite).values(row);
}

export async function pendingOrgInvites(db: Conn, orgId: string, nowIso: string, email?: string) {
  return db
    .select()
    .from(org_invite)
    .where(
      and(
        eq(org_invite.org_id, orgId),
        isNull(org_invite.accepted_at),
        isNull(org_invite.deleted_at),
        gt(org_invite.expires_at, nowIso),
        email ? eq(org_invite.email, email) : undefined,
      ),
    )
    .orderBy(email ? asc(org_invite.id) : desc(org_invite.created_at));
}

export async function insertOrgInvite(db: Conn, row: typeof org_invite.$inferInsert) {
  await db.insert(org_invite).values(row);
}

/**
 * Withdraws a pending org invitation (soft delete); one taken up or withdrawn stays as it is.
 * True when this withdrew it. The same query as store.withdrawOrgInvite in
 * packages/accounts/src/storage.ts: change both together.
 */
export async function withdrawOrgInvite(db: Conn, id: string, nowIso: string) {
  const rows = await db
    .update(org_invite)
    .set({ deleted_at: nowIso })
    .where(
      and(eq(org_invite.id, id), isNull(org_invite.accepted_at), isNull(org_invite.deleted_at)),
    )
    .returning({ id: org_invite.id });
  return rows.length > 0;
}

/**
 * Removal ends every invite that would let the person back into the same place: their
 * unaccepted ones, expired included since a resend revives those, and the unread notices.
 * An organisation covers its workspaces. Matched on the sign-in email, as acceptance is.
 */
export async function revokeOpenInvites(
  db: Conn,
  appUserId: string,
  scope: { workspaceId: string } | { orgId: string },
  nowIso: string,
) {
  const emails = db
    .select({ email: sql<string>`lower(${auth_user.email})` })
    .from(app_user)
    .innerJoin(auth_user, eq(auth_user.id, app_user.directus_user_id))
    .where(eq(app_user.id, appUserId));
  const workspaces =
    "orgId" in scope
      ? db.select({ id: workspace.id }).from(workspace).where(eq(workspace.org_id, scope.orgId))
      : [scope.workspaceId];
  await db
    .update(workspace_invite)
    .set({ deleted_at: nowIso })
    .where(
      and(
        inArray(workspace_invite.workspace_id, workspaces),
        inArray(sql`lower(${workspace_invite.email})`, emails),
        isNull(workspace_invite.accepted_at),
        isNull(workspace_invite.deleted_at),
      ),
    );
  if ("orgId" in scope)
    await db
      .update(org_invite)
      .set({ deleted_at: nowIso })
      .where(
        and(
          eq(org_invite.org_id, scope.orgId),
          inArray(sql`lower(${org_invite.email})`, emails),
          isNull(org_invite.accepted_at),
          isNull(org_invite.deleted_at),
        ),
      );
  await db
    .update(notification)
    .set({ read_at: nowIso, updated_at: nowIso })
    .where(
      and(
        eq(notification.audience_user_id, appUserId),
        eq(notification.event_code, "INVITE_RECEIVED"),
        isNull(notification.read_at),
        or(
          inArray(notification.ref_workspace_id, workspaces),
          "orgId" in scope ? eq(notification.ref_org_id, scope.orgId) : undefined,
        ),
      ),
    );
}
