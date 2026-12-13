import { t } from "@lingui/core/macro";

export const EMAIL_TOPICS = [
	"product_updates",
	"onboarding_tips",
	"usage_reviews",
	"events_and_community",
] as const;

export type EmailTopic = (typeof EMAIL_TOPICS)[number];

export type EmailLegalBasis =
	| "contract"
	| "legal_obligation"
	| "soft_opt_in"
	| "explicit_consent";

/**
 * Shared Mantine Badge overrides so status, class, topic, and action badges
 * never truncate mid-word inside auto-layout tables or narrow containers.
 */
export const NO_TRUNCATE_BADGE_STYLES = {
	label: {
		overflow: "visible",
		textOverflow: "clip",
		whiteSpace: "nowrap",
	},
	root: {
		flexShrink: 0,
		maxWidth: "none",
		overflow: "visible",
	},
} as const;

export function topicLabel(topic: EmailTopic | "*" | null): string {
	switch (topic) {
		case "product_updates":
			return t`Product updates`;
		case "onboarding_tips":
			return t`Onboarding tips`;
		case "usage_reviews":
			return t`Usage reviews`;
		case "events_and_community":
			return t`Events and community`;
		case "*":
			return t`All optional topics`;
		default:
			return t`Service notice`;
	}
}

export function topicDescription(topic: EmailTopic): string {
	switch (topic) {
		case "product_updates":
			return t`New features, platform improvements, and release notes for dembrane.`;
		case "onboarding_tips":
			return t`Practical tips for setting up projects, portals, and facilitation workflows.`;
		case "usage_reviews":
			return t`Periodic usage summaries and guidance for getting more value from your workspace.`;
		case "events_and_community":
			return t`Webinars, training sessions, and dembrane community invitations.`;
	}
}

export function legalBasisLabel(basis: EmailLegalBasis | null): string {
	switch (basis) {
		case "contract":
			return t`Contractual`;
		case "legal_obligation":
			return t`Legal requirement`;
		case "soft_opt_in":
			return t`Customer opt-in`;
		case "explicit_consent":
			return t`Explicit opt-in`;
		default:
			return t`None`;
	}
}
