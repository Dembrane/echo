import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

export const destruction = {
	"destruction.disabled": msg({
		id: "error.destruction.disabled",
		message: "Permanent deletion is not switched on yet.",
	}),
	"destruction.filter_required": msg({
		id: "error.destruction.filter_required",
		message: "Choose at least one project, tag or date.",
	}),
	"destruction.in_progress": msg({
		id: "error.destruction.in_progress",
		message:
			"This item is being deleted permanently and can no longer be restored.",
	}),
	"destruction.not_found": msg({
		id: "error.destruction.not_found",
		message: "We could not find this deleted item. Reload the page.",
	}),
	"destruction.parent_deleted": msg({
		id: "error.destruction.parent_deleted",
		message: "Restore the project first.",
	}),
	"destruction.selection_changed": msg({
		id: "error.destruction.selection_changed",
		message:
			"The selection now holds {count, plural, one {# conversation} other {# conversations}}. Check the number and type it again.",
	}),
	"destruction.statement_not_ready": msg({
		id: "error.destruction.statement_not_ready",
		message: "Nothing in this batch has been permanently deleted yet.",
	}),
	"destruction.window_closed": msg({
		id: "error.destruction.window_closed",
		message: "The time to restore this item has passed.",
	}),
} satisfies Messages<"destruction">;
