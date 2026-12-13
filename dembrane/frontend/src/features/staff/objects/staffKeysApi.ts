import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	governanceKeys,
	type StaffKeyMetadataItem,
} from "@/features/staff/governance/api";
import { apiJson } from "@/lib/apiJson";

const GOVERNANCE_BASE = "/v2/admin/governance";

export type StaffApiKeyStatus = "active" | "revoked" | "expired";

export interface StaffApiKeyRow {
	id: string;
	label: string;
	principal_app_user_id: string;
	principal_email: string | null;
	principal_name: string | null;
	token_prefix: string | null;
	scopes: string[];
	effective_scopes?: string[];
	created_at: string;
	last_used_at: string | null;
	expires_at: string | null;
	revoked_at: string | null;
	status: StaffApiKeyStatus;
}

export interface StaffApiKeysResponse {
	keys: StaffApiKeyRow[];
}

export interface MintStaffApiKeyPayload {
	label: string;
	principal_app_user_id?: string;
	scopes: string[];
	expires_in_days?: number;
}

export interface MintStaffApiKeyResponse {
	key: StaffApiKeyRow;
	raw_token: string;
}

export interface RevokeStaffApiKeyResponse {
	ok: true;
	revoked_at: string;
}

/**
 * Policies that can never be delegated to a non-human staff API key.
 * Enforced on both client and server (Canonical Contract Section 4).
 */
export const FORBIDDEN_API_KEY_SCOPES: ReadonlySet<string> = new Set([
	"staff:grant",
	"staff:support_join",
	"staff:privacy",
	"staff:webhooks",
	"staff:communications_send",
	"staff:gtm_signals",
	"staff:gtm_match",
	"staff:support",
	"staff:resources_publish",
]);

export const staffApiKeysQueryKey = [
	"v2",
	"admin",
	"governance",
	"staff-keys",
] as const;

export function deriveStaffKeyStatus(
	revokedAt: string | null | undefined,
	expiresAt: string | null | undefined,
	nowMs = Date.now(),
): StaffApiKeyStatus {
	if (revokedAt) return "revoked";
	if (expiresAt) {
		const ts = new Date(expiresAt).getTime();
		if (!Number.isNaN(ts) && ts <= nowMs) return "expired";
	}
	return "active";
}

export function normalizeLegacyStaffKey(
	item: StaffKeyMetadataItem,
): StaffApiKeyRow {
	const scopes =
		item.scopes && item.scopes.length > 0 ? item.scopes : (item.policies ?? []);
	return {
		created_at: item.created_at,
		effective_scopes: item.policies ?? [],
		expires_at: item.expires_at ?? null,
		id: item.id,
		label: item.label || item.name,
		last_used_at: item.last_used_at ?? null,
		principal_app_user_id: item.staff_user_id,
		principal_email: item.staff_email ?? null,
		principal_name: null,
		revoked_at: item.revoked_at ?? null,
		scopes,
		status: deriveStaffKeyStatus(item.revoked_at, item.expires_at),
		token_prefix: null,
	};
}

export function useStaffApiKeys(enabled = true) {
	return useQuery({
		enabled,
		queryFn: async () => {
			const res = await apiJson<Partial<StaffApiKeysResponse>>(
				`${GOVERNANCE_BASE}/staff-keys`,
			);
			return Array.isArray(res?.keys) ? res.keys : [];
		},
		queryKey: staffApiKeysQueryKey,
		staleTime: 20_000,
	});
}

export function useMintStaffApiKey() {
	const qc = useQueryClient();
	return useMutation({
		// The response contains a one-time secret. Drop the mutation on reset or unmount.
		gcTime: 0,
		mutationFn: (payload: MintStaffApiKeyPayload) =>
			apiJson<MintStaffApiKeyResponse>(`${GOVERNANCE_BASE}/staff-keys`, {
				body: payload,
				method: "POST",
			}),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: staffApiKeysQueryKey });
			void qc.invalidateQueries({ queryKey: governanceKeys.roster() });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "governance", "audit-events"],
			});
		},
	});
}

export function useRevokeStaffApiKey() {
	const qc = useQueryClient();
	return useMutation({
		mutationFn: (keyId: string) =>
			apiJson<RevokeStaffApiKeyResponse>(
				`${GOVERNANCE_BASE}/staff-keys/${encodeURIComponent(keyId)}/revoke`,
				{ body: {}, method: "POST" },
			),
		onSuccess: () => {
			void qc.invalidateQueries({ queryKey: staffApiKeysQueryKey });
			void qc.invalidateQueries({ queryKey: governanceKeys.roster() });
			void qc.invalidateQueries({
				queryKey: ["v2", "admin", "governance", "audit-events"],
			});
		},
	});
}
