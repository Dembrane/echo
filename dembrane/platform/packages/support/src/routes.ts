import {
  type Access,
  hasStaffPolicy,
  type Principal,
  requireStaff,
  type StaffAudit,
} from "@dembrane/access";
import { BadRequestError, ForbiddenError, NotFoundError, StatusError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import type { Completer } from "@dembrane/llm";
import type { Logger } from "@dembrane/observability";
import type { Limit, RateLimiter } from "@dembrane/ratelimit";
import type { ObjectStorage } from "@dembrane/storage";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { z } from "zod";
import {
  ATTACHMENT_URL_TTL_SECONDS,
  checkImages,
  type Image,
  MAX_MESSAGE_BYTES,
} from "./attachments";
import { type Crumb, cameFromMany } from "./came-from";
import * as K from "./contract";
import {
  myTicket,
  myTickets,
  openableLookup,
  openPlaces,
  raiseTicket,
  readMyTicket,
  reportFeedback,
  requesterReply,
  requesterResolve,
} from "./customer";
import { staffTicketLink } from "./forward";
import { supportMetrics } from "./metrics";
import type {
  StaffTicket as StaffRecord,
  Ticket,
  TicketHead,
  TicketMessage,
  ViewerFacts,
  WorkspaceChoice as WorkspaceRecord,
} from "./model";
import { unreadBy } from "./model";
import type { ReplyEmail } from "./reply-email";
import {
  assignStaff,
  type InboxRowWithTranslation,
  inbox,
  placeTicket,
  searchPeople,
  setCategory,
  staffMessage,
  staffOpen,
  staffResolve,
  staffTicket,
} from "./staff";
import { createSupportStaffParityRoutes } from "./staff-parity-routes";
import {
  activeStaff,
  avatars,
  type Conn,
  displayNames,
  orgName,
  ownSubjects,
  placeNames,
  placesById,
  requesterSummary,
} from "./storage";
import { viewerFacts, workspacesOf } from "./viewer";
import { visibleMessages } from "./visibility";

export interface SupportDeps {
  readonly db: Db;
  readonly access: Access;
  readonly staffAudit: StaffAudit;
  readonly limiter: RateLimiter;
  readonly now: () => Date;
  readonly replyEmail: ReplyEmail;
  /** Where message images live. */
  readonly storage: ObjectStorage;
  /** Model completer for translating inbound threads and outbound staff replies. */
  readonly completer?: Completer | null;
}

/** Per person, far above what anyone typing needs. */
export const RAISE_LIMIT: Limit = { name: "support.raise", capacity: 10, windowSeconds: 3600 };
export const REPLY_LIMIT: Limit = { name: "support.reply", capacity: 60, windowSeconds: 3600 };
export const FEEDBACK_LIMIT: Limit = { name: "feedback.report", capacity: 5, windowSeconds: 600 };
/** Naming the pages in the ask box: once per visit to Support, with room to spare. */
export const PLACES_LIMIT: Limit = { name: "support.places", capacity: 120, windowSeconds: 3600 };

const C = "/api/v2/support/tickets";
const S = "/api/v2/admin/support";

const p = (c: Ctx, name: string) => c.req.param(name) as string;
const from = (m: TicketMessage): "customer" | "dembrane" => (m.fromStaff ? "dembrane" : "customer");

const last = (v: unknown) => (Array.isArray(v) ? v.at(-1) : v);
// Bad JSON stays text, so the schema refuses or drops it like any bad value.
const fromJson = (v: unknown) => {
  try {
    return typeof v === "string" ? JSON.parse(v) : v;
  } catch {
    return v;
  }
};

/** A JSON body, or multipart: the same fields as text (`json` ones JSON-encoded) plus `attachments` images. */
async function messageBody<S extends z.ZodType>(c: Ctx, schema: S, json: readonly string[] = []) {
  if (!c.req.header("content-type")?.includes("multipart/form-data"))
    return { b: await body(c, schema), images: [] as Image[] };
  const { attachments, ...fields } = await c.req.parseBody({ all: true }).catch(() => {
    throw new BadRequestError("request.invalid");
  });
  const raw = Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [k, json.includes(k) ? fromJson(last(v)) : last(v)]),
  );
  const b = parse(schema, raw);
  const files = [attachments].flat().filter((f): f is File => f instanceof File);
  return { b, images: checkImages(files) };
}

