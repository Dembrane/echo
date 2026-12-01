import { type Db, schema } from "@dembrane/db";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  ne,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { storedAttachments } from "./attachments";
import { contextPath, type Place, type PlaceRef, type Places } from "./came-from";
import { About, ClientContext, Trail } from "./contract";
import {
  type CategoryFilter,
  type Clock,
  type InboxRow,
  MESSAGE_VISIBILITIES,
  type MessagePreview,
  type Queue,
  type StaffMember,
  type StaffTicket,
  TICKET_CATEGORIES,
  TICKET_KINDS,
  TICKET_SCOPES,
  TICKET_SOURCES,
  type Ticket,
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
} = schema;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Conn = Db | Tx;

type NewTicket = Omit<Ticket, "number" | "assigneeUserId" | "category" | "messages" | "version"> & {
  context: Record<string, unknown>;
  forwardedAt: string | null;
};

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
    forwardedAt: date(t.forwardedAt),
    createdAt: new Date(t.createdAt),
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
  await c
    .update(ticket)
    .set({
      status: k.status,
      firstResponseAt: date(k.firstResponseAt),
      resolvedAt: date(k.resolvedAt),
      updatedAt: new Date(now),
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

/** Tickets the person raised that wait on their answer. */
export async function waitingOnRequester(c: Conn, userId: string): Promise<number> {
  const [r] = await c
    .select({ n: sql<number>`count(*)::int` })
    .from(ticket)
    .where(
      and(
        or(
          eq(ticket.requesterUserId, userId),
          // A previous-release question its asker wrote, as raiserOf reads it.
          and(
            isNull(ticket.requesterUserId),
            eq(ticket.scope, "account"),
            eq(ticket.openedBy, userId),
            sql`exists (select 1 from ${message} where ${message.ticketId} = ${ticket.id} and ${message.authorUserId} = ${userId} and not ${message.fromStaff})`,
          ),
        ),
        ne(ticket.kind, "internal"),
        ne(ticket.scope, "internal"),
        inArray(ticket.status, storedAs("waiting_on_customer")),
      ),
    );
  return r?.n ?? 0;
}

/** Open first, so the cap drops old resolved tickets before any open one. */
export async function ticketCandidatesFor(
  c: Conn,
  v: ViewerFacts,
  limit: number,
): Promise<Ticket[]> {
  const rows = await c
    .select()
    .from(ticket)
    .where(
      and(
        ne(ticket.kind, "internal"),
        or(
          eq(ticket.requesterUserId, v.userId),
          and(eq(ticket.scope, "workspace"), inArray(ticket.workspaceId, [...v.adminWorkspaceIds])),
          and(eq(ticket.scope, "account"), inArray(ticket.orgId, [...v.accountOrgIds])),
        ),
      ),
    )
    .orderBy(asc(resolved), desc(ticket.updatedAt), desc(ticket.id))
    .limit(limit);
  return withMessages(c, rows);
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

const waitingSince = sql<Date | null>`${waitingSinceOf("support_ticket")}`.mapWith(
  ticket.createdAt,
);

const labelled = (c: Conn) =>
  c
    .select({
      row: ticket,
      orgName: org.name,
      workspaceName: workspace.name,
      requesterEmail: directus_users.email,
      waitingSince,
    })
    .from(ticket)
    .leftJoin(org, eq(org.id, ticket.orgId))
    .leftJoin(workspace, eq(workspace.id, ticket.workspaceId))
    .leftJoin(directus_users, eq(directus_users.id, ticket.requesterUserId));

async function withPeopleNames<T extends { row: Row }>(c: Conn, hits: T[]) {
  const names = await displayNames(
    c,
    hits.flatMap((h) => [h.row.assigneeUserId, h.row.requesterUserId]),
  );
  const name = (id: string | null) => (id === null ? null : (names.get(id) ?? null));
  return hits.map((h) => ({
    ...h,
    requesterName: name(h.row.requesterUserId),
    assigneeName: name(h.row.assigneeUserId),
  }));
}

const PREVIEW_LENGTH = 200;

/** Each ticket's newest message, notes included, cut to a preview. */
async function lastMessages(c: Conn, ids: string[]): Promise<Map<string, MessagePreview>> {
  if (!ids.length) return new Map();
  const rows = await c
    .selectDistinctOn([message.ticketId], {
      ticketId: message.ticketId,
      body: sql<string>`left(${message.body}, ${PREVIEW_LENGTH})`,
      visibility: message.visibility,
    })
    .from(message)
    .where(inArray(message.ticketId, ids))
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
  const { row, waitingSince, ...labels } = hit;
  const [t] = await withMessages(c, [row]);
  const context = row.context as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return t
    ? {
        ...t,
        ...labels,
        waitingSince: iso(waitingSince),
        pageUrl: str(context.page_url),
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

const unresolved = notInArray(ticket.status, storedAs("resolved"));
const QUEUES: Record<Queue, (me: string) => SQL | undefined> = {
  unassigned: () => and(unresolved, isNull(ticket.assigneeUserId)),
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
  },
): Promise<InboxRow[]> {
  // A search or an org looks through every ticket, so one in another queue is never missed.
  const everywhere = q.search !== null || q.orgId !== null;
  const byWait = !everywhere && q.queue === "waiting_on_dembrane";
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
      ),
    )
    .orderBy(...(byWait ? [asc(waitingSince)] : []), desc(ticket.updatedAt), desc(ticket.id))
    .limit(q.limit);
  const [named, last] = await Promise.all([
    withPeopleNames(c, rows),
    lastMessages(
      c,
      rows.map((r) => r.row.id),
    ),
  ]);
  return named.map(({ row, waitingSince, ...labels }) => ({
    ...head(row),
    ...labels,
    waitingSince: iso(waitingSince),
    lastMessage: last.get(row.id) ?? null,
  }));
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

// As apps/api's principal lookup: staff hold this role and are neither suspended nor archived.
const STAFF_ROLE = "Administrator";
const INACTIVE = ["suspended", "archived"];

/** Active staff by name; with ids, only those of them who are. */
export async function activeStaff(c: Conn, only?: readonly string[]): Promise<StaffMember[]> {
  if (only && !only.length) return [];
  const rows = await c
    .select({
      id: directus_users.id,
      first: directus_users.first_name,
      last: directus_users.last_name,
      email: directus_users.email,
    })
    .from(directus_users)
    .innerJoin(directus_roles, eq(directus_roles.id, directus_users.role))
    .where(
      and(
        eq(directus_roles.name, STAFF_ROLE),
        or(isNull(directus_users.status), notInArray(directus_users.status, INACTIVE)),
        only ? inArray(directus_users.id, [...only]) : undefined,
      ),
    );
  return rows
    .flatMap((u) => {
      const name = nameOf(u);
      return name ? [{ id: u.id, name }] : [];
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

type Contact = { email: string | null; firstName: string | null; language: string | null };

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
