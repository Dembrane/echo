import { t } from "@lingui/core/macro";

/** Why a Microsoft sign-in came back without signing in (`?sso_error=`). */
export const SSO_ERRORS = [
	"tenant_mismatch",
	"no_access",
	"domain_not_verified",
	"email_missing",
	"not_assigned",
	"consent_required",
	"cancelled",
	"idp_unavailable",
	"misconfigured",
	"secret_expired",
	"account_inactive",
	"link_expired",
] as const;
export type SsoError = (typeof SSO_ERRORS)[number];

/** A value from the address bar: an unknown one reads as a broken setup. */
export function asSsoError(value: string | null): SsoError | null {
	if (!value) return null;
	return (SSO_ERRORS as readonly string[]).includes(value)
		? (value as SsoError)
		: "misconfigured";
}

/** For the person signing in: what happened and what they can do. */
export function signInErrorText(error: SsoError): string {
	switch (error) {
		case "tenant_mismatch":
			return t`That Microsoft account is from another organisation or is a personal account. Log in with your work account.`;
		case "no_access":
			return t`There is no dembrane account or invitation for your email address. Ask your organisation admin to invite you.`;
		case "domain_not_verified":
			return t`Your email domain is not set up for this organisation's Microsoft sign-in. Ask your organisation admin.`;
		case "email_missing":
			return t`Microsoft did not share your email address. Ask your IT admin to add it to your account.`;
		case "not_assigned":
			return t`You have not been given access to dembrane in Microsoft. Ask your IT admin.`;
		case "consent_required":
			return t`Your IT admin still needs to approve dembrane in Microsoft.`;
		case "cancelled":
			return t`Microsoft sign-in was cancelled.`;
		case "idp_unavailable":
			return t`Microsoft did not respond. Try again in a few minutes.`;
		case "misconfigured":
			return t`Microsoft sign-in is not set up correctly. Ask your organisation admin.`;
		case "secret_expired":
			return t`Microsoft sign-in has expired for your organisation. Ask your organisation admin.`;
		case "account_inactive":
			return t`This account is not active.`;
		case "link_expired":
			return t`The login took too long or was already used. Start again.`;
	}
}