// Past the cap, by Content-Length or while streaming, a body is refused before it is parsed.
const messageSize = bodyLimit({
  maxSize: MAX_MESSAGE_BYTES,
  onError: () => {
    throw new StatusError(413, "request.too_large");
  },
});

// Ten paths of at most 2048 characters fit well inside this.
const placesSize = bodyLimit({
  maxSize: 32 * 1024,
  onError: () => {
    throw new StatusError(413, "request.too_large");
  },
});

const linked = (m: TicketMessage, base: string): K.Attachment[] =>
  m.attachments.map((a, i) => ({
    id: i,
    filename: a.filename,
    content_type: a.content_type,
    size: a.size,
    url: `${base}/messages/${m.id}/attachments/${i}`,
  }));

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
    unread: unreadBy(v.userId, t),
    messages: visibleMessages(v, t.messages).map((m) => {
      const mine = m.authorUserId === v.userId;
      return {
        id: m.id,
        body: m.body,
        from: from(m),
        mine,
        author_name: m.fromStaff || mine ? null : (n.people.get(m.authorUserId ?? "") ?? null),
        created_at: m.createdAt,
        attachments: linked(m, `${C}/${t.id}`),
      };
    }),
  };
}

const customerView = async (db: Conn, v: ViewerFacts, t: Ticket) =>
  customerTicket(v, t, await customerNames(db, [t]));

const ticketHead = (t: TicketHead): K.InboxRow => ({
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
  requester_name: t.requesterName,
  opened_by: t.openedBy,
  assignee_user_id: t.assigneeUserId,
  assignee_name: t.assigneeName,
  assignee_avatar: t.assigneeAvatar,
  category: t.category,
  suggested_category: t.suggestedCategory,
  created_at: t.createdAt,
  updated_at: t.updatedAt,
  first_response_at: t.firstResponseAt,
  resolved_at: t.resolvedAt,
  waiting_since: t.waitingSince,
});

const inboxRow = (
  t: InboxRowWithTranslation,
): K.InboxListRow & {
  subject_en: string | null;
  detected_language_code: string | null;
  detected_language_name: string | null;
  locale: string | null;
} => ({
  ...ticketHead(t),
  last_message: t.lastMessage,
  subject_en: t.subjectEn,
  detected_language_code: t.detectedLanguageCode,
  detected_language_name: t.detectedLanguageName,
  locale: t.locale,
});

// Every staff crumb says whether the viewer can open it.
const opened = (crumbs: Crumb[] | undefined) =>
  (crumbs ?? []).map((c) => ({ ...c, open: c.open ?? false }));

