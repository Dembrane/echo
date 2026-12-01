import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

export const sso = {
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
	"sso.secret_required": msg({
		id: "error.sso.secret_required",
		message: "Enter the client secret value.",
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
