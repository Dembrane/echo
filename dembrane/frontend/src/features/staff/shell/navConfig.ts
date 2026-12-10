import { t } from "@lingui/core/macro";
import {
	ArrowsClockwise,
	BellRinging,
	Books,
	Briefcase,
	Buildings,
	Calculator,
	ChartBar,
	ChartLineUp,
	ChatText,
	EnvelopeSimple,
	EnvelopeSimpleOpen,
	FileText,
	FlowArrow,
	Folders,
	Gauge,
	GraduationCap,
	Graph,
	Handshake,
	HardDrives,
	Headset,
	type Icon,
	IdentificationBadge,
	Kanban,
	Key,
	Lifebuoy,
	ListChecks,
	Megaphone,
	Prohibit,
	Receipt,
	Scroll,
	ShieldCheck,
	SquaresFour,
	ThumbsUp,
	Ticket,
	Tray,
	UserCheck,
	Users,
} from "@phosphor-icons/react";
import { stripLanguagePrefix } from "@/lib/language";

export const STAFF_POLICIES = [
	"staff:accounts",
	"staff:announcements",
	"staff:audit",
	"staff:automations",
	"staff:automations_run",
	"staff:billing",
	"staff:communications_send",
	"staff:feedback",
	"staff:grant",
	"staff:gtm_ingest",
	"staff:privacy",
	"staff:resources_publish",
	"staff:set_tier",
	"staff:support",
	"staff:support_join",
	"staff:support_open",
	"staff:training",
	"staff:webhooks",
	"staff:workspaces",
] as const;

export type StaffPolicy = (typeof STAFF_POLICIES)[number];

export type StaffNavSectionId = "top" | "workflows" | "objects";

/** Domain folders that split the Objects section; one object route per table. */
export type StaffObjectFolderId =
	| "accounts"
	| "billing"
	| "support"
	| "communications"
	| "content"
	| "trust"
	| "automations";

export const STAFF_OBJECT_FOLDER_ORDER: readonly StaffObjectFolderId[] = [
	"accounts",
	"billing",
	"support",
	"communications",
	"content",
	"trust",
	"automations",
];

export type StaffNavId =
	| "overview"
	| "triage"
	| "support"
	| "workflow-sales"
	| "workflow-gtm"
	| "workflow-renewals"
	| "workflow-accounting"
	| "workflow-analytics"
	| "workflow-access"
	| "organisations"
	| "people"
	| "staff-members"
	| "deals"
	| "quotes"
	| "shared-workspaces"
	| "resources"
	| "communications"
	| "subscriptions"
	| "invoices"
	| "training"
	| "partners"
	| "response-feedback"
	| "plans"
	| "compliance"
	| "tickets"
	| "support-sessions"
	| "canned-replies"
	| "campaigns"
	| "in-app-banners"
	| "email-consent"
	| "email-suppressions"
	| "policies"
	| "systems"
	| "system-access"
	| "staff-api-keys"
	| "audit-log"
	| "automations"
	| "automation-runs";

export interface StaffNavItem {
	readonly description: string;
	readonly group?: StaffObjectFolderId;
	readonly icon: Icon;
	readonly id: StaffNavId;
	readonly keywords: readonly string[];
	readonly label: string;
	readonly requiredPolicies: readonly StaffPolicy[];
	readonly section: StaffNavSectionId;
	readonly supportsBadgeCount?: boolean;
	readonly to: string;
}

export interface StaffNavSection {
	readonly id: StaffNavSectionId;
	readonly items: readonly StaffNavItem[];
	readonly label: string | null;
}

export interface StaffAccessSubject {
	readonly is_staff?: boolean;
	readonly isStaff?: boolean;
	readonly policies?: readonly string[] | null;
	readonly staff_policies?: readonly string[] | null;
	readonly staffPolicies?: readonly string[] | null;
}

export type StaffCommandKind =
	| "page"
	| "organisation"
	| "person"
	| "deal"
	| "ticket"
	| "partner"
	| "training";

export interface StaffCommandItem {
	readonly icon: Icon;
	readonly id: string;
	readonly keywords?: readonly string[];
	readonly kind: StaffCommandKind;
	readonly label: string;
	readonly sectionLabel: string;
	readonly subtitle?: string;
	readonly to: string;
}

