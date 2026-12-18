import type { Codes } from "./types";

export const report = {
  "report.not_found": {
    action: "none",
    detail: "Report not found",
    description: "The report does not exist, was deleted, or belongs to another project.",
  },
  "report.schedule_invalid": {
    action: "fix_input",
    detail: "Invalid scheduled_at datetime format: {value}",
    description: "The report's scheduled time does not parse as an ISO date or datetime.",
  },
  "report.schedule_too_soon": {
    action: "fix_input",
    detail: "Scheduled time must be at least 10 minutes in the future",
    description: "A scheduled report must start at least ten minutes from now.",
  },
  "report.already_generating": {
    action: "wait",
    detail: "A report is already being generated for this project",
    description: "One report draft at a time per project; another is still generating.",
  },
  "report.not_scheduled": {
    action: "none",
    detail: "Report is not scheduled",
    description: "Only a scheduled report can be published early.",
  },
  "report.v2_too_few_popcorns": {
    action: "none",
    detail: "A report map needs at least three verified Popcorns",
    description:
      "Report v2 builds from approved Popcorns in the landscape room; the project has fewer than three.",
  },
  "report.v2_not_editable": {
    action: "none",
    detail: "This report map cannot be changed this way",
    description:
      "A report v2 row takes no content or schedule edits; only a ready one can be published or unpublished.",
  },
  "report.v2_nothing_to_add": {
    action: "none",
    detail: "This report map already holds every eligible Popcorn",
    description: "Add new Popcorns found no approved Popcorn that the report map lacks.",
  },
  "report.v2_multi_project_not_shareable": {
    action: "none",
    detail: "A report map of more than one project cannot be shared",
    description:
      "Publishing refuses a report v2 map that covers several projects; who may read such a map in public is not decided.",
  },
  "report.v2_report_full": {
    action: "none",
    detail: "This report map cannot take more Popcorns",
    description:
      "The report map is capped or already holds the most Popcorns a report can hold; generate a new one instead.",
  },
} as const satisfies Codes<"report">;
