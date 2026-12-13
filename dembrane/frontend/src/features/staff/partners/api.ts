import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { apiJson } from "@/lib/apiJson";
import { ensureOk } from "@/lib/errors/read";
import { staffFetch } from "@/lib/staffFetch";

const BASE = "/v2/admin/partners-prm";

export type PartnerTier = "registered" | "certified" | "strategic";
export type PartnerStatus = "active" | "prospect" | "paused" | "churned";
export type HandoffStatus =
	| "none"
	| "pending"
	| "initiated"
	| "in_progress"
	| "completed"
	| "cancelled";
export type ReferralKind = "referral" | "co_sell" | "managed_delivery";
export type ReferralStatus = "submitted" | "accepted" | "won" | "lost";
export type CommissionStatus = "accrued" | "approved" | "paid" | "void";

export interface PartnerDirectoryRow {
	org_id: string;
	org_name: string;
	tier: PartnerTier | string;
	status: PartnerStatus | string;
	default_commission_bps: number;
	referral_code: string | null;
	agreement_signed_at: string | null;
	partner_manager_user_id: string | null;
	partner_manager_name: string | null;
	partner_manager_email: string | null;
	notes: string | null;
	certified_practitioner_count: number;
	managed_workspaces_count: number;
	pending_handoffs_count: number;
	referrals_count: number;
	accrued_commission_cents: number;
	approved_commission_cents: number;
	paid_commission_cents: number;
	created_at: string | null;
	updated_at: string | null;
}

export interface ManagedWorkspaceRow {
	id: string;
	workspace_id: string;
	workspace_name: string;
	partner_org_id: string;
	partner_org_name: string;
	client_org_id: string | null;
	client_org_name: string | null;
	client_owner_name: string | null;
	client_owner_email: string | null;
	handoff_status: HandoffStatus | string;
	handoff_target_org_id: string | null;
	handoff_target_org_name: string | null;
	partner_agreement_accepted_at: string | null;
	member_count: number;
	project_count: number;
	created_at: string | null;
	updated_at: string | null;
}

export interface PartnerReferralRow {
	id: string;
	partner_org_id: string;
	partner_org_name: string;
	client_org_id: string | null;
	client_org_name: string | null;
	deal_id: string | null;
	deal_name: string | null;
	kind: ReferralKind | string;
	status: ReferralStatus | string;
	notes: string | null;
	created_at: string | null;
	updated_at: string | null;
}

export interface PartnerCommissionRow {
	id: string;
	partner_org_id: string;
	partner_org_name: string;
	client_org_id: string | null;
	client_org_name: string | null;
	deal_id: string | null;
	document_id: string | null;
	description: string;
	gross_cents: number;
	rate_bps: number;
	commission_cents: number;
	currency: string;
	status: CommissionStatus | string;
	payout_reference: string | null;
	paid_at: string | null;
	created_at: string | null;
}

export interface CertifiedPractitionerRow {
	id: string;
	user_id: string;
	display_name: string;
	email: string | null;
	training_id: string | null;
	training_name: string | null;
	status: string;
	granted_at: string | null;
	expires_at: string | null;
}

export interface PartnersDirectorySummary {
	active_partners_count: number;
	managed_workspaces_count: number;
	pending_handoffs_count: number;
	accrued_commission_cents: number;
	paid_commission_cents: number;
}

export interface PartnersDirectoryResponse {
	partners: PartnerDirectoryRow[];
	summary: PartnersDirectorySummary;
}

export interface Partner360Detail {
	partner: PartnerDirectoryRow;
	managed_workspaces: ManagedWorkspaceRow[];
	referrals: PartnerReferralRow[];
	commissions: PartnerCommissionRow[];
	certified_practitioners: CertifiedPractitionerRow[];
}