export const STAFF_NAV_ITEMS: readonly StaffNavItem[] = [
	{
		description: "Operational snapshot across revenue, usage, and support.",
		icon: SquaresFour,
		id: "overview",
		keywords: ["home", "dashboard", "summary", "metrics", "kpi"],
		label: "Overview",
		requiredPolicies: [],
		section: "top",
		to: "/staff/overview",
	},
	{
		description:
			"Items needing staff attention across sales, support, and billing.",
		icon: Tray,
		id: "triage",
		keywords: ["queue", "attention", "alerts", "tasks", "at risk"],
		label: "Triage",
		requiredPolicies: [],
		section: "top",
		supportsBadgeCount: true,
		to: "/staff/triage",
	},
	{
		description: "Customer support tickets, queues, and internal notes.",
		icon: Lifebuoy,
		id: "support",
		keywords: ["tickets", "helpdesk", "inbox", "messages", "support"],
		label: "Support",
		requiredPolicies: ["staff:support", "staff:support_open"],
		section: "workflows",
		to: "/staff/support",
	},
	{
		description:
			"Open commercial pipeline, unsigned offers, and shared client rooms.",
		icon: Briefcase,
		id: "workflow-sales",
		keywords: ["sales", "pipeline", "commercial", "rooms", "funnel"],
		label: "Sales",
		requiredPolicies: ["staff:accounts", "staff:billing", "staff:workspaces"],
		section: "workflows",
		to: "/staff/workflows/sales",
	},
	{
		description:
			"Cluster tipping points, partner playbooks, media assets, and acquisition economics.",
		icon: Graph,
		id: "workflow-gtm",
		keywords: [
			"gtm",
			"go-to-market",
			"clusters",
			"network",
			"partners",
			"media",
			"cac",
			"payback",
		],
		label: "Go-To-Market",
		requiredPolicies: ["staff:accounts", "staff:billing", "staff:workspaces"],
		section: "workflows",
		to: "/staff/workflows/gtm",
	},
	{
		description:
			"Announcement emails, automated lifecycle flows, consent ledger, and suppressions.",
		icon: EnvelopeSimple,
		id: "communications",
		keywords: [
			"email",
			"announcements",
			"campaigns",
			"broadcasts",
			"flows",
			"consent",
			"unsubscribe",
			"suppressions",
			"deliverability",
			"brevo",
			"marketing",
			"automations",
			"newsletter",
			"banners",
			"in-app",
			"communications",
		],
		label: "Communications",
		requiredPolicies: [
			"staff:announcements",
			"staff:communications_send",
			"staff:accounts",
		],
		section: "workflows",
		to: "/staff/communications",
	},
	{
		description:
			"Expiring trials, plans, practitioner licences, and review deadlines.",
		icon: ArrowsClockwise,
		id: "workflow-renewals",
		keywords: ["renewals", "expiring", "trials", "expiry", "deadlines"],
		label: "Renewals",
		requiredPolicies: [
			"staff:billing",
			"staff:training",
			"staff:privacy",
			"staff:accounts",
		],
		section: "workflows",
		to: "/staff/workflows/renewals",
	},
	{
		description:
			"MRR and usage summary, overdue receivables, and partner commissions.",
		icon: Calculator,
		id: "workflow-accounting",
		keywords: ["accounting", "mrr", "overdue", "commissions", "payouts"],
		label: "Accounting",
		requiredPolicies: ["staff:billing"],
		section: "workflows",
		to: "/staff/workflows/accounting",
	},
	{
		description: "AI chat quality ratings and per-account AI spend.",
		icon: ChartLineUp,
		id: "workflow-analytics",
		keywords: ["analytics", "ai costs", "usage", "quality", "spend"],
		label: "Analytics",
		requiredPolicies: ["staff:feedback", "staff:billing", "staff:accounts"],
		section: "workflows",
		to: "/staff/workflows/analytics",
	},
	{
		description:
			"Staff, policies, API keys, support sessions, and the audit log.",
		icon: ShieldCheck,
		id: "workflow-access",
		keywords: [
			"access",
			"staff",
			"permissions",
			"policies",
			"api keys",
			"sessions",
			"audit",
		],
		label: "Access",
		requiredPolicies: ["staff:grant", "staff:audit", "staff:accounts"],
		section: "workflows",
		to: "/staff/workflows/access",
	},
	{
		description: "Customer accounts, workspaces, stages, and sign-ups.",
		group: "accounts",
		icon: Buildings,
		id: "organisations",
		keywords: [
			"accounts",
			"companies",
			"customers",
			"signups",
			"sign-ups",
			"workspaces",
		],
		label: "Organisations",
		requiredPolicies: ["staff:accounts", "staff:workspaces", "staff:billing"],
		section: "objects",
		to: "/staff/organisations",
	},
	{
		description: "Users, roles, invitations, and account memberships.",
		group: "accounts",
		icon: Users,
		id: "people",
		keywords: ["users", "contacts", "members", "directory"],
		label: "People",
		requiredPolicies: ["staff:accounts", "staff:workspaces", "staff:support"],
		section: "objects",
		to: "/staff/people",
	},
	{
		description:
			"Staff directory with direct phone numbers and cal.com booking links used in customer sales data rooms.",
		group: "trust",
		icon: IdentificationBadge,
		id: "staff-members",
		keywords: [
			"staff",
			"team",
			"account managers",
			"phone",
			"cal.com",
			"booking",
		],
		label: "Staff",
		requiredPolicies: [
			"staff:accounts",
			"staff:audit",
			"staff:grant",
			"staff:support",
		],
		section: "objects",
		to: "/staff/staff-members",
	},
	{
		description: "Commercial pipeline, stages, owners, and renewals.",
		group: "accounts",
		icon: Kanban,
		id: "deals",
		keywords: ["pipeline", "opportunities", "sales", "crm", "renewals"],
		label: "Deals",
		requiredPolicies: ["staff:accounts"],
		section: "objects",
		to: "/staff/deals",
	},
	{
		description: "Offers, order forms, and signature tracking.",
		group: "accounts",
		icon: FileText,
		id: "quotes",
		keywords: ["offers", "proposals", "contracts", "documents", "signing"],
		label: "Quotes",
		requiredPolicies: ["staff:accounts", "staff:billing"],
		section: "objects",
		to: "/staff/quotes",
	},
	{
		description: "Partner organisations, referrals, discounts, and kickbacks.",
		group: "accounts",
		icon: Handshake,
		id: "partners",
		keywords: ["resellers", "referrals", "kickbacks", "affiliates", "partners"],
		label: "Partnerships",
		requiredPolicies: ["staff:workspaces", "staff:accounts", "staff:billing"],
		section: "objects",
		to: "/staff/partners",
	},
	{
		description: "Plan tiers, seat counts, metered usage, and AI budgets.",
		group: "billing",
		icon: ChartBar,
		id: "subscriptions",
		keywords: ["usage", "billing", "tiers", "ai costs", "meters", "allowances"],
		label: "Subscriptions",
		requiredPolicies: ["staff:billing", "staff:set_tier"],
		section: "objects",
		to: "/staff/subscriptions",
	},
	{
		description: "Invoices, payment links, Mollie charges, and settlements.",
		group: "billing",
		icon: Receipt,
		id: "invoices",
		keywords: [
			"payments",
			"mollie",
			"managed billing",
			"e-invoice",
			"receipts",
		],
		label: "Invoices",
		requiredPolicies: ["staff:billing"],
		section: "objects",
		to: "/staff/invoices",
	},
	{
		description: "Tier definitions, free allowances, and list pricing.",
		group: "billing",
		icon: Gauge,
		id: "plans",
		keywords: ["free limits", "free tier", "quotas", "allowances", "pricing"],
		label: "Plans & limits",
		requiredPolicies: ["staff:set_tier", "staff:billing"],
		section: "objects",
		to: "/staff/plans",
	},
	{
		description: "Customer data rooms and shared onboarding spaces.",
		group: "content",
		icon: Folders,
		id: "shared-workspaces",
		keywords: ["data rooms", "rooms", "onboarding", "portals"],
		label: "Shared workspaces",
		requiredPolicies: ["staff:accounts", "staff:workspaces"],
		section: "objects",
		to: "/staff/shared-workspaces",
	},
	{
		description:
			"Legal, security and assessment documents with versions and the public mirror.",
		group: "content",
		icon: Books,
		id: "resources",
		keywords: [
			"legal",
			"dpa",
			"terms",
			"security",
			"assessments",
			"trust",
			"versions",
			"publish",
		],
		label: "Resources",
		requiredPolicies: ["staff:accounts", "staff:resources_publish"],
		section: "objects",
		to: "/staff/resources",
	},
	{
		description: "Courses, completions, and facilitation licences.",
		group: "content",
		icon: GraduationCap,
		id: "training",
		keywords: ["courses", "academy", "licences", "certificates", "training"],
		label: "Certificates",
		requiredPolicies: ["staff:training"],
		section: "objects",
		to: "/staff/training",
	},
	{
		description:
			"Data subject requests, support access audit, and announcements.",
		group: "trust",
		icon: ShieldCheck,
		id: "compliance",
		keywords: [
			"gdpr",
			"privacy",
			"erasure",
			"export",
			"audit",
			"announcements",
		],
		label: "Compliance",
		requiredPolicies: [
			"staff:privacy",
			"staff:support_join",
			"staff:announcements",
		],
		section: "objects",
		to: "/staff/compliance",
	},
	{
		description: "Ratings and comments on AI chat responses.",
		group: "trust",
		icon: ThumbsUp,
		id: "response-feedback",
		keywords: ["feedback", "ratings", "thumbs", "ai quality", "chat"],
		label: "Response feedback",
		requiredPolicies: ["staff:feedback"],
		section: "objects",
		to: "/staff/response-feedback",
	},
	{
		description: "Every support ticket as one table, across organisations.",
		group: "support",
		icon: Ticket,
		id: "tickets",
		keywords: ["tickets", "support", "helpdesk", "sla", "requests"],
		label: "Tickets",
		requiredPolicies: ["staff:support", "staff:support_open"],
		section: "objects",
		to: "/staff/objects/tickets",
	},
	{
		description: "Staff visits to customer workspaces that are open now.",
		group: "support",
		icon: Headset,
		id: "support-sessions",
		keywords: ["support access", "visits", "join", "sessions", "revoke"],
		label: "Support sessions",
		requiredPolicies: ["staff:audit"],
		section: "objects",
		to: "/staff/objects/support-sessions",
	},
	{
		description: "Saved replies staff insert into a ticket with a shortcut.",
		group: "support",
		icon: ChatText,
		id: "canned-replies",
		keywords: ["macros", "canned responses", "templates", "shortcuts"],
		label: "Canned replies",
		requiredPolicies: ["staff:support"],
		section: "objects",
		to: "/staff/objects/canned-replies",
	},
	{
		description: "Announcement and lifecycle email campaigns.",
		group: "communications",
		icon: Megaphone,
		id: "campaigns",
		keywords: ["email", "announcements", "broadcasts", "newsletter"],
		label: "Campaigns",
		requiredPolicies: [
			"staff:announcements",
			"staff:communications_send",
			"staff:accounts",
		],
		section: "objects",
		to: "/staff/objects/campaigns",
	},
	{
		description: "Banners shown inside the app.",
		group: "communications",
		icon: BellRinging,
		id: "in-app-banners",
		keywords: ["banners", "in-app", "notices", "announcements"],
		label: "In-app banners",
		requiredPolicies: ["staff:announcements", "staff:accounts"],
		section: "objects",
		to: "/staff/objects/in-app-banners",
	},
	{
		description: "Email consent ledger per person.",
		group: "communications",
		icon: EnvelopeSimpleOpen,
		id: "email-consent",
		keywords: ["consent", "opt-in", "marketing", "gdpr"],
		label: "Email consent",
		requiredPolicies: [
			"staff:communications_send",
			"staff:privacy",
			"staff:accounts",
		],
		section: "objects",
		to: "/staff/objects/email-consent",
	},
	{
		description: "Addresses that no longer receive email.",
		group: "communications",
		icon: Prohibit,
		id: "email-suppressions",
		keywords: ["suppressions", "unsubscribe", "bounces", "deliverability"],
		label: "Email suppressions",
		requiredPolicies: [
			"staff:communications_send",
			"staff:privacy",
			"staff:accounts",
		],
		section: "objects",
		to: "/staff/objects/email-suppressions",
	},
	{
		description: "Named staff policies and who holds them.",
		group: "trust",
		icon: ShieldCheck,
		id: "policies",
		keywords: ["policies", "permissions", "roles", "access"],
		label: "Policies",
		requiredPolicies: ["staff:grant", "staff:audit", "staff:accounts"],
		section: "objects",
		to: "/staff/objects/policies",
	},
	{
		description:
			"Company software stack, designated owners, access approvers, and review status.",
		group: "trust",
		icon: HardDrives,
		id: "systems",
		keywords: ["systems", "stack", "isms", "owner", "approver"],
		label: "Systems",
		requiredPolicies: ["staff:audit", "staff:grant", "staff:accounts"],
		section: "objects",
		to: "/staff/objects/systems",
	},
	{
		description:
			"Per-person access ledger across dembrane's company stack, with offboarding alerts and approval provenance.",
		group: "trust",
		icon: UserCheck,
		id: "system-access",
		keywords: [
			"access",
			"matrix",
			"offboarding",
			"revocation",
			"github",
			"slack",
			"authorisation",
		],
		label: "System access",
		requiredPolicies: ["staff:audit", "staff:grant", "staff:accounts"],
		section: "objects",
		to: "/staff/objects/system-access",
	},
	{
		description: "Staff API keys, their scopes, and their expiry.",
		group: "trust",
		icon: Key,
		id: "staff-api-keys",
		keywords: ["api keys", "tokens", "service keys", "cli", "mint", "revoke"],
		label: "Staff API keys",
		requiredPolicies: ["staff:grant", "staff:audit"],
		section: "objects",
		to: "/staff/objects/staff-api-keys",
	},
	{
		description: "Every audited staff action.",
		group: "trust",
		icon: Scroll,
		id: "audit-log",
		keywords: ["audit", "log", "history", "actions", "events"],
		label: "Audit log",
		requiredPolicies: ["staff:audit", "staff:grant"],
		section: "objects",
		to: "/staff/objects/audit-log",
	},
	{
		description: "Code-defined automations, their schedules, and their state.",
		group: "automations",
		icon: FlowArrow,
		id: "automations",
		keywords: ["automations", "workflows", "jobs", "schedules", "cron"],
		label: "Automations",
		requiredPolicies: [
			"staff:automations",
			"staff:automations_run",
			"staff:accounts",
		],
		section: "objects",
		to: "/staff/objects/automations",
	},
	{
		description: "Every automation run with its step trace.",
		group: "automations",
		icon: ListChecks,
		id: "automation-runs",
		keywords: ["runs", "executions", "failures", "retries", "dry runs"],
		label: "Automation runs",
		requiredPolicies: [
			"staff:automations",
			"staff:automations_run",
			"staff:accounts",
		],
		section: "objects",
		to: "/staff/objects/automation-runs",
	},
] as const;

