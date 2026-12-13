import { useQuery } from "@tanstack/react-query";
import { apiJson } from "@/lib/apiJson";
import type { StaffBadgeColor } from "../views/types";

const BASE = "/v2/admin/crm/people";

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type PersonKind = "app_user" | "crm_contact";

export interface PersonOrgSummary {
	readonly org_id: string;
	readonly org_name: string;
	readonly role: string;
}

export interface PersonDirectoryItem {
	readonly person_id: string;
	readonly app_user_id: string | null;
	readonly display_name: string | null;
	readonly email: string;
	readonly kind: PersonKind;
	readonly organisations: readonly PersonOrgSummary[];
	readonly active_certifications_count: number;
	readonly open_tickets_count: number;
	readonly signed_documents_count: number;
	readonly created_at: string | null;
}

export interface PeopleListParams {
	readonly q?: string;
	readonly kind?: PersonKind;
	readonly org_id?: string;
}

export interface PeopleDirectoryResponse {
	readonly people: readonly PersonDirectoryItem[];
	readonly total: number;
}

export interface PersonSummary {
	readonly person_id: string;
	readonly app_user_id: string | null;
	readonly display_name: string | null;
	readonly email: string;
	readonly kind: PersonKind;
	readonly created_at: string | null;
}

export interface PersonOrganisationDetail {
	readonly org_id: string;
	readonly org_name: string;
	readonly account_stage: string | null;
	readonly role: string;
	readonly source: "org_membership" | "room_person";
	readonly labels: readonly string[];
	readonly other: string | null;
	readonly access_granted_at: string | null;
	readonly created_at: string | null;
}

export interface PersonWorkspaceDetail {
	readonly workspace_id: string;
	readonly workspace_name: string;
	readonly org_id: string;
	readonly org_name: string;
	readonly role: string;
	readonly created_at: string | null;
}

export interface PersonLicenseDetail {
	readonly id: string;
	readonly status: string | null;
	readonly certificate_code: string | null;
	readonly completed_at: string | null;
	readonly expires_at: string | null;
	readonly org_id: string | null;
	readonly org_name: string | null;
	readonly training_id: string | null;
	readonly created_at: string | null;
}

export interface PersonAttendanceDetail {
	readonly id: string;
	readonly session_id: string;
	readonly session_title: string | null;
	readonly starts_at: string | null;
	readonly ends_at: string | null;
	readonly status: string;
	readonly attended_at: string | null;
	readonly org_id: string | null;
	readonly org_name: string | null;
	readonly license_id: string | null;
	readonly notes: string | null;
}

export interface PersonDealDetail {
	readonly id: string;
	readonly org_id: string;
	readonly org_name: string;
	readonly name: string;
	readonly kind: string;
	readonly stage: string;
	readonly expected_value_cents: number | null;
	readonly expected_close_date: string | null;
	readonly created_at: string;
	readonly updated_at: string;
}

export interface PersonSignatureDetail {
	readonly id: string;
	readonly document_id: string;
	readonly document_title: string | null;
	readonly document_kind: string | null;
	readonly org_id: string;
	readonly org_name: string | null;
	readonly typed_name: string;
	readonly typed_role: string | null;
	readonly email: string;
	readonly method: string;
	readonly signed_at: string;
}

export interface PersonTaskDetail {
	readonly id: string;
	readonly org_id: string;
	readonly org_name: string | null;
	readonly document_id: string | null;
	readonly code: string | null;
	readonly title: string | null;
	readonly kind: string;
	readonly status: string;
	readonly due_on: string | null;
	readonly submitted_at: string | null;
	readonly created_at: string;
}

export interface PersonSupportTicketDetail {
	readonly id: string;
	readonly number: number | null;
	readonly subject: string;
	readonly status: string;
	readonly kind: string;
	readonly scope: string;
	readonly priority: string;
	readonly category: string | null;
	readonly org_id: string | null;
	readonly org_name: string | null;
	readonly workspace_id: string | null;
	readonly requester_user_id: string | null;
	readonly requester_email: string | null;
	readonly created_at: string;
	readonly updated_at: string;
	readonly resolved_at: string | null;
}

