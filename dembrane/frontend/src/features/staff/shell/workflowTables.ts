import {
	getStaffNavLabel,
	getVisibleStaffNavItems,
	STAFF_NAV_BY_ID,
	type StaffAccessSubject,
	type StaffNavId,
	type StaffNavItem,
} from "./navConfig";

type WorkflowId = Extract<
	StaffNavId,
	`workflow-${string}` | "communications" | "support"
>;
type TableId = Exclude<StaffNavId, WorkflowId | "overview" | "triage">;

// A table can contain several record types, for example training courses and
// their sessions. Each type belongs to exactly one table and inherits its grants.
export const STAFF_TABLE_KEYS = {
	"audit-log": ["audit_event"],
	"automation-runs": ["automation_run"],
	automations: ["automation"],
	campaigns: ["campaign"],
	"canned-replies": ["support_macro"],
	compliance: ["compliance"],
	deals: ["deal"],
	"email-consent": ["email_consent"],
	"email-suppressions": ["email_suppression"],
	"in-app-banners": ["in_app_banner"],
	invoices: ["invoice"],
	organisations: ["organisation"],
	partners: ["partner", "commission"],
	people: ["person"],
	plans: ["plan"],
	policies: ["staff_policy"],
	"policy-grants": ["staff_policy_grant"],
	quotes: ["quote"],
	resources: ["resource"],
	"response-feedback": ["feedback"],
	"shared-workspaces": ["shared_workspace"],
	"staff-api-keys": ["staff_api_key"],
	"staff-members": ["staff_member"],
	subscriptions: ["subscription"],
	"support-sessions": ["support_session"],
	"system-access": ["company_system_access"],
	systems: ["company_system"],
	tickets: ["ticket"],
	training: [
		"training",
		"training_session",
		"practitioner",
		"training_offering",
	],
} satisfies Record<TableId, string[]>;

const tableByKey = new Map(
	Object.entries(STAFF_TABLE_KEYS).flatMap(([id, keys]) =>
		keys.map((key) => [key, STAFF_NAV_BY_ID[id as TableId]] as const),
	),
);
export function tableForRecord(key: string) {
	return tableByKey.get(key);
}

// Membership adds a shortcut only. The table route, permissions, saved views
// and record IDs are shared across every workflow that uses it.
export const STAFF_WORKFLOW_TABLES = {
	communications: [
		"campaigns",
		"in-app-banners",
		"email-consent",
		"email-suppressions",
		"resources",
	],
	support: [
		"tickets",
		"people",
		"organisations",
		"canned-replies",
		"support-sessions",
		"staff-members",
		"response-feedback",
	],
	"workflow-access": [
		"staff-members",
		"policies",
		"policy-grants",
		"systems",
		"system-access",
		"staff-api-keys",
		"support-sessions",
		"audit-log",
		"compliance",
	],
	"workflow-accounting": [
		"invoices",
		"subscriptions",
		"plans",
		"partners",
		"organisations",
	],
	"workflow-analytics": [
		"response-feedback",
		"subscriptions",
		"organisations",
		"plans",
	],
	"workflow-gtm": ["organisations", "people", "partners", "deals", "resources"],
	"workflow-renewals": [
		"subscriptions",
		"organisations",
		"deals",
		"training",
		"compliance",
	],
	"workflow-sales": [
		"deals",
		"quotes",
		"organisations",
		"people",
		"shared-workspaces",
		"resources",
	],
} as const satisfies Record<WorkflowId, readonly TableId[]>;

const TOOLS: readonly TableId[] = ["automations", "automation-runs"];

// A grant is a record in its own right. Search by either side of the
// relationship as well as by the name of the table.
export const STAFF_JUNCTIONS = {
	"policy-grants": {
		from: "staff-members",
		key: STAFF_TABLE_KEYS["policy-grants"][0],
		to: "policies",
	},
	"system-access": {
		from: "staff-members",
		key: STAFF_TABLE_KEYS["system-access"][0],
		to: "systems",
	},
} as const satisfies Partial<
	Record<TableId, { from: TableId; to: TableId; key: string }>
>;

export function matchesTable(item: StaffNavItem, query: string) {
	const junction = Object.entries(STAFF_JUNCTIONS).find(
		([id]) => id === item.id,
	)?.[1];
	const terms = [getStaffNavLabel(item.id), item.id, ...item.keywords];
	if (junction)
		terms.push(
			junction.key,
			getStaffNavLabel(junction.from),
			getStaffNavLabel(junction.to),
		);
	const words = terms.join(" ").toLowerCase();
	return query
		.trim()
		.toLowerCase()
		.split(/\s+/)
		.every((word) => words.includes(word));
}

function slug(item: StaffNavItem) {
	return item.id.replace(/^workflow-/, "");
}

export function tableShortcut(workflow: StaffNavItem, table: StaffNavItem) {
	return `${table.to}?workflow=${slug(workflow)}`;
}

export function staffNavigation(
	subject: StaffAccessSubject | null,
	activeId?: StaffNavId,
	hint?: string | null,
) {
	const visible = getVisibleStaffNavItems(subject);
	const top = visible.filter((item) => item.section === "top");
	const workflows = visible.filter((item) => item.section === "workflows");
	const tables = visible.filter((item) => item.section === "objects");
	const active = visible.find((item) => item.id === activeId);
	const tools = tables.filter((item) => TOOLS.includes(item.id as TableId));
	const tablesFor = (job: StaffNavItem): readonly TableId[] =>
		STAFF_WORKFLOW_TABLES[job.id as WorkflowId];
	const candidates =
		active?.section === "objects"
			? workflows.filter(
					(job) =>
						tablesFor(job).some((id) => id === active.id) ||
						tools.includes(active),
				)
			: [];
	// Never trust the query string to grant a shortcut or invent a parent.
	const workflow =
		active?.section === "workflows"
			? active
			: (candidates.find((job) => slug(job) === hint) ??
				(active && tools.includes(active) ? undefined : candidates[0]));
	const related = workflow
		? tablesFor(workflow).flatMap((id) =>
				tables.filter((item) => item.id === id),
			)
		: [];
	return { active, related, tables, tools, top, workflow, workflows };
}
