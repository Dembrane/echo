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
  "support.assignee_not_staff": {
    action: "fix_input",
    detail: "Only an active staff member can be assigned",
    audience: "staff",
    description: "Staff assigned a ticket to someone who is not, or no longer, active staff.",
  },
  "support.too_many_attachments": {
    action: "fix_input",
    detail: "At most {max} images.",
    description: "A ticket message carries more images than allowed.",
  },
  "support.attachment_not_found": {
    action: "none",
    detail: "Image not found",
    description:
      "The message has no image at that position, or the signed-in person may not see the message.",
  },
  "support.ticket_changed": {
    action: "none",
    detail: "The ticket changed since it was loaded",
    audience: "staff",
    description:
      "Staff wrote to a ticket with a version that is no longer current: someone replied, resolved, assigned or placed it in the meantime. Nothing was written.",
  },
  "support.duplicate_id": {
    action: "none",
    detail: "This id is already taken",
    description:
      "A client id on a new ticket or message was already used by someone else or on another ticket. A replay by the same author is answered as the first call.",
  },
} as const satisfies Codes<"support">;
