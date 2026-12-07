import { t } from "@lingui/core/macro";
import { useState } from "react";
import { useSignInCatalog } from "@/components/organisation/microsoft/i18n";
import { track } from "@/lib/analytics/events";
import { startOrgSignIn } from "@/lib/auth";
import { authErrorCode, describeAuthError } from "../utils/errorUtils";

/**
 * The login page of the language the person is on, carrying what the current page's address
 * says about where they were going. `extra` marks how they come back.
 */
export function loginReturnUrl(
	search: URLSearchParams,
	extra: Record<string, string> = {},
): string {
	const url = new URL(
		window.location.pathname.replace(/[^/]*\/?$/, "login"),
		window.location.origin,
	);
	for (const name of ["next", "new", "email", "again"]) {
		const value = search.get(name);
		if (value) url.searchParams.set(name, value);
	}
	for (const [name, value] of Object.entries(extra))
		url.searchParams.set(name, value);
	return url.toString();
}

/** Leaves for Microsoft, or says why it could not. */
export function useMicrosoftSignIn() {
	// Fetched with the page, so the words are in before anything is refused.
	useSignInCatalog();
	const [leaving, setLeaving] = useState(false);
	const [error, setError] = useState("");

	const start = async (email: string, search: URLSearchParams) => {
		setError("");
		setLeaving(true);
		track("login_microsoft_started");
		try {
			const url = await startOrgSignIn({
				...(search.get("again") && { again: true }),
				callbackURL: loginReturnUrl(search, { sso: "complete" }),
				email: email.trim(),
				errorCallbackURL: loginReturnUrl(search),
			});
			window.location.assign(url);
		} catch (e) {
			setLeaving(false);
			setError(
				authErrorCode(e) === "SSO_NOT_AVAILABLE"
					? t`Microsoft sign-in is not set up for this email address.`
					: describeAuthError(e, { flow: "password" }),
			);
		}
	};

	return { clearError: () => setError(""), error, leaving, start };
}
