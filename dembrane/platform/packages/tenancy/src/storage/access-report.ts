import { membershipColumns, schema } from "@dembrane/db";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  max,
  notLike,
  or,
  sql,
} from "drizzle-orm";
import type { Conn } from "../db";

const {
  access_review,
  agent_grant,
  app_user,
  auth_session,
  auth_user,
  directus_roles,
  directus_users,
  org_invite,
  org_membership,
  project,
  project_membership,
  project_webhook,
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

/** Invitations nobody has accepted yet and that still can be. */
export async function openOrgInvites(db: Conn, orgId: string, nowIso: string) {
  return db
    .select()
    .from(org_invite)
    .where(
      and(
        eq(org_invite.org_id, orgId),
        isNull(org_invite.accepted_at),
        isNull(org_invite.deleted_at),
        gt(org_invite.expires_at, nowIso),
      ),
    )
    .orderBy(asc(org_invite.email), asc(org_invite.id));
}

export async function openWorkspaceInvites(
  db: Conn,
  workspaceIds: readonly string[],
  nowIso: string,
) {
  if (!workspaceIds.length) return [];
  return db
    .select({ invite: workspace_invite, projectName: project.name })
    .from(workspace_invite)
    .leftJoin(project, eq(project.id, workspace_invite.project_id))
    .where(
      and(
        inArray(workspace_invite.workspace_id, [...workspaceIds]),
        isNull(workspace_invite.accepted_at),
        isNull(workspace_invite.deleted_at),
        gt(workspace_invite.expires_at, nowIso),
      ),
    )
    .orderBy(asc(workspace_invite.email), asc(workspace_invite.id));
}

/** Agents connected to the organisation: each acts as the person who approved it. */
export async function liveAgentGrants(db: Conn, orgId: string, nowIso: string) {
  return db
    .select()
    .from(agent_grant)
    .where(
      and(
        isNull(agent_grant.revoked_at),
        gt(agent_grant.expires_at, nowIso),
        sql`${agent_grant.org_ids}::jsonb ? ${orgId}`,
      ),
    )
    .orderBy(asc(agent_grant.created_at), asc(agent_grant.id));
}

/** The webhooks of the live projects. The secret is not read. */
export async function liveWebhooks(db: Conn, workspaceIds: readonly string[]) {
  if (!workspaceIds.length) return [];
  return db
    .select({
      name: project_webhook.name,
      url: project_webhook.url,
      status: project_webhook.status,
      createdAt: project_webhook.date_created,
      createdBy: app_user.id,
      projectId: project.id,
      projectName: project.name,
      workspaceId: project.workspace_id,
    })
    .from(project_webhook)
    .innerJoin(project, eq(project.id, project_webhook.project_id))
    .leftJoin(app_user, eq(app_user.directus_user_id, project_webhook.user_created))
    .where(
      and(
        inArray(project.workspace_id, [...workspaceIds]),
        isNull(project.deleted_at),
        isNull(project_webhook.deleted_at),
      ),
    )
    .orderBy(asc(project.name), asc(project_webhook.name), asc(project_webhook.id));
}

export async function lastReview(db: Conn, orgId: string) {
  const [row] = await db
    .select()
    .from(access_review)
    .where(eq(access_review.orgId, orgId))
    .orderBy(desc(access_review.reviewedAt))
    .limit(1);
  return row ?? null;
}

export async function insertReview(db: Conn, row: typeof access_review.$inferInsert) {
  await db.insert(access_review).values(row);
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