export interface PersonResponseFeedbackDetail {
	readonly id: string;
	readonly project_id: string | null;
	readonly rating: string;
	readonly reason: string | null;
	readonly comment: string | null;
	readonly chat_mode: string | null;
	readonly target_type: string;
	readonly target_id: string;
	readonly triage_status: string;
	readonly linked_ticket_id: string | null;
	readonly date_created: string | null;
}

export interface Person360 {
	readonly person: PersonSummary;
	readonly organisations: readonly PersonOrganisationDetail[];
	readonly workspaces: readonly PersonWorkspaceDetail[];
	readonly certifications: {
		readonly licenses: readonly PersonLicenseDetail[];
		readonly attendances: readonly PersonAttendanceDetail[];
	};
	readonly deals_and_documents: {
		readonly deals: readonly PersonDealDetail[];
		readonly signatures: readonly PersonSignatureDetail[];
		readonly tasks: readonly PersonTaskDetail[];
	};
	readonly support_tickets: readonly PersonSupportTicketDetail[];
	readonly response_feedback: readonly PersonResponseFeedbackDetail[];
}

export function isUuidString(
	value: string | null | undefined,
): value is string {
	return typeof value === "string" && UUID_RE.test(value.trim());
}

export function isRoomContactId(personId: string | null | undefined): boolean {
	return typeof personId === "string" && personId.trim().startsWith("room:");
}

export function resolvePersonCustomFieldEntityId(person: {
	readonly person_id: string;
	readonly app_user_id: string | null;
}): string | null {
	if (isUuidString(person.app_user_id)) {
		return person.app_user_id.trim();
	}
	if (!isRoomContactId(person.person_id) && isUuidString(person.person_id)) {
		return person.person_id.trim();
	}
	return null;
}

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function asString(value: unknown, fallback = ""): string {
	return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return fallback;
}

function asNullableNumber(value: unknown): number | null {
	if (value === null || value === undefined) return null;
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return null;
}

function normalizePersonKind(value: unknown, personId: string): PersonKind {
	if (value === "crm_contact" || isRoomContactId(personId)) {
		return "crm_contact";
	}
	return "app_user";
}

export function normalizePersonDirectoryItem(
	raw: unknown,
): PersonDirectoryItem {
	const rec = asRecord(raw);
	const personId = asString(rec.person_id ?? rec.id);
	const rawOrgs = Array.isArray(rec.organisations) ? rec.organisations : [];
	const organisations: PersonOrgSummary[] = rawOrgs.map((entry) => {
		const org = asRecord(entry);
		return {
			org_id: asString(org.org_id ?? org.id),
			org_name: asString(org.org_name ?? org.name, "Unnamed organisation"),
			role: asString(org.role, "member"),
		};
	});

	return {
		active_certifications_count: asNumber(rec.active_certifications_count, 0),
		app_user_id: asNullableString(rec.app_user_id),
		created_at: asNullableString(rec.created_at),
		display_name: asNullableString(rec.display_name),
		email: asString(rec.email),
		kind: normalizePersonKind(rec.kind, personId),
		open_tickets_count: asNumber(rec.open_tickets_count, 0),
		organisations,
		person_id: personId,
		signed_documents_count: asNumber(rec.signed_documents_count, 0),
	};
}

export function normalizePeopleDirectoryResponse(
	payload: unknown,
): PeopleDirectoryResponse {
	if (Array.isArray(payload)) {
		const people = payload.map(normalizePersonDirectoryItem);
		return { people, total: people.length };
	}
	const rec = asRecord(payload);
	const rawList = Array.isArray(rec.people)
		? rec.people
		: Array.isArray(rec.items)
			? rec.items
			: [];
	const people = rawList.map(normalizePersonDirectoryItem);
	return {
		people,
		total: asNumber(rec.total, people.length),
	};
}

