import {
  assertOrgOpen,
  customPolicies,
  missingPrerequisites,
  ORG_MANAGERS,
  POLICIES,
  POLICY_REQUIRES,
  type Policy,
  ROLE_POLICIES,
  WORKSPACE_ROLES,
} from "@dembrane/access";
import { noteChange } from "@dembrane/audit";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  newId,
} from "@dembrane/core";
import type { Signed } from "@dembrane/http";
import { type Member, requireOnboarded } from "../context";
import type { Conn } from "../db";
import { clock, type TenancyDeps } from "../deps";
import {
  type CustomRoleRecord,
  heldByExternal,
  insertRole,
  liveRole,
  liveRoles,
  rolesHeldBy,
  roleUsage,
  storeRoleUnder,
  updateRole,
} from "../storage/roles";
import { activeOrgMembership, orgById } from "../storage/tenancy";

export interface RoleInput {
  name: string;
  description: string | null;
  policies: readonly string[];
}

/**
 * Only an organisation's owners and admins manage its roles and read its access report.
 * Returns the caller's organisation role.
 */
export async function requireOrgManager(db: Conn, orgId: string, member: Member) {
  const row = await activeOrgMembership(db, orgId, member.appUserId);
  const org = row ? await orgById(db, orgId) : null;
  if (!row || !org || org.deleted_at) throw new ForbiddenError("organisation.no_access");
  assertOrgOpen(org.id);
  if (!ORG_MANAGERS.includes(row.role)) throw new ForbiddenError("organisation.admin_only");
  return { role: row.role as "admin" | "owner", org };
}

/**
 * The permissions a manager may put in a role, or take out of one. An owner holds them all.
 * An admin holds what workspace admins do, less anything outside a custom role they were
 * given in one of the organisation's workspaces: someone narrowed that way cannot widen a
 * role, their own included.
 */
export async function grantablePolicies(
  db: Conn,
  orgId: string,
  appUserId: string,
  orgRole: "admin" | "owner",
): Promise<ReadonlySet<Policy>> {
  const held = new Set<Policy>(ROLE_POLICIES[orgRole]);
  if (orgRole === "owner") return held;
  for (const r of await rolesHeldBy(db, orgId, appUserId)) {
    const own = new Set(customPolicies(r.policies));
    for (const p of held) if (!own.has(p)) held.delete(p);
  }
  return held;
}

const inOrder = (policies: Iterable<Policy>) => {
  const set = new Set(policies);
  return POLICIES.filter((p) => set.has(p));
};

/** A stored name or description: one line, trimmed. */
const line = (v: string) => v.replace(/\s+/g, " ").trim();

function isDuplicateName(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return (e?.code ?? e?.cause?.code) === "23505";
}

