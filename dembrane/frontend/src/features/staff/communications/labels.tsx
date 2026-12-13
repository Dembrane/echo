import { t } from "@lingui/core/macro";
import { Badge } from "@mantine/core";
import { roles, tagTints } from "@/colors";
import {
	NO_TRUNCATE_BADGE_STYLES,
	topicLabel,
} from "@/features/account/emailLabels";
import type {
	EmailCampaignStatus,
	EmailConsentAction,
	EmailFlowEnrollmentStatus,
	EmailFlowTriggerKind,
	EmailLegalBasis,
	EmailMessageClass,
	EmailSendStatus,
	EmailSuppressionReason,
	EmailTopic,
	InAppAnnouncementLevel,
} from "./api";

export { NO_TRUNCATE_BADGE_STYLES, topicLabel };

export function messageClassLabel(value: EmailMessageClass): string {
	switch (value) {
		case "service":
			return t`Service`;
		case "product":
			return t`Product`;
		case "marketing":
			return t`Marketing`;
	}
}

export function messageClassHelperText(value: EmailMessageClass): string {
	switch (value) {
		case "service":
			return t`Class A (contract or legal obligation). Mandatory security, billing, DPA, or GT&C notices. Never unsubscribable; bypasses marketing opt-outs.`;
		case "product":
			return t`Class B (Tw Art. 11.7(3) soft opt-in). Permitted for paid customer organisation members about dembrane features, with one-click unsubscribe. Free-tier users and data room guests with granted access require explicit opt-in.`;
		case "marketing":
			return t`Class C (Tw Art. 11.7(1) explicit consent). Events, webinars, and general newsletter updates. Requires affirmative opt-in and respects the 2-per-7-day frequency cap.`;
	}
}

const MESSAGE_CLASS_TINT: Record<EmailMessageClass, string> = {
	marketing: tagTints.mauve,
	product: tagTints.cyan,
	service: tagTints.blue,
};

export function MessageClassBadge({
	messageClass,
}: {
	messageClass: EmailMessageClass;
}) {
	return (
		<Badge
			size="sm"
			variant="filled"
			styles={NO_TRUNCATE_BADGE_STYLES}
			style={{
				background: MESSAGE_CLASS_TINT[messageClass],
				color: roles.text,
			}}
		>
			{messageClassLabel(messageClass)}
		</Badge>
	);
}

const TOPIC_TINT: Record<EmailTopic, string> = {
	events_and_community: tagTints.amber,
	onboarding_tips: tagTints.lime,
	product_updates: tagTints.cyan,
	usage_reviews: tagTints.neutral,
};

export function TopicBadge({ topic }: { topic: EmailTopic | null }) {
	if (!topic) {
		return (
			<Badge
				size="sm"
				variant="outline"
				color="gray"
				styles={NO_TRUNCATE_BADGE_STYLES}
			>
				{t`Mandatory notice`}
			</Badge>
		);
	}
	return (
		<Badge
			size="sm"
			variant="filled"
			styles={NO_TRUNCATE_BADGE_STYLES}
			style={{ background: TOPIC_TINT[topic], color: roles.text }}
		>
			{topicLabel(topic)}
		</Badge>
	);
}

export function campaignStatusLabel(status: EmailCampaignStatus): string {
	switch (status) {
		case "draft":
			return t`Draft`;
		case "pending_approval":
			return t`Pending approval`;
		case "approved":
			return t`Approved`;
		case "scheduled":
			return t`Scheduled`;
		case "sending":
			return t`Sending`;
		case "sent":
			return t`Sent`;
		case "cancelled":
			return t`Cancelled`;
		case "paused":
			return t`Paused`;
	}
}

const CAMPAIGN_STATUS_COLOR: Record<EmailCampaignStatus, string> = {
	approved: "green",
	cancelled: "gray",
	draft: "gray",
	paused: "red",
	pending_approval: "limeYellow",
	scheduled: "primary",
	sending: "primary",
	sent: "green",
};

export function CampaignStatusBadge({
	status,
}: {
	status: EmailCampaignStatus;
}) {
	return (
		<Badge
			size="sm"
			variant="outline"
			color={CAMPAIGN_STATUS_COLOR[status]}
			styles={NO_TRUNCATE_BADGE_STYLES}
		>
			{campaignStatusLabel(status)}
		</Badge>
	);
}

