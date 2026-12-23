import { isOrgHeld } from "./held";
import {
  customPolicies,
  normaliseRole,
  POLICIES,
  type Policy,
  ROLE_POLICIES,
  SUPPORT_APPROVED,
  SUPPORT_READ_ONLY,
  type WorkspaceRole,
} from "./policies";
import { type AccessStore, isStaffSupport, type ProjectRow, type WorkspaceRow } from "./store";

export interface Principal {
  /** Null until onboarding creates the app_user row; such users reach only legacy projects. */
  readonly appUserId: string | null;
  readonly directusUserId: string;
}

/** The organisation's own role a person holds, for showing it by name. */
export interface HeldCustomRole {
  readonly id: string;
  readonly name: string;
}

export interface WorkspaceAccess {
  readonly workspace: WorkspaceRow;
  /**
   * The built-in role. With a custom role this is member or external and says nothing
   * about permissions: decide those with `policies`.
   */
  readonly role: WorkspaceRole;
  readonly source: "direct" | "inherited" | "staff_support";
  /** Everything the role allows here, before the support session limit and the tier gate. */
  readonly policies: ReadonlySet<Policy>;
  readonly customRole?: HeldCustomRole;
  /** Staff support sessions: the only policies the session may use, whatever its role. */
  readonly limitedTo?: ReadonlySet<Policy>;
}

export interface ProjectAccess {
  readonly project: ProjectRow;
  readonly role: WorkspaceRole;
  readonly source: "workspace" | "project_share" | "legacy";
  readonly policies: ReadonlySet<Policy>;
  readonly customRole?: HeldCustomRole;
  readonly limitedTo?: ReadonlySet<Policy>;
  /** Null for legacy projects, which have no workspace and no tier. */
  readonly tier: string | null;
}

/**
 * What a stored membership allows. A custom role replaces the built-in set whole, extra
 * policies included, so it can be narrower than any built-in role; otherwise the built-in
 * set plus the membership's extra policies. Unknown strings never count.
 */
export function membershipPolicies(
  role: WorkspaceRole,
  extra: unknown,
  customRole?: { readonly policies: unknown },
): ReadonlySet<Policy> {
  if (customRole) return new Set(customPolicies(customRole.policies));
  return new Set([...ROLE_POLICIES[role], ...customPolicies(extra)]);
}

/**
 * The role a user holds in a workspace (spec 2.3). A direct, unexpired membership always
 * wins, even when an inherited one would rank higher. Otherwise the role is derived from
 * the org: owners get admin everywhere, admins get admin on open workspaces, members only
 * through the legacy inherit flag, billing never.
 */
export async function resolveWorkspace(
  store: AccessStore,
  workspaceId: string,
  who: Principal,
  now: Date,
): Promise<WorkspaceAccess | null> {
  if (!who.appUserId) return null;
  const workspace = await store.workspace(workspaceId);
  if (!workspace || workspace.deleted || isOrgHeld(workspace.orgId)) return null;

  const direct = await store.workspaceMembership(workspaceId, who.appUserId, now);
  if (direct) {
    const role = normaliseRole(direct.role);
    if (!role) return null;
    if (isStaffSupport(direct))
      return {
        workspace,
        role,
        source: "staff_support",
        policies: ROLE_POLICIES[role],
        limitedTo: direct.supportApproved ? SUPPORT_APPROVED : SUPPORT_READ_ONLY,
      };
    const { customRole } = direct;
    return {
      workspace,
      role,
      source: "direct",
      policies: membershipPolicies(role, direct.customPolicies, customRole),
      ...(customRole && { customRole: { id: customRole.id, name: customRole.name } }),
    };
  }
  if (!workspace.orgId) return null;
  const derived = deriveWorkspaceRole(
    workspace,
    await store.orgRole(workspace.orgId, who.appUserId),
    who.appUserId,
  );
  return derived
    ? { workspace, role: derived, source: "inherited", policies: ROLE_POLICIES[derived] }
    : null;
}

/**
 * The org-derived part of the ladder, pure. Exported so rollups that list who can reach a
 * workspace (member counts, previews) count exactly what access grants. A workspace held
 * back for a demo gives nobody a role, the org owner included: until staff hand it over
 * only a direct row opens it.
 */
export function deriveWorkspaceRole(
  ws: Pick<WorkspaceRow, "stickyRemoved" | "visibility" | "inheritOrgMembers" | "held">,
  orgRole: string | null,
  appUserId: string,
): WorkspaceRole | null {
  if (ws.held) return null;
  if (ws.stickyRemoved.includes(appUserId)) return null;
  if (orgRole === "owner") return "admin";
  if (ws.visibility !== "open_to_organisation") return null;
  if (orgRole === "admin") return "admin";
  if (orgRole === "member" && ws.inheritOrgMembers) return "member";
  return null;
}

/**
 * The role a user holds on a project (spec 2.3). Shares never cross workspaces. A private
 * project is visible to workspace admins and owners, and to others only with a share. A
 * role without project:read (workspace billing) gets no project access at all.
 */
export async function resolveProject(
  store: AccessStore,
  projectId: string,
  who: Principal,
  now: Date,
): Promise<ProjectAccess | null> {
  const project = await store.project(projectId);
  if (!project || project.deleted) return null;

  if (project.workspaceId === null) {
    // Legacy projects predate workspaces; only their creator reaches them. Removed once
    // every legacy project is moved into its owner's personal workspace.
    return project.legacyOwnerDirectusUserId === who.directusUserId
      ? {
          project,
          role: "owner",
          source: "legacy",
          policies: new Set(POLICIES),
          tier: null,
        }
      : null;
  }

  const ws = await resolveWorkspace(store, project.workspaceId, who, now);
  if (!ws?.policies.has("project:read")) return null;

  const base = {
    project,
    role: ws.role,
    policies: ws.policies,
    ...(ws.customRole && { customRole: ws.customRole }),
    tier: ws.workspace.tier,
    ...(ws.limitedTo && { limitedTo: ws.limitedTo }),
  };
  if (project.visibility === "workspace") return { ...base, source: "workspace" };
  if (ws.role === "admin" || ws.role === "owner") return { ...base, source: "workspace" };
  const shared = who.appUserId !== null && (await store.hasProjectShare(projectId, who.appUserId));
  return shared ? { ...base, source: "project_share" } : null;
}
