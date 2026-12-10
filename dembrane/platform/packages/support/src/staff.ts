import type { Principal } from "@dembrane/access";
import { ConflictError, isUuid, NotFoundError, newId, ValidationError } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { fieldErrors } from "@dembrane/http/zod";
import { inArray } from "drizzle-orm";
import type { Attach } from "./attachments";
import type {
  CategoryFilter,
  InboxKey,
  InboxRow,
  Queue,
  StaffTicket,
  TicketCategory,
  When,
} from "./model";
import { queueAssignedNotices, type ReplyEmail } from "./reply-email";
import { changeTicket, openTicket, postMessage, resolveTicket } from "./service";
import {
  activeStaff,
  type Conn,
  type InboxSearch,
  inboxRows,
  liveWorkspace,
  peopleMatching,
  staffTicketById,
  ticketById,
  userIdByEmail,
  writeQuietFields,
} from "./storage";
import { extractInboxTranslationMeta, type InboxTranslationMeta } from "./translate";
import { workspacesOf } from "./viewer";

export type InboxRowWithTranslation = InboxRow & InboxTranslationMeta;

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

/** 200 of the queue after `before`, and where the next page starts. */
export async function inbox(
  c: Conn,
  staffUserId: string,
  queue: Queue,
  search: string | null,
  orgId: string | null = null,
  category: CategoryFilter | null = null,
  before: InboxKey | null = null,
): Promise<{ rows: InboxRowWithTranslation[]; more: boolean; next: InboxKey | null }> {
  const { rows, next } = await inboxRows(c, {
    queue,
    staffUserId,
    search: parseSearch(search),
    orgId,
    category,
    limit: INBOX_LIMIT,
    before,
  });
  const metaById = new Map<string, InboxTranslationMeta>();
  if (rows.length > 0) {
    const contextRows = await c
      .select({
        id: schema.support_ticket.id,
        context: schema.support_ticket.context,
      })
      .from(schema.support_ticket)
      .where(
        inArray(
          schema.support_ticket.id,
          rows.map((r) => r.id),
        ),
      );
    for (const ctxRow of contextRows) {
      metaById.set(ctxRow.id, extractInboxTranslationMeta(ctxRow.context));
    }
  }
  const enriched: InboxRowWithTranslation[] = rows.map((row) => ({
    ...row,
    ...(metaById.get(row.id) ?? {
      subjectEn: null,
      detectedLanguageCode: null,
      detectedLanguageName: null,
      locale: null,
    }),
  }));
  return { rows: enriched, more: next !== null, next };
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
  i: {
    body: string;
    note: boolean;
    resolve: boolean;
    now: When;
    attach?: Attach;
    /** A client id: a replay by the same staff member writes nothing. */
    id?: string | undefined;
    /** The version the tab saw; an older one than the ticket's is refused. */
    version?: number | undefined;
  },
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
    id: i.id,
    version: i.version,
    replyEmail,
    attach: i.attach,
  });
  return staffTicket(c, t.id);
}

/** With `email`, the requester hears it was resolved. */
export async function staffResolve(
  c: Conn,
  id: string,
  now: string,
  version?: number,
  email?: { email: ReplyEmail; by: string },
): Promise<StaffTicket> {
  const t = await staffTicket(c, id);
  await resolveTicket(c, { ticketId: t.id, now, version, email });
  return staffTicket(c, t.id);
}

export async function assign(
  c: Conn,
  id: string,
  assigneeUserId: string | null,
  version?: number,
): Promise<StaffTicket> {
  const t = await staffTicket(c, id);
  await changeTicket(c, t.id, version, (tx) => writeQuietFields(tx, t.id, { assigneeUserId }));
  return staffTicket(c, t.id);
}

/** "me" is the caller; anyone else must be active staff, and hears that a colleague assigned them. */
export async function assignStaff(
  c: Conn,
  who: Principal,
  id: string,
  assignee: "me" | string | null,
  version: number | undefined,
  notices: ReplyEmail,
): Promise<StaffTicket> {
  const userId = assignee === "me" ? who.directusUserId : assignee;
  const t = await staffTicket(c, id);
  if (userId !== null && userId !== who.directusUserId && !(await activeStaff(c, [userId])).length)
    throw new ValidationError("support.assignee_not_staff");
  await changeTicket(c, t.id, version, async (tx, locked) => {
    await writeQuietFields(tx, t.id, { assigneeUserId: userId });
    if (!userId || userId === who.directusUserId || userId === locked.assigneeUserId) return;
    const after = await ticketById(tx, t.id);
    if (after) await queueAssignedNotices(tx, notices, after, userId, who.directusUserId);
  });
  return staffTicket(c, t.id);
}