const SECTION_LABELS: Readonly<Record<StaffNavSectionId, string | null>> = {
	objects: "Objects",
	top: null,
	workflows: "Workflows",
};

const SECTION_ORDER: readonly StaffNavSectionId[] = [
	"top",
	"workflows",
	"objects",
];

export const STAFF_NAV_SECTIONS: readonly StaffNavSection[] = SECTION_ORDER.map(
	(sectionId) => ({
		id: sectionId,
		items: STAFF_NAV_ITEMS.filter((item) => item.section === sectionId),
		label: SECTION_LABELS[sectionId],
	}),
);

export const STAFF_NAV_BY_ID: Readonly<Record<StaffNavId, StaffNavItem>> =
	STAFF_NAV_ITEMS.reduce(
		(acc, item) => {
			acc[item.id] = item;
			return acc;
		},
		{} as Record<StaffNavId, StaffNavItem>,
	);

/**
 * Legacy `/staff/:tab`, `/admin/:tab`, and `?tab=` redirect map so old bookmarks
 * and links keep working seamlessly.
 */
export const STAFF_LEGACY_TAB_REDIRECTS = {
	accounts: "/staff/organisations",
	"ai-costs": "/staff/subscriptions?view=ai-costs",
	feedback: "/staff/response-feedback",
	fields: "/staff/overview",
	"free-limits": "/staff/plans",
	"free-tier-limits": "/staff/plans",
	"managed-billing": "/staff/invoices?view=managed-billing",
	payments: "/staff/invoices",
	"sign-ups": "/staff/organisations?preset=signups",
	staff: "/staff/workflows/access",
	"usage-and-billing": "/staff/subscriptions",
} as const;

