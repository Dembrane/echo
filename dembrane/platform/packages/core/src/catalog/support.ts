import type { Codes } from "./types";

/** Support tickets anyone signed in raises and follows from the Support page. */
export const support = {
  "support.ticket_not_found": {
    action: "none",
    detail: "Ticket not found",
    description: "The ticket does not exist, or the signed-in person may not see it.",
  },
  "support.requester_unknown": {
    action: "fix_input",
    detail: "No one with this email",
    audience: "staff",
    description: "Staff opened a ticket on behalf of an email address that has no user.",
  },
  "support.only_unplaced": {
    action: "none",
    detail: "Only an unplaced ticket can be placed in a workspace",
    audience: "staff",
    description: "Staff tried to place a workspace, account or internal ticket in a workspace.",
  },
} as const satisfies Codes<"support">;
