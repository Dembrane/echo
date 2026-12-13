import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { apiJson } from "@/lib/apiJson";
import { ensureOk } from "@/lib/errors/read";

const BASE = "/v2/admin/crm";

async function adminPutJson<T>(path: string, body: unknown): Promise<T> {
	const res = await fetch(`${API_BASE_URL}${path}`, {
		body: JSON.stringify(body),
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		method: "PUT",
	});
	await ensureOk(res);
	const text = await res.text();
	return (text ? JSON.parse(text) : { ok: true }) as T;
}

export type ComplianceStatus =
	| "active"
	| "in_review"
	| "expiring"
	| "expired"
	| "not_started"
	| "waived";

export interface ComplianceFrameworkSpec {
	key: string;
	label: string;
	description: string;
}

export const COMPLIANCE_FRAMEWORKS: readonly ComplianceFrameworkSpec[] = [
	{
		description: "Data processing agreement (Article 28 GDPR)",
		key: "dpa",
		label: "DPA",
	},
	{
		description: "Dutch municipal IT purchasing terms",
		key: "gibit",
		label: "GIBIT",
	},
	{
		description: "Data protection impact assessment",
		key: "dpia",
		label: "DPIA",
	},
	{
		description: "EU AI Act risk and transparency obligations",
		key: "ai_act",
		label: "AI Act",
	},
	{
		description: "Baseline information security and ISO 27001",
		key: "bio_iso27001",
		label: "BIO / ISO 27001",
	},
	{
		description: "EU data hosting and storage guarantees",
		key: "data_residency",
		label: "Data residency",
	},
	{
		description: "Subprocessor register and change notification",
		key: "subprocessor_notice",
		label: "Subprocessor notice",
	},
] as const;

export interface ComplianceDocumentOption {
	id: string;
	title: string;
	kind?: string | null;
	status?: string | null;
	signed_at?: string | null;
	url?: string | null;
}

export interface ComplianceRecord {
	id: string | null;
	org_id: string;
	framework: string;
	status: ComplianceStatus;
	document_id: string | null;
	document_title: string | null;
	document_status: string | null;
	document_url: string | null;
	external_url: string | null;
	owner_email: string | null;
	effective_at: string | null;
	expires_at: string | null;
	notes: string | null;
	updated_by: string | null;
	updated_at: string | null;
}

export interface OrgComplianceResponse {
	records: ComplianceRecord[];
	documents: ComplianceDocumentOption[];
}

export interface UpsertCompliancePayload {
	orgId: string;
	framework: string;
	status: ComplianceStatus;
	owner_email?: string | null;
	effective_at?: string | null;
	expires_at?: string | null;
	document_id?: string | null;
	external_url?: string | null;
	notes?: string | null;
}

export interface OrgDealRecord {
	id: string;
	org_id: string;
	org_name: string | null;
	name: string;
	kind: string;
	stage: string;
	owner_user_id: string | null;
	owner_email: string | null;
	owner_name: string | null;
	expected_value_cents: number | null;
	expected_close_date: string | null;
	partner_org_id: string | null;
	partner_org_name: string | null;
	lost_reason: string | null;
	notes: string | null;
	created_at: string | null;
	updated_at: string | null;
}

export interface CreateOrgDealPayload {
	org_id: string;
	name: string;
	kind: string;
	stage: string;
	expected_value_cents?: number | null;
	expected_close_date?: string | null;
	notes?: string | null;
}

export interface CrmNoteRecord {
	id: string;
	org_id: string;
	deal_id: string | null;
	deal_name: string | null;
	body: string;
	pinned: boolean;
	author_user_id: string | null;
	author_name: string | null;
	author_email: string | null;
	created_at: string;
}

export interface CreateCrmNotePayload {
	orgId: string;
	body: string;
	deal_id?: string | null;
	pinned?: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === "object"
		? (value as Record<string, unknown>)
		: {};
}

function asString(value: unknown): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

function asNullableNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return null;
}

function normalizeComplianceStatus(raw: unknown): ComplianceStatus {
	switch (raw) {
		case "active":
		case "in_review":
		case "expiring":
		case "expired":
		case "not_started":
		case "waived":
			return raw;
		default:
			return "not_started";
	}
}