export const LEGACY_ADMIN_TAB_REDIRECTS = STAFF_LEGACY_TAB_REDIRECTS;

export type StaffLegacyTabKey = keyof typeof STAFF_LEGACY_TAB_REDIRECTS;

export function getStaffNavLabel(id: StaffNavId): string {
	switch (id) {
		case "overview":
			return t`Overview`;
		case "triage":
			return t`Triage`;
		case "support":
			return t`Support`;
		case "workflow-sales":
			return t`Sales`;
		case "workflow-gtm":
			return t`Go-To-Market`;
		case "workflow-renewals":
			return t`Renewals`;
		case "workflow-accounting":
			return t`Accounting`;
		case "workflow-analytics":
			return t`Analytics`;
		case "workflow-access":
			return t`Access`;
		case "organisations":
			return t`Organisations`;
		case "people":
			return t`People`;
		case "staff-members":
			return t`Staff`;
		case "deals":
			return t`Deals`;
		case "quotes":
			return t`Quotes`;
		case "shared-workspaces":
			return t`Shared workspaces`;
		case "resources":
			return t`Resources`;
		case "communications":
			return t`Communications`;
		case "subscriptions":
			return t`Subscriptions`;
		case "invoices":
			return t`Invoices`;
		case "training":
			return t`Certificates`;
		case "partners":
			return t`Partnerships`;
		case "response-feedback":
			return t`Response feedback`;
		case "plans":
			return t`Plans & limits`;
		case "compliance":
			return t`Compliance`;
		case "tickets":
			return t`Tickets`;
		case "support-sessions":
			return t`Support sessions`;
		case "canned-replies":
			return t`Canned replies`;
		case "campaigns":
			return t`Campaigns`;
		case "in-app-banners":
			return t`In-app banners`;
		case "email-consent":
			return t`Email consent`;
		case "email-suppressions":
			return t`Email suppressions`;
		case "policies":
			return t`Policies`;
		case "systems":
			return t`Systems`;
		case "system-access":
			return t`System access`;
		case "staff-api-keys":
			return t`Staff API keys`;
		case "audit-log":
			return t`Audit log`;
		case "automations":
			return t`Automations`;
		case "automation-runs":
			return t`Automation runs`;
	}
}

