import { API_BASE_URL } from "@/config";
import { ApiRequestError, ensureOk } from "@/lib/errors/read";

export type AccountChallenge = {
	method: "email" | "totp";
	session: string;
};

export type ConfirmedAccess = { session: string; page: string };
let prompting = false;

function action(url: string, method: string | undefined) {
	const prefix = `${API_BASE_URL}/v2/`;
	if (!url.startsWith(prefix)) return null;
	const route = url.slice(prefix.length);
	if (method === "PATCH") {
		return /^(?:orgs|workspaces)\/[a-f0-9-]{36}\/members\/[a-f0-9-]{36}$/i.test(
			route,
		) || /^workspaces\/[a-f0-9-]{36}\/settings$/i.test(route)
			? "access"
			: null;
	}
	if (method !== "POST") return null;
	if (route === "me/confirmation/check") return "access";
	if (
		/^orgs\/[a-f0-9-]{36}\/account\/documents\/[a-f0-9-]{36}\/sign$/i.test(
			route,
		)
	)
		return "sign";
	if (
		/^orgs\/[a-f0-9-]{36}\/account\/(?:documents\/[a-f0-9-]{36}\/signer|tasks\/[a-f0-9-]{36}\/who-signs)$/i.test(
			route,
		)
	)
		return "signer";
	if (
		/^orgs\/[a-f0-9-]{36}\/(?:invites|account\/room\/people)$/i.test(route) ||
		/^workspaces\/[a-f0-9-]{36}\/(?:invite|join|support-access\/requests\/[a-f0-9-]{36}\/approve)$/i.test(
			route,
		) ||
		/^invites\/[a-f0-9-]{36}\/resend$/i.test(route)
	)
		return "access";
	return null;
}

function isChallenge(value: unknown): value is AccountChallenge {
	if (!value || typeof value !== "object") return false;
	const d = value as Partial<AccountChallenge>;
	return (
		(d.method === "email" || d.method === "totp") &&
		typeof d.session === "string" &&
		/^[a-f0-9]{64}$/.test(d.session)
	);
}

/** Once verified, never prompt again for this action. Each write checks the
 * browser binding as well as current permissions and the ten-minute deadline. */
export function confirmedFetch(
	url: string,
	init: RequestInit,
	proof: ConfirmedAccess,
) {
	if (
		window.location.href !== proof.page ||
		!url.startsWith(`${API_BASE_URL}/v2/`) ||
		init.signal?.aborted
	)
		throw new ApiRequestError(409, { code: "auth.confirmation_changed" });
	const headers = new Headers(init.headers);
	headers.set("x-confirmation-session", proof.session);
	return fetch(url, { ...init, headers, redirect: "error" });
}

/** Check before the first invitation in a batch or a ticket upload. Neither
 * the attachments nor the list of recipients should be sent twice. */
export async function confirmAccess(): Promise<ConfirmedAccess> {
	const page = window.location.href;
	const result = await accountFetch(
		`${API_BASE_URL}/v2/me/confirmation/check`,
		{
			body: "{}",
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			method: "POST",
			redirect: "error",
		},
	);
	await ensureOk(result);
	const value = await result.json().catch(() => null);
	if (
		page !== window.location.href ||
		typeof value?.session !== "string" ||
		!/^[a-f0-9]{64}$/.test(value.session)
	)
		throw new ApiRequestError(409, { code: "auth.confirmation_changed" });
	return { page, session: value.session };
}

/** Retry once, only on the explicit refusal before any write. Never replay a
 * stream or queue another action behind an unrelated confirmation. */
export async function accountFetch(
	url: string,
	init: RequestInit,
	proof?: ConfirmedAccess,
) {
	if (proof) return confirmedFetch(url, init, proof);
	const kind = action(url, init.method);
	if (
		!kind ||
		(init.body != null && typeof init.body !== "string") ||
		typeof window === "undefined"
	)
		return fetch(url, init);
	const page = window.location.href;
	const active = () => !init.signal?.aborted && page === window.location.href;
	const response = await fetch(url, init);
	if (response.status !== 403 || response.redirected || !active() || prompting)
		return response;
	const error = await response
		.clone()
		.json()
		.catch(() => null);
	if (
		error?.code !== "auth.confirmation_required" ||
		!isChallenge(error.detail) ||
		!active() ||
		prompting
	)
		return response;
	prompting = true;
	try {
		const { confirmAccountAction } = await import(
			"@/components/auth/ConfirmAccountAction"
		);
		if (
			!active() ||
			!(await confirmAccountAction(error.detail, kind, init.signal)) ||
			!active()
		)
			return Response.json(
				{ code: "auth.confirmation_required" },
				{ status: 403 },
			);
		return await confirmedFetch(url, init, {
			page,
			session: error.detail.session,
		});
	} finally {
		prompting = false;
	}
}