export function canonicalFrameworkKey(raw: string): string {
	const cleaned = raw
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "_")
		.replace(/^_|_$/g, "");
	if (
		cleaned === "bio" ||
		cleaned === "iso27001" ||
		cleaned === "iso_27001" ||
		cleaned === "bio_iso_27001"
	) {
		return "bio_iso27001";
	}
	if (cleaned === "subprocessors" || cleaned === "subprocessor") {
		return "subprocessor_notice";
	}
	return cleaned;
}

function normalizeComplianceRecord(
	raw: unknown,
	fallbackOrgId: string,
): ComplianceRecord {
	const r = asRecord(raw);
	const docObj = asRecord(r.document ?? r.account_document);
	return {
		document_id: asString(r.document_id) ?? asString(docObj.id),
		document_status: asString(r.document_status) ?? asString(docObj.status),
		document_title: asString(r.document_title) ?? asString(docObj.title),
		document_url:
			asString(r.document_url) ??
			asString(docObj.signed_pdf_url) ??
			asString(docObj.file_url) ??
			asString(docObj.url),
		effective_at: asString(r.effective_at),
		expires_at: asString(r.expires_at),
		external_url: asString(r.external_url),
		framework: canonicalFrameworkKey(asString(r.framework) ?? "dpa"),
		id: asString(r.id),
		notes: asString(r.notes),
		org_id: asString(r.org_id) ?? fallbackOrgId,
		owner_email: asString(r.owner_email),
		status: normalizeComplianceStatus(r.status),
		updated_at: asString(r.updated_at),
		updated_by: asString(r.updated_by),
	};
}

function normalizeComplianceResponse(
	payload: unknown,
	orgId: string,
): OrgComplianceResponse {
	let rawRecords: unknown[] = [];
	let rawDocs: unknown[] = [];

	if (Array.isArray(payload)) {
		rawRecords = payload;
	} else {
		const root = asRecord(payload);
		const candidate =
			root.records ?? root.compliance ?? root.items ?? root.frameworks;
		if (Array.isArray(candidate)) {
			rawRecords = candidate;
		}
		const docsCandidate = root.documents ?? root.account_documents;
		if (Array.isArray(docsCandidate)) {
			rawDocs = docsCandidate;
		}
	}

	const documents: ComplianceDocumentOption[] = rawDocs
		.map((item): ComplianceDocumentOption | null => {
			const d = asRecord(item);
			const id = asString(d.id);
			if (!id) return null;
			return {
				id,
				kind: asString(d.kind),
				signed_at: asString(d.signed_at),
				status: asString(d.status),
				title: asString(d.title) ?? "Account document",
				url:
					asString(d.signed_pdf_url) ?? asString(d.file_url) ?? asString(d.url),
			};
		})
		.filter((doc): doc is ComplianceDocumentOption => doc !== null);

	return {
		documents,
		records: rawRecords.map((item) => normalizeComplianceRecord(item, orgId)),
	};
}

function normalizeDealRecord(raw: unknown): OrgDealRecord {
	const r = asRecord(raw);
	return {
		created_at: asString(r.created_at),
		expected_close_date: asString(r.expected_close_date),
		expected_value_cents: asNullableNumber(r.expected_value_cents),
		id: asString(r.id) ?? "",
		kind: asString(r.kind) ?? "plan",
		lost_reason: asString(r.lost_reason),
		name: asString(r.name) ?? "Untitled deal",
		notes: asString(r.notes),
		org_id: asString(r.org_id) ?? "",
		org_name: asString(r.org_name) ?? asString(r.organisation_name),
		owner_email: asString(r.owner_email),
		owner_name: asString(r.owner_name),
		owner_user_id: asString(r.owner_user_id),
		partner_org_id: asString(r.partner_org_id),
		partner_org_name: asString(r.partner_org_name),
		stage: asString(r.stage) ?? "prospect",
		updated_at: asString(r.updated_at),
	};
}

function normalizeDealsList(payload: unknown): OrgDealRecord[] {
	let rawList: unknown[] = [];
	if (Array.isArray(payload)) {
		rawList = payload;
	} else {
		const root = asRecord(payload);
		const candidate = root.deals ?? root.items;
		if (Array.isArray(candidate)) {
			rawList = candidate;
		}
	}
	return rawList.map(normalizeDealRecord);
}

