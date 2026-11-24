import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

/** Support tickets raised and followed from the Support page. */
export const support = {
	"support.only_requester": msg({
		id: "error.support.only_requester",
		message: "Only the person who raised this ticket can change who sees it.",
	}),
	"support.ticket_not_found": msg({
		id: "error.support.ticket_not_found",
		message: "We could not find this ticket. It may be private or removed.",
	}),
} satisfies Messages<"support">;
