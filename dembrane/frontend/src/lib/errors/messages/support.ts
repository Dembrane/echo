import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

/** Support tickets raised and followed from the Support page. */
export const support = {
	"support.assignee_not_staff": msg({
		id: "error.support.assignee_not_staff",
		message: "Only an active staff member can be assigned. Pick someone else.",
	}),
	"support.attachment_not_found": msg({
		id: "error.support.attachment_not_found",
		message:
			"We could not find this image. It may have been removed, or you may not have access.",
	}),
	"support.duplicate_id": msg({
		id: "error.support.duplicate_id",
		message: "This was already sent.",
	}),
	"support.only_unplaced": msg({
		id: "error.support.only_unplaced",
		message:
			"This ticket is already placed. Only an unplaced ticket can be placed in a workspace.",
	}),
	"support.ticket_changed": msg({
		id: "error.support.ticket_changed",
		message:
			"This ticket changed while you were writing. Check the latest, then send again.",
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