function normalizeCrmNoteRecord(
	raw: unknown,
	fallbackOrgId: string,
): CrmNoteRecord {
	const r = asRecord(raw);
	return {
		author_email: asString(r.author_email),
		author_name: asString(r.author_name),
		author_user_id: asString(r.author_user_id),
		body: asString(r.body) ?? "",
		created_at: asString(r.created_at) ?? new Date(0).toISOString(),
		deal_id: asString(r.deal_id),
		deal_name: asString(r.deal_name),
		id: asString(r.id) ?? "",
		org_id: asString(r.org_id) ?? fallbackOrgId,
		pinned: Boolean(r.pinned),
	};
}

function normalizeCrmNotesList(
	payload: unknown,
	fallbackOrgId: string,
): CrmNoteRecord[] {
	let rawList: unknown[] = [];
	if (Array.isArray(payload)) {
		rawList = payload;
	} else {
		const root = asRecord(payload);
		if (Array.isArray(root.notes)) {
			rawList = root.notes;
		}
	}
	return rawList.map((entry) => normalizeCrmNoteRecord(entry, fallbackOrgId));
}

export const org360Keys = {
	compliance: (orgId: string) =>
		["v2", "admin", "crm", "orgs", orgId, "compliance"] as const,
	deals: (orgId: string) =>
		["v2", "admin", "crm", "deals", "org", orgId] as const,
	notes: (orgId: string, dealId?: string) =>
		dealId
			? (["v2", "admin", "crm", "orgs", orgId, "notes", { dealId }] as const)
			: (["v2", "admin", "crm", "orgs", orgId, "notes"] as const),
	notesRoot: (orgId: string) =>
		["v2", "admin", "crm", "orgs", orgId, "notes"] as const,
	orgWorkspaces: (orgId: string) =>
		["v2", "admin", "orgs", orgId, "workspaces"] as const,
	workspaceMembers: (workspaceId: string) =>
		["v2", "admin", "workspaces", workspaceId, "members"] as const,
};

export interface OrgWorkspaceSummary {
	id: string;
	name: string;
	allow_support_access?: boolean;
	tier?: string | null;
}

export interface WorkspaceMemberRecord {
	membership_id: string;
	user_id: string;
	display_name: string | null;
	email: string | null;
	role: string;
}

export interface ChangeWorkspaceAdminPayload {
	workspaceId: string;
	membershipId: string;
}

export interface ResetWorkspaceUsagePayload {
	workspaceId: string;
	reason: string;
}

export function useOrgCompliance(orgId: string) {
	return useQuery({
		enabled: Boolean(orgId),
		queryFn: async () => {
			const res = await apiJson<unknown>(
				`${BASE}/orgs/${encodeURIComponent(orgId)}/compliance`,
			);
			return normalizeComplianceResponse(res, orgId);
		},
		queryKey: org360Keys.compliance(orgId),
		staleTime: 30_000,
	});
}

export function useUpsertOrgCompliance() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			orgId,
			framework,
			...payload
		}: UpsertCompliancePayload) => {
			const res = await adminPutJson<unknown>(
				`${BASE}/orgs/${encodeURIComponent(orgId)}/compliance/${encodeURIComponent(framework)}`,
				payload,
			);
			const r = asRecord(res);
			return normalizeComplianceRecord(r.record ?? r.compliance ?? res, orgId);
		},
		onSuccess: (_data, variables) => {
			void qc.invalidateQueries({
				queryKey: org360Keys.compliance(variables.orgId),
			});
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "compliance"],
			});
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "crm", "organisations"],
			});
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "crm", "deals"],
			});
		},
	});
}

export function useOrgDeals(orgId: string) {
	return useQuery({
		enabled: Boolean(orgId),
		queryFn: async () => {
			const q = new URLSearchParams({ org_id: orgId });
			const res = await apiJson<unknown>(`${BASE}/deals?${q}`);
			return normalizeDealsList(res);
		},
		queryKey: org360Keys.deals(orgId),
		staleTime: 30_000,
	});
}

export function useCreateOrgDeal() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: CreateOrgDealPayload) => {
			const res = await apiJson<unknown>(`${BASE}/deals`, {
				body: payload,
				method: "POST",
			});
			const r = asRecord(res);
			return normalizeDealRecord(r.deal ?? res);
		},
		onSuccess: (_data, variables) => {
			void qc.invalidateQueries({
				queryKey: org360Keys.deals(variables.org_id),
			});
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "crm", "deals"],
			});
		},
	});
}

