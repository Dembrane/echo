import type { StoredAttachment } from "./attachments";
import type { About, ClientContext, Trail } from "./contract";

export const TICKET_KINDS = ["request", "feedback", "internal"] as const;
export const TICKET_SCOPES = ["workspace", "account", "unplaced", "internal"] as const;
export const TICKET_STATUSES = ["waiting_on_dembrane", "waiting_on_customer", "resolved"] as const;
export const TICKET_SOURCES = ["app", "feedback", "assistant", "mcp", "staff", "accounts"] as const;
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
// Sources absent here are stamped forwarded on open.
export const FORWARDED_AS: Readonly<Partial<Record<TicketSource, string>>> = {
  app: "dashboard",
  feedback: "dashboard",
  assistant: "assistant",
  mcp: "agent_mcp",
  staff: "staff",
};
/** Account-card tickets belong to sales and never reach sam's support channel. */
export const forwardsToSam = (t: { source: TicketSource; scope: TicketScope }): boolean =>
  FORWARDED_AS[t.source] !== undefined && t.scope !== "account";
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];
/** How long a ticket's offer of workspace access lets staff join, from when it opens. */
export const SUPPORT_ACCESS_OFFER_MS = 24 * 3_600_000;
export const MESSAGE_VISIBILITIES = ["public", "internal_note"] as const;
export type MessageVisibility = (typeof MESSAGE_VISIBILITIES)[number];

export type Clock = {
  status: TicketStatus;
  firstResponseAt: string | null;
  resolvedAt: string | null;
};

export type TicketMessage = {
  id: string;
  body: string;
  fromStaff: boolean;
  visibility: MessageVisibility;
  authorUserId: string | null;
  createdAt: string;
  attachments: StoredAttachment[];
};

export type Ticket = Clock & {
  id: string;
  number: number;
  kind: TicketKind;
  scope: TicketScope;
  orgId: string | null;
  workspaceId: string | null;
  subject: string;
  requesterUserId: string | null;
  openedBy: string | null;
  assigneeUserId: string | null;
  source: TicketSource;
  category: TicketCategory | null;
  suggestedCategory: TicketCategory | null;
  createdAt: string;
  updatedAt: string;
  /** Moves on every write staff can see (not the forward stamp); a staff write naming an older one is refused. */
  version: number;
  /** Dembrane's newest public message when the requester last opened it; null if never. */
  requesterSeenAt: string | null;
  /** Until when the requester's offer lets staff join the workspace; null if none. */
  supportAccessUntil: string | null;
  messages: TicketMessage[];
};

/** The requester, else the asker of a previous-release account question (no requester until 0060 runs again). */
export const raiserOf = (t: Pick<Ticket, "requesterUserId" | "openedBy" | "scope" | "messages">) =>
  t.requesterUserId ??
  (t.scope === "account" && t.messages.some((m) => !m.fromStaff && m.authorUserId === t.openedBy)
    ? t.openedBy
    : null);

/** A public dembrane message newer than the raiser last opened the ticket; nobody else has unread. */
export const unreadBy = (
  userId: string,
  t: Pick<Ticket, "requesterUserId" | "openedBy" | "scope" | "messages" | "requesterSeenAt">,
) => {
  const seen =
    t.requesterSeenAt === null ? Number.NEGATIVE_INFINITY : Date.parse(t.requesterSeenAt);
  return (
    raiserOf(t) === userId &&
    t.messages.some(
      (m) => m.fromStaff && m.visibility === "public" && Date.parse(m.createdAt) > seen,
    )
  );
};

/** Where a list page ended: its last row's sort key, timestamps to the microsecond. */
export type TicketKey = readonly [resolved: boolean, updatedAt: string, id: string];
export type InboxKey = readonly [waitingSince: string | null, updatedAt: string, id: string];

/** A fixed time, or a clock read once the ticket is locked, so a slow upload cannot order a thread backwards. */
export type When = string | (() => string);

export type TicketLabels = {
  orgName: string | null;
  workspaceName: string | null;
  requesterEmail: string | null;
  requesterName: string | null;
  assigneeName: string | null;
  /** The assignee's avatar file id. */
  assigneeAvatar: string | null;
};
export type StaffTicket = Ticket &
  TicketLabels &
  Waiting & {
    pageUrl: string | null;
    client: ClientContext | null;
    trail: Trail | null;
    about: About | null;
    contextPath: string | null;
    pageContext: string | null;
    mcpClient: string | null;
  };
/** While it waits on dembrane and is not internal: the requester's latest public message, else the opening. */
export type Waiting = { waitingSince: string | null };
export type TicketHead = Omit<Ticket, "messages"> & TicketLabels & Waiting;
/** The newest message, cut to a preview. */
export type MessagePreview = { body: string; visibility: MessageVisibility };
export type InboxRow = TicketHead & { lastMessage: MessagePreview | null };
export type StaffMember = { id: string; name: string; avatar: string | null };
export type WorkspaceChoice = { id: string; name: string; orgId: string; orgName: string };
/** Someone staff can open a ticket for, as a search finds them. */
export type PersonFound = { userId: string; email: string | null; name: string | null };

export const INBOX_QUEUES = [
  "unassigned",
  "mine",
  "waiting_on_dembrane",
  "answered",
  "all",
  "resolved",
] as const;
export type Queue = (typeof INBOX_QUEUES)[number];
/** A staff category, or "none" for not set. */
export type CategoryFilter = TicketCategory | "none";

export type TicketEvent =
  | { type: "opened"; by: "requester" | "staff"; internal?: boolean }
  | { type: "staff_replied" }
  | { type: "requester_replied" }
  | { type: "resolved" }
  | { type: "internal_note" };

export type ViewerFacts = {
  userId: string;
  staff: boolean;
  accountOrgIds: ReadonlySet<string>;
  adminWorkspaceIds: ReadonlySet<string>;
};
export const STAFF_VIEWER = (userId: string): ViewerFacts => ({
  userId,
  staff: true,
  accountOrgIds: new Set(),
  adminWorkspaceIds: new Set(),
});
export type TicketContent = "full" | "pointer";