export interface UpsertPartnerProfilePayload {
	org_id: string;
	tier: PartnerTier | string;
	status: PartnerStatus | string;
	default_commission_bps: number;
	referral_code?: string | null;
	agreement_signed_at?: string | null;
	partner_manager_user_id?: string | null;
	notes?: string | null;
}

export interface WorkspaceHandoffPayload {
	workspace_id: string;
	action: "initiate" | "complete" | "cancel";
	target_org_id?: string | null;
	client_owner_email?: string | null;
	notes?: string | null;
}

export interface CreateReferralPayload {
	partner_org_id: string;
	client_org_id?: string | null;
	client_org_name: string;
	deal_id?: string | null;
	kind: ReferralKind;
	status?: ReferralStatus;
	notes?: string | null;
}

export interface UpdateReferralPayload {
	id: string;
	status?: ReferralStatus | string;
	kind?: ReferralKind | string;
	notes?: string | null;
}

export interface CreateCommissionPayload {
	partner_org_id: string;
	client_org_id?: string | null;
	deal_id?: string | null;
	description: string;
	gross_cents: number;
	rate_bps: number;
	commission_cents?: number;
	currency?: string;
	status?: CommissionStatus;
	payout_reference?: string | null;
}

export interface UpdateCommissionPayload {
	id: string;
	status?: CommissionStatus | string;
	payout_reference?: string | null;
	paid_at?: string | null;
}

export interface BulkPayoutPayload {
	commission_ids: string[];
	payout_reference: string;
	paid_at?: string;
}

export interface BulkPayoutResponse {
	updated_count: number;
	payout_reference: string;
	commission_ids: string[];
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as UnknownRecord)
		: {};
}

function readString(
	record: UnknownRecord,
	keys: readonly string[],
): string | null {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string" && value.trim().length > 0) {
			return value;
		}
	}
	return null;
}

function readNumber(
	record: UnknownRecord,
	keys: readonly string[],
	fallback = 0,
): number {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "number" && Number.isFinite(value)) return value;
		if (typeof value === "string" && value.trim().length > 0) {
			const parsed = Number(value);
			if (Number.isFinite(parsed)) return parsed;
		}
	}
	return fallback;
}

function unwrapArray(payload: unknown, keys: readonly string[]): unknown[] {
	if (Array.isArray(payload)) return payload;
	const rec = asRecord(payload);
	for (const key of keys) {
		if (Array.isArray(rec[key])) return rec[key] as unknown[];
	}
	if (Array.isArray(rec.items)) return rec.items as unknown[];
	return [];
}

export function normalizePartnerRow(raw: unknown): PartnerDirectoryRow {
	const rec = asRecord(raw);
	const orgId = readString(rec, ["org_id", "orgId", "id"]) ?? "";
	return {
		accrued_commission_cents: readNumber(rec, [
			"accrued_commission_cents",
			"accruedCommissionCents",
			"accrued_cents",
			"accruedCents",
		]),
		agreement_signed_at: readString(rec, [
			"agreement_signed_at",
			"agreementSignedAt",
		]),
		approved_commission_cents: readNumber(rec, [
			"approved_commission_cents",
			"approvedCommissionCents",
			"approved_cents",
			"approvedCents",
		]),
		certified_practitioner_count: readNumber(rec, [
			"certified_practitioner_count",
			"certifiedPractitionerCount",
			"certified_practitioners_count",
			"certifiedPractitionersCount",
		]),
		created_at: readString(rec, ["created_at", "createdAt"]),
		default_commission_bps: readNumber(
			rec,
			["default_commission_bps", "defaultCommissionBps"],
			1500,
		),
		managed_workspaces_count: readNumber(rec, [
			"managed_workspaces_count",
			"managedWorkspacesCount",
			"managed_workspace_count",
			"managedWorkspaceCount",
		]),
		notes: readString(rec, ["notes"]),
		org_id: orgId,
		org_name:
			readString(rec, ["org_name", "orgName", "name", "organisation_name"]) ??
			orgId,
		paid_commission_cents: readNumber(rec, [
			"paid_commission_cents",
			"paidCommissionCents",
			"paid_cents",
			"paidCents",
		]),
		partner_manager_email: readString(rec, [
			"partner_manager_email",
			"partnerManagerEmail",
		]),
		partner_manager_name: readString(rec, [
			"partner_manager_name",
			"partnerManagerName",
		]),
		partner_manager_user_id: readString(rec, [
			"partner_manager_user_id",
			"partnerManagerUserId",
		]),
		pending_handoffs_count: readNumber(rec, [
			"pending_handoffs_count",
			"pendingHandoffsCount",
			"pending_handoff_count",
			"pendingHandoffCount",
		]),
		referral_code: readString(rec, ["referral_code", "referralCode"]),
		referrals_count: readNumber(rec, [
			"referrals_count",
			"referralsCount",
			"referral_count",
			"referralCount",
		]),
		status: readString(rec, ["status"]) ?? "active",
		tier: readString(rec, ["tier"]) ?? "registered",
		updated_at: readString(rec, ["updated_at", "updatedAt"]),
	};
}

