import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { governanceKeys } from "@/features/staff/governance/api";
import { apiJson } from "@/lib/apiJson";
import { ApiRequestError, ensureOk, readApiError } from "@/lib/errors/read";
import { staffFetch } from "@/lib/staffFetch";

const ACCESS_BASE = "/v2/admin/access";

// ---------------------------------------------------------------------------
// DTOs matching AUTH-MATRIX-CONTRACT.md
// ---------------------------------------------------------------------------

export interface AccessMatrixPolicy {
	policy: string;
	domain: string;
	description: string;
	can_grant_via_api_key: boolean;
	endpoint_summary: string;
}

export type StaffAccessLevel = "read" | "write";

export interface AccessMatrixGrant {
	granted: boolean;
	/** The level held; write includes read. Null when not held. */
	access: StaffAccessLevel | null;
	granted_by_email: string | null;
	granted_at: string | null;
	reason: string | null;
	expires_at: string | null;
}

export type EnforcementMode = "explicit_grants";

export interface StaffRoleBundle {
	key: string;
	label: string;
	description: string;
	policies: string[];
}

export interface StaffRoleMatch {
	best_role_key: string | null;
	best_role_label: string | null;
	exact_match: boolean;
	extra_policies: string[];
	missing_policies: string[];
}

export interface AccessMatrixPrincipal {
	app_user_id: string;
	display_name: string;
	email: string;
	job_title: string | null;
	enforcement_mode: EnforcementMode;
	grants: Record<string, AccessMatrixGrant>;
	active_policy_count: number;
	role_match?: StaffRoleMatch;
}

export interface AccessReviewCycle {
	id: string;
	quarter_label: string;
	reviewer_email: string;
	completed_at: string;
	snapshot_sha256: string;
	notes?: string;
}

export interface AccessMatrixSummary {
	total_staff: number;
	total_policies: number;
	total_systems: number;
	unowned_systems: number;
	offboarding_alerts: number;
	open_questions: number;
}

export interface AccessMatrixResponse {
	policies: AccessMatrixPolicy[];
	principals: AccessMatrixPrincipal[];
	last_review: AccessReviewCycle | null;
	summary: AccessMatrixSummary;
	role_bundles?: StaffRoleBundle[];
}

export interface ApplyStaffRolePayload {
	app_user_id: string;
	role_key: string;
	reason: string;
}

export interface ApplyStaffRoleResponse {
	ok: true;
	role_key: string;
	added: string[];
	removed: string[];
}

export interface GrantStaffPolicyPayload {
	app_user_id: string;
	policy: string;
	access: StaffAccessLevel;
	reason: string;
	expires_at?: string | null;
}

export interface GrantStaffPolicyResponse {
	ok: true;
	grant?: Record<string, unknown>;
}

export interface RevokeStaffPolicyPayload {
	app_user_id: string;
	policy: string;
	reason: string;
}

export interface RevokeStaffPolicyResponse {
	ok: true;
}

export interface CompleteAccessReviewPayload {
	quarter_label: string;
	notes?: string;
}

export interface CompleteAccessReviewResponse {
	review: AccessReviewCycle;
}

export type CompanySystemCategory =
	| "product"
	| "engineering"
	| "communication"
	| "finance"
	| "sales_crm"
	| "security_isms"
	| "analytics"
	| "infrastructure";

export type CompanySystemCriticality = "critical" | "high" | "standard";

export type CompanySystemStatus = "draft" | "verified" | "review_due";

export interface CompanySystemRow {
	id: string;
	slug: string;
	name: string;
	category: CompanySystemCategory;
	criticality: CompanySystemCriticality;
	owner_email: string | null;
	approver_email: string | null;
	read_levels: string;
	write_levels: string;
	status: CompanySystemStatus;
	last_reviewed_at: string | null;
	notes: string | null;
	created_at?: string;
	updated_at?: string;
}

export interface CompanySystemsResponse {
	systems: CompanySystemRow[];
}

export interface CreateCompanySystemPayload {
	name: string;
	slug?: string;
	category: CompanySystemCategory;
	criticality: CompanySystemCriticality;
	owner_email?: string | null;
	approver_email?: string | null;
	read_levels?: string;
	write_levels?: string;
	status?: CompanySystemStatus;
	last_reviewed_at?: string | null;
	notes?: string | null;
}

