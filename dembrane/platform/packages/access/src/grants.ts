import { type Policy, ROLE_POLICIES, ROLE_RANK, type WorkspaceRole } from "./policies";

/**
 * Who may hand out and take away roles. Built-in roles among themselves keep the ladder:
 * nobody grants a role ranked above their own. As soon as a custom role is involved, on
 * either side, ranks say nothing, so the policy sets are compared: nobody grants, changes
 * or takes away a policy they do not hold themselves.
 */
export interface Granter {
  readonly role: WorkspaceRole;
  readonly policies: ReadonlySet<Policy>;
  readonly customRole?: object;
}

/** Admins and owners also open private projects, which no policy expresses. */
const BEYOND_POLICIES: ReadonlySet<WorkspaceRole> = new Set(["admin", "owner"]);

export function holdsAll(
  holder: { readonly policies: ReadonlySet<Policy> },
  wanted: Iterable<Policy>,
): boolean {
  for (const p of wanted) if (!holder.policies.has(p)) return false;
  return true;
}

export function mayGrantRole(granter: Granter, role: WorkspaceRole): boolean {
  if (!granter.customRole) return ROLE_RANK[role] <= ROLE_RANK[granter.role];
  return !BEYOND_POLICIES.has(role) && holdsAll(granter, ROLE_POLICIES[role]);
}

export function mayGrantCustomRole(granter: Granter, policies: Iterable<Policy>): boolean {
  return holdsAll(granter, policies);
}

/** Whether `actor` may change or remove a member who currently holds `member`. */
export function mayChangeMember(actor: Granter, member: Granter): boolean {
  if (actor.customRole)
    return !BEYOND_POLICIES.has(member.role) && holdsAll(actor, member.policies);
  if (member.customRole) return holdsAll(actor, member.policies);
  return true;
}
