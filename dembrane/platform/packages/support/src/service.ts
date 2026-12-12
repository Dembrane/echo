import { ConflictError, NotFoundError, newId } from "@dembrane/core";
import { type Attach, withImages } from "./attachments";
import {
  type Clock,
  forwardsToSam,
  type MessageVisibility,
  SUPPORT_ACCESS_OFFER_MS,
  type Ticket,
  type TicketCategory,
  type TicketEvent,
  type TicketKind,
  type TicketMessage,
  type TicketScope,
  type TicketSource,
  type ViewerFacts,
  type When,
} from "./model";
import {
  queueDefaultAssignedBell,
  queueResolvedNotices,
  queueTicketNotices,
  type ReplyEmail,
} from "./reply-email";
import {
  activeStaffIdByEmail,
  type Conn,
  displayNames,
  insertMessage,
  insertTicket,
  lockTicket,
  messageOwner,
  ticketById,
  ticketsOfOrg,
  writeClock,
  writeQuietFields,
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
const read = (w: When) => (typeof w === "string" ? w : w());
const isUniqueViolation = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return (e?.code ?? e?.cause?.code) === "23505";
};

/** A write naming the version it saw is refused once the ticket moved past it. */
function expectVersion(t: Ticket, version: number | undefined) {
  if (version !== undefined && t.version !== version)
    throw new ConflictError("support.ticket_changed");
}

const imageCount = (a: Attach | undefined) => a?.images.length ?? 0;

/** A client id taken before: the same message resent gets the ticket back; anyone else's, or a change, a 409. */
async function replayedMessage(
  c: Conn,
  ticketId: string,
  id: string,
  sent: {
    authorUserId: string;
    body: string;
    visibility?: MessageVisibility | undefined;
    resolve?: boolean | undefined;
    attach?: Attach | undefined;
  },
) {
  const prior = await messageOwner(c, id);
  if (!prior) return null;
  if (prior.ticketId !== ticketId) throw new ConflictError("support.duplicate_id");
  const t = found(await ticketById(c, ticketId));
  // Asking to resolve matches once the ticket is resolved, however it got there; not asking never undoes it.
  const same =
    prior.authorUserId === sent.authorUserId &&
    prior.body === sent.body &&
    prior.visibility === (sent.visibility ?? "public") &&
    prior.images === imageCount(sent.attach) &&
    (!sent.resolve || t.status === "resolved");
  if (!same) throw new ConflictError("support.duplicate_id");
  return t;
}

async function replayedTicket(
  c: Conn,
  id: string,
  sent: Pick<
    Ticket,
    "openedBy" | "requesterUserId" | "source" | "subject" | "kind" | "scope" | "orgId"
  > & {
    body: string;
    workspaceId?: string | null | undefined;
    suggestedCategory?: TicketCategory | null | undefined;
    attach?: Attach | undefined;
  },
) {
  const prior = await ticketById(c, id);
  if (!prior) return null;
  const same =
    prior.openedBy === sent.openedBy &&
    prior.requesterUserId === sent.requesterUserId &&
    prior.source === sent.source &&
    prior.subject === sent.subject &&
    prior.kind === sent.kind &&
    prior.scope === sent.scope &&
    prior.orgId === sent.orgId &&
    prior.workspaceId === (sent.workspaceId ?? null) &&
    prior.suggestedCategory === (sent.suggestedCategory ?? null) &&
    prior.messages[0]?.body === sent.body &&
    prior.messages[0]?.attachments.length === imageCount(sent.attach);
  if (!same) throw new ConflictError("support.duplicate_id");
  return prior;
}