export function useCrmNotes(
	orgId: string,
	dealId?: string,
	opts?: { enabled?: boolean },
) {
	return useQuery({
		enabled: Boolean(orgId) && (opts?.enabled ?? true),
		queryFn: async () => {
			const search = dealId
				? `?${new URLSearchParams({ deal_id: dealId }).toString()}`
				: "";
			const res = await apiJson<unknown>(
				`${BASE}/orgs/${encodeURIComponent(orgId)}/notes${search}`,
			);
			return normalizeCrmNotesList(res, orgId);
		},
		queryKey: org360Keys.notes(orgId, dealId),
		staleTime: 15_000,
	});
}

export function useCreateCrmNote() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			orgId,
			body,
			deal_id,
			pinned,
		}: CreateCrmNotePayload) => {
			const res = await apiJson<unknown>(
				`${BASE}/orgs/${encodeURIComponent(orgId)}/notes`,
				{
					body: {
						body,
						...(deal_id !== undefined ? { deal_id } : {}),
						...(pinned !== undefined ? { pinned } : {}),
					},
					method: "POST",
				},
			);
			const r = asRecord(res);
			return normalizeCrmNoteRecord(r.note ?? res, orgId);
		},
		onSuccess: (_data, variables) => {
			void qc.invalidateQueries({
				queryKey: org360Keys.notesRoot(variables.orgId),
			});
		},
	});
}

export function useOrgWorkspaces(orgId: string, opts?: { enabled?: boolean }) {
	return useQuery({
		enabled: Boolean(orgId) && (opts?.enabled ?? true),
		queryFn: async () => {
			const res = await apiJson<unknown>(
				`/v2/admin/orgs/${encodeURIComponent(orgId)}/workspaces`,
			);
			const root = asRecord(res);
			const list = Array.isArray(root.workspaces)
				? root.workspaces
				: Array.isArray(res)
					? res
					: [];
			return list.reduce<OrgWorkspaceSummary[]>((acc, item) => {
				const r = asRecord(item);
				const id = asString(r.id ?? r.workspace_id);
				if (!id) return acc;
				acc.push({
					allow_support_access:
						typeof r.allow_support_access === "boolean"
							? r.allow_support_access
							: undefined,
					id,
					name: asString(r.name ?? r.workspace_name) ?? id,
					tier: asString(r.tier),
				});
				return acc;
			}, []);
		},
		queryKey: org360Keys.orgWorkspaces(orgId),
		staleTime: 30_000,
	});
}

export function useWorkspaceMembers(
	workspaceId: string | null | undefined,
	opts?: { enabled?: boolean },
) {
	const id = workspaceId ?? "";
	return useQuery({
		enabled: Boolean(id) && (opts?.enabled ?? true),
		queryFn: async () => {
			const res = await apiJson<unknown>(
				`/v2/admin/workspaces/${encodeURIComponent(id)}/members`,
			);
			const list = Array.isArray(res) ? res : [];
			return list.reduce<WorkspaceMemberRecord[]>((acc, item) => {
				const r = asRecord(item);
				const membershipId = asString(r.membership_id);
				const userId = asString(r.user_id);
				if (!membershipId || !userId) return acc;
				acc.push({
					display_name: asString(r.display_name),
					email: asString(r.email),
					membership_id: membershipId,
					role: asString(r.role) ?? "member",
					user_id: userId,
				});
				return acc;
			}, []);
		},
		queryKey: org360Keys.workspaceMembers(id),
		staleTime: 15_000,
	});
}

export function useChangeWorkspaceAdmin() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			workspaceId,
			membershipId,
		}: ChangeWorkspaceAdminPayload) =>
			apiJson<{
				status: string;
				workspace_id: string;
				membership_id: string;
				role: string;
			}>(
				`/v2/admin/workspaces/${encodeURIComponent(workspaceId)}/change-admin`,
				{
					body: { membership_id: membershipId },
					method: "POST",
				},
			),
		onSuccess: (_data, variables) => {
			void qc.invalidateQueries({
				queryKey: org360Keys.workspaceMembers(variables.workspaceId),
			});
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "billing-rollup"],
			});
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "billing"],
			});
		},
	});
}

export function useResetWorkspaceUsage() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({ workspaceId, reason }: ResetWorkspaceUsagePayload) =>
			apiJson<{ status: string; workspace_id: string }>(
				`/v2/admin/workspaces/${encodeURIComponent(workspaceId)}/reset-usage`,
				{
					body: { reason },
					method: "POST",
				},
			),
		onSuccess: () => {
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "billing-rollup"],
			});
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "billing"],
			});
		},
	});
}
