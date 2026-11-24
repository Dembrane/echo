import { NotFoundError, newId } from "@dembrane/core";
import { type Attach, withImages } from "./attachments";
import {
  type Clock,
  FORWARDED_AS,
  type MessageVisibility,
  type Ticket,
  type TicketCategory,
  type TicketEvent,
  type TicketKind,
  type TicketMessage,
  type TicketScope,
  type TicketSource,
  type ViewerFacts,
} from "./model";
import { queueReplyEmail, type ReplyEmail } from "./reply-email";
import {
  type Conn,
  displayNames,
  insertMessage,
  insertTicket,
  lockTicket,
  ticketById,
  ticketsOfOrg,
  writeClock,
} from "./storage";
import { next } from "./transitions";
import { canSee, visibleMessages } from "./visibility";

export type { Conn } from "./storage";

const found = (t: Ticket | null): Ticket => {
  if (!t) throw new NotFoundError("question.not_found");
  return t;
};
const requesterHasWritten = (ms: readonly TicketMessage[]) =>
  ms.some((m) => !m.fromStaff && m.visibility === "public");
const sameClock = (a: Clock, b: Clock) =>
  a.status === b.status && a.firstResponseAt === b.firstResponseAt && a.resolvedAt === b.resolvedAt;

export function openTicket(
  c: Conn,
  i: {
    id?: string;
    orgId: string | null;
    workspaceId?: string | null;
    scope: TicketScope;
    kind: TicketKind;
    source: TicketSource;
    subject: string;
    body: string;
    openedBy: string;
    by: "requester" | "staff";
    requesterUserId: string | null;
    suggestedCategory?: TicketCategory | null;
    context?: Record<string, unknown>;
    now: string;
    /** Emails the requester a ticket staff opened for them; absent, nobody is emailed. */
    replyEmail?: ReplyEmail;
    attach?: Attach | undefined;
  },
): Promise<Ticket> {
  const id = i.id ?? newId();
  const messageId = newId();
  return withImages(i.attach, id, messageId, (attachments) =>
    c.transaction(async (tx) => {
      const first: TicketMessage = {
        id: messageId,
        body: i.body,
        fromStaff: i.by === "staff",
        visibility: "public",
        authorUserId: i.openedBy,
        createdAt: i.now,
        attachments,
      };
      await insertTicket(tx, {
        id,
        kind: i.kind,
        scope: i.scope,
        orgId: i.orgId,
        workspaceId: i.workspaceId ?? null,
        subject: i.subject,
        requesterUserId: i.requesterUserId,
        openedBy: i.openedBy,
        source: i.source,
        suggestedCategory: i.suggestedCategory ?? null,
        context: i.context ?? {},
        ...next(null, { type: "opened", by: i.by }, i.now, requesterHasWritten([first])),
        forwardedAt: FORWARDED_AS[i.source] ? null : i.now,
        createdAt: i.now,
        updatedAt: i.now,
      });
      await insertMessage(tx, id, first);
      const t = found(await ticketById(tx, id));
      if (i.replyEmail) await queueReplyEmail(tx, i.replyEmail, t, first, "opened");
      return t;
    }),
  );
}

export async function postMessage(
  c: Conn,
  i: {
    ticketId: string;
    authorUserId: string;
    fromStaff: boolean;
    body: string;
    visibility?: MessageVisibility;
    resolve?: boolean;
    now: string;
    /** Emails the requester a staff reply; absent, nobody is emailed. */
    replyEmail?: ReplyEmail;
    attach?: Attach | undefined;
  },
): Promise<Ticket> {
  if (i.visibility === "internal_note" && !i.fromStaff)
    throw new Error("Only staff write internal notes");
  const messageId = newId();
  return withImages(i.attach, i.ticketId, messageId, (attachments) =>
    c.transaction(async (tx) => {
      const t = found(await lockTicket(tx, i.ticketId));
      const m: TicketMessage = {
        id: messageId,
        body: i.body,
        fromStaff: i.fromStaff,
        visibility: i.visibility ?? "public",
        authorUserId: i.authorUserId,
        createdAt: i.now,
        attachments,
      };
      const ev: TicketEvent =
        m.visibility === "internal_note"
          ? { type: "internal_note" }
          : { type: m.fromStaff ? "staff_replied" : "requester_replied" };
      const written = requesterHasWritten([...t.messages, m]);
      const replied = next(t, ev, i.now, written);
      // Reply and resolve on a resolved ticket keeps when it was resolved.
      const resolvedAt = t.status === "resolved" ? (t.resolvedAt ?? i.now) : i.now;
      const clock = i.resolve ? next(replied, { type: "resolved" }, resolvedAt, written) : replied;
      const customerSeesChange = m.visibility === "public" || i.resolve === true;
      await insertMessage(tx, t.id, m);
      if (customerSeesChange) await writeClock(tx, t.id, clock, i.now);
      if (i.replyEmail)
        await queueReplyEmail(tx, i.replyEmail, t, m, i.resolve ? "resolved" : "replied");
      return found(await ticketById(tx, t.id));
    }),
  );
}

export function resolveTicket(c: Conn, i: { ticketId: string; now: string }): Promise<Ticket> {
  return c.transaction(async (tx) => {
    const t = found(await lockTicket(tx, i.ticketId));
    const resolved = next(t, { type: "resolved" }, i.now, requesterHasWritten(t.messages));
    if (!sameClock(resolved, t)) await writeClock(tx, t.id, resolved, i.now);
    return found(await ticketById(tx, t.id));
  });
}

/** Newest updated first; tickets and messages the viewer may not see are left out. */
export async function orgTickets(
  c: Conn,
  orgId: string,
  v: ViewerFacts,
  scope?: TicketScope,
): Promise<Ticket[]> {
  return (await ticketsOfOrg(c, orgId, scope))
    .filter((t) => canSee(v, t))
    .map((t) => ({ ...t, messages: visibleMessages(v, t.messages) }));
}

export function getTicketUnchecked(c: Conn, id: string): Promise<Ticket | null> {
  return ticketById(c, id);
}

/** Names of the customers who wrote the tickets' messages, by user id, as the inbox shows them. */
export const customerAuthorNames = (c: Conn, ts: readonly Ticket[]) =>
  displayNames(
    c,
    ts.flatMap((t) => t.messages.filter((m) => !m.fromStaff).map((m) => m.authorUserId)),
  );
