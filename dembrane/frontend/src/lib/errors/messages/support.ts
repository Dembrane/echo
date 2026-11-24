import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

/** Support tickets raised and followed from the Support page. */
export const support = {
	"support.attachment_not_found": msg({
		id: "error.support.attachment_not_found",
		message:
			"We could not find this image. It may have been removed, or you may not have access.",
	}),
	"support.ticket_not_found": msg({
		id: "error.support.ticket_not_found",
		message:
			"We could not find this ticket. It may have been removed, or you may not have access.",
	}),
	"support.too_many_attachments": msg({
		id: "error.support.too_many_attachments",
		message: "You can add at most {max} images.",
	}),
} satisfies Messages<"support">;