export function getStaffNavDescription(id: StaffNavId): string {
	switch (id) {
		case "overview":
			return t`Operational snapshot across revenue, usage, and support.`;
		case "triage":
			return t`Items needing staff attention across sales, support, and billing.`;
		case "support":
			return t`Customer support tickets, queues, and internal notes.`;
		case "workflow-sales":
			return t`Open commercial pipeline, unsigned offers, and shared client rooms.`;
		case "workflow-gtm":
			return t`Cluster tipping points, partner playbooks, media assets, and acquisition economics.`;
		case "workflow-renewals":
			return t`Expiring trials, plans, practitioner licences, and review deadlines.`;
		case "workflow-accounting":
			return t`MRR and usage summary, overdue receivables, and partner commissions.`;
		case "workflow-analytics":
			return t`AI chat quality ratings and per-account AI spend.`;
		case "workflow-access":
			return t`Staff, policies, API keys, support sessions, and the audit log.`;
		case "organisations":
			return t`Customer accounts, workspaces, stages, and sign-ups.`;
		case "people":
			return t`Users, roles, invitations, and account memberships.`;
		case "staff-members":
			return t`Staff directory with direct phone numbers and cal.com booking links used in customer sales data rooms.`;
		case "deals":
			return t`Commercial pipeline, stages, owners, and renewals.`;
		case "quotes":
			return t`Offers, order forms, and signature tracking.`;
		case "shared-workspaces":
			return t`Customer data rooms and shared onboarding spaces.`;
		case "resources":
			return t`Legal, security and assessment documents with versions and the public mirror.`;
		case "communications":
			return t`Announcement emails, automated lifecycle flows, consent ledger, and suppressions.`;
		case "subscriptions":
			return t`Plan tiers, seat counts, metered usage, and AI budgets.`;
		case "invoices":
			return t`Invoices, payment links, Mollie charges, and settlements.`;
		case "training":
			return t`Courses, completions, and facilitation licences.`;
		case "partners":
			return t`Partner organisations, referrals, discounts, and kickbacks.`;
		case "response-feedback":
			return t`Ratings and comments on AI chat responses.`;
		case "plans":
			return t`Tier definitions, free allowances, and list pricing.`;
		case "compliance":
			return t`Data subject requests, support access audit, and announcements.`;
		case "tickets":
			return t`Every support ticket as one table, across organisations.`;
		case "support-sessions":
			return t`Staff visits to customer workspaces that are open now.`;
		case "canned-replies":
			return t`Saved replies staff insert into a ticket with a shortcut.`;
		case "campaigns":
			return t`Announcement and lifecycle email campaigns.`;
		case "in-app-banners":
			return t`Banners shown inside the app.`;
		case "email-consent":
			return t`Email consent ledger per person.`;
		case "email-suppressions":
			return t`Addresses that no longer receive email.`;
		case "policies":
			return t`Named staff policies and who holds them.`;
		case "systems":
			return t`Company software stack, designated owners, access approvers, and review status.`;
		case "system-access":
			return t`Per-person access ledger across dembrane's company stack, with offboarding alerts and approval provenance.`;
		case "staff-api-keys":
			return t`Staff API keys, their scopes, and their expiry.`;
		case "audit-log":
			return t`Every audited staff action.`;
		case "automations":
			return t`Code-defined automations, their schedules, and their state.`;
		case "automation-runs":
			return t`Every automation run with its step trace.`;
	}
}