export function normalizePerson360(payload: unknown): Person360 {
	const root = asRecord(payload);
	const personRec = asRecord(root.person ?? root);
	const personId = asString(personRec.person_id ?? personRec.id);

	const person: PersonSummary = {
		app_user_id: asNullableString(personRec.app_user_id),
		created_at: asNullableString(personRec.created_at),
		display_name: asNullableString(personRec.display_name),
		email: asString(personRec.email),
		kind: normalizePersonKind(personRec.kind, personId),
		person_id: personId,
	};

	const organisations: PersonOrganisationDetail[] = (
		Array.isArray(root.organisations) ? root.organisations : []
	).map((entry) => {
		const org = asRecord(entry);
		const labels = Array.isArray(org.labels)
			? org.labels.filter((item): item is string => typeof item === "string")
			: [];
		return {
			access_granted_at: asNullableString(org.access_granted_at),
			account_stage: asNullableString(org.account_stage),
			created_at: asNullableString(org.created_at),
			labels,
			org_id: asString(org.org_id ?? org.id),
			org_name: asString(org.org_name ?? org.name, "Unnamed organisation"),
			other: asNullableString(org.other),
			role: asString(org.role, "member"),
			source: org.source === "room_person" ? "room_person" : "org_membership",
		};
	});

	const workspaces: PersonWorkspaceDetail[] = (
		Array.isArray(root.workspaces) ? root.workspaces : []
	).map((entry) => {
		const ws = asRecord(entry);
		return {
			created_at: asNullableString(ws.created_at),
			org_id: asString(ws.org_id),
			org_name: asString(ws.org_name, "Unnamed organisation"),
			role: asString(ws.role, "member"),
			workspace_id: asString(ws.workspace_id ?? ws.id),
			workspace_name: asString(
				ws.workspace_name ?? ws.name,
				"Unnamed workspace",
			),
		};
	});

	const certRec = asRecord(root.certifications);
	const licenses: PersonLicenseDetail[] = (
		Array.isArray(certRec.licenses) ? certRec.licenses : []
	).map((entry) => {
		const lic = asRecord(entry);
		return {
			certificate_code: asNullableString(lic.certificate_code),
			completed_at: asNullableString(lic.completed_at),
			created_at: asNullableString(lic.created_at),
			expires_at: asNullableString(lic.expires_at),
			id: asString(lic.id),
			org_id: asNullableString(lic.org_id),
			org_name: asNullableString(lic.org_name),
			status: asNullableString(lic.status),
			training_id: asNullableString(lic.training_id),
		};
	});

	const attendances: PersonAttendanceDetail[] = (
		Array.isArray(certRec.attendances) ? certRec.attendances : []
	).map((entry) => {
		const att = asRecord(entry);
		return {
			attended_at: asNullableString(att.attended_at),
			ends_at: asNullableString(att.ends_at),
			id: asString(att.id),
			license_id: asNullableString(att.license_id),
			notes: asNullableString(att.notes),
			org_id: asNullableString(att.org_id),
			org_name: asNullableString(att.org_name),
			session_id: asString(att.session_id),
			session_title: asNullableString(att.session_title),
			starts_at: asNullableString(att.starts_at),
			status: asString(att.status, "registered"),
		};
	});

	const dealsRec = asRecord(root.deals_and_documents);
	const deals: PersonDealDetail[] = (
		Array.isArray(dealsRec.deals) ? dealsRec.deals : []
	).map((entry) => {
		const deal = asRecord(entry);
		return {
			created_at: asString(deal.created_at),
			expected_close_date: asNullableString(deal.expected_close_date),
			expected_value_cents: asNullableNumber(deal.expected_value_cents),
			id: asString(deal.id),
			kind: asString(deal.kind, "plan"),
			name: asString(deal.name, "Untitled deal"),
			org_id: asString(deal.org_id),
			org_name: asString(deal.org_name, "Unnamed organisation"),
			stage: asString(deal.stage, "prospect"),
			updated_at: asString(deal.updated_at),
		};
	});

	const signatures: PersonSignatureDetail[] = (
		Array.isArray(dealsRec.signatures) ? dealsRec.signatures : []
	).map((entry) => {
		const sig = asRecord(entry);
		return {
			document_id: asString(sig.document_id),
			document_kind: asNullableString(sig.document_kind),
			document_title: asNullableString(sig.document_title),
			email: asString(sig.email),
			id: asString(sig.id),
			method: asString(sig.method, "typed"),
			org_id: asString(sig.org_id),
			org_name: asNullableString(sig.org_name),
			signed_at: asString(sig.signed_at),
			typed_name: asString(sig.typed_name),
			typed_role: asNullableString(sig.typed_role),
		};
	});

	const tasks: PersonTaskDetail[] = (
		Array.isArray(dealsRec.tasks) ? dealsRec.tasks : []
	).map((entry) => {
		const task = asRecord(entry);
		return {
			code: asNullableString(task.code),
			created_at: asString(task.created_at),
			document_id: asNullableString(task.document_id),
			due_on: asNullableString(task.due_on),
			id: asString(task.id),
			kind: asString(task.kind, "task"),
			org_id: asString(task.org_id),
			org_name: asNullableString(task.org_name),
			status: asString(task.status, "open"),
			submitted_at: asNullableString(task.submitted_at),
			title: asNullableString(task.title),
		};
	});

	const supportTickets: PersonSupportTicketDetail[] = (
		Array.isArray(root.support_tickets) ? root.support_tickets : []
	).map((entry) => {
		const ticket = asRecord(entry);
		return {
			category: asNullableString(ticket.category),
			created_at: asString(ticket.created_at),
			id: asString(ticket.id),
			kind: asString(ticket.kind, "request"),
			number: asNullableNumber(ticket.number),
			org_id: asNullableString(ticket.org_id),
			org_name: asNullableString(ticket.org_name),
			priority: asString(ticket.priority, "normal"),
			requester_email: asNullableString(ticket.requester_email),
			requester_user_id: asNullableString(ticket.requester_user_id),
			resolved_at: asNullableString(ticket.resolved_at),
			scope: asString(ticket.scope, "account"),
			status: asString(ticket.status, "waiting_on_dembrane"),
			subject: asString(ticket.subject, "Support request"),
			updated_at: asString(ticket.updated_at),
			workspace_id: asNullableString(ticket.workspace_id),
		};
	});

	const responseFeedback: PersonResponseFeedbackDetail[] = (
		Array.isArray(root.response_feedback) ? root.response_feedback : []
	).map((entry) => {
		const fb = asRecord(entry);
		return {
			chat_mode: asNullableString(fb.chat_mode),
			comment: asNullableString(fb.comment),
			date_created: asNullableString(fb.date_created),
			id: asString(fb.id),
			linked_ticket_id: asNullableString(fb.linked_ticket_id),
			project_id: asNullableString(fb.project_id),
			rating: asString(fb.rating, "neutral"),
			reason: asNullableString(fb.reason),
			target_id: asString(fb.target_id),
			target_type: asString(fb.target_type, "message"),
			triage_status: asString(fb.triage_status, "open"),
		};
	});

	return {
		certifications: {
			attendances,
			licenses,
		},
		deals_and_documents: {
			deals,
			signatures,
			tasks,
		},
		organisations,
		person,
		response_feedback: responseFeedback,
		support_tickets: supportTickets,
		workspaces,
	};
}

