import { API_BASE_URL } from "@/config";

export type AccountChallenge = {
	method: "email" | "totp";
	session: string;
};

type Confirmation = {
	session: string;
	page: string;
	accepted: Promise<boolean>;
};

// Only the invitations submitted together in one form share the same answer.
// Other open forms can never queue an action behind this person's confirmation.
export type InvitationBatch = { confirmation?: Confirmation };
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

/** Retry once, only on the explicit refusal before any write. The browser
 * binding is checked by the server, including on later invitations in a batch. */
export async function accountFetch(
	url: string,
	init: RequestInit,
	batch?: InvitationBatch,
) {
	const kind = action(url, init.method);
	if (
		!kind ||
		(init.body != null && typeof init.body !== "string") ||
		typeof window === "undefined"
	)
		return fetch(url, init);
	const page = window.location.href;
	const active = () => !init.signal?.aborted && page === window.location.href;
	const confirmed = async (check: Confirmation) => {
		if (!(await check.accepted) || !active() || check.page !== page)
			return Response.json(
				{ code: "auth.confirmation_required" },
				{ status: 403 },
			);
		const headers = new Headers(init.headers);
		headers.set("x-confirmation-session", check.session);
		return fetch(url, { ...init, headers, redirect: "error" });
	};
	if (batch?.confirmation) return confirmed(batch.confirmation);

	const response = await fetch(url, init);
	if (response.status !== 403 || response.redirected || !active())
		return response;
	const error = await response
		.clone()
		.json()
		.catch(() => null);
	if (
		error?.code !== "auth.confirmation_required" ||
		!isChallenge(error.detail) ||
		!active()
	)
		return response;
	const challenge = error.detail;
	// Another worker in this submission may have received its refusal first.
	const pending = batch?.confirmation as Confirmation | undefined;
	if (pending)
		return pending.session === challenge.session
			? confirmed(pending)
			: response;
	if (prompting) return response;
	prompting = true;
	const accepted = import("@/components/auth/ConfirmAccountAction")
		.then(
			({ confirmAccountAction }) =>
				active() && confirmAccountAction(challenge, kind, init.signal),
		)
		.finally(() => {
			prompting = false;
		});
	const check = { accepted, page, session: challenge.session };
	if (batch) batch.confirmation = check;
	return confirmed(check);
}
