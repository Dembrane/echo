import { t } from "@lingui/core/macro";

export interface PermissionGroup {
	key: string;
	title: string;
	permissions: { key: string; label: string }[];
}

/**
 * Every permission in plain words, grouped as the role editor and the access report show
 * them. Built per render, so it follows the chosen language.
 */
export const permissionGroups = (): PermissionGroup[] => [
	{
		key: "projects",
		permissions: [
			{ key: "project:read", label: t`Open projects` },
			{ key: "project:create", label: t`Create projects` },
			{ key: "project:update", label: t`Edit projects` },
			{ key: "project:delete", label: t`Delete projects` },
			{ key: "project:share", label: t`Share private projects` },
			{ key: "project:set_private", label: t`Make projects private` },
			{ key: "project:move", label: t`Move projects` },
		],
		title: t`Projects`,
	},
	{
		key: "conversations",
		permissions: [
			{ key: "conversation:read", label: t`Read conversations` },
			{ key: "conversation:delete", label: t`Delete conversations` },
		],
		title: t`Conversations`,
	},
	{
		key: "chat-reports",
		permissions: [
			{ key: "chat:use", label: t`Use chat` },
			{ key: "report:view", label: t`Read reports` },
			{ key: "report:generate", label: t`Create reports` },
			{ key: "report:publish", label: t`Publish reports` },
			{ key: "report:delete", label: t`Delete reports` },
		],
		title: t`Chat and reports`,
	},
	{
		key: "members-settings",
		permissions: [
			{ key: "member:invite", label: t`Invite members` },
			{ key: "member:manage", label: t`Manage members` },
			{ key: "settings:manage", label: t`Manage workspace settings` },
			{ key: "workspace:set_private", label: t`Make the workspace private` },
			{ key: "workspace:whitelabel", label: t`Use your own logo` },
			{ key: "workspace:webhooks", label: t`Manage webhooks` },
			{ key: "workspace:export", label: t`Export workspace data` },
		],
		title: t`Members and settings`,
	},
	{
		key: "billing",
		permissions: [
			{ key: "workspace:view_usage", label: t`See usage` },
			{ key: "workspace:view_invoices", label: t`See invoices` },
			{ key: "workspace:update_payment", label: t`Change payment details` },
			{ key: "upgrade:request", label: t`Request an upgrade` },
		],
		title: t`Billing`,
	},
];

/** The organisation account's permissions, which only the built-in organisation roles hold. */
export const organisationPermissions = (): PermissionGroup => ({
	key: "organisation-account",
	permissions: [
		{ key: "account:read", label: t`See the organisation account` },
		{ key: "account:sign", label: t`Sign agreements` },
		{ key: "account:billing", label: t`Manage billing details` },
		{ key: "account:tasks", label: t`Handle account tasks` },
		{ key: "account:support", label: t`Contact account support` },
		{ key: "org:manage", label: t`Manage organisation settings` },
		{ key: "ai:read", label: t`See which AI providers are used` },
	],
	title: t`Organisation account`,
});

/** Built-in role names where owner and admin are told apart, as the report needs. */
export const builtInRoleName = (role: string): string => {
	const names: Record<string, string> = {
		admin: t`Admin`,
		billing: t`Billing`,
		external: t`External`,
		member: t`Member`,
		observer: t`Observer`,
		owner: t`Owner`,
	};
	return names[role] ?? role;
};

/** `selected` plus a permission and everything it depends on. */
export const withPermission = (
	selected: readonly string[],
	permission: string,
	requires: Record<string, string[]>,
): string[] => {
	const out = new Set(selected);
	const queue = [permission];
	for (let p = queue.pop(); p; p = queue.pop()) {
		out.add(p);
		for (const needed of requires[p] ?? [])
			if (!out.has(needed)) queue.push(needed);
	}
	return [...out];
};

/** `selected` without a permission and everything that depends on it. */
export const withoutPermission = (
	selected: readonly string[],
	permission: string,
	requires: Record<string, string[]>,
): string[] => {
	const gone = new Set([permission]);
	let grew = true;
	while (grew) {
		grew = false;
		for (const p of selected)
			if (!gone.has(p) && (requires[p] ?? []).some((n) => gone.has(n))) {
				gone.add(p);
				grew = true;
			}
	}
	return selected.filter((p) => !gone.has(p));
};