export function normalizeManagedWorkspaceRow(
	raw: unknown,
): ManagedWorkspaceRow {
	const rec = asRecord(raw);
	const workspaceId =
		readString(rec, ["workspace_id", "workspaceId", "id"]) ?? "";
	// The backend's handoff_state is authoritative; handoff_status is the raw column.
	const state = readString(rec, ["handoff_state", "handoffState"]);
	const rawHandoff =
		state === "handed_off"
			? "completed"
			: state === "handoff_pending"
				? "pending"
				: state === "active_managed"
					? "none"
					: readString(rec, ["handoff_status", "handoffStatus"]);
	return {
		client_org_id: readString(rec, [
			"client_org_id",
			"clientOrgId",
			"effective_client_team_id",
			"handoff_target_org_id",
			"handoffTargetOrgId",
			"handoff_target_team_id",
			"handoffTargetTeamId",
		]),
		client_org_name: readString(rec, [
			"client_org_name",
			"clientOrgName",
			"handoff_target_org_name",
			"handoffTargetOrgName",
		]),
		client_owner_email: readString(rec, [
			"client_owner_email",
			"clientOwnerEmail",
			"data_owner_email",
			"owner_email",
			"ownerEmail",
		]),
		client_owner_name: readString(rec, [
			"client_owner_name",
			"clientOwnerName",
			"owner_name",
			"ownerName",
		]),
		created_at: readString(rec, ["created_at", "createdAt"]),
		handoff_status: rawHandoff ?? "none",
		handoff_target_org_id: readString(rec, [
			"handoff_target_org_id",
			"handoffTargetOrgId",
			"handoff_target_team_id",
			"handoffTargetTeamId",
		]),
		handoff_target_org_name: readString(rec, [
			"handoff_target_org_name",
			"handoffTargetOrgName",
		]),
		id: readString(rec, ["id", "workspace_id", "workspaceId"]) ?? workspaceId,
		member_count: readNumber(rec, ["member_count", "memberCount"]),
		partner_agreement_accepted_at: readString(rec, [
			"partner_agreement_accepted_at",
			"partnerAgreementAcceptedAt",
		]),
		partner_org_id:
			readString(rec, ["partner_org_id", "partnerOrgId", "org_id", "orgId"]) ??
			"",
		partner_org_name:
			readString(rec, [
				"partner_org_name",
				"partnerOrgName",
				"org_name",
				"orgName",
			]) ?? "",
		project_count: readNumber(rec, ["project_count", "projectCount"]),
		updated_at: readString(rec, ["updated_at", "updatedAt"]),
		workspace_id: workspaceId,
		workspace_name:
			readString(rec, ["workspace_name", "workspaceName", "name"]) ??
			workspaceId,
	};
}

