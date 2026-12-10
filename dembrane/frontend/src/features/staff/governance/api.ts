import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { apiJson } from "@/lib/apiJson";
import { ensureOk } from "@/lib/errors/read";
import type { CustomFieldDef } from "../views/types";

const ADMIN_BASE = "/v2/admin";

export const GOVERNANCE_FRAMEWORKS = [
	"dpa",
	"gibit",
	"dpia",
	"ai_act",
	"bio_iso27001",
	"data_residency",
	"subprocessor_notice",
] as const;

export type GovernanceFramework = (typeof GOVERNANCE_FRAMEWORKS)[number];

export const GOVERNANCE_COMPLIANCE_STATUSES = [
	"not_started",
	"in_review",
	"active",
	"expiring",
	"expired",
	"waived",
] as const;

export type GovernanceComplianceStatus =
	(typeof GOVERNANCE_COMPLIANCE_STATUSES)[number];

export interface ComplianceRegisterRecord {
	id: string | null;
	org_id: string;
	org_name: string;
	framework: GovernanceFramework;
	status: GovernanceComplianceStatus;
	document_id: string | null;
	document: {
		id: string;
		title: string;
		kind: string;
		signed_at: string | null;
	} | null;
	external_url: string | null;
	owner_email: string | null;
	effective_at: string | null;
	expires_at: string | null;
	notes: string | null;
	updated_by: string | null;
	updated_at: string | null;
	auto_detected: boolean;
}

export interface ComplianceRegisterResponse {
	records: ComplianceRegisterRecord[];
	summary: {
		total: number;
		by_framework: Partial<Record<GovernanceFramework, number>>;
		by_status: Partial<Record<GovernanceComplianceStatus, number>>;
	};
}

export interface UpsertComplianceInput {
	org_id: string;
	framework: GovernanceFramework;
	status: GovernanceComplianceStatus;
	external_url?: string | null;
	owner_email?: string | null;
	effective_at?: string | null;
	expires_at?: string | null;
	notes?: string | null;
}

export interface StaffPrincipalItem {
	id: string;
	email: string | null;
	name: string | null;
	role: string | null;
	status: string;
	is_staff: boolean;
	policies: string[];
	last_audit_at: string | null;
	audit_count_30d: number;
}

export interface StaffKeyMetadataItem {
	id: string;
	label: string;
	name: string;
	staff_user_id: string;
	staff_email: string | null;
	scopes: string[];
	policies: string[];
	created_at: string;
	last_used_at: string | null;
	expires_at: string;
	revoked_at: string | null;
}

export interface ActiveSupportSession {
	id: string;
	workspace_id: string;
	workspace_name: string;
	org_id: string | null;
	org_name: string | null;
	staff_user_id: string;
	staff_app_user_id?: string;
	staff_email: string | null;
	staff_name: string | null;
	mode: "read_only" | "read_write";
	expires_at: string | null;
	created_at: string | null;
}

export interface StaffRosterResponse {
	staff_principals: StaffPrincipalItem[];
	staff_keys: StaffKeyMetadataItem[];
	active_support_sessions: ActiveSupportSession[];
	available_policies: string[];
}

export interface StaffAuditEventRecord {
	id: string;
	created_at: string;
	staff_user_id: string;
	staff_email: string | null;
	staff_name: string | null;
	permission: string;
	action: string;
	target_type: string | null;
	target_id: string | null;
	detail: Record<string, unknown> | null;
	request_id: string | null;
}

export interface PermissionFacet {
	permission: string;
	count: number;
}

export interface AuditEventsResponse {
	items: StaffAuditEventRecord[];
	permissions_facet: PermissionFacet[];
	count_30d?: number;
}

export interface AuditEventsQueryParams {
	staff_user_id?: string;
	permission?: string;
	target_type?: string;
	action?: string;
	actor?: string;
	from?: string;
	to?: string;
	q?: string;
	limit?: number;
}

export interface LegacyImportRow {
	entity_id: string;
	external_id?: string;
	values: Record<string, unknown>;
}

export interface ImportLegacyRowsPayload {
	object_key: string;
	source: "notion" | "attio";
	auto_create_fields: boolean;
	rows: LegacyImportRow[];
}

export interface ImportLegacyRowsResult {
	object_key: string;
	source: string;
	rows_processed: number;
	values_upserted: number;
	fields_created: CustomFieldDef[];
	skipped_slugs: string[];
}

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

export function buildAuditEventsQueryString(
	params: AuditEventsQueryParams = {},
): string {
	const qs = new URLSearchParams();
	if (params.staff_user_id) qs.set("staff_user_id", params.staff_user_id);
	if (params.permission) qs.set("permission", params.permission);
	if (params.target_type) qs.set("target_type", params.target_type);
	if (params.action) qs.set("action", params.action);
	if (params.actor) qs.set("actor", params.actor);
	if (params.from) qs.set("from", params.from);
	if (params.to) qs.set("to", params.to);
	if (params.q) qs.set("q", params.q);
	if (params.limit) qs.set("limit", String(params.limit));
	const encoded = qs.toString();
	return encoded ? `?${encoded}` : "";
}

export function getAuditEventsCsvUrl(
	params: AuditEventsQueryParams = {},
): string {
	const suffix = buildAuditEventsQueryString(params);
	return `${API_BASE_URL}${ADMIN_BASE}/governance/audit-events/export.csv${suffix}`;
}