export function getStaffSectionTitle(
	section: StaffNavSectionId,
): string | null {
	switch (section) {
		case "top":
			return null;
		case "workflows":
			return t`Workflows`;
		case "objects":
			return t`Objects`;
	}
}

export function getStaffObjectFolderTitle(group: StaffObjectFolderId): string {
	switch (group) {
		case "accounts":
			return t`Accounts & CRM`;
		case "billing":
			return t`Billing`;
		case "support":
			return t`Support`;
		case "communications":
			return t`Communications`;
		case "content":
			return t`Content & training`;
		case "trust":
			return t`Trust & access`;
		case "automations":
			return t`Automations`;
	}
}

/** Splits section items into their domain folders, in folder order, skipping empty folders. */
export function groupStaffNavItems(
	items: readonly StaffNavItem[],
): readonly { group: StaffObjectFolderId; items: readonly StaffNavItem[] }[] {
	return STAFF_OBJECT_FOLDER_ORDER.map((group) => ({
		group,
		items: items.filter((item) => item.group === group),
	})).filter((entry) => entry.items.length > 0);
}

export function resolveStaffLegacyRedirect(
	tabOrPath: string,
	currentSearch?: string,
): string | null {
	const trimmed = tabOrPath.trim();
	if (!trimmed) return null;

	const withoutLocale = stripLanguagePrefix(trimmed);
	const hashIdx = withoutLocale.indexOf("#");
	const withoutHash =
		hashIdx >= 0 ? withoutLocale.slice(0, hashIdx) : withoutLocale;
	const queryIdx = withoutHash.indexOf("?");
	const rawPath = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
	const embeddedSearch = queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : "";
	const normalized = rawPath
		.replace(/^\/+/, "")
		.replace(/^(?:admin|staff)\/+/, "")
		.replace(/\/+$/, "");

	if (!(normalized in STAFF_LEGACY_TAB_REDIRECTS)) {
		return null;
	}

	const target = STAFF_LEGACY_TAB_REDIRECTS[normalized as StaffLegacyTabKey];
	const [targetPath, targetSearch = ""] = target.split("?");
	const targetParams = new URLSearchParams(targetSearch);
	const merged = new URLSearchParams(targetSearch);

	const cleanedCurrentSearch = (currentSearch ?? "").replace(/^\?/, "");
	const searchSources = [
		embeddedSearch,
		cleanedCurrentSearch && cleanedCurrentSearch !== embeddedSearch
			? cleanedCurrentSearch
			: "",
	];

	for (const source of searchSources) {
		if (!source) continue;
		const incoming = new URLSearchParams(source);
		for (const [key, value] of incoming.entries()) {
			if (targetParams.has(key)) continue;
			merged.append(key, value);
		}
	}

	const queryString = merged.toString();
	return queryString ? `${targetPath}?${queryString}` : targetPath;
}

