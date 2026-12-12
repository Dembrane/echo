import { newId } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import {
  type AnyColumn,
  and,
  asc,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { storedAttachments } from "./attachments";
import { contextPath, type Place, type PlaceRef, type Places, safeSupportPage } from "./came-from";
import { About, ClientContext, Trail } from "./contract";
import {
  type CategoryFilter,
  type Clock,
  type InboxKey,
  type InboxRow,
  MESSAGE_VISIBILITIES,
  type MessagePreview,
  type PersonFound,
  type Queue,
  type StaffMember,
  type StaffTicket,
  TICKET_CATEGORIES,
  TICKET_KINDS,
  TICKET_SCOPES,
  TICKET_SOURCES,
  type Ticket,
  type TicketKey,
  type TicketMessage,
  type TicketScope,
  type ViewerFacts,
} from "./model";
import { normalizeStatus, storedAs } from "./transitions";

const {
  support_ticket: ticket,
  support_ticket_message: message,
  org,
  workspace,
  directus_users,
  directus_roles,
  project,
  conversation,
  project_chat: chat,
  project_report: report,
  support_access_event: accessEvent,
  notification,
  app_user,
  org_membership,
  workspace_membership: wm,
} = schema;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Conn = Db | Tx;

type NewTicket = Omit<Ticket, "number" | "messages" | "version" | "requesterSeenAt"> & {
  context: Record<string, unknown>;
  forwardedAt: string | null;
  slaDueAt?: string | null;
};

const DEFAULT_SLA_MS = 24 * 60 * 60 * 1000;

const iso = (d: Date | null) => d?.toISOString() ?? null;
const date = (s: string | null) => (s === null ? null : new Date(s));

export function defaultTicketSlaDueAt(
  t: Pick<NewTicket, "scope" | "status" | "createdAt" | "slaDueAt">,
): Date | null {
  if (t.slaDueAt !== undefined) return date(t.slaDueAt);
  if (t.scope !== "internal" && t.status === "waiting_on_dembrane") {
    return new Date(new Date(t.createdAt).getTime() + DEFAULT_SLA_MS);
  }
  return null;
}

function oneOf<T extends string>(allowed: readonly T[], stored: string): T {
  const hit = allowed.find((a) => a === stored);
  if (hit === undefined) throw new Error(`Unexpected ticket value: ${stored}`);
  return hit;
}

export async function insertTicket(c: Conn, t: NewTicket): Promise<void> {
  const createdAt = new Date(t.createdAt);
  await c.insert(ticket).values({
    ...t,
    firstResponseAt: date(t.firstResponseAt),
    resolvedAt: date(t.resolvedAt),
    forwardedAt: date(t.forwardedAt),
    supportAccessUntil: date(t.supportAccessUntil),
    slaDueAt: defaultTicketSlaDueAt(t),
    createdAt,
    updatedAt: new Date(t.updatedAt),
  });
}

export async function insertMessage(c: Conn, ticketId: string, m: TicketMessage): Promise<void> {
  await c.insert(message).values({ ...m, ticketId, createdAt: new Date(m.createdAt) });
}

/** Where a message id is taken, by whom and with what; null when it is free. */
export async function messageOwner(c: Conn, id: string) {
  const [m] = await c
    .select({
      ticketId: message.ticketId,
      authorUserId: message.authorUserId,
      body: message.body,
      visibility: message.visibility,
      attachments: message.attachments,
    })
    .from(message)
    .where(eq(message.id, id));
  return m ? { ...m, images: storedAttachments(m.attachments).length } : null;
}

const bumped = { version: sql`${ticket.version} + 1` };

type QuietFields = Partial<
  Pick<Ticket, "assigneeUserId" | "category" | "scope" | "orgId" | "workspaceId">
>;

/** Every write moves the version; quiet ones leave updated_at, which the customer sees. */
export async function writeQuietFields(c: Conn, id: string, f: QuietFields): Promise<void> {
  await c
    .update(ticket)
    .set({ ...f, ...bumped })
    .where(eq(ticket.id, id));
}

export async function writeClock(c: Conn, id: string, k: Clock, now: string): Promise<void> {
  const waitingOnDembrane = k.status === "waiting_on_dembrane";
  const clearsSla = k.status === "waiting_on_customer" || k.status === "resolved";
  await c
    .update(ticket)
    .set({
      status: k.status,
      firstResponseAt: date(k.firstResponseAt),
      resolvedAt: date(k.resolvedAt),
      updatedAt: new Date(now),
      ...(clearsSla && { slaDueAt: null }),
      ...(waitingOnDembrane && {
        snoozedUntil: null,
        slaDueAt: sql`coalesce(${ticket.slaDueAt}, case ${ticket.priority}
          when 'urgent' then ${now}::timestamptz + interval '2 hours'
          when 'high' then ${now}::timestamptz + interval '4 hours'
          when 'low' then ${now}::timestamptz + interval '72 hours'
          else ${now}::timestamptz + interval '24 hours'
        end)`,
      }),
      // A resolved ticket no longer offers access; reopening does not offer it again.
      ...(k.status === "resolved" && { supportAccessUntil: null }),
      ...bumped,
    })
    .where(eq(ticket.id, id));
}

type Row = typeof ticket.$inferSelect;

const head = (r: Row): Omit<Ticket, "messages"> => ({
  id: r.id,
  number: r.number,
  kind: oneOf(TICKET_KINDS, r.kind),
  scope: oneOf(TICKET_SCOPES, r.scope),
  status: normalizeStatus(r.status),
  orgId: r.orgId,
  workspaceId: r.workspaceId,
  subject: r.subject,
  requesterUserId: r.requesterUserId,
  openedBy: r.openedBy,
  assigneeUserId: r.assigneeUserId,
  source: oneOf(TICKET_SOURCES, r.source),
  category: r.category === null ? null : oneOf(TICKET_CATEGORIES, r.category),
  suggestedCategory:
    r.suggestedCategory === null ? null : oneOf(TICKET_CATEGORIES, r.suggestedCategory),
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
  firstResponseAt: iso(r.firstResponseAt),
  resolvedAt: iso(r.resolvedAt),
  version: r.version,
  requesterSeenAt: iso(r.requesterSeenAt),
  supportAccessUntil: iso(r.supportAccessUntil),
});

async function withMessages(c: Conn, rows: Row[]): Promise<Ticket[]> {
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
    ...head(r),
    messages: (byTicket.get(r.id) ?? []).map((m) => ({
      id: m.id,
      body: m.body,
      fromStaff: m.fromStaff,
      visibility: oneOf(MESSAGE_VISIBILITIES, m.visibility),
      authorUserId: m.authorUserId,
      createdAt: m.createdAt.toISOString(),
      attachments: storedAttachments(m.attachments),
    })),
  }));
}

