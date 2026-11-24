import type { Codes } from "./types";

/** Support tickets anyone signed in raises and follows from the Support page. */
export const support = {
  "support.ticket_not_found": {
    action: "none",
    detail: "Ticket not found",
    description: "The ticket does not exist, or the signed-in person may not see it.",
  },
  "support.only_requester": {
    action: "none",
    detail: "Only the person who raised this ticket can change who sees it",
    description: "Someone other than the requester tried to make a ticket private or shared.",
  },
} as const satisfies Codes<"support">;