export function staffSubjectFromMe(
	me:
		| {
				readonly is_staff?: boolean;
				readonly isStaff?: boolean;
				readonly policies?: readonly string[] | null;
				readonly staff_policies?: readonly string[] | null;
				readonly staffPolicies?: readonly string[] | null;
		  }
		| null
		| undefined,
): StaffAccessSubject | null {
	if (!me) return null;
	const isStaff = me.is_staff === true || me.isStaff === true;
	if (!isStaff) {
		return { is_staff: false, policies: [], staff_policies: [] };
	}
	const explicit = me.staff_policies ?? me.staffPolicies ?? me.policies;
	if (Array.isArray(explicit)) {
		return {
			is_staff: true,
			policies: explicit,
			staff_policies: explicit,
		};
	}
	return { is_staff: true };
}

export function resolveStaffPolicySet(
	subject: StaffAccessSubject | null | undefined,
): ReadonlySet<string> {
	if (!subject) return new Set();
	const explicit =
		subject.staff_policies ?? subject.staffPolicies ?? subject.policies;
	if (Array.isArray(explicit)) {
		return new Set(explicit);
	}
	if (subject.is_staff === true || subject.isStaff === true) {
		return new Set(STAFF_POLICIES);
	}
	return new Set();
}

export function canViewStaffNavItem(
	subject: StaffAccessSubject | null | undefined,
	item: StaffNavItem,
): boolean {
	if (!subject) return false;
	const policies = resolveStaffPolicySet(subject);
	const isStaffFlag =
		subject.is_staff === true || subject.isStaff === true || policies.size > 0;
	if (!isStaffFlag) return false;
	if (item.requiredPolicies.length === 0) return true;
	return item.requiredPolicies.some((policy) => policies.has(policy));
}

