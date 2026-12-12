import {
  customPolicies,
  normaliseRole,
  type Policy,
  roleHas,
  SUPPORT_APPROVED,
  SUPPORT_READ_ONLY,
  type WorkspaceRole,
} from "./policies";
import type { StaffPolicy } from "./staff";
import { type AccessStore, isStaffSupport, type ProjectRow, type WorkspaceRow } from "./store";

export interface Principal {
  /** Null until onboarding creates the app_user row; such users reach only legacy projects. */
  readonly appUserId: string | null;
  readonly directusUserId: string;
  /**
   * How the caller proved who they are: signed in themselves, or presented a staff API key.
   * Absent reads as a session. A key is never the person it acts as: it sends no customer
   * email, signs nothing and grants nothing, whatever staff policies it holds.
   */
  readonly authKind?: "session" | "staff_api_key";
  readonly isStaff?: boolean;
  readonly staffPolicies?: readonly StaffPolicy[];
  readonly staffReadOnly?: readonly StaffPolicy[];
}

const SHARED_ROOM_ACTIONS: ReadonlySet<Policy> = new Set([
  "project:read",
  "project:create",
  "project:update",
  "conversation:read",
  "chat:use",
  "report:view",
  "report:generate",
]);

export interface WorkspaceAccess {
  readonly workspace: WorkspaceRow;
  readonly role: WorkspaceRole;
  readonly source: "direct" | "inherited" | "staff_support" | "staff_shared" | "staff_demo";
  readonly extra: readonly Policy[];
  /** Staff support sessions: the only policies the session may use, whatever its role. */
  readonly limitedTo?: ReadonlySet<Policy>;
}

export interface ProjectAccess {
  readonly project: ProjectRow;
  readonly role: WorkspaceRole;
  readonly source: "workspace" | "project_share" | "legacy";
  readonly extra: readonly Policy[];
  readonly limitedTo?: ReadonlySet<Policy>;
  /** Null for legacy projects, which have no workspace and no tier. */
  readonly tier: string | null;
}

/** Exceptions to normal customer limits and staff visits require a signed-in
 * person with write access, even if a GET has expanded their read policies. */
export function hasHumanStaffWrite(who: Principal, policy: StaffPolicy) {
  return (
    who.authKind !== "staff_api_key" &&
    who.isStaff === true &&
    who.staffPolicies?.includes(policy) === true &&
    !who.staffReadOnly?.includes(policy)
  );
}

export function mayUseStaffVisit(who: Principal, policy: "staff:accounts" | "staff:support_join") {
  return hasHumanStaffWrite(who, policy);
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
  if (!who.appUserId || who.authKind === "staff_api_key") return null;
  const workspace = await store.workspace(workspaceId);
  if (!workspace || workspace.deleted) return null;

  const direct = await store.workspaceMembership(workspaceId, who.appUserId, now);
  if (direct) {
    const role = normaliseRole(direct.role);
    if (!role) return null;
    if (direct.source === "staff_demo") {
      if (!mayUseStaffVisit(who, "staff:accounts")) return null;
      // The maker can tune and present the demo, but cannot add a second
      // administrator, export the workspace or change customer consent.
      return { workspace, role, source: "staff_demo", extra: [], limitedTo: SHARED_ROOM_ACTIONS };
    }
    if (isStaffSupport(direct)) {
      if (!mayUseStaffVisit(who, "staff:support_join")) return null;
      return {
        workspace,
        role,
        source: "staff_support",
        extra: [],
        limitedTo: direct.supportApproved ? SUPPORT_APPROVED : SUPPORT_READ_ONLY,
      };
    }
    return { workspace, role, source: "direct", extra: customPolicies(direct.customPolicies) };
  }
  if (
    mayUseStaffVisit(who, "staff:accounts") &&
    (await store.hasSharedVisit?.(workspaceId, who.appUserId, now))
  ) {
    return {
      workspace,
      role: "member",
      source: "staff_shared",
      extra: [],
      limitedTo: SHARED_ROOM_ACTIONS,
    };
  }
  if (!workspace.orgId) return null;
  const derived = deriveWorkspaceRole(
    workspace,
    await store.orgRole(workspace.orgId, who.appUserId),
    who.appUserId,
  );
  return derived ? { workspace, role: derived, source: "inherited", extra: [] } : null;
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
  if (who.authKind === "staff_api_key") return null;
  const project = await store.project(projectId);
  if (!project || project.deleted) return null;

  if (project.workspaceId === null) {
    // Legacy projects predate workspaces; only their creator reaches them. Removed once
    // every legacy project is moved into its owner's personal workspace.
    return project.legacyOwnerDirectusUserId === who.directusUserId
      ? { project, role: "owner", source: "legacy", extra: [], tier: null }
      : null;
  }

  const ws = await resolveWorkspace(store, project.workspaceId, who, now);
  if (!ws || !roleHas(ws.role, "project:read", ws.extra)) return null;

  const base = {
    project,
    role: ws.role,
    extra: ws.extra,
    tier: ws.workspace.tier,
    ...(ws.limitedTo && { limitedTo: ws.limitedTo }),
  };
  if (project.visibility === "workspace") return { ...base, source: "workspace" };
  if (ws.role === "admin" || ws.role === "owner") return { ...base, source: "workspace" };
  const shared = who.appUserId !== null && (await store.hasProjectShare(projectId, who.appUserId));
  return shared ? { ...base, source: "project_share" } : null;
}
