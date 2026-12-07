import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

export const feedback = {
	"feedback.message_not_found": msg({
		id: "error.feedback.message_not_found",
		message: "We could not find this message. It may have been deleted.",
	}),
} satisfies Messages<"feedback">;
