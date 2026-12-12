import { t } from "@lingui/core/macro";

export interface StaffPolicyMeta {
	readonly domain: string;
	readonly description: string;
}

export const STAFF_POLICY_META: Record<string, StaffPolicyMeta> = {
	"staff:accounts": {
		description:
			"Read and update organisations, people, deals, quotes, workspaces, and CRM records.",
		domain: "Accounts & CRM",
	},
	"staff:announcements": {
		description: "Publish and expire in-app announcement banners for users.",
		domain: "Communications",
	},
	"staff:audit": {
		description:
			"Inspect the append-only staff audit log, staff roster, and active support sessions.",
		domain: "Governance & trust",
	},
	"staff:automations": {
		description:
			"Read automations, toggle enabled state, edit schedule overrides, run dry runs, and propose changes.",
		domain: "Automations",
	},
	"staff:automations_run": {
		description:
			"Trigger live manual automation runs, resume failed runs from a step, and cancel active runs.",
		domain: "Automations",
	},
	"staff:billing": {
		description:
			"Manage customer plans, subscriptions, invoices, seat limits, and partner margins.",
		domain: "Billing",
	},
	"staff:communications_send": {
		description:
			"Approve, schedule, and send email campaigns and manage suppression lists.",
		domain: "Communications",
	},
	"staff:feedback": {
		description:
			"Review and triage user response feedback and open follow-up tickets.",
		domain: "Support",
	},
	"staff:grant": {
		description:
			"Grant or revoke staff policies, mint or revoke staff API keys, and end support sessions.",
		domain: "Governance & trust",
	},
	"staff:gtm_ingest": {
		description:
			"Submit daily email and meeting signals with a dedicated reader key.",
		domain: "Accounts & CRM",
	},
	"staff:gtm_match": {
		description:
			"Review new email domains and match them to organisations or ignore them.",
		domain: "Accounts & CRM",
	},
	"staff:gtm_signals": {
		description:
			"Read the organisation network and activity counts for known contacts. Account notes require separate account access.",
		domain: "Accounts & CRM",
	},
	"staff:partners": {
		description:
			"Manage partner organisations, referrals, managed workspace handoffs, and commission ledgers.",
		domain: "Accounts & CRM",
	},
	"staff:privacy": {
		description:
			"Run GDPR subject data exports and dry-run or live account erasures.",
		domain: "Governance & trust",
	},
	"staff:resources_publish": {
		description: "Create, edit, and publish knowledge base resources.",
		domain: "Content",
	},
	"staff:set_tier": {
		description: "Change an organisation subscription tier or plan override.",
		domain: "Billing",
	},
	"staff:support": {
		description:
			"Read, triage, assign, and reply to customer and internal support tickets.",
		domain: "Support",
	},
	"staff:support_join": {
		description:
			"Join customer workspaces in time-boxed read-only or read-write support sessions.",
		domain: "Support",
	},
	"staff:support_open": {
		description: "Open new support tickets on behalf of customers or teams.",
		domain: "Support",
	},
	"staff:training": {
		description:
			"Create and manage customer training sessions and attendance records.",
		domain: "Content",
	},
	"staff:webhooks": {
		description:
			"Manage the sales transcript destination on an internal project you administer. Requires recent confirmation.",
		domain: "Governance & trust",
	},
	"staff:workspaces": {
		description:
			"Manage customer workspaces, admins, usage, AI providers and partner status. Write access also allows staff to exceed free-tier limits and transcribe without a project.",
		domain: "Accounts & CRM",
	},
};

export function getPolicyDescription(policy: string): string {
	const known = STAFF_POLICY_META[policy];
	if (known) return known.description;
	return t`Named staff permission token (${policy}).`;
}

export function getPolicyDomain(policy: string): string {
	return STAFF_POLICY_META[policy]?.domain ?? t`General`;
}