export async function ticketById(c: Conn, id: string): Promise<Ticket | null> {
  const rows = await c.select().from(ticket).where(eq(ticket.id, id));
  return (await withMessages(c, rows))[0] ?? null;
}

export async function lockTicket(tx: Tx, id: string): Promise<Ticket | null> {
  const rows = await tx.select().from(ticket).where(eq(ticket.id, id)).for("update");
  return (await withMessages(tx, rows))[0] ?? null;
}

export async function ticketsOfOrg(c: Conn, orgId: string, scope?: TicketScope): Promise<Ticket[]> {
  const rows = await c
    .select()
    .from(ticket)
    .where(and(eq(ticket.orgId, orgId), scope ? eq(ticket.scope, scope) : undefined))
    .orderBy(desc(ticket.updatedAt), desc(ticket.id));
  return withMessages(c, rows);
}

const resolved = inArray(ticket.status, storedAs("resolved"));
const unresolved = notInArray(ticket.status, storedAs("resolved"));

// As apps/api's principal lookup: staff hold this role and are neither suspended nor archived.
const STAFF_ROLE = "Administrator";
const INACTIVE = ["suspended", "archived"];
type StaffTables = { u: { status: AnyColumn }; r: { name: AnyColumn } };
const activeStaffOf = ({ u, r }: StaffTables) =>
  and(eq(r.name, STAFF_ROLE), or(isNull(u.status), notInArray(u.status, INACTIVE)));
const isActiveStaff = activeStaffOf({ u: directus_users, r: directus_roles });
const au = alias(directus_users, "au");
const ar = alias(directus_roles, "ar");

