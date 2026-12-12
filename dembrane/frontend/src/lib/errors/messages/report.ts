import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

export const report = {
	"report.already_generating": msg({
		id: "error.report.already_generating",
		message:
			"A report for this project is already being made. Wait for it to finish, then try again.",
	}),
	"report.not_found": msg({
		id: "error.report.not_found",
		message: "We could not find this report. It may have been deleted.",
	}),
	"report.not_scheduled": msg({
		id: "error.report.not_scheduled",
		message:
			"This report is not scheduled, so there is nothing to publish early.",
	}),
	"report.schedule_invalid": msg({
		id: "error.report.schedule_invalid",
		message: "That date and time could not be read. Pick the time again.",
	}),
	"report.schedule_too_soon": msg({
		id: "error.report.schedule_too_soon",
		message: "Pick a time at least 10 minutes from now.",
	}),
	"report.v2_multi_project_not_shareable": msg({
		id: "error.report.v2_multi_project_not_shareable",
		message:
			"A report map that covers more than one project cannot be shared yet.",
	}),
	"report.v2_not_editable": msg({
		id: "error.report.v2_not_editable",
		message:
			"This report map cannot be changed. Generate a new one to change what it shows.",
	}),
	"report.v2_nothing_to_add": msg({
		id: "error.report.v2_nothing_to_add",
		message: "There are no new Popcorns to add to this report.",
	}),
	"report.v2_report_full": msg({
		id: "error.report.v2_report_full",
		message:
			"This report holds as many Popcorns as it can. Generate a new report to include the new ones.",
	}),
	"report.v2_too_few_popcorns": msg({
		id: "error.report.v2_too_few_popcorns",
		message:
			"A report map needs at least three verified Popcorns. Try again once more participants have checked theirs.",
	}),
} satisfies Messages<"report">;
