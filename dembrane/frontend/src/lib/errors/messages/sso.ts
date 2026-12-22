import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

export const sso = {
	"sso.app_not_in_tenant": msg({
		id: "error.sso.app_not_in_tenant",
		message:
			"This app is not in tenant {tenant}. Register it there, or change the Directory (tenant) ID.",
	}),
	"sso.client_id_invalid": msg({
		id: "error.sso.client_id_invalid",
		message:
			"That is not a client ID. Copy the Application (client) ID from the app registration.",
	}),
	"sso.domain_claimed": msg({
		id: "error.sso.domain_claimed",
		message:
			"Another organisation has already verified this domain. Contact support if it is yours.",
	}),
	"sso.domain_invalid": msg({
		id: "error.sso.domain_invalid",
		message: "Enter a domain like example.org.",
	}),
	"sso.domain_limit": msg({
		id: "error.sso.domain_limit",
		message:
			"You have added the most domains possible. Contact support if you need more.",
	}),
	"sso.domain_not_found": msg({
		id: "error.sso.domain_not_found",
		message: "That domain was already removed.",
	}),
	"sso.domain_public": msg({
		id: "error.sso.domain_public",
		message: "Public email services cannot be used. Enter your own domain.",
	}),
	"sso.enforce_needs_domain": msg({
		id: "error.sso.enforce_needs_domain",
		message: "First verify a domain.",
	}),
	"sso.enforce_needs_second_step": msg({
		id: "error.sso.enforce_needs_second_step",
		message: "First confirm that your Microsoft requires two-step sign-in.",
	}),
	"sso.enforce_needs_test": msg({
		id: "error.sso.enforce_needs_test",
		message: "First test the sign-in yourself.",
	}),
	"sso.expiry_invalid": msg({
		id: "error.sso.expiry_invalid",
		message: "Enter a valid expiry date.",
	}),
	"sso.microsoft_unreachable": msg({
		id: "error.sso.microsoft_unreachable",
		message: "Microsoft did not respond. Try again in a few minutes.",
	}),
	"sso.not_configured": msg({
		id: "error.sso.not_configured",
		message: "First save the Microsoft connection.",
	}),
	"sso.required": msg({
		id: "error.sso.required",
		message: "Your organisation logs in with Microsoft.",
	}),
	"sso.secret_expired": msg({
		id: "error.sso.secret_expired",
		message: "The client secret has expired. Add a new secret.",
	}),
	"sso.secret_refused": msg({
		id: "error.sso.secret_refused",
		message:
			"Microsoft refused this secret. Copy the secret's Value, not its Secret ID.",
	}),
	"sso.secret_required": msg({
		id: "error.sso.secret_required",
		message: "Enter the client secret value.",
	}),
	"sso.setup_link_closed": msg({
		id: "error.sso.setup_link_closed",
		message: "This setup link no longer works",
	}),
	"sso.setup_not_ready": msg({
		id: "error.sso.setup_not_ready",
		message: "First verify a domain and save the app details.",
	}),
	"sso.setup_not_started": msg({
		id: "error.sso.setup_not_started",
		message: "First add your email domain.",
	}),
	"sso.tenant_id_invalid": msg({
		id: "error.sso.tenant_id_invalid",
		message:
			"That is not a tenant ID. Copy the Directory (tenant) ID from the app registration.",
	}),
	"sso.tenant_id_personal": msg({
		id: "error.sso.tenant_id_personal",
		message:
			"Personal Microsoft accounts cannot be used. Enter your organisation's Directory (tenant) ID.",
	}),
	"sso.tenant_not_found": msg({
		id: "error.sso.tenant_not_found",
		message:
			"Microsoft does not know this tenant ID. Check the Directory (tenant) ID.",
	}),
} satisfies Messages<"sso">;