export const staffPeopleKeys = {
	all: ["v2", "admin", "crm", "people"] as const,
	detail: (personId: string) =>
		["v2", "admin", "crm", "people", "detail", personId] as const,
	list: (params?: PeopleListParams) =>
		[
			"v2",
			"admin",
			"crm",
			"people",
			"list",
			params?.q ?? "",
			params?.kind ?? "",
			params?.org_id ?? "",
		] as const,
};

export function useCrmPeople(params?: PeopleListParams, enabled = true) {
	return useQuery({
		enabled,
		queryFn: async () => {
			const search = new URLSearchParams();
			if (params?.q?.trim()) search.set("q", params.q.trim());
			if (params?.kind) search.set("kind", params.kind);
			if (params?.org_id?.trim()) search.set("org_id", params.org_id.trim());
			const suffix = search.toString() ? `?${search.toString()}` : "";
			const payload = await apiJson<unknown>(`${BASE}${suffix}`);
			return normalizePeopleDirectoryResponse(payload);
		},
		queryKey: staffPeopleKeys.list(params),
		staleTime: 30_000,
	});
}

export function usePerson360(personId: string | undefined, enabled = true) {
	const trimmed = personId?.trim() ?? "";
	return useQuery({
		enabled: enabled && trimmed.length > 0,
		queryFn: async () => {
			const payload = await apiJson<unknown>(
				`${BASE}/${encodeURIComponent(trimmed)}`,
			);
			return normalizePerson360(payload);
		},
		queryKey: staffPeopleKeys.detail(trimmed),
		staleTime: 30_000,
	});
}

// ---------------------------------------------------------------------------
// Formatting & badge helpers
// ---------------------------------------------------------------------------

export function personKindLabel(kind: PersonKind): string {
	return kind === "crm_contact" ? "CRM contact" : "App user";
}

