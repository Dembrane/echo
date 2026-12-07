import { t } from "@lingui/core/macro";

// "owner" and "admin" both display as "Admin"; backend keeps "owner" distinct for last-admin / transfer mechanics.
export function displayRole(role: string | null | undefined): string {
	if (!role) return "";
	switch (role) {
		case "owner":
		case "admin":
			return t`Admin`;
		case "member":
			return t`Member`;
		case "billing":
			return t`Billing`;
		case "external":
			return t`External`;
		case "observer":
			return t`Observer`;
		default:
			return role.charAt(0).toUpperCase() + role.slice(1); // capitalize unknown roles instead of returning ""
	}
}

export function roleColor(role: string | null | undefined): string {
	if (role === "owner" || role === "admin") return "blue";
	if (role === "billing") return "yellow";
	return "gray";
}

export function isAdminRole(role: string | null | undefined): boolean {
	return role === "owner" || role === "admin";
}

// Mirrors backend `dembrane.policies.ROLE_HIERARCHY`. Always compare levels, not strings (`role === "admin"` silently misses "owner").
export const ROLE_HIERARCHY: Record<string, number> = {
	admin: 4,
	billing: 3,
	external: 1,
	member: 2,
	observer: 0,
	owner: 5,
};

/** Convenience: caller's level given their role string. Unknown → 0. */
export function roleLevel(role: string | null | undefined): number {
	if (!role) return 0;
	return ROLE_HIERARCHY[role] ?? 0;
}

// Outside collaborator roles (no org_membership). `external` is paid;
// `observer` is the free, read-only role (Wave G). Mirrors backend.
export function isOutsiderRole(role: string | null | undefined): boolean {
	return role === "external" || role === "observer";
}

// Read-only roles that cannot chat / generate / edit. Today: observer.
// (external keeps chat:use + report:generate, so it is NOT read-only.)
export function isReadOnlyRole(role: string | null | undefined): boolean {
	return role === "observer";
}

/** Whether a workspace role may use chat. Observers cannot (upgrade wall). */
export function canUseChat(role: string | null | undefined): boolean {
	return role !== "observer";
}

/**
 * The caller's standing in a workspace. `policies` is set only for one of the
 * organisation's own roles, where it is the whole answer: the role stored under it
 * (member or external) says nothing about what its holder may do.
 */
export interface RoleHolder {
	role?: string | null;
	policies?: readonly string[] | null;
}

/**
 * Whether the screens offer an action. A custom role is asked for the permission; a
 * built-in role keeps the screen's own rule, which for most is "admins and owners".
 */
export function offers(
	holder: RoleHolder | null | undefined,
	policy: string,
	builtIn: (role: string | null | undefined) => boolean = isAdminRole,
): boolean {
	if (!holder) return false;
	if (holder.policies) return holder.policies.includes(policy);
	return builtIn(holder.role);
}

/** Whether the screens offer changing a project. */
export function mayEditProjects(
	holder: RoleHolder | null | undefined,
): boolean {
	if (!holder) return false;
	if (holder.policies) return holder.policies.includes("project:update");
	return !isReadOnlyRole(holder.role);
}

/** Whether the screens offer deleting a conversation. */
export function mayDeleteConversations(
	holder: RoleHolder | null | undefined,
): boolean {
	return offers(holder, "conversation:delete", (role) => !isOutsiderRole(role));
}

/** Whether the screens offer creating a report. */
export function mayCreateReports(
	holder: RoleHolder | null | undefined,
): boolean {
	return offers(holder, "report:generate", (role) => !isReadOnlyRole(role));
}

/** Whether the screens offer publishing a report, and cancelling a scheduled one. */
export function mayPublishReports(
	holder: RoleHolder | null | undefined,
): boolean {
	return offers(holder, "report:publish", (role) => !isOutsiderRole(role));
}

/** Whether the screens offer creating a project. */
export function mayCreateProjects(
	holder: RoleHolder | null | undefined,
): boolean {
	return offers(holder, "project:create", (role) => !isOutsiderRole(role));
}

/** Whether the screens offer pinning a project, which changes it. */
export function mayPinProjects(holder: RoleHolder | null | undefined): boolean {
	return offers(holder, "project:update", (role) => !isOutsiderRole(role));
}

/**
 * Whether the screens lead to a page or show a part of one. Only one of the organisation's
 * own roles is held to the permission. While the standing is unknown the way in stays, so
 * menus do not reshuffle as the workspace loads.
 */
export function maySee(
	holder: RoleHolder | null | undefined,
	...policies: string[]
): boolean {
	const held = holder?.policies;
	return !held || policies.every((policy) => held.includes(policy));
}

/** Whether the screens offer chat. */
export function mayUseChat(holder: RoleHolder | null | undefined): boolean {
	if (!holder) return false;
	if (holder.policies) return holder.policies.includes("chat:use");
	return canUseChat(holder.role);
}

// Mirrors backend `chat:use`, which raising a support ticket on a workspace needs.
const RAISES_SUPPORT = new Set(["external", "member", "admin", "owner"]);
export function canRaiseSupport(
	holder: RoleHolder | null | undefined,
): boolean {
	return offers(holder, "chat:use", (role) => RAISES_SUPPORT.has(role ?? ""));
}
