import { membershipColumns, schema } from "@dembrane/db";
import { and, asc, eq, gt, inArray, isNotNull, isNull, max, notLike, or } from "drizzle-orm";
import type { Conn } from "../db";

const {
  app_user,
  auth_session,
  auth_user,
  directus_roles,
  directus_users,
  org_invite,
  org_membership,
  project,
  project_membership,
  workspace_invite,
  workspace_membership,
} = schema;

// Staff API keys are sessions too (accounts/staff-key.ts) and are nobody signing in.
const STAFF_KEY_AGENT = "staff-api-key:%";

export async function orgMembershipRows(db: Conn, orgId: string) {
  return db
    .select()
    .from(org_membership)
    .where(and(eq(org_membership.org_id, orgId), isNull(org_membership.deleted_at)))
    .orderBy(asc(org_membership.id));
}

/** The memberships that grant access at `nowIso`, staff support visits included. */
export async function activeMemberships(db: Conn, workspaceIds: readonly string[], nowIso: string) {
  if (!workspaceIds.length) return [];
  return db
    .select(membershipColumns)
    .from(workspace_membership)
    .where(
      and(
        inArray(workspace_membership.workspace_id, [...workspaceIds]),
        isNull(workspace_membership.deleted_at),
        or(isNull(workspace_membership.expires_at), gt(workspace_membership.expires_at, nowIso)),
      ),
    )
    .orderBy(asc(workspace_membership.id));
}

/** The live private projects: the only ones a workspace row does not already answer for. */
export async function privateProjectRows(db: Conn, workspaceIds: readonly string[]) {
  if (!workspaceIds.length) return [];
  return db
    .select({ id: project.id, name: project.name, workspace_id: project.workspace_id })
    .from(project)
    .where(
      and(
        inArray(project.workspace_id, [...workspaceIds]),
        eq(project.visibility, "private"),
        isNull(project.deleted_at),
      ),
    )
    .orderBy(asc(project.name), asc(project.id));
}

export async function shareRows(db: Conn, projectIds: readonly string[]) {
  if (!projectIds.length) return [];
  return db
    .select()
    .from(project_membership)
    .where(inArray(project_membership.project_id, [...projectIds]))
    .orderBy(asc(project_membership.id));
}

export async function acceptedWorkspaceInvites(db: Conn, workspaceIds: readonly string[]) {
  if (!workspaceIds.length) return [];
  return db
    .select()
    .from(workspace_invite)
    .where(
      and(
        inArray(workspace_invite.workspace_id, [...workspaceIds]),
        isNotNull(workspace_invite.accepted_at),
      ),
    )
    .orderBy(asc(workspace_invite.accepted_at), asc(workspace_invite.id));
}

export async function acceptedOrgInvites(db: Conn, orgId: string) {
  return db
    .select()
    .from(org_invite)
    .where(and(eq(org_invite.org_id, orgId), isNotNull(org_invite.accepted_at)))
    .orderBy(asc(org_invite.accepted_at), asc(org_invite.id));
}

export interface Person {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly lastSignInAt: Date | null;
  /** Null when the account has no sign-in record at all. */
  readonly twoStep: boolean | null;
  /** dembrane staff: the Directus Administrator role. */
  readonly staff: boolean;
}

/** Who each app user is, when they last signed in and whether two-step sign-in is on. */
export async function people(db: Conn, appUserIds: readonly string[]) {
  const out = new Map<string, Person>();
  if (!appUserIds.length) return out;
  const rows = await db
    .select({
      id: app_user.id,
      name: app_user.display_name,
      email: app_user.email,
      directusId: app_user.directus_user_id,
      signedIn: auth_user.lastSignInAt,
      twoStep: auth_user.twoFactorEnabled,
      authId: auth_user.id,
      oldAccess: directus_users.last_access,
      platformRole: directus_roles.name,
    })
    .from(app_user)
    .leftJoin(auth_user, eq(auth_user.id, app_user.directus_user_id))
    .leftJoin(directus_users, eq(directus_users.id, app_user.directus_user_id))
    .leftJoin(directus_roles, eq(directus_roles.id, directus_users.role))
    .where(inArray(app_user.id, [...appUserIds]));
  const authIds = rows.flatMap((r) => (r.authId ? [r.authId] : []));
  const sessions = authIds.length
    ? await db
        .select({ userId: auth_session.userId, at: max(auth_session.createdAt) })
        .from(auth_session)
        .where(
          and(
            inArray(auth_session.userId, authIds),
            eq(auth_session.held, false),
            or(isNull(auth_session.userAgent), notLike(auth_session.userAgent, STAFF_KEY_AGENT)),
          ),
        )
        .groupBy(auth_session.userId)
    : [];
  const sessionAt = new Map(sessions.map((s) => [s.userId, s.at]));
  for (const r of rows) {
    const seen = [
      r.signedIn,
      r.authId ? sessionAt.get(r.authId) : null,
      r.oldAccess ? new Date(r.oldAccess) : null,
    ].filter((d): d is Date => d instanceof Date && !Number.isNaN(d.getTime()));
    out.set(r.id, {
      id: r.id,
      name: r.name ?? "",
      email: r.email ?? "",
      lastSignInAt: seen.length ? new Date(Math.max(...seen.map((d) => d.getTime()))) : null,
      twoStep: r.authId ? Boolean(r.twoStep) : null,
      staff: r.platformRole === "Administrator",
    });
  }
  return out;
}