export function sendStatusLabel(status: EmailSendStatus): string {
	switch (status) {
		case "queued":
			return t`Queued`;
		case "sent":
			return t`Sent`;
		case "suppressed":
			return t`Suppressed`;
		case "failed":
			return t`Failed`;
		case "bounced":
			return t`Bounced`;
		case "complained":
			return t`Complained`;
	}
}

const SEND_STATUS_COLOR: Record<EmailSendStatus, string> = {
	bounced: "red",
	complained: "red",
	failed: "red",
	queued: "gray",
	sent: "green",
	suppressed: "limeYellow",
};

export function SendStatusBadge({ status }: { status: EmailSendStatus }) {
	return (
		<Badge
			size="sm"
			variant="outline"
			color={SEND_STATUS_COLOR[status]}
			styles={NO_TRUNCATE_BADGE_STYLES}
		>
			{sendStatusLabel(status)}
		</Badge>
	);
}

export function InAppAnnouncementLevelBadge({
	level,
}: {
	level: InAppAnnouncementLevel;
}) {
	return (
		<Badge
			size="sm"
			variant={level === "urgent" ? "filled" : "outline"}
			color={level === "urgent" ? "red" : "primary"}
			styles={NO_TRUNCATE_BADGE_STYLES}
		>
			{level === "urgent" ? t`Urgent` : t`Info`}
		</Badge>
	);
}

export function flowTriggerLabel(kind: EmailFlowTriggerKind): string {
	switch (kind) {
		case "org_created":
			return t`Organisation created`;
		case "offer_signed":
			return t`Offer signed`;
		case "room_invited":
			return t`Data room access granted`;
		case "training_upcoming":
			return t`Training upcoming`;
		case "renewal_upcoming":
			return t`Renewal upcoming`;
		case "org_dormant":
			return t`Organisation dormant`;
		case "legal_published":
			return t`Legal version published`;
	}
}

const FLOW_TRIGGER_TINT: Record<EmailFlowTriggerKind, string> = {
	legal_published: tagTints.blue,
	offer_signed: tagTints.green,
	org_created: tagTints.lime,
	org_dormant: tagTints.amber,
	renewal_upcoming: tagTints.coral,
	room_invited: tagTints.mauve,
	training_upcoming: tagTints.cyan,
};

export function FlowTriggerBadge({ kind }: { kind: EmailFlowTriggerKind }) {
	return (
		<Badge
			size="sm"
			variant="filled"
			styles={NO_TRUNCATE_BADGE_STYLES}
			style={{ background: FLOW_TRIGGER_TINT[kind], color: roles.text }}
		>
			{flowTriggerLabel(kind)}
		</Badge>
	);
}

export function enrollmentStatusLabel(
	status: EmailFlowEnrollmentStatus,
): string {
	switch (status) {
		case "active":
			return t`Active`;
		case "completed":
			return t`Completed`;
		case "stopped":
			return t`Stopped`;
		case "paused":
			return t`Paused`;
	}
}

const ENROLLMENT_STATUS_COLOR: Record<EmailFlowEnrollmentStatus, string> = {
	active: "primary",
	completed: "green",
	paused: "limeYellow",
	stopped: "gray",
};

export function EnrollmentStatusBadge({
	status,
}: {
	status: EmailFlowEnrollmentStatus;
}) {
	return (
		<Badge
			size="sm"
			variant="outline"
			color={ENROLLMENT_STATUS_COLOR[status]}
			styles={NO_TRUNCATE_BADGE_STYLES}
		>
			{enrollmentStatusLabel(status)}
		</Badge>
	);
}

export function suppressionReasonLabel(reason: EmailSuppressionReason): string {
	switch (reason) {
		case "unsubscribe_all":
			return t`Unsubscribed all`;
		case "hard_bounce":
			return t`Hard bounce`;
		case "complaint":
			return t`Spam complaint`;
		case "erasure":
			return t`GDPR erasure`;
		case "admin":
			return t`Staff suppressed`;
	}
}

const SUPPRESSION_COLOR: Record<EmailSuppressionReason, string> = {
	admin: "gray",
	complaint: "red",
	erasure: "gray",
	hard_bounce: "red",
	unsubscribe_all: "limeYellow",
};