export async function openTicket(
  c: Conn,
  i: {
    /** A client id: a replay by the same opener answers the first ticket. */
    id?: string | undefined;
    orgId: string | null;
    workspaceId?: string | null;
    scope: TicketScope;
    kind: TicketKind;
    source: TicketSource;
    subject: string;
    body: string;
    openedBy: string | null;
    by: "requester" | "staff";
    requesterUserId: string | null;
    suggestedCategory?: TicketCategory | null;
    context?: Record<string, unknown>;
    now: When;
    /** Tells the requester: received when they opened it, opened when staff did. */
    replyEmail?: ReplyEmail;
    /** The deployment's support settings, such as the default assignee; replyEmail's when absent. */
    notices?: ReplyEmail | undefined;
    attach?: Attach | undefined;
    /** Lets staff join the ticket's workspace for SUPPORT_ACCESS_OFFER_MS from now. */
    offerAccess?: boolean | undefined;
    /** Runs in the same transaction once the ticket is written; a replay skips it. */
    onWritten?: ((tx: Conn, t: Ticket) => Promise<void>) | undefined;
  },
): Promise<Ticket> {
  const id = i.id ?? newId();
  const again = () => (i.id ? replayedTicket(c, id, i) : null);
  const prior = await again();
  if (prior) return prior;
  const messageId = newId();
  try {
    return await withImages(i.attach, id, messageId, (attachments) =>
      c.transaction(async (tx) => {
        const now = read(i.now);
        const notices = i.notices ?? i.replyEmail;
        const assignee = notices?.defaultAssigneeEmail;
        const first: TicketMessage = {
          id: messageId,
          body: i.body,
          fromStaff: i.by === "staff",
          visibility: "public",
          authorUserId: i.openedBy,
          createdAt: now,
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
          assigneeUserId: assignee ? await activeStaffIdByEmail(tx, assignee) : null,
          source: i.source,
          // The opener's pick starts as the category; staff change it if it is wrong.
          category: i.suggestedCategory ?? null,
          suggestedCategory: i.suggestedCategory ?? null,
          context: i.context ?? {},
          ...next(
            null,
            { type: "opened", by: i.by, internal: i.kind === "internal" || i.scope === "internal" },
            now,
            requesterHasWritten([first]),
          ),
          forwardedAt: forwardsToSam(i) ? null : now,
          supportAccessUntil:
            i.offerAccess && i.workspaceId
              ? new Date(Date.parse(now) + SUPPORT_ACCESS_OFFER_MS).toISOString()
              : null,
          createdAt: now,
          updatedAt: now,
        });
        await insertMessage(tx, id, first);
        const t = found(await ticketById(tx, id));
        if (notices)
          await queueTicketNotices(
            tx,
            notices,
            t,
            first,
            i.by === "requester" ? "received" : "opened",
          );
        if (notices && t.assigneeUserId && t.assigneeUserId !== i.openedBy)
          await queueDefaultAssignedBell(tx, t, t.assigneeUserId, i.openedBy, now);
        await i.onWritten?.(tx, t);
        return t;
      }),
    );
  } catch (err) {
    // Two sends of one draft at once: the slower one finds the first's ticket.
    const raced = isUniqueViolation(err) ? await again() : null;
    if (raced) return raced;
    throw err;
  }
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
    now: When;
    /** A client id: a replay by the same author on this ticket writes nothing. */
    id?: string | undefined;
    /** The version the writer saw; an older one than the ticket's is refused. */
    version?: number | undefined;
    /** Tells the other side: the requester of a staff reply, the assignee of a customer one; absent, nobody. */
    replyEmail?: ReplyEmail | undefined;
    attach?: Attach | undefined;
    /** Runs in the same transaction once the message is written; a replay skips it. */
    onWritten?: ((tx: Conn, t: Ticket) => Promise<void>) | undefined;
  },
): Promise<Ticket> {
  if (i.visibility === "internal_note" && !i.fromStaff)
    throw new Error("Only staff write internal notes");
  const messageId = i.id ?? newId();
  const again = (k: Conn) => (i.id ? replayedMessage(k, i.ticketId, messageId, i) : null);
  const prior = await again(c);
  if (prior) return prior;
  return withImages(i.attach, i.ticketId, messageId, (attachments) =>
    c.transaction(async (tx) => {
      const t = found(await lockTicket(tx, i.ticketId));
      // A replay sent while the first was still writing finds it under the lock, and drops its uploads.
      const raced = await again(tx);
      if (raced) throw new Replayed(raced);
      expectVersion(t, i.version);
      const now = read(i.now);
      const m: TicketMessage = {
        id: messageId,
        body: i.body,
        fromStaff: i.fromStaff,
        visibility: i.visibility ?? "public",
        authorUserId: i.authorUserId,
        createdAt: now,
        attachments,
      };
      const ev: TicketEvent =
        m.visibility === "internal_note"
          ? { type: "internal_note" }
          : { type: m.fromStaff ? "staff_replied" : "requester_replied" };
      const written = requesterHasWritten([...t.messages, m]);
      const replied = next(t, ev, now, written);
      // Reply and resolve on a resolved ticket keeps when it was resolved.
      const resolvedAt = t.status === "resolved" ? (t.resolvedAt ?? now) : now;
      const clock = i.resolve ? next(replied, { type: "resolved" }, resolvedAt, written) : replied;
      const customerSeesChange = m.visibility === "public" || i.resolve === true;
      await insertMessage(tx, t.id, m);
      if (customerSeesChange) await writeClock(tx, t.id, clock, now);
      // A note moves only the version.
      else await writeQuietFields(tx, t.id, {});
      if (i.replyEmail)
        await queueTicketNotices(
          tx,
          i.replyEmail,
          t,
          m,
          m.fromStaff
            ? i.resolve
              ? "resolved"
              : "replied"
            : t.status === "resolved"
              ? "reopened"
              : "requester_replied",
        );
      const after = found(await ticketById(tx, t.id));
      await i.onWritten?.(tx, after);
      return after;
    }),
  ).catch((err: unknown) => {
    if (err instanceof Replayed) return err.ticket;
    throw err;
  });
}

/** Thrown out of a write that found its replay done, so its stored images are deleted. */
class Replayed extends Error {
  constructor(readonly ticket: Ticket) {
    super("replayed");
  }
}

export function resolveTicket(
  c: Conn,
  i: {
    ticketId: string;
    now: string;
    version?: number | undefined;
    /** Staff resolving: tells the requester, unless it was already resolved. */
    email?: { email: ReplyEmail; by: string } | undefined;
  },
): Promise<Ticket> {
  return c.transaction(async (tx) => {
    const t = found(await lockTicket(tx, i.ticketId));
    expectVersion(t, i.version);
    const resolved = next(t, { type: "resolved" }, i.now, requesterHasWritten(t.messages));
    if (sameClock(resolved, t)) return t;
    await writeClock(tx, t.id, resolved, i.now);
    const after = found(await ticketById(tx, t.id));
    if (i.email) await queueResolvedNotices(tx, i.email.email, after, i.email.by);
    return after;
  });
}

/** A staff change made under the ticket's lock, refused once it moved past the version the tab saw. */
export function changeTicket(
  c: Conn,
  id: string,
  version: number | undefined,
  change: (tx: Conn, t: Ticket) => Promise<void>,
): Promise<void> {
  return c.transaction(async (tx) => {
    const t = found(await lockTicket(tx, id));
    expectVersion(t, version);
    await change(tx, t);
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
