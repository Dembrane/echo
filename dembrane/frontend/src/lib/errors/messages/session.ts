import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

export const session = {
	"session.timed_out": msg({
		id: "error.session.timed_out",
		message: "You were signed out after a time-out. Log in to continue.",
	}),
} satisfies Messages<"session">;
