import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

export const two_step = {
	"two_step.code_needed": msg({
		id: "error.two_step.code_needed",
		message: "Log in with your two-step sign-in code to do this.",
	}),
	"two_step.no_skips_left": msg({
		id: "error.two_step.no_skips_left",
		message: "No skips left. Set up two-step sign-in to carry on.",
	}),
	"two_step.provider_not_connected": msg({
		id: "error.two_step.provider_not_connected",
		message: "Connect Microsoft sign-in first.",
	}),
	"two_step.required": msg({
		id: "error.two_step.required",
		message: "This organisation requires two-step sign-in.",
	}),
	"two_step.required_by_org": msg({
		id: "error.two_step.required_by_org",
		message:
			"One of your organisations requires two-step sign-in, so it stays on.",
	}),
	"two_step.reset_elsewhere": msg({
		id: "error.two_step.reset_elsewhere",
		message:
			"Only dembrane support can reset this person's two-step sign-in.",
	}),
	"two_step.reset_not_named": msg({
		id: "error.two_step.reset_not_named",
		message:
			"Only named colleagues at dembrane can reset two-step sign-in. Ask one of them.",
	}),
	"two_step.reset_self": msg({
		id: "error.two_step.reset_self",
		message: "Change your own two-step sign-in in your account settings.",
	}),
	"two_step.reset_staff": msg({
		id: "error.two_step.reset_staff",
		message: "A dembrane support account can't be reset here.",
	}),
	"two_step.set_up_recently": msg({
		id: "error.two_step.set_up_recently",
		message:
			"Your two-step sign-in is less than 7 days old. Ask a colleague to reset this one.",
	}),
	"two_step.sign_in_again": msg({
		id: "error.two_step.sign_in_again",
		message: "Log in again to change two-step sign-in.",
	}),
	"two_step.yours_first": msg({
		id: "error.two_step.yours_first",
		message: "Turn on two-step sign-in for yourself first.",
	}),
} satisfies Messages<"two_step">;
