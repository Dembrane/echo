/**
 * What an organisation role may do on the organisation's customer account:
 * agreements, billing details, tasks, support and invoices. Org admins and owners run the
 * account; the billing role handles it too, since signing and paying is their job. Plain
 * members see nothing of it: contracts and invoices are not every member's business.
 * ai:read is not part of the account: everyone in an organisation may see which AI
 * providers process its data.
 */
export const ORG_POLICIES = [
  "account:read",
  "account:sign",
  "account:billing",
  "account:tasks",
  "account:support",
  "org:manage",
  "ai:read",
] as const;

export type OrgPolicy = (typeof ORG_POLICIES)[number];

export const ORG_ROLES = ["member", "billing", "admin", "owner"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

const ACCOUNT: ReadonlySet<OrgPolicy> = new Set([
  "ai:read",
  "account:read",
  "account:sign",
  "account:billing",
  "account:tasks",
  "account:support",
]);

const ACCOUNT_AND_MANAGE: ReadonlySet<OrgPolicy> = new Set([...ACCOUNT, "org:manage"]);

export const ORG_ROLE_POLICIES: Record<OrgRole, ReadonlySet<OrgPolicy>> = {
  member: new Set(["ai:read"]),
  billing: ACCOUNT,
  admin: ACCOUNT_AND_MANAGE,
  owner: ACCOUNT_AND_MANAGE,
};

/**
 * The org roles that manage the organisation's people: who invites someone new (the
 * Members page, the account's data room) and who may change roles.
 */
export const ORG_MANAGERS: readonly string[] = ["admin", "owner"];

export function orgRoleHas(role: string | null, policy: OrgPolicy): boolean {
  if (!role || !(ORG_ROLES as readonly string[]).includes(role)) return false;
  return ORG_ROLE_POLICIES[role as OrgRole].has(policy);
}
