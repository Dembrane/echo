import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiJson } from "@/lib/apiJson";
import { sessionEmail, sessionEnded, startOrgSignIn } from "@/lib/auth";
import { stripLanguagePrefix } from "@/lib/language";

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
	/** Set when the saved details came in through a setup link. */
	entered_by_link_at: string | null;
}

export interface SignInDomain {
	id: string;
	domain: string;
	verified: boolean;
	last_checked_at: string | null;
	/** Until when dembrane looks for the record by itself. */
	check_until: string | null;
	check_stopped: boolean;
	record_name: string;
	record_value: string;
}

/** A set-up under way. Its link's address is only ever in the answer that made it. */
export interface SignInSetup {
	tenant_id: string;
	started_at: string;
	started_by: string | null;
	link: {
		state: "open" | "used" | "revoked" | "expired";
		made_by: string | null;
		made_at: string;
		expires_at: string;
	} | null;
}

export interface SignInState {
	redirect_uri: string;
	/** Null before setting up starts and once it is finished. */
	setup: SignInSetup | null;
	connection: SignInConnection | null;
	domains: SignInDomain[];
	/**
	 * What is typed to confirm a change to the whole connection: the verified domain, or the
	 * organisation's name where several are. Null until one is verified, when the setup
	 * holds nobody yet.
	 */
	confirm_word: string | null;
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
	/** Owners whose password still works while Microsoft is required. */
	owners_with_backup: number;
	you_keep_password: boolean;
}

export interface ConnectionInput {
	tenant_id: string;
	client_id: string;
	client_secret: string | null;
	secret_expires_on: string | null;
}

export const base = (orgId: string) => `/v2/orgs/${orgId}/sign-in`;
export const signInKey = (orgId: string) => ["v2", "orgs", orgId, "sign-in"];

/** How often a set-up under way is read again: DNS and the setup link change it. */
const SETUP_POLL_MS = 30_000;

export const useSignInQuery = (orgId: string) =>
	useQuery({
		queryFn: () => apiJson<SignInState>(base(orgId)),
		queryKey: signInKey(orgId),
		refetchInterval: (query) =>
			query.state.data?.setup ? SETUP_POLL_MS : false,
	});

/** Marks the Sign-in page the admin lands on once set-up is finished. */
export const DONE_PARAM = "done";

/** Marks the address Microsoft sends the admin back to after such a change. */
export const BACK_PARAM = "sso_back";

/**
 * A change that holds accounts to Microsoft also ends the admin's own session when that was
 * a password one. The page they are on no longer works then, so they go on to Microsoft and
 * come back to it. The change stays pending until the page is gone, so nothing on it answers
 * in the meantime.
 */
async function endingOwnSession<Result>(
	orgId: string,
	change: () => Promise<Result>,
	/** The page to come back to, when it is not the one the change was made on. */
	to?: string,
): Promise<Result> {
	const email = await sessionEmail().catch(() => null);
	const result = await change();
	if (!(await sessionEnded())) return result;
	const { origin, pathname } = window.location;
	// The login page of the language they are on, which leads back here.
	const language = pathname.slice(
		0,
		pathname.length - stripLanguagePrefix(pathname).length,
	);
	const login = new URL(`${language}/login`, origin);
	const back = to ? `${language}${to}` : pathname;
	login.searchParams.set("next", back);
	const returning = new URL(back, origin);
	returning.searchParams.set(BACK_PARAM, "1");
	const microsoft = await startOrgSignIn({
		callbackURL: returning.toString(),
		errorCallbackURL: login.toString(),
		orgId,
		...(email && { email }),
	}).catch(() => null);
	// Settles only if the browser brings this page back, as its back button can.
	const shownAgain = new Promise((resolve) =>
		window.addEventListener("pageshow", resolve, { once: true }),
	);
	window.location.assign(microsoft ?? login.toString());
	await shownAgain;
	return result;
}

/** A change to the connection or its domains. The card shows its failure in place. */
export function useSignInChange<
	Input,
	Result extends SignInState = SignInState,
>(orgId: string, send: (input: Input) => Promise<Result>) {
	const queryClient = useQueryClient();
	return useMutation({
		meta: { errorToast: false },
		mutationFn: send,
		onSuccess: (state) => queryClient.setQueryData(signInKey(orgId), state),
	});
}

export const useSaveConnection = (orgId: string) =>
	useSignInChange(orgId, (body: ConnectionInput & { confirm?: string }) =>
		apiJson<SignInState>(base(orgId), { body, method: "PUT" }),
	);

/**
 * A removal. With the typed confirmation it is a POST to the removal's own address, as a
 * DELETE's body is not sure to arrive.
 */
const removeAt = (path: string, confirm: string | undefined) =>
	confirm
		? apiJson<SignInState>(`${path}/remove`, {
				body: { confirm },
				method: "POST",
			})
		: apiJson<SignInState>(path, { method: "DELETE" });

export const useRemoveConnection = (orgId: string) =>
	useSignInChange(orgId, (input: { confirm: string } | undefined) =>
		removeAt(base(orgId), input?.confirm),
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
		endingOwnSession(orgId, () =>
			apiJson<SignInState & { check: { result: DomainCheck } }>(
				`${base(orgId)}/domains/${domainId}/verify`,
				{ method: "POST" },
			),
		),
	);

export const useRemoveDomain = (orgId: string) =>
	useSignInChange(orgId, (input: { id: string; confirm?: string }) =>
		removeAt(`${base(orgId)}/domains/${input.id}`, input.confirm),
	);

export const useSetEnforcement = (orgId: string, backTo?: string) =>
	useSignInChange(
		orgId,
		(body: {
			enforced?: boolean;
			owners_keep_password?: boolean;
			confirm?: string;
		}) =>
			endingOwnSession(
				orgId,
				() =>
					apiJson<SignInState>(`${base(orgId)}/enforce`, {
						body,
						method: "PUT",
					}),
				backTo,
			),
	);

/**
 * Who a risky change reaches, read when its dialog opens: everyone the connection holds, or
 * those on one domain.
 */
export const useImpactNow = (
	orgId: string,
	enabled: boolean,
	domainId: string | null = null,
) =>
	useQuery({
		enabled,
		gcTime: 0,
		meta: { errorToast: false },
		queryFn: () =>
			apiJson<SignInImpact>(
				`${base(orgId)}/impact${domainId ? `?domain_id=${domainId}` : ""}`,
			),
		queryKey: [...signInKey(orgId), "impact", domainId],
		staleTime: 0,
	});

/** Read when the admin asks to require Microsoft, so the count is today's. */
export const useImpact = (orgId: string) =>
	useMutation({
		meta: { errorToast: false },
		mutationFn: () => apiJson<SignInImpact>(`${base(orgId)}/impact`),
	});