/** Whether `k`'s assignee is active staff; a ticket whose assignee is not counts as unassigned. */
export const activelyAssignedOf = (k: string) =>
  sql`exists (select 1 from ${directus_users} ${au} join ${directus_roles} ${ar} on ${ar.id} = ${au.role}
    where ${au.id} = ${sql.raw(`${k}.assignee_user_id`)} and ${activeStaffOf({ u: au, r: ar })})`;

// To the microsecond, as stored, so a page never ends between two rows a Date rounds together.
const exact = (x: SQL | AnyColumn) =>
  sql<string | null>`to_char((${x}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const exactUpdate = exact(ticket.updatedAt).mapWith(String);
const olderThan = (updatedAt: string, id: string) =>
  sql`(${ticket.updatedAt}, ${ticket.id}) < (${updatedAt}::timestamptz, ${id}::uuid)`;

// Raised by the person: as requester, or as the asker of a previous-release account question (raiserOf).
const raisedBy = (userId: string) =>
  or(
    eq(ticket.requesterUserId, userId),
    and(
      isNull(ticket.requesterUserId),
      eq(ticket.scope, "account"),
      eq(ticket.openedBy, userId),
      sql`exists (select 1 from ${message} where ${message.ticketId} = ${ticket.id} and ${message.authorUserId} = ${userId} and not ${message.fromStaff})`,
    ),
  );
const lastAnswer = sql`(select max(${message.createdAt}) from ${message}
  where ${message.ticketId} = ${ticket.id} and ${message.fromStaff} and ${message.visibility} = 'public')`;
// As unreadBy: a public dembrane message newer than the requester last opened it.
const unseen = sql`${lastAnswer} > coalesce(${ticket.requesterSeenAt}, '-infinity')`;

/** The raiser opened it: dembrane's messages so far read as seen; with nothing new, nothing is written. */
export async function markSeen(c: Conn, id: string, userId: string): Promise<void> {
  await c
    .update(ticket)
    .set({ requesterSeenAt: lastAnswer })
    .where(and(eq(ticket.id, id), raisedBy(userId), unseen));
}

/** One row of the workspace's support access audit, as its settings list it. */
export async function insertAccessEvent(
  c: Conn,
  e: {
    workspace_id: string;
    event_code: string;
    actor_user_id: string | null;
    staff_user_id: string | null;
    params: Record<string, unknown>;
    created_at: string;
  },
): Promise<void> {
  await c.insert(accessEvent).values({ id: newId(), ...e });
}

/** The person's own tickets: those waiting on their answer, and those with a dembrane message they have not opened. */
export async function requesterSummary(
  c: Conn,
  userId: string,
): Promise<{ waiting: number; unread: number }> {
  const waiting = inArray(ticket.status, storedAs("waiting_on_customer"));
  const [r] = await c
    .select({
      waiting: sql<number>`count(*) filter (where ${waiting})::int`,
      unread: sql<number>`count(*) filter (where ${unseen})::int`,
    })
    .from(ticket)
    .where(and(raisedBy(userId), ne(ticket.kind, "internal"), ne(ticket.scope, "internal")));
  return { waiting: r?.waiting ?? 0, unread: r?.unread ?? 0 };
}

export const OWN_SUBJECTS_LIMIT = 200;

/** The person's own tickets (never internal), newest first: what the new-ticket form compares a subject with. */
export async function ownSubjects(c: Conn, userId: string) {
  const rows = await c
    .select({
      id: ticket.id,
      number: ticket.number,
      subject: ticket.subject,
      status: ticket.status,
    })
    .from(ticket)
    .where(and(raisedBy(userId), ne(ticket.kind, "internal"), ne(ticket.scope, "internal")))
    .orderBy(desc(ticket.createdAt), desc(ticket.id))
    .limit(OWN_SUBJECTS_LIMIT);
  return rows.map((r) => ({ ...r, status: normalizeStatus(r.status) }));
}

/** One page after `before`, open first then newest, so the first page holds every open ticket it can. */
export async function ticketCandidatesFor(
  c: Conn,
  v: ViewerFacts,
  limit: number,
  before: TicketKey | null,
): Promise<{ tickets: Ticket[]; next: TicketKey | null }> {
  const after = ([wasResolved, updatedAt, id]: TicketKey) =>
    wasResolved
      ? and(resolved, olderThan(updatedAt, id))
      : or(resolved, and(unresolved, olderThan(updatedAt, id)));
  const rows = await c
    .select({ row: ticket, at: exactUpdate })
    .from(ticket)
    .where(
      and(
        ne(ticket.kind, "internal"),
        or(
          eq(ticket.requesterUserId, v.userId),
          and(eq(ticket.scope, "workspace"), inArray(ticket.workspaceId, [...v.adminWorkspaceIds])),
          and(eq(ticket.scope, "account"), inArray(ticket.orgId, [...v.accountOrgIds])),
        ),
        before ? after(before) : undefined,
      ),
    )
    .orderBy(asc(resolved), desc(ticket.updatedAt), desc(ticket.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    tickets: await withMessages(
      c,
      page.map((r) => r.row),
    ),
    next:
      rows.length > limit && last
        ? [storedAs("resolved").includes(last.row.status), last.at, last.row.id]
        : null,
  };
}

const quoted = (xs: string[]) => xs.map((x) => `'${x}'`).join(", ");

/** SQL for when ticket `k` started waiting on dembrane: the requester's first public message after our last
 * public one (chasing does not restart it), else our last public one, else when it opened; null unless it waits
 * and is not internal. */
export const waitingSinceOf = (k: string) => {
  const ours = `(select max(s.created_at) from support_ticket_message s
    where s.ticket_id = ${k}.id and s.visibility = 'public' and s.from_staff)`;
  return sql.raw(`case when ${k}.status in (${quoted(storedAs("waiting_on_dembrane"))})
    and ${k}.scope <> 'internal'
    then coalesce((select min(m.created_at) from support_ticket_message m
      where m.ticket_id = ${k}.id and m.visibility = 'public' and not m.from_staff
        and m.created_at > coalesce(${ours}, '-infinity')), ${ours}, ${k}.created_at)
    end`);
};

const waitingSince = waitingSinceOf("support_ticket");
const activelyAssigned = activelyAssignedOf("support_ticket");
const isoOf = (exactTime: string | null) => exactTime && new Date(exactTime).toISOString();

const labelled = (c: Conn) =>
  c
    .select({
      row: ticket,
      orgName: org.name,
      workspaceName: workspace.name,
      requesterEmail: directus_users.email,
      waitedAt: exact(waitingSince),
      at: exactUpdate,
    })
    .from(ticket)
    .leftJoin(org, eq(org.id, ticket.orgId))
    .leftJoin(workspace, eq(workspace.id, ticket.workspaceId))
    .leftJoin(directus_users, eq(directus_users.id, ticket.requesterUserId));

/** Staff see an assignee who is no longer active staff as none, as the Unassigned queue counts them. */
async function withPeopleNames<T extends { row: Row }>(c: Conn, found: T[]) {
  const active = await activeStaffIds(
    c,
    found.map((h) => h.row.assigneeUserId),
  );
  const hits = found.map((h) =>
    h.row.assigneeUserId && !active.has(h.row.assigneeUserId)
      ? { ...h, row: { ...h.row, assigneeUserId: null } }
      : h,
  );
  const [names, pictures] = await Promise.all([
    displayNames(
      c,
      hits.flatMap((h) => [h.row.assigneeUserId, h.row.requesterUserId]),
    ),
    avatars(
      c,
      hits.map((h) => h.row.assigneeUserId),
    ),
  ]);
  const name = (id: string | null) => (id === null ? null : (names.get(id) ?? null));
  return hits.map((h) => ({
    ...h,
    requesterName: name(h.row.requesterUserId),
    assigneeName: name(h.row.assigneeUserId),
    assigneeAvatar:
      h.row.assigneeUserId === null ? null : (pictures.get(h.row.assigneeUserId) ?? null),
  }));
}

/** Avatar file ids by user id; people without one are left out. */
export async function avatars(
  c: Conn,
  userIds: readonly (string | null)[],
): Promise<Map<string, string>> {
  const want = ids(userIds);
  if (!want.length) return new Map();
  const rows = await c
    .select({ id: directus_users.id, avatar: directus_users.avatar })
    .from(directus_users)
    .where(inArray(directus_users.id, want));
  return new Map(rows.flatMap((u) => (u.avatar ? [[u.id, u.avatar] as const] : [])));
}

const PREVIEW_LENGTH = 200;

/** A short preview of the newest public message. Notes stay inside the case. */
async function lastMessages(c: Conn, ids: string[]): Promise<Map<string, MessagePreview>> {
  if (!ids.length) return new Map();
  const rows = await c
    .selectDistinctOn([message.ticketId], {
      ticketId: message.ticketId,
      body: sql<string>`left(${message.body}, ${PREVIEW_LENGTH})`,
      visibility: message.visibility,
    })
    .from(message)
    .where(and(inArray(message.ticketId, ids), eq(message.visibility, "public")))
    .orderBy(message.ticketId, desc(message.createdAt), desc(message.id));
  return new Map(
    rows.map((r) => [
      r.ticketId,
      { body: r.body, visibility: oneOf(MESSAGE_VISIBILITIES, r.visibility) },
    ]),
  );
}

export async function staffTicketById(c: Conn, id: string): Promise<StaffTicket | null> {
  const [hit] = await withPeopleNames(c, await labelled(c).where(eq(ticket.id, id)));
  if (!hit) return null;
  const { row, waitedAt, at: _at, ...labels } = hit;
  const [t] = await withMessages(c, [row]);
  const context = row.context as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return t
    ? {
        ...t,
        ...labels,
        waitingSince: isoOf(waitedAt),
        pageUrl: safeSupportPage(str(context.page_url)),
        client: ClientContext.nullable()
          .catch(null)
          .parse(context.client ?? null),
        trail: Trail.nullable()
          .catch(null)
          .parse(context.trail ?? null),
        about: About.nullable()
          .catch(null)
          .parse(context.about ?? null),
        contextPath: contextPath(t.workspaceId, context),
        pageContext: t.source === "assistant" ? str(context.page_context) : null,
        mcpClient: t.source === "mcp" ? str(context.client_name) : null,
      }
    : null;
}

export type InboxSearch =
  | { number: number; text: string | null }
  | { number: null; text: string }
  | null;

const QUEUES: Record<Queue, (me: string) => SQL | undefined> = {
  unassigned: () => and(unresolved, sql`not ${activelyAssigned}`),
  mine: (me) => and(unresolved, eq(ticket.assigneeUserId, me)),
  waiting_on_dembrane: () => inArray(ticket.status, storedAs("waiting_on_dembrane")),
  answered: () =>
    and(inArray(ticket.status, storedAs("waiting_on_customer")), ne(ticket.scope, "internal")),
  all: () => unresolved,
  resolved: () => resolved,
};

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

function matching(s: NonNullable<InboxSearch>): SQL | undefined {
  const like = s.text === null ? null : `%${escapeLike(s.text)}%`;
  return or(
    s.number === null ? undefined : eq(ticket.number, s.number),
    ...(like === null
      ? []
      : [ilike(ticket.subject, like), ilike(org.name, like), ilike(directus_users.email, like)]),
  );
}

export async function inboxRows(
  c: Conn,
  q: {
    queue: Queue;
    staffUserId: string;
    search: InboxSearch;
    orgId: string | null;
    category: CategoryFilter | null;
    limit: number;
    before: InboxKey | null;
  },
): Promise<{ rows: InboxRow[]; next: InboxKey | null }> {
  // A search or an org looks through every ticket, so one in another queue is never missed.
  const everywhere = q.search !== null || q.orgId !== null;
  const byWait = !everywhere && q.queue === "waiting_on_dembrane";
  // Internal tickets have no wait and list last.
  const after = ([waited, updatedAt, id]: InboxKey) => {
    const wait = sql`coalesce(${waitingSince}, 'infinity')`;
    const w = sql`coalesce(${waited}::timestamptz, 'infinity')`;
    return byWait
      ? or(sql`${wait} > ${w}`, and(sql`${wait} = ${w}`, olderThan(updatedAt, id)))
      : olderThan(updatedAt, id);
  };
  const rows = await labelled(c)
    .where(
      and(
        q.orgId === null ? undefined : and(eq(ticket.orgId, q.orgId), ne(ticket.kind, "internal")),
        q.search ? matching(q.search) : undefined,
        q.category === null
          ? undefined
          : q.category === "none"
            ? isNull(ticket.category)
            : eq(ticket.category, q.category),
        everywhere ? undefined : QUEUES[q.queue](q.staffUserId),
        q.before ? after(q.before) : undefined,
      ),
    )
    .orderBy(...(byWait ? [asc(waitingSince)] : []), desc(ticket.updatedAt), desc(ticket.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  const [named, last] = await Promise.all([
    withPeopleNames(c, page),
    lastMessages(
      c,
      // Only in-product requests get a public preview. Staff intake and
      // external channels stay inside the individual ticket.
      page
        .filter(
          ({ row }) =>
            row.kind !== "internal" &&
            row.scope !== "internal" &&
            ["app", "feedback", "assistant", "mcp", "accounts"].includes(row.source),
        )
        .map((r) => r.row.id),
    ),
  ]);
  const end = page.at(-1);
  return {
    rows: named.map(({ row, waitedAt, at: _at, ...labels }) => ({
      ...head(row),
      ...labels,
      waitingSince: isoOf(waitedAt),
      lastMessage: last.get(row.id) ?? null,
    })),
    next: rows.length > q.limit && end ? [end.waitedAt, end.at, end.row.id] : null,
  };
}

export async function orgName(c: Conn, id: string): Promise<string | null> {
  const [o] = await c.select({ name: org.name }).from(org).where(eq(org.id, id));
  return o?.name ?? null;
}

export async function liveWorkspace(
  c: Conn,
  id: string,
): Promise<{ id: string; orgId: string } | null> {
  const [w] = await c
    .select({ id: workspace.id, orgId: workspace.org_id })
    .from(workspace)
    .where(and(eq(workspace.id, id), isNull(workspace.deleted_at)));
  return w ?? null;
}

/** People whose email, name, org or workspace name holds `q`, by email; `more` when past `limit`. */
export async function peopleMatching(
  c: Conn,
  q: string,
  limit: number,
): Promise<{ people: (PersonFound & { throughOrgOnly: boolean })[]; more: boolean }> {
  const like = `%${escapeLike(q.trim())}%`;
  const one = { one: sql`1` };
  const inOrg = and(eq(org_membership.user_id, app_user.id), isNull(org_membership.deleted_at));
  const orgNamed = c
    .select(one)
    .from(org_membership)
    .innerJoin(org, eq(org.id, org_membership.org_id))
    .where(and(inOrg, isNull(org.deleted_at), ilike(org.name, like)));
  // A direct member outside the org (an external guest) is found by its name too.
  const directNamed = c
    .select(one)
    .from(wm)
    .innerJoin(workspace, eq(workspace.id, wm.workspace_id))
    .innerJoin(org, eq(org.id, workspace.org_id))
    .where(
      and(
        eq(wm.user_id, app_user.id),
        isNull(wm.deleted_at),
        ne(wm.source, "staff_support"),
        isNull(workspace.deleted_at),
        or(ilike(workspace.name, like), ilike(org.name, like)),
      ),
    );
  const orgWorkspaceNamed = c
    .select(one)
    .from(org_membership)
    .innerJoin(workspace, eq(workspace.org_id, org_membership.org_id))
    .where(and(inOrg, isNull(workspace.deleted_at), ilike(workspace.name, like)));
  const sure = or(
    ilike(directus_users.email, like),
    sql`concat_ws(' ', ${directus_users.first_name}, ${directus_users.last_name}) ilike ${like}`,
    exists(orgNamed),
    exists(directNamed),
  );
  const rows = await c
    .select({
      id: directus_users.id,
      email: directus_users.email,
      first: directus_users.first_name,
      last: directus_users.last_name,
      sure: sql<boolean>`coalesce(${sure}, false)`,
    })
    .from(directus_users)
    .leftJoin(app_user, eq(app_user.directus_user_id, directus_users.id))
    .where(or(sure, exists(orgWorkspaceNamed)))
    .orderBy(asc(directus_users.email), asc(directus_users.id))
    .limit(limit + 1);
  return {
    people: rows.slice(0, limit).map((u) => ({
      userId: u.id,
      email: u.email,
      name: [u.first, u.last].filter(Boolean).join(" ").trim() || null,
      // Found only by a workspace of their org, which they may not reach.
      throughOrgOnly: !u.sure,
    })),
    more: rows.length > limit,
  };
}

export async function userIdByEmail(c: Conn, email: string): Promise<string | null> {
  const [u] = await c
    .select({ id: directus_users.id })
    .from(directus_users)
    .where(sql`lower(${directus_users.email}) = ${email.trim().toLowerCase()}`)
    .orderBy(asc(directus_users.id))
    .limit(1);
  return u?.id ?? null;
}

const ids = (xs: readonly (string | null)[]) => [
  ...new Set(xs.filter((x): x is string => x !== null)),
];

const nameOf = (u: { first: string | null; last: string | null; email: string | null }) =>
  [u.first, u.last].filter(Boolean).join(" ").trim() || u.email?.split("@")[0];

/** app_user ids by directus id; people without one are left out. */
export async function appUserIdsOf(
  c: Conn,
  directusIds: readonly (string | null)[],
): Promise<Map<string, string>> {
  const want = ids(directusIds);
  if (!want.length) return new Map();
  const rows = await c
    .select({ id: app_user.id, directusId: app_user.directus_user_id })
    .from(app_user)
    .where(inArray(app_user.directus_user_id, want));
  return new Map(rows.flatMap((r) => (r.directusId ? [[r.directusId, r.id] as const] : [])));
}

export async function insertNotification(
  c: Conn,
  row: typeof notification.$inferInsert,
): Promise<void> {
  await c.insert(notification).values(row);
}

/** The active staff member with this email, as activeStaff finds them; null when none is. */
export async function activeStaffIdByEmail(c: Conn, email: string): Promise<string | null> {
  const [u] = await c
    .select({ id: directus_users.id })
    .from(directus_users)
    .innerJoin(directus_roles, eq(directus_roles.id, directus_users.role))
    .where(and(sql`lower(${directus_users.email}) = ${email.trim().toLowerCase()}`, isActiveStaff))
    .orderBy(asc(directus_users.id))
    .limit(1);
  return u?.id ?? null;
}

/** Those of the ids who are active staff, named or not. */
export async function activeStaffIds(
  c: Conn,
  userIds: readonly (string | null)[],
): Promise<Set<string>> {
  const want = ids(userIds);
  if (!want.length) return new Set();
  const rows = await c
    .select({ id: directus_users.id })
    .from(directus_users)
    .innerJoin(directus_roles, eq(directus_roles.id, directus_users.role))
    .where(and(isActiveStaff, inArray(directus_users.id, want)));
  return new Set(rows.map((u) => u.id));
}

/** Active staff by name; with ids, only those of them who are. */
export async function activeStaff(c: Conn, only?: readonly string[]): Promise<StaffMember[]> {
  if (only && !only.length) return [];
  const rows = await c
    .select({
      id: directus_users.id,
      first: directus_users.first_name,
      last: directus_users.last_name,
      email: directus_users.email,
      avatar: directus_users.avatar,
    })
    .from(directus_users)
    .innerJoin(directus_roles, eq(directus_roles.id, directus_users.role))
    .where(and(isActiveStaff, only ? inArray(directus_users.id, [...only]) : undefined));
  return rows
    .flatMap((u) => {
      const name = nameOf(u);
      return name ? [{ id: u.id, name, avatar: u.avatar ?? null }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export async function displayNames(
  c: Conn,
  userIds: readonly (string | null)[],
): Promise<Map<string, string>> {
  const want = ids(userIds);
  if (!want.length) return new Map();
  const rows = await c
    .select({
      id: directus_users.id,
      first: directus_users.first_name,
      last: directus_users.last_name,
      email: directus_users.email,
    })
    .from(directus_users)
    .where(inArray(directus_users.id, want));
  return new Map(
    rows.flatMap((u) => {
      const name = nameOf(u);
      return name ? [[u.id, name] as const] : [];
    }),
  );
}

export type Contact = { email: string | null; firstName: string | null; language: string | null };

/** Address, first name and dashboard language by user id; people who are gone are left out. */
export async function contacts(
  c: Conn,
  userIds: readonly (string | null)[],
): Promise<Map<string, Contact>> {
  const want = ids(userIds);
  if (!want.length) return new Map();
  const rows = await c
    .select({
      id: directus_users.id,
      email: directus_users.email,
      firstName: directus_users.first_name,
      language: directus_users.language,
    })
    .from(directus_users)
    .where(inArray(directus_users.id, want));
  return new Map(rows.map(({ id, ...contact }) => [id, contact]));
}

export async function placeNames(
  c: Conn,
  ts: readonly Pick<Ticket, "orgId" | "workspaceId">[],
): Promise<{ orgs: Map<string, string>; workspaces: Map<string, string> }> {
  const orgIds = ids(ts.map((t) => t.orgId));
  const wsIds = ids(ts.map((t) => t.workspaceId));
  const orgs = orgIds.length
    ? await c.select({ id: org.id, name: org.name }).from(org).where(inArray(org.id, orgIds))
    : [];
  const workspaces = wsIds.length
    ? await c
        .select({ id: workspace.id, name: workspace.name })
        .from(workspace)
        .where(inArray(workspace.id, wsIds))
    : [];
  return {
    orgs: new Map(orgs.map((o) => [o.id, o.name])),
    workspaces: new Map(workspaces.map((w) => [w.id, w.name])),
  };
}

const titled = (...names: (string | null)[]) => names.find((n) => n?.trim())?.trim() ?? "Untitled";

export async function placesById(c: Conn, refs: readonly PlaceRef[]): Promise<Places> {
  const want = (...kinds: PlaceRef["kind"][]) =>
    ids(refs.filter((r) => kinds.includes(r.kind)).map((r) => r.id));
  const when = <T>(xs: string[], q: (xs: string[]) => Promise<T[]>) =>
    xs.length ? q(xs) : Promise.resolve([]);
  const [orgs, workspaces, projects, conversations, chats, reports] = await Promise.all([
    when(want("org"), (xs) =>
      c
        .select({ id: org.id, name: org.name })
        .from(org)
        .where(and(inArray(org.id, xs), isNull(org.deleted_at))),
    ),
    when(want("workspace"), (xs) =>
      c
        .select({ id: workspace.id, name: workspace.name, orgId: org.id, orgName: org.name })
        .from(workspace)
        .leftJoin(org, and(eq(org.id, workspace.org_id), isNull(org.deleted_at)))
        .where(and(inArray(workspace.id, xs), isNull(workspace.deleted_at))),
    ),
    when(want("project"), (xs) =>
      c
        .select({ id: project.id, name: project.name, parentId: project.workspace_id })
        .from(project)
        .where(and(inArray(project.id, xs), isNull(project.deleted_at))),
    ),
    when(want("conversation"), (xs) =>
      c
        .select({
          id: conversation.id,
          title: conversation.title,
          who: conversation.participant_name,
          parentId: conversation.project_id,
        })
        .from(conversation)
        .where(and(inArray(conversation.id, xs), isNull(conversation.deleted_at))),
    ),
    when(want("chat"), (xs) =>
      c
        .select({
          id: chat.id,
          name: chat.name,
          parentId: chat.project_id,
          isPrivate: chat.is_private,
          creator: chat.user_created,
        })
        .from(chat)
        .where(and(inArray(chat.id, xs), isNull(chat.deleted_at))),
    ),
    when(want("canvas", "presentation"), (xs) =>
      c
        .select({ id: report.id, name: report.user_instructions, parentId: report.project_id })
        .from(report)
        .where(and(inArray(report.id, xs.map(BigInt)), isNull(report.deleted_at))),
    ),
  ]);
  const byId = <R extends { id: string | bigint }>(rows: R[], place: (r: R) => Place) =>
    new Map(rows.map((r) => [String(r.id), place(r)]));
  const named = (r: { name: string | null; parentId: string | null }) => ({
    name: titled(r.name),
    parentId: r.parentId,
  });
  const reportPlaces = byId(reports, named);
  return {
    org: byId(orgs, (o) => ({ name: o.name })),
    workspace: byId(workspaces, (w) => ({
      name: w.name,
      org: w.orgId && w.orgName ? { id: w.orgId, name: w.orgName } : null,
    })),
    project: byId(projects, named),
    conversation: byId(conversations, (v) => ({
      name: titled(v.title, v.who),
      parentId: v.parentId,
    })),
    chat: byId(chats, (h) => ({
      ...named(h),
      ...(h.isPrivate && { onlyFor: h.creator ?? "" }),
    })),
    canvas: reportPlaces,
    presentation: reportPlaces,
  };
}