export function SuppressionReasonBadge({
	reason,
}: {
	reason: EmailSuppressionReason;
}) {
	return (
		<Badge
			size="sm"
			variant="outline"
			color={SUPPRESSION_COLOR[reason]}
			styles={NO_TRUNCATE_BADGE_STYLES}
		>
			{suppressionReasonLabel(reason)}
		</Badge>
	);
}

export function consentActionLabel(action: EmailConsentAction): string {
	switch (action) {
		case "opt_in":
			return t`Opted in`;
		case "opt_out":
			return t`Opted out`;
		case "soft_opt_in":
			return t`Soft opt-in`;
		case "bounce":
			return t`Bounced`;
		case "complaint":
			return t`Complaint`;
		case "admin_suppress":
			return t`Staff suppressed`;
	}
}

const CONSENT_ACTION_COLOR: Record<EmailConsentAction, string> = {
	admin_suppress: "gray",
	bounce: "red",
	complaint: "red",
	opt_in: "green",
	opt_out: "gray",
	soft_opt_in: "primary",
};

export function ConsentActionBadge({ action }: { action: EmailConsentAction }) {
	return (
		<Badge
			size="sm"
			variant="outline"
			color={CONSENT_ACTION_COLOR[action]}
			styles={NO_TRUNCATE_BADGE_STYLES}
		>
			{consentActionLabel(action)}
		</Badge>
	);
}

export function legalBasisLabel(basis: EmailLegalBasis | null): string {
	switch (basis) {
		case "contract":
			return t`Contract`;
		case "legal_obligation":
			return t`Legal obligation`;
		case "soft_opt_in":
			return t`Tw Art. 11.7(3) soft opt-in`;
		case "explicit_consent":
			return t`Explicit consent`;
		default:
			return t`None`;
	}
}

function humanizeToken(raw: string): string {
	const spaced = raw
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/_/g, " ")
		.trim()
		.toLowerCase();
	return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : "";
}

export function exclusionReasonLabel(
	reason: string | null | undefined,
): string {
	if (!reason) return t`Excluded`;
	switch (reason) {
		case "suppressed":
			return t`Suppressed`;
		case "suppressedHardBounce":
			return t`Hard bounce suppressed`;
		case "suppressedComplaint":
			return t`Spam complaint suppressed`;
		case "suppressedUnsubscribeAll":
			return t`Unsubscribed from all optional`;
		case "suppressedErasure":
			return t`GDPR Art. 17 erased`;
		case "suppressedAdmin":
			return t`Staff suppressed`;
		case "unsubscribedTopic":
			return t`Unsubscribed from this topic`;
		case "missingExplicitConsent":
		case "noExplicitConsent":
			return t`No explicit opt-in`;
		case "freeTierNotEligibleForSoftOptIn":
			return t`No paid plan or explicit opt-in`;
		case "freeTierSoftOptInBlocked":
			return t`Free-tier soft opt-in blocked`;
		case "frequencyCapped":
		case "frequencyCap":
			return t`Frequency cap reached`;
		case "staff":
			return t`Staff`;
		case "demoOrg":
			return t`Demo organisation`;
		case "unverifiedOrSuspended":
			return t`Unverified or suspended`;
		case "alreadyEnrolled":
			return t`Already enrolled`;
		default:
			return humanizeToken(reason);
	}
}

export function stopConditionLabel(code: string): string {
	switch (code) {
		case "org_activated":
			return t`Organisation activated`;
		case "org_upgraded_to_paid":
			return t`Upgraded to paid plan`;
		case "org_created_first_project":
			return t`Organisation created first project`;
		case "org_churned":
			return t`Organisation churned`;
		case "unsubscribed":
			return t`Recipient unsubscribed`;
		case "org_activated_workspace":
			return t`Workspace activated`;
		case "offer_voided":
			return t`Offer voided`;
		case "offer_signed":
			return t`Offer signed`;
		case "training_booked":
			return t`Training booked`;
		case "room_viewed":
			return t`Data room viewed`;
		case "room_access_granted":
			return t`Data room invitation accepted`;
		case "room_member_visited":
			return t`Room member visited data room`;
		case "deal_closed":
			return t`Deal closed`;
		case "deal_closed_lost":
			return t`Deal closed lost`;
		case "deal_lost":
			return t`Deal marked lost`;
		case "session_cancelled":
			return t`Session cancelled`;
		case "attendance_withdrawn":
			return t`Attendance withdrawn`;
		case "attendance_cancelled":
			return t`Attendance cancelled`;
		case "licence_renewed":
			return t`Licence renewed`;
		case "renewal_signed":
			return t`Renewal signed`;
		case "compliance_record_updated":
			return t`Compliance record updated`;
		case "org_member_logged_in":
			return t`Organisation member logged in`;
		case "account_manager_paused":
			return t`Paused by account manager`;
		default:
			return humanizeToken(code);
	}
}

