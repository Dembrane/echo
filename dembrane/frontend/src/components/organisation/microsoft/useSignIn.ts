import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiJson } from "@/lib/apiJson";

// An organisation's Microsoft sign-in, against /v2/orgs/:id/sign-in. Every change answers
// with the whole state, so the card shows the server's words, never its own guess.

export type SignInStatus = "untested" | "ok" | "failed" | "secret_expired";

export interface SignInConnection {
	tenant_id: string;
	client_id: string;
	/** Empty when the secret is too short to show any of it. */
	secret_last4: string;
	secret_expires_on: string | null;
	secret_state: "ok" | "expiring" | "expired";
	enforced: boolean;
	owners_keep_password: boolean;
	status: SignInStatus;
	last_error: string | null;
	last_tested_at: string | null;
	last_tested_by: string | null;
}

export interface SignInDomain {
	id: string;
	domain: string;
	verified: boolean;
	last_checked_at: string | null;
	record_name: string;
	record_value: string;
}

export interface SignInState {
	redirect_uri: string;
	connection: SignInConnection | null;
	domains: SignInDomain[];
	enforce: { allowed: boolean; needs_domain: boolean; needs_test: boolean };
}

export type DomainCheck =
	| "verified"
	| "record_not_found"
	| "dns_unavailable"
	| "claimed";

export interface SignInImpact {
	domains: string[];
	accounts: number;
	outside_organisation: number;
	you_keep_password: boolean;
}

export interface ConnectionInput {
	tenant_id: string;
	client_id: string;
	client_secret: string | null;
	secret_expires_on: string | null;
}

const base = (orgId: string) => `/v2/orgs/${orgId}/sign-in`;
export const signInKey = (orgId: string) => ["v2", "orgs", orgId, "sign-in"];

export const useSignInQuery = (orgId: string) =>
	useQuery({
		queryFn: () => apiJson<SignInState>(base(orgId)),
		queryKey: signInKey(orgId),
	});

/** A change to the connection or its domains. The card shows its failure in place. */
function useSignInChange<Input, Result extends SignInState = SignInState>(
	orgId: string,
	send: (input: Input) => Promise<Result>,
) {
	const queryClient = useQueryClient();
	return useMutation({
		meta: { errorToast: false },
		mutationFn: send,
		onSuccess: (state) => queryClient.setQueryData(signInKey(orgId), state),
	});
}

export const useSaveConnection = (orgId: string) =>
	useSignInChange(orgId, (body: ConnectionInput) =>
		apiJson<SignInState>(base(orgId), { body, method: "PUT" }),
	);

export const useRemoveConnection = (orgId: string) =>
	useSignInChange(orgId, (_: undefined) =>
		apiJson<SignInState>(base(orgId), { method: "DELETE" }),
	);

export const useAddDomain = (orgId: string) =>
	useSignInChange(orgId, (domain: string) =>
		apiJson<SignInState>(`${base(orgId)}/domains`, {
			body: { domain },
			method: "POST",
		}),
	);

export const useVerifyDomain = (orgId: string) =>
	useSignInChange(orgId, (domainId: string) =>
		apiJson<SignInState & { check: { result: DomainCheck } }>(
			`${base(orgId)}/domains/${domainId}/verify`,
			{ method: "POST" },
		),
	);

export const useRemoveDomain = (orgId: string) =>
	useSignInChange(orgId, (domainId: string) =>
		apiJson<SignInState>(`${base(orgId)}/domains/${domainId}`, {
			method: "DELETE",
		}),
	);

export const useSetEnforcement = (orgId: string) =>
	useSignInChange(
		orgId,
		(body: { enforced?: boolean; owners_keep_password?: boolean }) =>
			apiJson<SignInState>(`${base(orgId)}/enforce`, { body, method: "PUT" }),
	);

/** Read when the admin asks to require Microsoft, so the count is today's. */
export const useImpact = (orgId: string) =>
	useMutation({
		meta: { errorToast: false },
		mutationFn: () => apiJson<SignInImpact>(`${base(orgId)}/impact`),
	});
