import type { Principal } from "@dembrane/access";
import { ConflictError, isUuid, NotFoundError, ValidationError } from "@dembrane/core";
import { fieldErrors } from "@dembrane/http/zod";
import type { Attach } from "./attachments";
import type {
  CategoryFilter,
  InboxRow,
  Queue,
  StaffTicket,
  TicketCategory,
  WorkspaceChoice,
} from "./model";
import type { ReplyEmail } from "./reply-email";
import { openTicket, postMessage, resolveTicket } from "./service";
import {
  activeStaff,
  type Conn,
  type InboxSearch,
  inboxRows,
  liveWorkspace,
  staffTicketById,
  userIdByEmail,
  writePlacement,
  writeQuietFields,
} from "./storage";
import { workspacesOf } from "./viewer";

const INBOX_LIMIT = 200;
// Nine digits always fit the integer ticket number.
const TICKET_NUMBER = /^(#?)(\d{1,9})$/;

function parseSearch(raw: string | null): InboxSearch {
  const s = raw?.trim();
  if (!s) return null;
  const m = TICKET_NUMBER.exec(s);
  if (!m) return { number: null, text: s };
  return { number: Number(m[2]), text: m[1] ? null : s };
}

/** A live workspace the requester reaches, as the place picker lists them. */
async function workspaceToPlace(c: Conn, requesterUserId: string | null, id: string) {
  const ws = await liveWorkspace(c, id);
  if (!ws) throw new NotFoundError("workspace.not_found");
  const reached = requesterUserId ? await workspacesOf(c, requesterUserId) : [];
  if (!reached.some((w) => w.id === id))
    throw fieldErrors([{ field: "workspace_id", code: "field.invalid" }]);
  return ws;
}

export function inbox(
  c: Conn,
  staffUserId: string,
  queue: Queue,
  search: string | null,
  orgId: string | null = null,
  category: CategoryFilter | null = null,
): Promise<InboxRow[]> {
  return inboxRows(c, {
    queue,
    staffUserId,
    search: parseSearch(search),
    orgId,
    category,
    limit: INBOX_LIMIT,
  });
}

/** Every message, internal notes included. */
export async function staffTicket(c: Conn, id: string): Promise<StaffTicket> {
  const t = isUuid(id) ? await staffTicketById(c, id) : null;
  if (!t) throw new NotFoundError("support.ticket_not_found");
  return t;
}

export async function staffMessage(
  c: Conn,
  who: Principal,
  id: string,
  i: { body: string; note: boolean; resolve: boolean; now: string; attach?: Attach },
  replyEmail: ReplyEmail,
): Promise<StaffTicket> {
  const t = await staffTicket(c, id);
  await postMessage(c, {
    ticketId: t.id,
    authorUserId: who.directusUserId,
    fromStaff: true,
    body: i.body,
    visibility: i.note ? "internal_note" : "public",
    resolve: i.resolve,
    now: i.now,
    replyEmail,
    attach: i.attach,
  });
  return staffTicket(c, t.id);
}

export async function staffResolve(c: Conn, id: string, now: string): Promise<StaffTicket> {
  const t = await staffTicket(c, id);
  await resolveTicket(c, { ticketId: t.id, now });
  return staffTicket(c, t.id);
}

export async function assign(
  c: Conn,
  id: string,
  assigneeUserId: string | null,
): Promise<StaffTicket> {
  const t = await staffTicket(c, id);
  await writeQuietFields(c, t.id, { assigneeUserId });
  return staffTicket(c, t.id);
}

/** "me" is the caller; anyone else must be active staff. */
export async function assignStaff(
  c: Conn,
  who: Principal,
  id: string,
  assignee: "me" | string | null,
): Promise<StaffTicket> {
  const userId = assignee === "me" ? who.directusUserId : assignee;
  const t = await staffTicket(c, id);
  if (userId !== null && userId !== who.directusUserId && !(await activeStaff(c, [userId])).length)
    throw new ValidationError("support.assignee_not_staff");
  return assign(c, t.id, userId);
}

export async function setCategory(
  c: Conn,
  id: string,
  category: TicketCategory | null,
): Promise<StaffTicket> {
  const t = await staffTicket(c, id);
  await writeQuietFields(c, t.id, { category });
  return staffTicket(c, t.id);
}

export async function staffOpen(
  c: Conn,
  who: Principal,
  i: {
    requesterEmail: string | null;
    workspaceId: string | null;
    internal: boolean;
    subject: string;
    body: string;
    now: string;
  },
  replyEmail: ReplyEmail,
): Promise<StaffTicket> {
  const opened = {
    source: "staff",
    subject: i.subject,
    body: i.body,
    openedBy: who.directusUserId,
    by: "staff",
    now: i.now,
    replyEmail,
  } as const;
  if (i.internal) {
    const t = await openTicket(c, {
      ...opened,
      orgId: null,
      scope: "internal",
      kind: "internal",
      requesterUserId: null,
    });
    return staffTicket(c, t.id);
  }
  const requesterUserId = i.requesterEmail ? await userIdByEmail(c, i.requesterEmail) : null;
  if (!requesterUserId) throw new ValidationError("support.requester_unknown");
  const ws = i.workspaceId ? await workspaceToPlace(c, requesterUserId, i.workspaceId) : null;
  const t = await openTicket(c, {
    ...opened,
    orgId: ws?.orgId ?? null,
    workspaceId: ws?.id ?? null,
    scope: ws ? "workspace" : "unplaced",
    kind: "request",
    requesterUserId,
  });
  return staffTicket(c, t.id);
}

export async function placeTicket(c: Conn, id: string, workspaceId: string): Promise<StaffTicket> {
  const t = await staffTicket(c, id);
  const ws = await workspaceToPlace(c, t.requesterUserId, workspaceId);
  if (!(await writePlacement(c, t.id, ws))) throw new ConflictError("support.only_unplaced");
  return staffTicket(c, t.id);
}

export async function personByEmail(
  c: Conn,
  email: string,
): Promise<{ userId: string; workspaces: WorkspaceChoice[] } | null> {
  const userId = await userIdByEmail(c, email);
  return userId ? { userId, workspaces: await workspacesOf(c, userId) } : null;
}