export async function downloadAuditEventsCsv(
	params: AuditEventsQueryParams = {},
): Promise<void> {
	const url = getAuditEventsCsvUrl(params);
	const res = await fetch(url, {
		credentials: "include",
		method: "GET",
	});
	await ensureOk(res);
	const csvText = await res.text();
	const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
	const objectUrl = URL.createObjectURL(blob);
	try {
		const anchor = document.createElement("a");
		anchor.href = objectUrl;
		anchor.download = "staff-audit-log.csv";
		document.body.appendChild(anchor);
		anchor.click();
		document.body.removeChild(anchor);
	} finally {
		URL.revokeObjectURL(objectUrl);
	}
}

export const governanceKeys = {
	all: ["v2", "admin", "governance"] as const,
	auditEvents: (params: AuditEventsQueryParams = {}) =>
		[
			"v2",
			"admin",
			"governance",
			"audit-events",
			params.staff_user_id ?? "",
			params.permission ?? "",
			params.target_type ?? "",
			params.action ?? "",
			params.actor ?? "",
			params.from ?? "",
			params.to ?? "",
			params.q ?? "",
			params.limit ?? 100,
		] as const,
	compliance: () => ["v2", "admin", "compliance"] as const,
	roster: () => ["v2", "admin", "governance", "staff-roster"] as const,
};

export function useComplianceRegister(enabled = true) {
	return useQuery({
		enabled,
		queryFn: async () => {
			const res = await apiJson<ComplianceRegisterResponse>(
				`${ADMIN_BASE}/compliance`,
			);
			return {
				records: Array.isArray(res?.records) ? res.records : [],
				summary: res?.summary ?? {
					by_framework: {},
					by_status: {},
					total: 0,
				},
			};
		},
		queryKey: governanceKeys.compliance(),
		staleTime: 30_000,
	});
}

export function useUpsertComplianceStatus() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async ({
			org_id,
			framework,
			...payload
		}: UpsertComplianceInput) =>
			adminPutJson<ComplianceRegisterRecord>(
				`${ADMIN_BASE}/crm/orgs/${encodeURIComponent(org_id)}/compliance/${encodeURIComponent(framework)}`,
				payload,
			),
		onSuccess: (_data, vars) => {
			void qc.invalidateQueries({ queryKey: governanceKeys.compliance() });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "crm", "orgs", vars.org_id, "compliance"],
			});
		},
	});
}

export function useStaffRoster(enabled = true) {
	return useQuery({
		enabled,
		queryFn: async () => {
			const res = await apiJson<StaffRosterResponse>(
				`${ADMIN_BASE}/governance/staff-roster`,
			);
			return {
				active_support_sessions: Array.isArray(res?.active_support_sessions)
					? res.active_support_sessions
					: [],
				available_policies: Array.isArray(res?.available_policies)
					? res.available_policies
					: [],
				staff_keys: Array.isArray(res?.staff_keys) ? res.staff_keys : [],
				staff_principals: Array.isArray(res?.staff_principals)
					? res.staff_principals
					: [],
			};
		},
		queryKey: governanceKeys.roster(),
		staleTime: 20_000,
	});
}

export function useRevokeSupportSession() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (sessionId: string) =>
			apiJson<{ id: string; status: string; ended_at: string }>(
				`${ADMIN_BASE}/governance/support-sessions/${encodeURIComponent(sessionId)}/revoke`,
				{ body: {}, method: "POST" },
			),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: governanceKeys.roster() });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "governance", "audit-events"],
			});
		},
	});
}

export function useStaffAuditEvents(
	params: AuditEventsQueryParams = {},
	enabled = true,
) {
	return useQuery({
		enabled,
		queryFn: async () => {
			const suffix = buildAuditEventsQueryString(params);
			const res = await apiJson<AuditEventsResponse>(
				`${ADMIN_BASE}/governance/audit-events${suffix}`,
			);
			return {
				count_30d: res?.count_30d ?? (res?.items?.length || 0),
				items: Array.isArray(res?.items) ? res.items : [],
				permissions_facet: Array.isArray(res?.permissions_facet)
					? res.permissions_facet
					: [],
			};
		},
		queryKey: governanceKeys.auditEvents(params),
		staleTime: 15_000,
	});
}

export interface PersonPrivacyExportFile {
	name: string;
	bytes: number;
	sha256: string;
}

export interface PersonPrivacyExportResult {
	export_id: string;
	key: string;
	bytes: number;
	files: PersonPrivacyExportFile[];
	counts: Record<string, number>;
	download_url: string;
	expires_at: string;
}

export interface PersonPrivacyErasePayload {
	email: string;
	dry_run: boolean;
	confirm_email?: string;
	allow_orphan_orgs?: boolean;
}

export interface PersonPrivacyEraseResult {
	status: "dry_run" | "erased";
	user_id: string;
	app_user_id: string | null;
	blockers: string[];
	sole_admin_orgs: Array<{ id: string; name: string }>;
	removes: Record<string, number | boolean>;
	scrubs: Record<string, number>;
	keeps: Record<string, string>;
	files_deleted?: number;
}

export function useExportPersonData() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (payload: { email: string }) =>
			apiJson<PersonPrivacyExportResult>(`${ADMIN_BASE}/people/export`, {
				body: payload,
				method: "POST",
			}),
		onSuccess: () => {
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "governance", "audit-events"],
			});
		},
	});
}

export function useErasePersonData() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (payload: PersonPrivacyErasePayload) =>
			apiJson<PersonPrivacyEraseResult>(`${ADMIN_BASE}/people/erase`, {
				body: payload,
				method: "POST",
			}),
		onSuccess: () => {
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "governance", "audit-events"],
			});
		},
	});
}

export function useImportLegacyFieldRows(objectKey: string) {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (payload: ImportLegacyRowsPayload) =>
			apiJson<ImportLegacyRowsResult>(`${ADMIN_BASE}/fields/import`, {
				body: payload,
				method: "POST",
			}),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: ["v2", "admin", "fields"] });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "field-values", objectKey],
			});
		},
	});
}