export function getVisibleStaffNavItems(
	subject?: StaffAccessSubject | null,
): readonly StaffNavItem[] {
	if (subject === undefined) return STAFF_NAV_ITEMS;
	return STAFF_NAV_ITEMS.filter((item) => canViewStaffNavItem(subject, item));
}

export function getVisibleStaffNavSections(
	subject?: StaffAccessSubject | null,
): readonly StaffNavSection[] {
	const visibleItems = getVisibleStaffNavItems(subject);
	const visibleIds = new Set(visibleItems.map((item) => item.id));
	return STAFF_NAV_SECTIONS.map((section) => ({
		...section,
		items: section.items.filter((item) => visibleIds.has(item.id)),
	})).filter((section) => section.items.length > 0);
}

export function getStaffNavCommandItems(
	subject?: StaffAccessSubject | null,
): readonly StaffCommandItem[] {
	return getVisibleStaffNavItems(subject).map((item) => ({
		icon: item.icon,
		id: `page:${item.id}`,
		keywords: item.keywords,
		kind: "page" as const,
		label: getStaffNavLabel(item.id),
		sectionLabel: getStaffSectionTitle(item.section) ?? t`Staff`,
		subtitle: getStaffNavDescription(item.id),
		to: item.to,
	}));
}

/**
 * Rewrites legacy `/admin` and `/admin/*` paths to `/staff/*` while preserving
 * legacy tab aliases, query parameters, and hash fragments.
 */
export function resolveAdminToStaffPath(
	pathname: string,
	search = "",
	hash = "",
): string {
	const withoutLocale = stripLanguagePrefix(pathname);
	const subPath = withoutLocale
		.replace(/^\/+/, "")
		.replace(/^admin(?:\/+|$)/, "")
		.replace(/\/+$/, "");

	if (!subPath) {
		return `/staff/overview${search}${hash}`;
	}

	const legacy = resolveStaffLegacyRedirect(subPath, search);
	if (legacy) {
		return `${legacy}${hash}`;
	}

	return `/staff/${subPath}${search}${hash}`;
}

export function findStaffNavItemByPath(
	pathname: string,
): StaffNavItem | undefined {
	const clean = stripLanguagePrefix(pathname)
		.replace(/\/+$/, "")
		.replace(/^\/admin(?=\/|$)/, "/staff");
	return STAFF_NAV_ITEMS.find(
		(item) => clean === item.to || clean.startsWith(`${item.to}/`),
	);
}