export function normalizeReferralRow(raw: unknown): PartnerReferralRow {
	const rec = asRecord(raw);
	return {
		client_org_id: readString(rec, ["client_org_id", "clientOrgId"]),
		client_org_name: readString(rec, ["client_org_name", "clientOrgName"]),
		created_at: readString(rec, ["created_at", "createdAt"]),
		deal_id: readString(rec, ["deal_id", "dealId"]),
		deal_name: readString(rec, [
			"deal_name",
			"dealName",
			"deal_title",
			"dealTitle",
		]),
		id: readString(rec, ["id"]) ?? "",
		kind: readString(rec, ["kind"]) ?? "referral",
		notes: readString(rec, ["notes"]),
		partner_org_id: readString(rec, ["partner_org_id", "partnerOrgId"]) ?? "",
		partner_org_name:
			readString(rec, ["partner_org_name", "partnerOrgName"]) ?? "",
		status: readString(rec, ["status"]) ?? "submitted",
		updated_at: readString(rec, ["updated_at", "updatedAt"]),
	};
}

export function normalizeCommissionRow(raw: unknown): PartnerCommissionRow {
	const rec = asRecord(raw);
	return {
		client_org_id: readString(rec, ["client_org_id", "clientOrgId"]),
		client_org_name: readString(rec, ["client_org_name", "clientOrgName"]),
		commission_cents: readNumber(rec, [
			"commission_cents",
			"commissionCents",
			"amount_cents",
			"amountCents",
		]),
		created_at: readString(rec, ["created_at", "createdAt"]),
		currency: readString(rec, ["currency"]) ?? "EUR",
		deal_id: readString(rec, ["deal_id", "dealId"]),
		description: readString(rec, ["description"]) ?? "",
		document_id: readString(rec, ["document_id", "documentId"]),
		gross_cents: readNumber(rec, ["gross_cents", "grossCents"]),
		id: readString(rec, ["id"]) ?? "",
		paid_at: readString(rec, ["paid_at", "paidAt"]),
		partner_org_id: readString(rec, ["partner_org_id", "partnerOrgId"]) ?? "",
		partner_org_name:
			readString(rec, ["partner_org_name", "partnerOrgName"]) ?? "",
		payout_reference: readString(rec, ["payout_reference", "payoutReference"]),
		rate_bps: readNumber(rec, ["rate_bps", "rateBps"], 1500),
		status: readString(rec, ["status"]) ?? "accrued",
	};
}

function resolvePractitionerStatus(
	rawStatus: string | null | undefined,
	expiresAt: string | null | undefined,
	nowMs = Date.now(),
): string {
	const status = (rawStatus ?? "active").trim().toLowerCase() || "active";
	if (status === "revoked" || status === "expired") return status;
	if (expiresAt) {
		const expMs = Date.parse(expiresAt);
		if (!Number.isNaN(expMs) && expMs <= nowMs) {
			return "expired";
		}
	}
	return status;
}

export function normalizePractitionerRow(
	raw: unknown,
): CertifiedPractitionerRow {
	const rec = asRecord(raw);
	const userId =
		readString(rec, ["user_id", "userId", "app_user_id", "appUserId"]) ?? "";
	const expiresAt = readString(rec, ["expires_at", "expiresAt"]);
	return {
		display_name:
			readString(rec, ["display_name", "displayName", "name", "email"]) ??
			userId,
		email: readString(rec, ["email"]),
		expires_at: expiresAt,
		granted_at: readString(rec, [
			"granted_at",
			"grantedAt",
			"completed_at",
			"issued_at",
			"issuedAt",
			"created_at",
			"createdAt",
		]),
		id: readString(rec, ["id", "license_id", "licenseId"]) ?? userId,
		status: resolvePractitionerStatus(readString(rec, ["status"]), expiresAt),
		training_id: readString(rec, ["training_id", "trainingId"]),
		training_name: readString(rec, [
			"training_name",
			"trainingName",
			"course_name",
			"courseName",
			"title",
		]),
		user_id: userId,
	};
}

