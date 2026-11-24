import {
  deriveWorkspaceRole,
  isStaffSupport,
  liveWorkspaceMembership,
  normaliseRole,
  orgRoleHas,
  type Principal,
  workspaceReach,
} from "@dembrane/access";
import { schema } from "@dembrane/db";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { ViewerFacts } from "./model";
import type { Conn } from "./storage";

const { org_membership, workspace, workspace_membership: wm } = schema;

const ADMIN_ROLES: readonly (string | null)[] = ["admin", "owner"];

export async function viewerFacts(c: Conn, who: Principal, now = new Date()): Promise<ViewerFacts> {
  const me = who.appUserId;
  const facts = { userId: who.directusUserId, staff: false };
  if (!me) return { ...facts, accountOrgIds: new Set(), adminWorkspaceIds: new Set() };
  const orgs = await c
    .select({ orgId: org_membership.org_id, role: org_membership.role })
    .from(org_membership)
    .where(and(eq(org_membership.user_id, me), isNull(org_membership.deleted_at)));
  const roleIn = new Map(orgs.map((o) => [o.orgId, o.role]));
  const direct = await c
    .select({ id: wm.workspace_id, role: wm.role, source: wm.source })
    .from(wm)
    .innerJoin(workspace, eq(workspace.id, wm.workspace_id))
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
  const admin = [
    ...direct.filter((d) => !isStaffSupport(d) && ADMIN_ROLES.includes(normaliseRole(d.role))),
    ...ofOrgs.filter(
      (w) =>
        !directIn.has(w.id) &&
        deriveWorkspaceRole(workspaceReach(w), roleIn.get(w.orgId) ?? null, me) === "admin",
    ),
  ];
  return {
    ...facts,
    accountOrgIds: new Set(
      orgs.filter((o) => orgRoleHas(o.role, "account:support")).map((o) => o.orgId),
    ),
    adminWorkspaceIds: new Set(admin.map((w) => w.id)),
  };
}
