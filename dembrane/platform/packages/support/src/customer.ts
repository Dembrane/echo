import type { Access, Policy, Principal } from "@dembrane/access";
import { ForbiddenError, isUuid, NotFoundError } from "@dembrane/core";
import type { Attach } from "./attachments";
import type { ClientContext } from "./contract";
import type { Ticket, TicketCategory, ViewerFacts } from "./model";
import { openTicket, postMessage, resolveTicket } from "./service";
import { type Conn, ticketById, ticketCandidatesFor } from "./storage";
import { canSee, visibleMessages } from "./visibility";

const shown = (v: ViewerFacts, t: Ticket): Ticket => ({
  ...t,
  messages: visibleMessages(v, t.messages),
});

const RAISE_ON_WORKSPACE: Policy = "chat:use";
const MY_TICKETS_LIMIT = 100;

export async function raiseTicket(
  c: Conn,
  access: Access,
  who: Principal,
  i: {
    workspaceId: string | null;
    kind: "request" | "feedback";
    subject: string;
    body: string;
    suggestedCategory: TicketCategory | null;
    pageUrl: string | null;
    client?: ClientContext | null;
    now: string;
    attach?: Attach;
  },
): Promise<Ticket> {
  const ws = i.workspaceId
    ? (await access.workspace(who, i.workspaceId, RAISE_ON_WORKSPACE)).workspace
    : null;
  return openTicket(c, {
    orgId: ws?.orgId ?? null,
    workspaceId: ws?.id ?? null,
    scope: ws ? "workspace" : "unplaced",
    kind: i.kind,
    source: "app",
    subject: i.subject,
    body: i.body,
    openedBy: who.directusUserId,
    by: "requester",
    requesterUserId: who.directusUserId,
    suggestedCategory: i.suggestedCategory,
    context: { page_url: i.pageUrl, ...(i.client && { client: i.client }) },
    now: i.now,
    attach: i.attach,
  });
}

/** The newest 100 by update; never internal tickets or notes. */
export async function myTickets(c: Conn, v: ViewerFacts): Promise<Ticket[]> {
  return (await ticketCandidatesFor(c, v, MY_TICKETS_LIMIT))
    .filter((t) => canSee(v, t))
    .map((t) => shown(v, t));
}

export async function myTicket(c: Conn, v: ViewerFacts, id: string): Promise<Ticket> {
  const t = isUuid(id) ? await ticketById(c, id) : null;
  if (!t || !canSee(v, t)) throw new NotFoundError("support.ticket_not_found");
  return shown(v, t);
}

export async function requesterReply(
  c: Conn,
  v: ViewerFacts,
  id: string,
  body: string,
  now: string,
  attach?: Attach,
): Promise<Ticket> {
  const t = await myTicket(c, v, id);
  const replied = await postMessage(c, {
    ticketId: t.id,
    authorUserId: v.userId,
    fromStaff: false,
    body,
    now,
    attach,
  });
  return shown(v, replied);
}

export async function requesterResolve(
  c: Conn,
  v: ViewerFacts,
  id: string,
  now: string,
): Promise<Ticket> {
  const t = await myTicket(c, v, id);
  // Admins who see a member's ticket reply on it; only its requester marks it solved.
  if (t.requesterUserId !== v.userId) throw new ForbiddenError("access.forbidden");
  return shown(v, await resolveTicket(c, { ticketId: t.id, now }));
}
