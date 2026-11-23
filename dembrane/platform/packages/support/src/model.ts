export const TICKET_KINDS = ["request", "feedback", "internal"] as const;
export const TICKET_SCOPES = ["workspace", "account", "unplaced", "internal"] as const;
export const TICKET_STATUSES = ["waiting_on_dembrane", "waiting_on_customer", "resolved"] as const;
export const TICKET_SOURCES = [
  "app",
  "feedback",
  "assistant",
  "mcp",
  "staff",
  "accounts",
  "import",
] as const;
export const TICKET_CATEGORIES = [
  "problem",
  "question",
  "billing",
  "account_access",
  "idea",
] as const;

export type TicketKind = (typeof TICKET_KINDS)[number];
export type TicketScope = (typeof TICKET_SCOPES)[number];
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export type TicketSource = (typeof TICKET_SOURCES)[number];
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export type Clock = {
  status: TicketStatus;
  firstResponseAt: string | null;
  resolvedAt: string | null;
};

export type TicketEvent =
  | { type: "opened"; by: "requester" | "staff" }
  | { type: "staff_replied" }
  | { type: "requester_replied" }
  | { type: "resolved" }
  | { type: "internal_note" };

export type ViewerFacts = {
  userId: string;
  staff: boolean;
  accountRole: boolean;
  workspaceAdmin: boolean;
};
export type TicketContent = "full" | "pointer";
