import type { Codes } from "./types";

export const destruction = {
  "destruction.disabled": {
    action: "none",
    detail: "Permanent deletion is not switched on in this environment",
    description: "Destroy now was asked while the destruction mode is report.",
  },
  "destruction.window_closed": {
    action: "none",
    detail: "The time to restore this item has passed",
    description: "A restore or destroy now came after the organisation's undo window.",
  },
  "destruction.in_progress": {
    action: "none",
    detail: "This item is being deleted permanently",
    description: "The item's destruction already started; it can no longer be restored.",
  },
  "destruction.parent_deleted": {
    action: "fix_input",
    detail: "Restore the project first",
    description: "A conversation was restored while its project is still deleted.",
  },
  "destruction.not_found": {
    action: "none",
    detail: "Deleted item not found",
    description: "The item is not deleted, or belongs to another workspace or organisation.",
  },
  "destruction.filter_required": {
    action: "fix_input",
    detail: "Choose at least one project, tag or date",
    description: "A bulk delete without any filter would delete every conversation.",
  },
  "destruction.selection_changed": {
    action: "retry",
    detail: "The selection now holds {count} conversations. Check it and confirm again.",
    description: "The typed count of a bulk delete no longer matches what the filters select.",
  },
  "destruction.statement_not_ready": {
    action: "wait",
    detail: "Nothing in this batch has been permanently deleted yet",
    description: "A deletion statement was asked for a batch with no destroyed item.",
  },
} as const satisfies Codes<"destruction">;