export async function setCategory(
  c: Conn,
  id: string,
  category: TicketCategory | null,
  version?: number,
): Promise<StaffTicket> {
  const t = await staffTicket(c, id);
  await changeTicket(c, t.id, version, (tx) => writeQuietFields(tx, t.id, { category }));
  return staffTicket(c, t.id);
}

export async function staffOpen(
  c: Conn,
  who: Principal,
  i: {
    /** A client id: a replay by the same staff member answers the first ticket. */
    id?: string | undefined;
    requesterEmail: string | null;
    workspaceId: string | null;
    internal: boolean;
    subject: string;
    body: string;
    now: When;
  },
  replyEmail: ReplyEmail,
): Promise<StaffTicket> {
  const opened = {
    id: i.id,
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

const isoNow = () => new Date().toISOString();

/**
 * Opens the internal ticket a staff proposal becomes (a change to an automation, a new one):
 * no requester, no organisation, waiting on dembrane, so it shows in the inbox and in Triage
 * like any internal ticket. The labels are made if they do not exist and are attached in the
 * same transaction as the ticket. Nobody is emailed: an internal ticket never notifies.
 */
export function staffProposalTicket(db: Db, notices: ReplyEmail, now: When = isoNow) {
  return async (i: {
    readonly subject: string;
    readonly body: string;
    /** Directus user id of the staff member who proposes. */
    readonly openedBy: string;
    readonly labels: readonly { readonly slug: string; readonly name: string }[];
    readonly context: Record<string, unknown>;
  }): Promise<{ id: string; number: number; subject: string }> => {
    const t = await openTicket(db, {
      orgId: null,
      scope: "internal",
      kind: "internal",
      source: "staff",
      subject: i.subject,
      body: i.body,
      openedBy: i.openedBy,
      by: "staff",
      requesterUserId: null,
      suggestedCategory: "idea",
      context: i.context,
      now,
      replyEmail: notices,
      onWritten: async (tx, ticket) => {
        if (!i.labels.length) return;
        await tx
          .insert(schema.support_label)
          .values(i.labels.map((l) => ({ id: newId(), slug: l.slug, name: l.name })))
          .onConflictDoNothing({ target: schema.support_label.slug });
        const labels = await tx
          .select({ id: schema.support_label.id })
          .from(schema.support_label)
          .where(
            inArray(
              schema.support_label.slug,
              i.labels.map((l) => l.slug),
            ),
          );
        await tx
          .insert(schema.support_ticket_label)
          .values(labels.map((l) => ({ ticketId: ticket.id, labelId: l.id })))
          .onConflictDoNothing();
      },
    });
    return { id: t.id, number: t.number, subject: t.subject };
  };
}

export async function placeTicket(
  c: Conn,
  id: string,
  workspaceId: string,
  version?: number,
): Promise<StaffTicket> {
  const t = await staffTicket(c, id);
  const ws = await workspaceToPlace(c, t.requesterUserId, workspaceId);
  await changeTicket(c, t.id, version, async (tx, locked) => {
    if (locked.scope !== "unplaced") throw new ConflictError("support.only_unplaced");
    await writeQuietFields(tx, t.id, { scope: "workspace", workspaceId: ws.id, orgId: ws.orgId });
  });
  return staffTicket(c, t.id);
}

export const PEOPLE_LIMIT = 10;

type OrgWorkspaces = { id: string; name: string; workspaces: { id: string; name: string }[] };

/** Matching people, each with the workspaces they reach grouped by org. */
export async function searchPeople(c: Conn, q: string) {
  const { people, more } = await peopleMatching(c, q, PEOPLE_LIMIT);
  const named = q.trim().toLowerCase();
  const found = await Promise.all(
    people.map(async ({ throughOrgOnly, ...p }) => {
      const reached = await workspacesOf(c, p.userId);
      if (throughOrgOnly && !reached.some((w) => w.name.toLowerCase().includes(named))) return null;
      const orgs = new Map<string, OrgWorkspaces>();
      for (const w of reached) {
        const o = orgs.get(w.orgId) ?? { id: w.orgId, name: w.orgName, workspaces: [] };
        o.workspaces.push({ id: w.id, name: w.name });
        orgs.set(w.orgId, o);
      }
      return { ...p, orgs: [...orgs.values()] };
    }),
  );
  return { people: found.filter((p) => p !== null), more };
}