export function roleService(deps: TenancyDeps) {
  const { db } = deps;

  function view(r: CustomRoleRecord, memberCount: number, held: ReadonlySet<Policy>) {
    const policies = inOrder(customPolicies(r.policies));
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      policies,
      member_count: memberCount,
      can_manage: policies.every((p) => held.has(p)),
      created_at: r.createdAt.toISOString(),
      updated_at: r.updatedAt.toISOString(),
    };
  }

  function requireHeld(held: ReadonlySet<Policy>, policies: readonly Policy[]) {
    const lacking = policies.filter((p) => !held.has(p));
    if (lacking.length)
      throw new ForbiddenError("role.permission_not_held", { params: { permissions: lacking } });
  }

  function checkedName(raw: string) {
    const name = line(raw);
    if (!name) throw new BadRequestError("role.name_required");
    // A custom "Admin" would read as the built-in one in member lists and the access report.
    if ((WORKSPACE_ROLES as readonly string[]).includes(name.toLowerCase()))
      throw new ConflictError("role.name_taken");
    return name;
  }

  function checkedPolicies(raw: readonly string[]): Policy[] {
    const known = customPolicies(raw);
    const unknown = raw.filter((p) => !known.includes(p as Policy));
    if (unknown.length)
      throw new BadRequestError("role.unknown_permission", {
        params: { permissions: unknown },
      });
    const policies = inOrder(known);
    if (!policies.length) throw new BadRequestError("role.permissions_required");
    const missing = missingPrerequisites(policies);
    if (missing.length)
      throw new BadRequestError("role.missing_prerequisite", {
        params: { permissions: missing },
      });
    return policies;
  }

  async function manager(who: Signed, orgId: string) {
    const member = requireOnboarded(who);
    const { role } = await requireOrgManager(db, orgId, member);
    return { member, role };
  }

  return {
    /** The built-in roles with their permissions, the organisation's own, and what the caller may grant. */
    async list(who: Signed, orgId: string) {
      const { member, role } = await manager(who, orgId);
      const held = await grantablePolicies(db, orgId, member.appUserId, role);
      const roles = await liveRoles(db, orgId);
      const usage = await roleUsage(
        db,
        roles.map((r) => r.id),
      );
      return {
        built_in: WORKSPACE_ROLES.map((name) => ({
          role: name,
          policies: inOrder(ROLE_POLICIES[name]),
        })),
        roles: roles.map((r) => view(r, usage.get(r.id) ?? 0, held)),
        permissions: [...POLICIES],
        requires: POLICY_REQUIRES,
        grantable: inOrder(held),
      };
    },

    async create(who: Signed, orgId: string, input: RoleInput) {
      const { member, role } = await manager(who, orgId);
      const name = checkedName(input.name);
      const policies = checkedPolicies(input.policies);
      const held = await grantablePolicies(db, orgId, member.appUserId, role);
      requireHeld(held, policies);
      const now = clock(deps);
      const row: CustomRoleRecord = {
        id: newId(),
        orgId,
        name,
        description: line(input.description ?? "") || null,
        policies,
        createdBy: member.appUserId,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      try {
        await insertRole(db, row);
        noteChange("role_name", null, name);
        noteChange("permissions", null, policies);
      } catch (err) {
        if (isDuplicateName(err)) throw new ConflictError("role.name_taken");
        throw err;
      }
      return view(row, 0, held);
    },

    /** Changes apply to everyone holding the role from their next request. */
    async update(who: Signed, orgId: string, roleId: string, input: RoleInput) {
      const { member, role } = await manager(who, orgId);
      const name = checkedName(input.name);
      const policies = checkedPolicies(input.policies);
      const now = clock(deps);
      try {
        return await db.transaction(async (tx) => {
          const current = await liveRole(tx, orgId, roleId, "update");
          if (!current) throw new NotFoundError("role.not_found");
          const held = await grantablePolicies(tx, orgId, member.appUserId, role);
          // Both what it holds and what it would hold: a role beyond the caller is not
          // theirs to rewrite, even to narrow it.
          requireHeld(held, customPolicies(current.policies));
          requireHeld(held, policies);
          // The limit assignment puts on externals holds for an edit of a role they have.
          if (
            !policies.every((p) => ROLE_POLICIES.member.has(p)) &&
            (await heldByExternal(tx, current.id))
          )
            throw new BadRequestError("role.not_for_externals");
          const patch = {
            name,
            description: line(input.description ?? "") || null,
            policies,
            updatedAt: now,
          };
          noteChange("role_name", current.name, name);
          noteChange("permissions", customPolicies(current.policies), policies);
          await updateRole(tx, current.id, patch);
          await storeRoleUnder(tx, current.id, policies);
          const usage = await roleUsage(tx, [current.id]);
          return view({ ...current, ...patch }, usage.get(current.id) ?? 0, held);
        });
      } catch (err) {
        if (isDuplicateName(err)) throw new ConflictError("role.name_taken");
        throw err;
      }
    },

    /** Refused while anyone holds the role, so nobody's access changes by a delete. */
    async remove(who: Signed, orgId: string, roleId: string) {
      const { member, role } = await manager(who, orgId);
      const now = clock(deps);
      await db.transaction(async (tx) => {
        const current = await liveRole(tx, orgId, roleId, "update");
        if (!current) throw new NotFoundError("role.not_found");
        const held = await grantablePolicies(tx, orgId, member.appUserId, role);
        requireHeld(held, customPolicies(current.policies));
        const count = (await roleUsage(tx, [current.id])).get(current.id) ?? 0;
        if (count) throw new ConflictError("role.in_use", { params: { count } });
        noteChange("role_name", current.name, null);
        noteChange("permissions", customPolicies(current.policies), null);
        await updateRole(tx, current.id, { deletedAt: now, updatedAt: now });
      });
      return { status: "deleted" };
    },
  };
}