function computeDirectorySummary(
	partners: readonly PartnerDirectoryRow[],
	rawSummary: UnknownRecord,
): PartnersDirectorySummary {
	const activeFromRows = partners.filter((p) => p.status === "active").length;
	const managedFromRows = partners.reduce(
		(acc, p) => acc + p.managed_workspaces_count,
		0,
	);
	const pendingFromRows = partners.reduce(
		(acc, p) => acc + p.pending_handoffs_count,
		0,
	);
	const accruedFromRows = partners.reduce(
		(acc, p) => acc + p.accrued_commission_cents + p.approved_commission_cents,
		0,
	);
	const paidFromRows = partners.reduce(
		(acc, p) => acc + p.paid_commission_cents,
		0,
	);

	return {
		accrued_commission_cents: readNumber(
			rawSummary,
			[
				"accrued_commission_cents",
				"accruedCommissionCents",
				"accrued_cents",
				"accruedCents",
			],
			accruedFromRows,
		),
		active_partners_count: readNumber(
			rawSummary,
			["active_partners_count", "activePartnersCount", "active_partners"],
			activeFromRows,
		),
		managed_workspaces_count: readNumber(
			rawSummary,
			[
				"managed_workspaces_count",
				"managedWorkspacesCount",
				"managed_workspaces",
			],
			managedFromRows,
		),
		paid_commission_cents: readNumber(
			rawSummary,
			[
				"paid_commission_cents",
				"paidCommissionCents",
				"paid_cents",
				"paidCents",
			],
			paidFromRows,
		),
		pending_handoffs_count: readNumber(
			rawSummary,
			["pending_handoffs_count", "pendingHandoffsCount", "pending_handoffs"],
			pendingFromRows,
		),
	};
}

async function partnerPutJson<T>(path: string, body: unknown): Promise<T> {
	const res = await staffFetch(`${API_BASE_URL}${path}`, {
		body: JSON.stringify(body),
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		method: "PUT",
	});
	await ensureOk(res);
	const text = await res.text();
	return (text ? JSON.parse(text) : { ok: true }) as T;
}

export const partnersPrmKeys = {
	all: ["v2", "admin", "partners-prm"] as const,
	commissions: (partnerOrgId?: string) =>
		[
			"v2",
			"admin",
			"partners-prm",
			"commissions",
			partnerOrgId ?? "all",
		] as const,
	detail: (partnerOrgId: string) =>
		["v2", "admin", "partners-prm", "detail", partnerOrgId] as const,
	directory: () => ["v2", "admin", "partners-prm", "directory"] as const,
	managedWorkspaces: (partnerOrgId?: string) =>
		[
			"v2",
			"admin",
			"partners-prm",
			"managed-workspaces",
			partnerOrgId ?? "all",
		] as const,
	referrals: (partnerOrgId?: string) =>
		[
			"v2",
			"admin",
			"partners-prm",
			"referrals",
			partnerOrgId ?? "all",
		] as const,
};

export function usePartnersDirectory(enabled = true) {
	return useQuery<PartnersDirectoryResponse>({
		enabled,
		queryFn: async () => {
			const payload = await apiJson<unknown>(`${BASE}/directory`);
			const rec = asRecord(payload);
			const partners = unwrapArray(payload, ["partners", "directory"]).map(
				normalizePartnerRow,
			);
			const summary = computeDirectorySummary(
				partners,
				asRecord(rec.summary ?? rec.totals ?? rec.metrics),
			);
			return { partners, summary };
		},
		queryKey: partnersPrmKeys.directory(),
		staleTime: 30_000,
	});
}