export function wordingVersionCopy(version: string | null): {
	en: string;
	nl: string;
} {
	switch (version) {
		case "soft_opt_in_paid_org_v1":
		case "v1.0-soft-opt-in-nl":
			return {
				en: "As part of your organisation's paid dembrane plan, we send occasional product updates, onboarding tips, and usage reviews. You can opt out now or at any time via any email or your account settings.",
				nl: "Als onderdeel van het betaalde dembrane-abonnement van je organisatie sturen we af en toe productupdates, tips om te starten en gebruiksoverzichten. Je kunt je nu of op elk moment uitschrijven via elke e-mail of je accountinstellingen.",
			};
		case "explicit_opt_in_product_v1":
			return {
				en: "Send me product updates and release notes from dembrane. You can unsubscribe at any time.",
				nl: "Stuur mij productupdates en releasenotes van dembrane. Je kunt je op elk moment uitschrijven.",
			};
		case "explicit_opt_in_onboarding_v1":
			return {
				en: "Send me practical getting-started tips for using dembrane. You can unsubscribe at any time.",
				nl: "Stuur mij praktische tips om aan de slag te gaan met dembrane. Je kunt je op elk moment uitschrijven.",
			};
		case "explicit_opt_in_usage_reviews_v1":
			return {
				en: "Send me a short review of how my organisation uses dembrane, a few times a year. You can unsubscribe at any time.",
				nl: "Stuur mij een paar keer per jaar een kort overzicht van hoe mijn organisatie dembrane gebruikt. Je kunt je op elk moment uitschrijven.",
			};
		case "explicit_opt_in_events_v1":
		case "v1.0-explicit-marketing":
			return {
				en: "Send me the dembrane newsletter, training invitations, and community events. You can unsubscribe at any time.",
				nl: "Stuur mij de dembrane nieuwsbrief, trainingsuitnodigingen en evenementen. Je kunt je op elk moment uitschrijven.",
			};
		case "v1_signup_2026_12":
			return {
				en: "Send me occasional dembrane product updates, release notes, and invitations to events. You can unsubscribe with one click at any time.",
				nl: "Stuur mij af en toe dembrane productupdates, releasenotes en uitnodigingen voor bijeenkomsten. Je kunt je op elk moment met één klik uitschrijven.",
			};
		case "v1_settings_2026_12":
			return {
				en: "Updated via dembrane account email preferences. Essential service, security, and legal notices remain active.",
				nl: "Bijgewerkt via de e-mailvoorkeuren van je dembrane-account. Essentiële service-, beveiligings- en juridische berichten blijven actief.",
			};
		default:
			return {
				en: "Standard dembrane consent wording recorded with this event.",
				nl: "Standaard dembrane-toestemmingstekst vastgelegd bij deze gebeurtenis.",
			};
	}
}

export function formatShortDate(iso: string | null | undefined): string {
	if (!iso) return "";
	const d = new Date(iso);
	return Number.isNaN(d.getTime())
		? iso
		: new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(d);
}

export function formatDateTime(iso: string | null | undefined): string {
	if (!iso) return "";
	const d = new Date(iso);
	return Number.isNaN(d.getTime())
		? iso
		: new Intl.DateTimeFormat("en-GB", {
				dateStyle: "medium",
				timeStyle: "short",
			}).format(d);
}

export function formatPercent(rate: number): string {
	return `${(rate * 100).toFixed(2)}%`;
}

export function truncateHash(hash: string): string {
	if (!hash) return "";
	if (hash.length <= 18) return hash;
	return `sha256:${hash.slice(0, 12)}...`;
}