export type UpdateCompanySystemPayload = Partial<CreateCompanySystemPayload>;

export type EmploymentStatus = "active" | "offboarded" | "contractor";

export type AccessEntrySource = "live_sync" | "isms" | "manual" | "unknown";

export interface CompanySystemAccessRow {
	id: string;
	system_id: string;
	system_name?: string | null;
	system_category?: CompanySystemCategory | string | null;
	system_owner_email?: string | null;
	system_approver_email?: string | null;
	person_name: string;
	person_email: string;
	staff_app_user_id: string | null;
	employment_status: EmploymentStatus;
	access_level: string;
	can_read: boolean;
	can_write: boolean;
	can_admin: boolean;
	source: AccessEntrySource;
	approved_by_email: string | null;
	approved_at: string | null;
	open_question: string | null;
	needs_revocation: boolean;
	updated_at: string;
}

export interface CompanySystemAccessResponse {
	entries: CompanySystemAccessRow[];
}

export interface UpsertSystemAccessPayload {
	id?: string;
	system_id: string;
	person_name: string;
	person_email: string;
	staff_app_user_id?: string | null;
	employment_status: EmploymentStatus;
	access_level: string;
	can_read: boolean;
	can_write: boolean;
	can_admin: boolean;
	source: AccessEntrySource;
	approved_by_email?: string | null;
	approved_at?: string | null;
	open_question?: string | null;
	needs_revocation?: boolean;
}

// ---------------------------------------------------------------------------
// Query keys & URL helpers
// ---------------------------------------------------------------------------

export const accessMatrixKeys = {
	all: ["v2", "admin", "access"] as const,
	matrix: () => ["v2", "admin", "access", "matrix"] as const,
	systemAccess: () => ["v2", "admin", "access", "system-access"] as const,
	systems: () => ["v2", "admin", "access", "systems"] as const,
};

export function getAccessMatrixExportUrl(format: "csv" | "md"): string {
	return `${API_BASE_URL}${ACCESS_BASE}/matrix/export?format=${format}`;
}

export function getAccessMatrixCsvExportUrl(): string {
	return getAccessMatrixExportUrl("csv");
}

export function getAccessMatrixMarkdownExportUrl(): string {
	return getAccessMatrixExportUrl("md");
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function isOffboardingAlertRow(entry: CompanySystemAccessRow): boolean {
	if (entry.needs_revocation) return true;
	return (
		entry.employment_status === "offboarded" &&
		entry.access_level.trim().toLowerCase() !== "none"
	);
}

export function describeAccessMutationError(
	err: unknown,
	fallback: string,
): string {
	const parsed = readApiError(err);
	if (parsed.status === 403) {
		return "You need the staff:grant policy in an active human session to modify staff policies.";
	}
	if (parsed.status === 409) {
		return "Cannot revoke staff:grant from the last remaining administrator with grant authority.";
	}
	if (err instanceof ApiRequestError) {
		if (typeof err.detail === "string" && err.detail.trim().length > 0) {
			return err.detail;
		}
		if (err.body && typeof err.body === "object" && !Array.isArray(err.body)) {
			const record = err.body as Record<string, unknown>;
			if (typeof record.error === "string" && record.error.trim().length > 0) {
				return record.error;
			}
			if (
				typeof record.message === "string" &&
				record.message.trim().length > 0
			) {
				return record.message;
			}
		}
	}
	if (err instanceof Error && err.message.trim().length > 0) {
		return err.message;
	}
	return fallback;
}

async function deleteJson<T>(path: string): Promise<T> {
	const res = await staffFetch(`${API_BASE_URL}${path}`, {
		credentials: "include",
		method: "DELETE",
	});
	await ensureOk(res);
	const text = await res.text();
	return (text ? JSON.parse(text) : { ok: true }) as T;
}

// ---------------------------------------------------------------------------
// Queries & mutations
// ---------------------------------------------------------------------------

export function useAccessMatrix(enabled = true) {
	return useQuery({
		enabled,
		queryFn: () => apiJson<AccessMatrixResponse>(`${ACCESS_BASE}/matrix`),
		queryKey: accessMatrixKeys.matrix(),
		staleTime: 15_000,
	});
}

export function useGrantStaffPolicy() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (payload: GrantStaffPolicyPayload) =>
			apiJson<GrantStaffPolicyResponse>(`${ACCESS_BASE}/grants`, {
				body: payload,
				method: "POST",
			}),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.matrix() });
			void qc.invalidateQueries({ queryKey: governanceKeys.roster() });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "governance", "audit-events"],
			});
		},
	});
}

