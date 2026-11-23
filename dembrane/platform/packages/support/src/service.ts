import { NotFoundError, newId } from "@dembrane/core";
import type {
  MessageVisibility,
  Ticket,
  TicketEvent,
  TicketKind,
  TicketMessage,
  TicketScope,
  TicketSource,
  ViewerFacts,
} from "./model";
import {
  type Conn,
  insertMessage,
  insertTicket,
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

export function openTicket(
  c: Conn,
  i: {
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
    now: string;
  },
): Promise<Ticket> {
  return c.transaction(async (tx) => {
    const first: TicketMessage = {
      id: newId(),
      body: i.body,
      fromStaff: i.by === "staff",
      visibility: "public",
      authorUserId: i.openedBy,
      createdAt: i.now,
    };
    const id = newId();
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
      ...next(null, { type: "opened", by: i.by }, i.now, requesterHasWritten([first])),
      createdAt: i.now,
      updatedAt: i.now,
    });
    await insertMessage(tx, id, first);
    return found(await ticketById(tx, id));
  });
}

export function postMessage(
  c: Conn,
  i: {
    ticketId: string;
    authorUserId: string;
    fromStaff: boolean;
    body: string;
    visibility?: MessageVisibility;
    resolve?: boolean;
    now: string;
  },
): Promise<Ticket> {
  return c.transaction(async (tx) => {
    const t = found(await ticketById(tx, i.ticketId, true));
    const m: TicketMessage = {
      id: newId(),
      body: i.body,
      fromStaff: i.fromStaff,
      visibility: i.visibility ?? "public",
      authorUserId: i.authorUserId,
      createdAt: i.now,
    };
    const ev: TicketEvent =
      m.visibility === "internal_note"
        ? { type: "internal_note" }
        : { type: m.fromStaff ? "staff_replied" : "requester_replied" };
    const written = requesterHasWritten([...t.messages, m]);
    const replied = next(t, ev, i.now, written);
    const clock = i.resolve ? next(replied, { type: "resolved" }, i.now, written) : replied;
    await insertMessage(tx, t.id, m);
    // A bare internal note leaves the ticket row as customers see it, updated time included.
    if (m.visibility === "public" || i.resolve) await writeClock(tx, t.id, clock, i.now);
    return found(await ticketById(tx, t.id));
  });
}

export function resolveTicket(c: Conn, i: { ticketId: string; now: string }): Promise<Ticket> {
  return c.transaction(async (tx) => {
    const t = found(await ticketById(tx, i.ticketId, true));
    const resolved = next(t, { type: "resolved" }, i.now, requesterHasWritten(t.messages));
    await writeClock(tx, t.id, resolved, i.now);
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

/** Unfiltered: for callers that already checked access. */
export function getTicket(c: Conn, id: string): Promise<Ticket | null> {
  return ticketById(c, id);
}
