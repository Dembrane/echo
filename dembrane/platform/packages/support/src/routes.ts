import { type Access, requireStaff, type StaffAudit } from "@dembrane/access";
import { NotFoundError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import type { Logger } from "@dembrane/observability";
import type { Limit, RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import { cameFrom } from "./came-from";
import * as K from "./contract";
import { myTicket, myTickets, raiseTicket, requesterReply, requesterResolve } from "./customer";
import type {
  InboxRow as InboxRecord,
  StaffTicket as StaffRecord,
  Ticket,
  TicketMessage,
  ViewerFacts,
  WorkspaceChoice as WorkspaceRecord,
} from "./model";
import type { ReplyEmail } from "./reply-email";
import {
  assign,
  inbox,
  personByEmail,
  placeTicket,
  setCategory,
  staffMessage,
  staffOpen,
  staffResolve,
  staffTicket,
} from "./staff";
import { type Conn, displayNames, placeNames, placesById } from "./storage";
import { viewerFacts, workspacesOf } from "./viewer";

export interface SupportDeps {
  readonly db: Db;
  readonly access: Access;
  readonly staffAudit: StaffAudit;
  readonly limiter: RateLimiter;
  readonly now: () => Date;
  readonly replyEmail: ReplyEmail;
}

/** Per person, far above what anyone typing needs. */
export const RAISE_LIMIT: Limit = { name: "support.raise", capacity: 10, windowSeconds: 3600 };
export const REPLY_LIMIT: Limit = { name: "support.reply", capacity: 60, windowSeconds: 3600 };

const C = "/api/v2/support/tickets";
const S = "/api/v2/admin/support";

const p = (c: Ctx, name: string) => c.req.param(name) as string;
const from = (m: TicketMessage): "customer" | "dembrane" => (m.fromStaff ? "dembrane" : "customer");

type Names = Awaited<ReturnType<typeof placeNames>> & { people: Map<string, string> };

async function customerNames(db: Conn, ts: readonly Ticket[]): Promise<Names> {
  const authors = ts.flatMap((t) => t.messages.filter((m) => !m.fromStaff));
  const people = await displayNames(db, [
    ...authors.map((m) => m.authorUserId),
    ...ts.map((t) => t.requesterUserId),
  ]);
  return { ...(await placeNames(db, ts)), people };
}

function named(id: string | null, names: Map<string, string>) {
  const name = id === null ? undefined : names.get(id);
  return id !== null && name !== undefined ? { id, name } : null;
}

function customerTicket(v: ViewerFacts, t: Ticket, n: Names): K.CustomerTicket {
  const raisedByViewer = t.requesterUserId === v.userId;
  return {
    id: t.id,
    number: t.number,
    subject: t.subject,
    status: t.status,
    kind: t.kind,
    scope: t.scope,
    source: t.source,
    mine: raisedByViewer,
    requester_name: raisedByViewer ? null : (n.people.get(t.requesterUserId ?? "") ?? null),
    workspace: named(t.workspaceId, n.workspaces),
    org: named(t.orgId, n.orgs),
    suggested_category: t.suggestedCategory,
    created_at: t.createdAt,
    updated_at: t.updatedAt,
    resolved_at: t.resolvedAt,
    messages: t.messages.map((m) => {
      const mine = m.authorUserId === v.userId;
      return {
        id: m.id,
        body: m.body,
        from: from(m),
        mine,
        author_name: m.fromStaff || mine ? null : (n.people.get(m.authorUserId ?? "") ?? null),
        created_at: m.createdAt,
      };
    }),
  };
}

const customerView = async (db: Conn, v: ViewerFacts, t: Ticket) =>
  customerTicket(v, t, await customerNames(db, [t]));

const inboxRow = (t: InboxRecord): K.InboxRow => ({
  id: t.id,
  number: t.number,
  subject: t.subject,
  status: t.status,
  kind: t.kind,
  scope: t.scope,
  source: t.source,
  org_id: t.orgId,
  org_name: t.orgName,
  workspace_id: t.workspaceId,
  workspace_name: t.workspaceName,
  requester_user_id: t.requesterUserId,
  requester_email: t.requesterEmail,
  opened_by: t.openedBy,
  assignee_user_id: t.assigneeUserId,
  assignee_name: t.assigneeName,
  category: t.category,
  suggested_category: t.suggestedCategory,
  created_at: t.createdAt,
  updated_at: t.updatedAt,
  first_response_at: t.firstResponseAt,
  resolved_at: t.resolvedAt,
});

async function staffView(
  db: Conn,
  me: string,
  t: StaffRecord,
  log: Logger | undefined,
): Promise<K.StaffTicket> {
  const [people, trail] = await Promise.all([
    displayNames(
      db,
      t.messages.map((m) => m.authorUserId),
    ),
    cameFrom(
      t.pageUrl,
      (refs) => placesById(db, refs),
      (err) => log?.warn({ err, signal: "support.came_from_failed" }, "came from lookup failed"),
    ),
  ]);
  return {
    ...inboxRow(t),
    page_url: t.pageUrl,
    came_from: trail,
    client: t.client,
    messages: t.messages.map((m) => ({
      id: m.id,
      body: m.body,
      from: from(m),
      mine: m.authorUserId === me,
      visibility: m.visibility,
      author_name: people.get(m.authorUserId ?? "") ?? null,
      created_at: m.createdAt,
    })),
  };
}

const choice = (w: WorkspaceRecord): K.WorkspaceChoice => ({
  id: w.id,
  name: w.name,
  org_name: w.orgName,
});

/** Customer ticket routes and staff inbox routes. */
export function supportRoutes(d: SupportDeps) {
  const app = new Hono<Env>();
  const now = () => d.now().toISOString();
  const viewer = (c: Ctx) => viewerFacts(d.db, requireUser(c));

  app.get(C, async (c) => {
    const v = await viewer(c);
    const ts = await myTickets(d.db, v);
    const n = await customerNames(d.db, ts);
    return c.json({ tickets: ts.map((t) => customerTicket(v, t, n)) });
  });
  app.post(C, async (c) => {
    const who = requireUser(c);
    const b = await body(c, K.RaiseRequest);
    await d.limiter.checkUser(RAISE_LIMIT, who.directusUserId);
    const t = await raiseTicket(d.db, d.access, who, {
      workspaceId: b.workspace_id,
      kind: b.kind,
      subject: b.subject,
      body: b.body,
      suggestedCategory: b.suggested_category,
      pageUrl: b.page_url,
      client: b.client,
      now: now(),
    });
    return c.json(await customerView(d.db, await viewerFacts(d.db, who), t), 201);
  });
  app.get(`${C}/:id`, async (c) => {
    const v = await viewer(c);
    return c.json(await customerView(d.db, v, await myTicket(d.db, v, p(c, "id"))));
  });
  app.post(`${C}/:id/messages`, async (c) => {
    const v = await viewer(c);
    const b = await body(c, K.ReplyRequest);
    await d.limiter.checkUser(REPLY_LIMIT, v.userId);
    const t = await requesterReply(d.db, v, p(c, "id"), b.body, now());
    return c.json(await customerView(d.db, v, t));
  });
  app.post(`${C}/:id/resolve`, async (c) => {
    const v = await viewer(c);
    return c.json(await customerView(d.db, v, await requesterResolve(d.db, v, p(c, "id"), now())));
  });

  const staff = async (c: Ctx, action: string, target?: { type: string; id: string }) => {
    const who = requireUser(c);
    await requireStaff(d.staffAudit, who, {
      permission: "staff:support",
      action,
      ...(target && { targetType: target.type, targetId: target.id }),
      requestId: c.get("requestId"),
    });
    return who;
  };
  const ticket = (c: Ctx) => ({ type: "ticket", id: p(c, "id") });

  app.get(`${S}/people`, async (c) => {
    await staff(c, "support.person.find");
    const q = parse(K.PersonQuery, { email: c.req.query("email") }, "query");
    const person = await personByEmail(d.db, q.email);
    if (!person) throw new NotFoundError("support.requester_unknown");
    return c.json({ user_id: person.userId, workspaces: person.workspaces.map(choice) });
  });
  app.get(`${S}/people/:userId/workspaces`, async (c) => {
    await staff(c, "support.person.workspaces", { type: "user", id: p(c, "userId") });
    const { userId } = parse(K.UserParam, { userId: p(c, "userId") }, "path");
    return c.json({ workspaces: (await workspacesOf(d.db, userId)).map(choice) });
  });

  app.get(`${S}/tickets`, async (c) => {
    const who = await staff(c, "support.ticket.list");
    const q = parse(K.InboxQuery, { queue: c.req.query("queue"), q: c.req.query("q") }, "query");
    const rows = await inbox(d.db, who.directusUserId, q.queue, q.q);
    return c.json({ tickets: rows.map(inboxRow) });
  });
  app.post(`${S}/tickets`, async (c) => {
    const who = await staff(c, "support.ticket.open");
    const b = await body(c, K.StaffOpenRequest);
    const t = await staffOpen(
      d.db,
      who,
      {
        requesterEmail: b.requester_email,
        workspaceId: b.workspace_id,
        internal: b.internal,
        subject: b.subject,
        body: b.body,
        now: now(),
      },
      d.replyEmail,
    );
    return c.json(await staffView(d.db, who.directusUserId, t, c.get("logger")), 201);
  });
  app.get(`${S}/tickets/:id`, async (c) => {
    const who = await staff(c, "support.ticket.read", ticket(c));
    const t = await staffTicket(d.db, p(c, "id"));
    return c.json(await staffView(d.db, who.directusUserId, t, c.get("logger")));
  });
  app.post(`${S}/tickets/:id/messages`, async (c) => {
    const who = await staff(c, "support.ticket.message", ticket(c));
    const b = await body(c, K.StaffMessageRequest);
    const t = await staffMessage(d.db, who, p(c, "id"), { ...b, now: now() }, d.replyEmail);
    return c.json(await staffView(d.db, who.directusUserId, t, c.get("logger")));
  });
  app.post(`${S}/tickets/:id/resolve`, async (c) => {
    const who = await staff(c, "support.ticket.resolve", ticket(c));
    const t = await staffResolve(d.db, p(c, "id"), now());
    return c.json(await staffView(d.db, who.directusUserId, t, c.get("logger")));
  });
  app.patch(`${S}/tickets/:id`, async (c) => {
    const who = await staff(c, "support.ticket.update", ticket(c));
    const b = await body(c, K.StaffUpdateRequest);
    const t =
      "assignee" in b
        ? await assign(d.db, p(c, "id"), b.assignee === "me" ? who.directusUserId : null)
        : await setCategory(d.db, p(c, "id"), b.category);
    return c.json(await staffView(d.db, who.directusUserId, t, c.get("logger")));
  });
  app.post(`${S}/tickets/:id/place`, async (c) => {
    const who = await staff(c, "support.ticket.place", ticket(c));
    const b = await body(c, K.PlaceRequest);
    const t = await placeTicket(d.db, p(c, "id"), b.workspace_id);
    return c.json(await staffView(d.db, who.directusUserId, t, c.get("logger")));
  });

  return app;
}
