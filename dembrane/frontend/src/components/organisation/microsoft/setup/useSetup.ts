import { useMutation, useQuery } from "@tanstack/react-query";
import { API_BASE_URL } from "@/config";
import { apiJson } from "@/lib/apiJson";
import { ensureOk } from "@/lib/errors/read";
import { base, type SignInState, useSignInChange } from "../useSignIn";

export interface DomainTenant {
	domain: string;
	tenant: "found" | "none" | "personal";
	tenant_id: string | null;
}

export const useLookupDomain = (orgId: string) =>
	useMutation({
		meta: { errorToast: false },
		mutationFn: (domain: string) =>
			apiJson<DomainTenant>(`${base(orgId)}/lookup`, {
				body: { domain },
				method: "POST",
			}),
	});

export const useStartSetup = (orgId: string) =>
	useSignInChange(orgId, (body: { domain: string; tenant_id: string }) =>
		apiJson<SignInState>(`${base(orgId)}/setup`, { body, method: "PUT" }),
	);

export const useStopSetup = (orgId: string) =>
	useSignInChange(orgId, (_: undefined) =>
		apiJson<SignInState>(`${base(orgId)}/setup`, { method: "DELETE" }),
	);

export const useFinishSetup = (orgId: string) =>
	useSignInChange(orgId, (_: undefined) =>
		apiJson<SignInState>(`${base(orgId)}/setup/finish`, { method: "POST" }),
	);

export const useMakeLink = (orgId: string) =>
	useSignInChange(orgId, (_: undefined) =>
		apiJson<SignInState & { link_url: string }>(`${base(orgId)}/setup/link`, {
			method: "POST",
		}),
	);

export const useRevokeLink = (orgId: string) =>
	useSignInChange(orgId, (_: undefined) =>
		apiJson<SignInState>(`${base(orgId)}/setup/link`, { method: "DELETE" }),
	);

// What the holder of a setup link calls. No session goes with it: the token is what the
// server checks. It travels in the body, so no address that gets logged carries it.

export type SetupLinkPage =
	| { state: "closed"; name: string | null }
	| {
			state: "open";
			name: string | null;
			organisation: string | null;
			tenant_id: string;
			redirect_uri: string;
			expires_at: string;
	  };

async function linkCall<T>(path: "open" | "save", body: object): Promise<T> {
	const res = await fetch(`${API_BASE_URL}/v2/sign-in-setup/${path}`, {
		body: JSON.stringify(body),
		credentials: "omit",
		headers: { "Content-Type": "application/json" },
		method: "POST",
		referrerPolicy: "origin",
	});
	await ensureOk(res);
	return (await res.json()) as T;
}

export const useSetupLink = (token: string) =>
	useQuery({
		meta: { errorToast: false },
		queryFn: () => linkCall<SetupLinkPage>("open", { token }),
		queryKey: ["sign-in-setup", token],
		refetchOnWindowFocus: false,
	});

export interface AppDetails {
	client_id: string;
	client_secret: string;
	secret_expires_on: string;
}

export const useUseSetupLink = (token: string) =>
	useMutation({
		meta: { errorToast: false },
		mutationFn: (app: AppDetails) =>
			linkCall<{ state: "saved" }>("save", { token, ...app }),
	});
