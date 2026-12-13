import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

export const staff = {
	"staff.confirmation_required": msg({
		id: "error.staff.confirmation_required",
		message: "Confirm your identity with your authenticator to continue.",
	}),
	"staff.support_access_disabled": msg({
		id: "error.staff.support_access_disabled",
		message:
			"The customer has not allowed support access, or has withdrawn it. Ask them to turn it on.",
	}),
} satisfies Messages<"staff">;
