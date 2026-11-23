import { type Db, schema } from "@dembrane/db";
import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm";
import {
  type Clock,
  MESSAGE_VISIBILITIES,
  TICKET_CATEGORIES,
  TICKET_KINDS,
  TICKET_SCOPES,
  TICKET_SOURCES,
  type Ticket,
  type TicketMessage,
  type TicketScope,
} from "./model";
import { normalizeStatus } from "./transitions";

const { support_ticket: ticket, support_ticket_message: message } = schema;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Conn = Db | Tx;

type NewTicket = Omit<Ticket, "number" | "private" | "assigneeUserId" | "category" | "messages">;

const iso = (d: Date | null) => d?.toISOString() ?? null;
const date = (s: string | null) => (s === null ? null : new Date(s));

function oneOf<T extends string>(allowed: readonly T[], stored: string): T {
  const hit = allowed.find((a) => a === stored);
  if (hit === undefined) throw new Error(`Unexpected ticket value: ${stored}`);
  return hit;
}

export async function insertTicket(c: Conn, t: NewTicket): Promise<void> {
  await c.insert(ticket).values({
    ...t,
    firstResponseAt: date(t.firstResponseAt),
    resolvedAt: date(t.resolvedAt),
    createdAt: new Date(t.createdAt),
    updatedAt: new Date(t.updatedAt),
  });
}

export async function insertMessage(c: Conn, ticketId: string, m: TicketMessage): Promise<void> {
  await c.insert(message).values({ ...m, ticketId, createdAt: new Date(m.createdAt) });
}

export async function writeClock(c: Conn, id: string, k: Clock, now: string): Promise<void> {
  await c
    .update(ticket)
    .set({
      status: k.status,
      firstResponseAt: date(k.firstResponseAt),
      resolvedAt: date(k.resolvedAt),
      updatedAt: new Date(now),
    })
    .where(eq(ticket.id, id));
}

async function read(c: Conn, where: SQL | undefined, lock = false): Promise<Ticket[]> {
  const q = c.select().from(ticket).where(where).orderBy(desc(ticket.updatedAt), desc(ticket.id));
  const rows = await (lock ? q.for("update") : q);
  if (!rows.length) return [];
  const ms = await c
    .select()
    .from(message)
    .where(
      inArray(
        message.ticketId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(message.createdAt), asc(message.id));
  const byTicket = Map.groupBy(ms, (m) => m.ticketId);
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    kind: oneOf(TICKET_KINDS, r.kind),
    scope: oneOf(TICKET_SCOPES, r.scope),
    private: r.private,
    status: normalizeStatus(r.status),
    orgId: r.orgId,
    workspaceId: r.workspaceId,
    subject: r.subject,
    requesterUserId: r.requesterUserId,
    openedBy: r.openedBy,
    assigneeUserId: r.assigneeUserId,
    source: oneOf(TICKET_SOURCES, r.source),
    category: r.category === null ? null : oneOf(TICKET_CATEGORIES, r.category),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    firstResponseAt: iso(r.firstResponseAt),
    resolvedAt: iso(r.resolvedAt),
    messages: (byTicket.get(r.id) ?? []).map((m) => ({
      id: m.id,
      body: m.body,
      fromStaff: m.fromStaff,
      visibility: oneOf(MESSAGE_VISIBILITIES, m.visibility),
      authorUserId: m.authorUserId,
      createdAt: m.createdAt.toISOString(),
    })),
  }));
}

/** Locked rows stay locked until the transaction ends. */
export async function ticketById(c: Conn, id: string, lock = false): Promise<Ticket | null> {
  return (await read(c, eq(ticket.id, id), lock))[0] ?? null;
}

export function ticketsOfOrg(c: Conn, orgId: string, scope?: TicketScope): Promise<Ticket[]> {
  return read(c, and(eq(ticket.orgId, orgId), scope ? eq(ticket.scope, scope) : undefined));
}