async function staffView(
  db: Conn,
  access: Access,
  me: Principal,
  t: StaffRecord,
  log: Logger | undefined,
): Promise<K.StaffTicket> {
  const pages = t.trail?.pages ?? [];
  const [people, pictures, [came, about, ...visited]] = await Promise.all([
    displayNames(
      db,
      t.messages.map((m) => m.authorUserId),
    ),
    avatars(
      db,
      t.messages.map((m) => m.authorUserId),
    ),
    cameFromMany(
      [t.pageUrl ?? t.contextPath, t.about?.path ?? null, ...pages.map((x) => x.path)],
      (refs) => placesById(db, refs),
      (err) => log?.warn({ err, signal: "support.came_from_failed" }, "came from lookup failed"),
      openableLookup(db, access, me),
    ),
  ]);
  return {
    ...ticketHead(t),
    version: t.version,
    page_url: t.pageUrl,
    came_from: opened(came),
    client: t.client,
    about: t.about && { ...t.about, crumbs: opened(about) },
    trail: t.trail && {
      pages: pages.map((x, i) => ({ ...x, crumbs: opened(visited[i]) })),
      errors: t.trail.errors,
    },
    page_context: t.pageContext,
    mcp_client: t.mcpClient,
    support_access_until: t.supportAccessUntil,
    messages: t.messages.map((m) => ({
      id: m.id,
      body: m.body,
      from: from(m),
      mine: m.authorUserId === me.directusUserId,
      visibility: m.visibility,
      author_name: people.get(m.authorUserId ?? "") ?? null,
      author_avatar: pictures.get(m.authorUserId ?? "") ?? null,
      created_at: m.createdAt,
      attachments: linked(m, `${S}/tickets/${t.id}`),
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
  // Labels, triage, bulk, macros and the customer card. Mounted first: `/tickets/bulk` and
  // `/tickets-meta` stay ahead of the `/tickets/:id` routes below.
  app.route(
    "/",
    createSupportStaffParityRoutes({
      db: d.db,
      staffAudit: d.staffAudit,
      limiter: d.limiter,
      completer: d.completer ?? null,
      now: d.now,
    }),
  );
  const now = () => d.now().toISOString();
  const viewer = (c: Ctx) => viewerFacts(d.db, requireUser(c));
  const attach = (c: Ctx, images: Image[]) => ({
    storage: d.storage,
    images,
    logger: c.get("logger"),
  });
  // The ticket is already one the caller may read, notes left out for customers.
  const image = (c: Ctx, t: Ticket) => {
    const index = p(c, "index");
    const m = t.messages.find((x) => x.id === p(c, "messageId"));
    const a = /^\d{1,2}$/.test(index) ? m?.attachments[Number(index)] : undefined;
    if (!a) throw new NotFoundError("support.attachment_not_found");
    return c.redirect(
      d.storage.presignDownload(a.key, { expiresInSeconds: ATTACHMENT_URL_TTL_SECONDS }),
      307,
    );
  };

  app.get(C, async (c) => {
    const v = await viewer(c);
    const q = parse(K.TicketListQuery, { before: c.req.query("before") }, "query");
    const { tickets, next } = await myTickets(d.db, v, q.before);
    const n = await customerNames(d.db, tickets);
    return c.json({
      tickets: tickets.map((t) => customerTicket(v, t, n)),
      more: next !== null,
      next: next && K.pageCursor(next),
    } satisfies K.CustomerTicketList);
  });
  app.get("/api/v2/support/summary", async (c) => {
    const who = requireUser(c);
    const s = await requesterSummary(d.db, who.directusUserId);
    return c.json({ waiting_on_you: s.waiting, unread: s.unread } satisfies K.SupportSummary);
  });
  app.get("/api/v2/support/subjects", async (c) => {
    const who = requireUser(c);
    return c.json({ tickets: await ownSubjects(d.db, who.directusUserId) } satisfies K.OwnSubjects);
  });
  app.post(C, messageSize, async (c) => {
    const who = requireUser(c);
    await d.limiter.checkUser(RAISE_LIMIT, who.directusUserId);
    const { b, images } = await messageBody(c, K.RaiseRequest, [
      "client",
      "trail",
      "about_picked",
      "offer_access",
    ]);
    const t = await raiseTicket(d.db, d.access, who, {
      workspaceId: b.workspace_id,
      kind: b.kind,
      subject: b.subject,
      body: b.body,
      suggestedCategory: b.suggested_category,
      pageUrl: b.page_url,
      client: b.client,
      trail: b.trail,
      aboutPath: b.about_path,
      aboutPicked: b.about_picked,
      offerAccess: b.offer_access,
      id: b.id,
      now,
      attach: attach(c, images),
      log: c.get("logger"),
      notices: d.replyEmail,
    });
    return c.json(await customerView(d.db, await viewerFacts(d.db, who), t), 201);
  });
  app.post("/api/v2/feedback/reports", messageSize, async (c) => {
    const who = requireUser(c);
    await d.limiter.checkUser(FEEDBACK_LIMIT, who.directusUserId);
    const { b, images } = await messageBody(c, K.FeedbackReport, ["client", "trail"]);
    const t = await reportFeedback(d.db, d.access, who, {
      category: b.suggested_category,
      message: b.message,
      workspaceId: b.workspace_id,
      projectId: b.project_id,
      pageUrl: b.page_url,
      client: b.client,
      trail: b.trail,
      id: b.id,
      now,
      attach: attach(c, images),
      log: c.get("logger"),
      notices: d.replyEmail,
    });
    return c.json({ ticket_id: t.id, number: t.number } satisfies K.FeedbackReported, 201);
  });
  app.post("/api/v2/support/places", placesSize, async (c) => {
    const who = requireUser(c);
    await d.limiter.checkUser(PLACES_LIMIT, who.directusUserId);
    const b = await body(c, K.PlacesRequest);
    const places = await openPlaces(d.db, d.access, who, b.paths);
    return c.json({ places } satisfies K.OpenPlaces);
  });
  app.get(`${C}/:id`, async (c) => {
    const v = await viewer(c);
    return c.json(await customerView(d.db, v, await readMyTicket(d.db, v, p(c, "id"))));
  });
  app.post(`${C}/:id/messages`, messageSize, async (c) => {
    const v = await viewer(c);
    await d.limiter.checkUser(REPLY_LIMIT, v.userId);
    const { b, images } = await messageBody(c, K.ReplyRequest);
    const t = await requesterReply(d.db, v, p(c, "id"), {
      body: b.body,
      now,
      attach: attach(c, images),
      id: b.id,
      replyEmail: d.replyEmail,
    });
    return c.json(await customerView(d.db, v, t));
  });
  app.get(`${C}/:id/messages/:messageId/attachments/:index`, async (c) =>
    image(c, await myTicket(d.db, await viewer(c), p(c, "id"))),
  );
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
  // Opening a ticket and adding a note also take sam's narrow policy, answered with a pointer only.
  const opener = async (c: Ctx, action: string, target?: { type: string; id: string }) => {
    const who = requireUser(c);
    const full = hasStaffPolicy(who, "staff:support");
    await requireStaff(d.staffAudit, who, {
      permission: full ? "staff:support" : "staff:support_open",
      action,
      ...(target && { targetType: target.type, targetId: target.id }),
      requestId: c.get("requestId"),
    });
    return { who, full };
  };
  const pointer = (t: { id: string; number: number }): K.TicketPointer => ({
    id: t.id,
    number: t.number,
    link: staffTicketLink(d.replyEmail.dashboardUrl, t.id),
  });

  app.get(`${S}/people`, async (c) => {
    await staff(c, "support.person.find");
    const { q } = parse(K.PeopleQuery, { q: c.req.query("q") }, "query");
    const { people, more } = await searchPeople(d.db, q);
    return c.json({
      people: people.map((p) => ({
        user_id: p.userId,
        email: p.email,
        name: p.name,
        orgs: p.orgs,
      })),
      more,
    } satisfies K.PeopleFound);
  });
  app.get(`${S}/people/:userId/workspaces`, async (c) => {
    await staff(c, "support.person.workspaces", { type: "user", id: p(c, "userId") });
    const { userId } = parse(K.UserParam, { userId: p(c, "userId") }, "path");
    return c.json({ workspaces: (await workspacesOf(d.db, userId)).map(choice) });
  });

  app.get(`${S}/staff`, async (c) => {
    await staff(c, "support.staff.list");
    return c.json({ staff: await activeStaff(d.db) } satisfies K.StaffList);
  });

  app.get(`${S}/metrics`, async (c) => {
    const who = await staff(c, "support.metrics.read");
    const q = parse(K.MetricsQuery, { months: c.req.query("months") }, "query");
    const m = await supportMetrics(d.db, {
      now: now(),
      months: q.months,
      staffUserId: who.directusUserId,
    });
    return c.json({
      months: m.months.map((x) => ({
        month: x.month,
        opened: x.opened,
        resolved: x.resolved,
        median_first_response_minutes: x.firstResponseMinutes,
        median_resolve_minutes: x.resolveMinutes,
        top_categories: x.topCategories,
      })),
      open: {
        unassigned: m.open.unassigned,
        mine: m.open.mine,
        waiting_on_dembrane: m.open.waitingOnDembrane,
        answered: m.open.answered,
        all: m.open.all,
        oldest_waiting_since: m.open.oldestWaitingSince,
      },
      by_staff: m.byStaff.map((x) => ({
        staff_user_id: x.staffUserId,
        staff_name: x.staffName,
        resolved_count: x.resolvedCount,
        open_count: x.openCount,
        avg_first_reply_minutes: x.avgFirstReplyMinutes,
      })),
      by_org: m.byOrg.map((x) => ({
        org_id: x.orgId,
        org_name: x.orgName,
        total_tickets: x.totalTickets,
        open_tickets: x.openTickets,
        breached_sla: x.breachedSla,
      })),
      sla_trend: m.slaTrend,
    } satisfies K.SupportMetrics);
  });

  app.get(`${S}/tickets`, async (c) => {
    const who = await staff(c, "support.ticket.list");
    const q = parse(
      K.InboxQuery,
      {
        queue: c.req.query("queue"),
        q: c.req.query("q"),
        org: c.req.query("org"),
        category: c.req.query("category"),
        before: c.req.query("before"),
      },
      "query",
    );
    const [{ rows, more, next }, name] = await Promise.all([
      inbox(d.db, who.directusUserId, q.queue, q.q, q.org, q.category, q.before),
      q.org ? orgName(d.db, q.org) : null,
    ]);
    return c.json({
      tickets: rows.map(inboxRow),
      org: q.org && name !== null ? { id: q.org, name } : null,
      more,
      next: next && K.pageCursor(next),
    } satisfies K.InboxList);
  });
  app.post(`${S}/tickets`, async (c) => {
    const { who, full } = await opener(c, "support.ticket.open");
    const b = await body(c, K.StaffOpenRequest);
    const t = await staffOpen(
      d.db,
      who,
      {
        id: b.id,
        requesterEmail: b.requester_email,
        workspaceId: b.workspace_id,
        internal: b.internal,
        subject: b.subject,
        body: b.body,
        now,
      },
      d.replyEmail,
    );
    if (!full) return c.json(pointer(t), 201);
    return c.json(await staffView(d.db, d.access, who, t, c.get("logger")), 201);
  });
  app.get(`${S}/tickets/:id`, async (c) => {
    const who = await staff(c, "support.ticket.read", ticket(c));
    const t = await staffTicket(d.db, p(c, "id"));
    return c.json(await staffView(d.db, d.access, who, t, c.get("logger")));
  });
  app.post(`${S}/tickets/:id/messages`, messageSize, async (c) => {
    const { who, full } = await opener(c, "support.ticket.message", ticket(c));
    const { b, images } = await messageBody(c, K.StaffMessageRequest, [
      "note",
      "resolve",
      "version",
    ]);
    if (!full && !b.note) throw new ForbiddenError("access.staff_only");
    const t = await staffMessage(
      d.db,
      who,
      p(c, "id"),
      { ...b, now, attach: attach(c, images) },
      d.replyEmail,
    );
    if (!full) return c.json(pointer(t));
    return c.json(await staffView(d.db, d.access, who, t, c.get("logger")));
  });
  app.get(`${S}/tickets/:id/messages/:messageId/attachments/:index`, async (c) => {
    await staff(c, "support.attachment.read", ticket(c));
    return image(c, await staffTicket(d.db, p(c, "id")));
  });
  app.post(`${S}/tickets/:id/resolve`, async (c) => {
    const who = await staff(c, "support.ticket.resolve", ticket(c));
    const b = await body(c, K.ResolveRequest);
    const t = await staffResolve(d.db, p(c, "id"), now(), b.version, {
      email: d.replyEmail,
      by: who.directusUserId,
    });
    return c.json(await staffView(d.db, d.access, who, t, c.get("logger")));
  });
  app.patch(`${S}/tickets/:id`, async (c) => {
    const who = await staff(c, "support.ticket.update", ticket(c));
    const b = await body(c, K.StaffUpdateRequest);
    const t =
      "assignee" in b
        ? await assignStaff(d.db, who, p(c, "id"), b.assignee, b.version, d.replyEmail)
        : await setCategory(d.db, p(c, "id"), b.category, b.version);
    return c.json(await staffView(d.db, d.access, who, t, c.get("logger")));
  });
  app.post(`${S}/tickets/:id/place`, async (c) => {
    const who = await staff(c, "support.ticket.place", ticket(c));
    const b = await body(c, K.PlaceRequest);
    const t = await placeTicket(d.db, p(c, "id"), b.workspace_id, b.version);
    return c.json(await staffView(d.db, d.access, who, t, c.get("logger")));
  });

  return app;
}
