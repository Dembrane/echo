import {
  deriveWorkspaceRole,
  isOrgHeld,
  isStaffSupport,
  liveWorkspaceMembership,
  membershipPolicies,
  normaliseRole,
  orgRoleHas,
  type Principal,
  ROLE_POLICIES,
  type WorkspaceRole,
  workspaceReach,
} from "@dembrane/access";
import { schema } from "@dembrane/db";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { ViewerFacts, WorkspaceChoice } from "./model";
import type { Conn } from "./storage";

const {
  app_user,
  org,
  org_custom_role,
  org_membership,
  workspace,
  workspace_membership: wm,
} = schema;

/** Whoever may turn on support access in settings sees the workspace's tickets and may offer access. */
const managesSettings = (
  role: WorkspaceRole | null,
  extra?: unknown,
  customRole?: { policies: unknown },
) => role !== null && membershipPolicies(role, extra, customRole).has("settings:manage");

async function workspaceRoles(c: Conn, me: string, now: Date) {
  const orgs = await c
    .select({ orgId: org_membership.org_id, role: org_membership.role })
    .from(org_membership)
    .where(and(eq(org_membership.user_id, me), isNull(org_membership.deleted_at)));
  const roleIn = new Map(orgs.map((o) => [o.orgId, o.role]));
  const direct = await c
    .select({
      id: wm.workspace_id,
      orgId: workspace.org_id,
      role: wm.role,
      source: wm.source,
      extra: wm.custom_policies,
      customRoleId: wm.custom_role_id,
      customRolePolicies: org_custom_role.policies,
    })
    .from(wm)
    .innerJoin(workspace, eq(workspace.id, wm.workspace_id))
    // Only a live role of the workspace's own organisation grants anything, as in access.
    .leftJoin(
      org_custom_role,
      and(
        eq(org_custom_role.id, wm.custom_role_id),
        eq(org_custom_role.orgId, workspace.org_id),
        isNull(org_custom_role.deletedAt),
      ),
    )
    .where(and(eq(wm.user_id, me), liveWorkspaceMembership(now), isNull(workspace.deleted_at)));
  const directIn = new Set(direct.map((d) => d.id));
  const ofOrgs = await c
    .select({
      id: workspace.id,
      orgId: workspace.org_id,
      visibility: workspace.visibility,
      settings: workspace.settings,
    })
    .from(workspace)
    .where(and(inArray(workspace.org_id, [...roleIn.keys()]), isNull(workspace.deleted_at)));
  const roles = [
    ...direct
      .filter((d) => !isStaffSupport(d))
      .map((d) => {
        const role = normaliseRole(d.role);
        const custom = d.customRoleId ? { policies: d.customRolePolicies } : undefined;
        const manages = managesSettings(role, d.extra, custom);
        return { id: d.id, orgId: d.orgId, role, manages };
      }),
    ...ofOrgs
      .filter((w) => !directIn.has(w.id))
      .map((w) => {
        const role = deriveWorkspaceRole(workspaceReach(w), roleIn.get(w.orgId) ?? null, me);
        return {
          id: w.id,
          orgId: w.orgId,
          role,
          manages: role !== null && ROLE_POLICIES[role].has("settings:manage"),
        };
      }),
  ];
  return { orgs, roles };
}

export async function viewerFacts(c: Conn, who: Principal, now = new Date()): Promise<ViewerFacts> {
  const me = who.appUserId;
  const facts = { userId: who.directusUserId, staff: false };
  if (!me) return { ...facts, accountOrgIds: new Set(), adminWorkspaceIds: new Set() };
  const { orgs, roles } = await workspaceRoles(c, me, now);
  // Held out of an organisation, a person keeps only the tickets they raised there.
  return {
    ...facts,
    accountOrgIds: new Set(
      orgs
        .filter((o) => orgRoleHas(o.role, "account:support") && !isOrgHeld(o.orgId))
        .map((o) => o.orgId),
    ),
    adminWorkspaceIds: new Set(
      roles.filter((w) => w.manages && !isOrgHeld(w.orgId)).map((w) => w.id),
    ),
  };
}

export async function workspacesOf(
  c: Conn,
  directusUserId: string,
  now = new Date(),
): Promise<WorkspaceChoice[]> {
  const [user] = await c
    .select({ id: app_user.id })
    .from(app_user)
    .where(eq(app_user.directus_user_id, directusUserId))
    .limit(1);
  if (!user) return [];
  const { roles } = await workspaceRoles(c, user.id, now);
  return c
    .select({ id: workspace.id, name: workspace.name, orgId: org.id, orgName: org.name })
    .from(workspace)
    .innerJoin(org, eq(org.id, workspace.org_id))
    .where(
      inArray(
        workspace.id,
        roles.filter((w) => w.role !== null).map((w) => w.id),
      ),
    )
    .orderBy(asc(org.name), asc(workspace.name), asc(workspace.id));
}
