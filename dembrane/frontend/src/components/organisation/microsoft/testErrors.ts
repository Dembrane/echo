import { t } from "@lingui/core/macro";
import type { SsoError } from "@/components/auth/microsoft/ssoErrors";

/** For the admin testing the connection: what to change. */
export function testErrorText(error: SsoError): string {
	switch (error) {
		case "tenant_mismatch":
			return t`You signed in with an account from another tenant. Use an account from the tenant ID you entered.`;
		case "no_access":
			return t`This account cannot log in to dembrane.`;
		case "domain_not_verified":
			return t`The email address of the account you used is not on a verified domain. Verify the domain, then test again.`;
		case "email_missing":
			return t`Microsoft sent no email address. Fill in the Email field of the user in Microsoft Entra.`;
		case "not_assigned":
			return t`The account is not assigned to the app. Assign it in Microsoft Entra, under Enterprise applications.`;
		case "consent_required":
			return t`The app needs consent. Grant admin consent for openid, profile and email in Microsoft Entra.`;
		case "cancelled":
			return t`The test was cancelled.`;
		case "idp_unavailable":
			return t`Microsoft did not respond. Test again in a few minutes.`;
		case "misconfigured":
			return t`Microsoft refused the connection. Check the client ID, the client secret value and the redirect URI.`;
		case "secret_expired":
			return t`The client secret has expired. Add a new secret.`;
		case "account_inactive":
			return t`This account is not active.`;
		case "link_expired":
			return t`The test took too long or was already used. Start it again.`;
	}
}