export function useRevokeStaffPolicy() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (payload: RevokeStaffPolicyPayload) =>
			apiJson<RevokeStaffPolicyResponse>(`${ACCESS_BASE}/grants/revoke`, {
				body: payload,
				method: "POST",
			}),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.matrix() });
			void qc.invalidateQueries({ queryKey: governanceKeys.roster() });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "governance", "audit-events"],
			});
		},
	});
}

export function useApplyStaffRole() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (payload: ApplyStaffRolePayload) =>
			apiJson<ApplyStaffRoleResponse>(`${ACCESS_BASE}/apply-role`, {
				body: payload,
				method: "POST",
			}),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.matrix() });
			void qc.invalidateQueries({ queryKey: governanceKeys.roster() });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "governance", "audit-events"],
			});
		},
	});
}

export function useCompleteAccessReview() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (payload: CompleteAccessReviewPayload) =>
			apiJson<CompleteAccessReviewResponse>(`${ACCESS_BASE}/reviews`, {
				body: payload,
				method: "POST",
			}),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.matrix() });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "governance", "audit-events"],
			});
		},
	});
}

export function useCompanySystems(enabled = true) {
	return useQuery({
		enabled,
		queryFn: async () => {
			const res = await apiJson<Partial<CompanySystemsResponse>>(
				`${ACCESS_BASE}/systems`,
			);
			return Array.isArray(res?.systems) ? res.systems : [];
		},
		queryKey: accessMatrixKeys.systems(),
		staleTime: 20_000,
	});
}

export function useCreateCompanySystem() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (payload: CreateCompanySystemPayload) =>
			apiJson<{ system: CompanySystemRow }>(`${ACCESS_BASE}/systems`, {
				body: payload,
				method: "POST",
			}),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.systems() });
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.matrix() });
		},
	});
}

export function useUpdateCompanySystem() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: ({
			id,
			data,
		}: {
			id: string;
			data: UpdateCompanySystemPayload;
		}) =>
			apiJson<{ system: CompanySystemRow }>(
				`${ACCESS_BASE}/systems/${encodeURIComponent(id)}`,
				{
					body: data,
					method: "PATCH",
				},
			),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.systems() });
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.systemAccess() });
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.matrix() });
		},
	});
}

export function useCompanySystemAccess(enabled = true) {
	return useQuery({
		enabled,
		queryFn: async () => {
			const res = await apiJson<Partial<CompanySystemAccessResponse>>(
				`${ACCESS_BASE}/system-access`,
			);
			return Array.isArray(res?.entries) ? res.entries : [];
		},
		queryKey: accessMatrixKeys.systemAccess(),
		staleTime: 20_000,
	});
}

export function useUpsertSystemAccess() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (payload: UpsertSystemAccessPayload) => {
			const { id, ...body } = payload;
			if (id) {
				return apiJson<{ entry: CompanySystemAccessRow }>(
					`${ACCESS_BASE}/system-access/${encodeURIComponent(id)}`,
					{
						body,
						method: "PATCH",
					},
				);
			}
			return apiJson<{ entry: CompanySystemAccessRow }>(
				`${ACCESS_BASE}/system-access`,
				{
					body,
					method: "POST",
				},
			);
		},
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.systemAccess() });
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.matrix() });
		},
	});
}

export function useDeleteSystemAccess() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (id: string) =>
			deleteJson<{ ok: true }>(
				`${ACCESS_BASE}/system-access/${encodeURIComponent(id)}`,
			),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.systemAccess() });
			void qc.invalidateQueries({ queryKey: accessMatrixKeys.matrix() });
		},
	});
}