export function personKindBadgeColor(kind: PersonKind): StaffBadgeColor {
	return kind === "crm_contact" ? "gray" : "primary";
}

const ROLE_LABELS: Record<string, string> = {
	admin: "Admin",
	ai_lead: "AI lead",
	billing: "Billing",
	ciso: "CISO",
	contract_purchasing: "Procurement",
	dpo: "DPO",
	editor: "Editor",
	facilitator: "Facilitator",
	go_ahead: "Decision maker",
	it_admin: "IT admin",
	it_security: "IT security",
	member: "Member",
	owner: "Owner",
	privacy_ai: "Privacy & AI",
	security_it: "Security & IT",
	viewer: "Viewer",
};

const KNOWN_ACRONYMS = new Set([
	"ai",
	"ciso",
	"dpa",
	"dpia",
	"dpo",
	"gdpr",
	"gibit",
	"iso",
	"it",
]);

export function formatRoleLabel(rawRole: string): string {
	const trimmed = rawRole.trim();
	if (!trimmed) return "Member";
	return trimmed
		.split(",")
		.map((part) => {
			const token = part.trim();
			const known = ROLE_LABELS[token.toLowerCase()];
			if (known) return known;
			const words = token
				.replace(/[_-]+/g, " ")
				.trim()
				.split(/\s+/)
				.filter(Boolean);
			if (words.length === 0) return "Member";
			return words
				.map((word, idx) => {
					const lower = word.toLowerCase();
					if (KNOWN_ACRONYMS.has(lower)) return lower.toUpperCase();
					return idx === 0
						? lower.charAt(0).toUpperCase() + lower.slice(1)
						: lower;
				})
				.join(" ");
		})
		.join(", ");
}

export function roleBadgeColor(rawRole: string): StaffBadgeColor {
	const lower = rawRole.toLowerCase();
	if (lower.includes("owner") || lower.includes("admin")) return "primary";
	if (
		lower.includes("go_ahead") ||
		lower.includes("contract_purchasing") ||
		lower.includes("billing")
	) {
		return "limeYellow";
	}
	if (lower.includes("privacy") || lower.includes("security")) return "green";
	return "gray";
}

export function isActiveLicense(
	license: Pick<PersonLicenseDetail, "status" | "expires_at">,
	now = new Date(),
): boolean {
	const status = (license.status ?? "active").toLowerCase();
	if (status === "revoked" || status === "expired" || status === "cancelled") {
		return false;
	}
	if (license.expires_at) {
		const exp = new Date(license.expires_at);
		if (!Number.isNaN(exp.getTime()) && exp.getTime() < now.getTime()) {
			return false;
		}
	}
	return status === "active" || status === "completed" || status === "granted";
}

export function licenseStatusBadgeColor(
	status: string | null | undefined,
): StaffBadgeColor {
	const lower = (status ?? "").toLowerCase();
	if (lower === "active" || lower === "completed" || lower === "granted") {
		return "green";
	}
	if (lower === "revoked" || lower === "cancelled") return "red";
	if (lower === "in_progress" || lower === "pending") return "limeYellow";
	return "gray";
}

export function formatStatusText(raw: string | null | undefined): string {
	if (!raw) return "Unknown";
	const cleaned = raw.replace(/[_-]+/g, " ").trim();
	if (!cleaned) return "Unknown";
	return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function ticketStatusBadgeColor(status: string): StaffBadgeColor {
	const lower = status.toLowerCase();
	if (lower === "waiting_on_dembrane" || lower === "open") return "red";
	if (lower === "waiting_on_customer") return "limeYellow";
	if (lower === "resolved" || lower === "closed") return "green";
	return "gray";
}

export function dealStageBadgeColor(stage: string): StaffBadgeColor {
	const lower = stage.toLowerCase();
	if (lower === "won" || lower === "active") return "green";
	if (lower === "lost") return "red";
	if (lower === "negotiation" || lower === "proposal") return "primary";
	if (lower === "qualified") return "limeYellow";
	return "gray";
}

export function formatShortDate(iso: string | null | undefined): string {
	if (!iso) return "Not set";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(
		parsed,
	);
}

export function formatEurCents(cents: number | null | undefined): string {
	if (cents === null || cents === undefined) return "Not set";
	return new Intl.NumberFormat("en-GB", {
		currency: "EUR",
		maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
		style: "currency",
	}).format(cents / 100);
}