export function usePartner360(
	partnerOrgId: string | undefined,
	enabled = true,
) {
	return useQuery<Partner360Detail>({
		enabled: enabled && Boolean(partnerOrgId),
		queryFn: async () => {
			const id = partnerOrgId as string;
			const payload = await apiJson<unknown>(
				`${BASE}/${encodeURIComponent(id)}`,
			);
			const rec = asRecord(payload);
			const rawPartner = rec.partner ?? rec.profile ?? payload;
			const partner = normalizePartnerRow(rawPartner);
			const managedWorkspaces = unwrapArray(
				rec.managed_workspaces ?? rec.managedWorkspaces ?? rec.workspaces ?? [],
				["managed_workspaces", "managedWorkspaces", "workspaces"],
			).map(normalizeManagedWorkspaceRow);
			const referrals = unwrapArray(rec.referrals ?? [], ["referrals"]).map(
				normalizeReferralRow,
			);
			const commissions = unwrapArray(rec.commissions ?? [], [
				"commissions",
				"entries",
			]).map(normalizeCommissionRow);
			const certifiedPractitioners = unwrapArray(
				rec.certified_practitioners ??
					rec.certifiedPractitioners ??
					rec.practitioners ??
					[],
				["certified_practitioners", "certifiedPractitioners", "practitioners"],
			).map(normalizePractitionerRow);

			return {
				certified_practitioners: certifiedPractitioners,
				commissions,
				managed_workspaces: managedWorkspaces,
				partner: {
					...partner,
					org_id: partner.org_id || id,
				},
				referrals,
			};
		},
		queryKey: partnersPrmKeys.detail(partnerOrgId ?? ""),
		staleTime: 30_000,
	});
}

export function useUpsertPartnerProfile() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: UpsertPartnerProfilePayload) => {
			const { org_id, ...body } = payload;
			const res = await partnerPutJson<unknown>(
				`${BASE}/${encodeURIComponent(org_id)}`,
				body,
			);
			const rec = asRecord(res);
			return normalizePartnerRow(rec.partner ?? rec.profile ?? res);
		},
		onSuccess: (_data, variables) => {
			void qc.invalidateQueries({ queryKey: partnersPrmKeys.directory() });
			void qc.invalidateQueries({
				queryKey: partnersPrmKeys.detail(variables.org_id),
			});
		},
	});
}

export function useManagedWorkspaces(partnerOrgId?: string, enabled = true) {
	return useQuery<ManagedWorkspaceRow[]>({
		enabled,
		queryFn: async () => {
			const suffix = partnerOrgId
				? `?partner_org_id=${encodeURIComponent(partnerOrgId)}`
				: "";
			const payload = await apiJson<unknown>(
				`${BASE}/managed-workspaces${suffix}`,
			);
			return unwrapArray(payload, [
				"managed_workspaces",
				"managedWorkspaces",
				"workspaces",
			]).map(normalizeManagedWorkspaceRow);
		},
		queryKey: partnersPrmKeys.managedWorkspaces(partnerOrgId),
		staleTime: 30_000,
	});
}

export function useWorkspaceHandoff() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: WorkspaceHandoffPayload) => {
			const { workspace_id, action, target_org_id, client_owner_email, notes } =
				payload;
			const body = {
				action,
				data_owner_email: client_owner_email ?? null,
				...(notes !== undefined ? { notes } : {}),
				target_client_org_id: target_org_id ?? null,
			};
			const res = await apiJson<unknown>(
				`${BASE}/workspaces/${encodeURIComponent(workspace_id)}/handoff`,
				{
					body,
					method: "POST",
				},
			);
			const rec = asRecord(res);
			return normalizeManagedWorkspaceRow(rec.workspace ?? res);
		},
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: partnersPrmKeys.all });
		},
	});
}

