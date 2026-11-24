import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

/** Support tickets raised and followed from the Support page. */
export const support = {
	"support.ticket_not_found": msg({
		id: "error.support.ticket_not_found",
		message:
			"We could not find this ticket. It may have been removed, or you may not have access.",
	}),
} satisfies Messages<"support">;