export function usePartnerReferrals(partnerOrgId?: string, enabled = true) {
	return useQuery<PartnerReferralRow[]>({
		enabled,
		queryFn: async () => {
			const suffix = partnerOrgId
				? `?partner_org_id=${encodeURIComponent(partnerOrgId)}`
				: "";
			const payload = await apiJson<unknown>(`${BASE}/referrals${suffix}`);
			return unwrapArray(payload, ["referrals"]).map(normalizeReferralRow);
		},
		queryKey: partnersPrmKeys.referrals(partnerOrgId),
		staleTime: 30_000,
	});
}

export function useCreatePartnerReferral() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: CreateReferralPayload) => {
			const res = await apiJson<unknown>(`${BASE}/referrals`, {
				body: payload,
				method: "POST",
			});
			const rec = asRecord(res);
			return normalizeReferralRow(rec.referral ?? res);
		},
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: partnersPrmKeys.all });
		},
	});
}

export function useUpdatePartnerReferral() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: UpdateReferralPayload) => {
			const { id, ...body } = payload;
			const res = await apiJson<unknown>(
				`${BASE}/referrals/${encodeURIComponent(id)}`,
				{
					body,
					method: "PATCH",
				},
			);
			const rec = asRecord(res);
			return normalizeReferralRow(rec.referral ?? res);
		},
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: partnersPrmKeys.all });
		},
	});
}

export function usePartnerCommissions(partnerOrgId?: string, enabled = true) {
	return useQuery<PartnerCommissionRow[]>({
		enabled,
		queryFn: async () => {
			const suffix = partnerOrgId
				? `?partner_org_id=${encodeURIComponent(partnerOrgId)}`
				: "";
			const payload = await apiJson<unknown>(`${BASE}/commissions${suffix}`);
			return unwrapArray(payload, ["commissions", "entries"]).map(
				normalizeCommissionRow,
			);
		},
		queryKey: partnersPrmKeys.commissions(partnerOrgId),
		staleTime: 30_000,
	});
}

export function useCreateCommissionEntry() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: CreateCommissionPayload) => {
			const res = await apiJson<unknown>(`${BASE}/commissions`, {
				body: payload,
				method: "POST",
			});
			const rec = asRecord(res);
			return normalizeCommissionRow(rec.commission ?? rec.entry ?? res);
		},
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: partnersPrmKeys.all });
		},
	});
}

export function useUpdateCommissionEntry() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: UpdateCommissionPayload) => {
			const { id, ...body } = payload;
			const res = await apiJson<unknown>(
				`${BASE}/commissions/${encodeURIComponent(id)}`,
				{
					body,
					method: "PATCH",
				},
			);
			const rec = asRecord(res);
			return normalizeCommissionRow(rec.commission ?? rec.entry ?? res);
		},
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: partnersPrmKeys.all });
		},
	});
}

export function useBulkPayoutCommissions() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: async (payload: BulkPayoutPayload) => {
			const res = await apiJson<unknown>(`${BASE}/commissions/bulk-payout`, {
				body: {
					entry_ids: payload.commission_ids,
					payout_reference: payload.payout_reference,
					...(payload.paid_at ? { paid_at: payload.paid_at } : {}),
				},
				method: "POST",
			});
			const rec = asRecord(res);
			return {
				commission_ids: Array.isArray(rec.commission_ids)
					? (rec.commission_ids as string[])
					: payload.commission_ids,
				payout_reference:
					readString(rec, ["payout_reference", "payoutReference"]) ??
					payload.payout_reference,
				updated_count: readNumber(
					rec,
					["updated_count", "updatedCount", "count"],
					payload.commission_ids.length,
				),
			} satisfies BulkPayoutResponse;
		},
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: partnersPrmKeys.all });
		},
	});
}

export function formatEurCents(cents: number): string {
	const euros = cents / 100;
	const hasDecimals = Math.abs(cents % 100) > 0;
	return `€${euros.toLocaleString("en-US", {
		maximumFractionDigits: hasDecimals ? 2 : 0,
		minimumFractionDigits: hasDecimals ? 2 : 0,
	})}`;
}

export function formatBpsPercent(bps: number): string {
	const pct = bps / 100;
	return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;
}

export function formatDateShort(iso: string | null | undefined): string {
	if (!iso) return "-";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
	return date.toISOString().slice(0, 10);
}

export type SemanticStatusBadgeColor = "primary" | "green" | "red" | "gray";

function formatSentenceLabel(raw: string): string {
	const cleaned = raw.trim().replace(/[_-]+/g, " ");
	if (!cleaned) return "-";
	return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
}

export function tierBadgeColor(tier: string): SemanticStatusBadgeColor {
	switch (tier) {
		case "strategic":
			return "primary";
		case "certified":
			return "green";
		default:
			return "gray";
	}
}

export function tierLabel(tier: string): string {
	switch (tier) {
		case "strategic":
			return "Strategic";
		case "certified":
			return "Certified";
		case "registered":
			return "Registered";
		default:
			return formatSentenceLabel(tier);
	}
}

export function partnerStatusBadgeColor(
	status: string,
): SemanticStatusBadgeColor {
	switch (status) {
		case "active":
			return "green";
		case "prospect":
			return "primary";
		case "churned":
			return "red";
		default:
			return "gray";
	}
}

export function partnerStatusLabel(status: string): string {
	switch (status) {
		case "active":
			return "Active";
		case "prospect":
			return "Prospect";
		case "paused":
			return "Paused";
		case "churned":
			return "Churned";
		default:
			return formatSentenceLabel(status);
	}
}

export function handoffStatusBadgeColor(
	status: string,
): SemanticStatusBadgeColor {
	switch (status) {
		case "completed":
			return "green";
		case "pending":
		case "initiated":
		case "in_progress":
			return "primary";
		case "cancelled":
			return "red";
		default:
			return "gray";
	}
}

export function handoffStatusLabel(status: string): string {
	switch (status) {
		case "none":
			return "Partner managed";
		case "pending":
			return "Pending handoff";
		case "initiated":
			return "Handoff initiated";
		case "in_progress":
			return "In progress";
		case "completed":
			return "Completed";
		case "cancelled":
			return "Cancelled";
		default:
			return formatSentenceLabel(status);
	}
}

export function isPendingHandoffStatus(status: string): boolean {
	return (
		status === "pending" || status === "initiated" || status === "in_progress"
	);
}

export function referralKindLabel(kind: string): string {
	switch (kind) {
		case "co_sell":
			return "Co-sell";
		case "managed_delivery":
			return "Managed delivery";
		case "referral":
			return "Referral";
		default:
			return formatSentenceLabel(kind);
	}
}

export function referralKindBadgeColor(kind: string): SemanticStatusBadgeColor {
	switch (kind) {
		case "co_sell":
			return "primary";
		case "managed_delivery":
			return "green";
		default:
			return "gray";
	}
}

export function referralStatusBadgeColor(
	status: string,
): SemanticStatusBadgeColor {
	switch (status) {
		case "won":
			return "green";
		case "accepted":
			return "primary";
		case "lost":
		case "declined":
			return "red";
		default:
			return "gray";
	}
}

export function referralStatusLabel(status: string): string {
	switch (status) {
		case "submitted":
			return "Submitted";
		case "accepted":
			return "Accepted";
		case "won":
			return "Won";
		case "lost":
			return "Lost";
		case "declined":
			return "Declined";
		default:
			return formatSentenceLabel(status);
	}
}

export function commissionStatusBadgeColor(
	status: string,
): SemanticStatusBadgeColor {
	switch (status) {
		case "paid":
			return "green";
		case "approved":
			return "primary";
		default:
			return "gray";
	}
}

export function commissionStatusLabel(status: string): string {
	switch (status) {
		case "accrued":
			return "Accrued";
		case "approved":
			return "Approved";
		case "paid":
			return "Paid";
		case "void":
			return "Void";
		default:
			return formatSentenceLabel(status);
	}
}
