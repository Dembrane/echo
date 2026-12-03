import { createHash } from "node:crypto";
import type { Access, Policy, Principal, WorkspaceAccess } from "@dembrane/access";
import { ForbiddenError, isUuid, NotFoundError } from "@dembrane/core";
import type { Logger } from "@dembrane/observability";
import type { Limit, RateLimiter } from "@dembrane/ratelimit";
import type { Attach } from "./attachments";
import {
  aboutOf,
  type Place as Found,
  namedThings,
  namesAll,
  type PlaceLookup,
  type Places,
} from "./came-from";
import type { ClientContext, Trail } from "./contract";
import type { Ticket, TicketCategory, TicketKey, TicketSource, ViewerFacts, When } from "./model";
import type { ReplyEmail } from "./reply-email";
import { openTicket, postMessage, resolveTicket } from "./service";
import {
  type Conn,
  insertAccessEvent,
  markSeen,
  membersCanOffer,
  placesById,
  ticketById,
  ticketCandidatesFor,
} from "./storage";
import { viewerFacts, workspacesOf } from "./viewer";
import { canSee, visibleMessages } from "./visibility";

const shown = (v: ViewerFacts, t: Ticket): Ticket => ({
  ...t,
  messages: visibleMessages(v, t.messages),
});

const RAISE_ON_WORKSPACE: Policy = "chat:use";
const MY_TICKETS_LIMIT = 100;

const SUBJECT_MAX = 80;

type Workspace = Pick<WorkspaceAccess["workspace"], "id" | "orgId">;

type Raised = {
  id?: string | undefined;
  kind: "request" | "feedback";
  source: TicketSource;
  subject: string;
  body: string;
  suggestedCategory: TicketCategory | null;
  context: Record<string, unknown>;
  now: When;
  attach?: Attach | undefined;
  offerAccess?: boolean | undefined;
  onWritten?: ((tx: Conn, t: Ticket) => Promise<void>) | undefined;
  notices?: ReplyEmail | undefined;
};

const raise = (c: Conn, requester: string, ws: Workspace | null, r: Raised) =>
  openTicket(c, {
    ...r,
    orgId: ws?.orgId ?? null,
    workspaceId: ws?.id ?? null,
    scope: ws ? "workspace" : "unplaced",
    openedBy: requester,
    by: "requester",
    requesterUserId: requester,
  });

// The policy each kind of page needs, as its route asks.
const OPENS = {
  project: "project:read",
  conversation: "conversation:read",
  chat: "chat:use",
  canvas: "report:view",
  presentation: "report:view",
} as const satisfies Record<string, Policy>;

/** Places as the person reaches them: anything they cannot open is missing, as if gone. */
export function openableLookup(c: Conn, access: Access, who: Principal): PlaceLookup {
  return async (refs) => {
    const found = await placesById(c, refs);
    const checked = new Map<string, Promise<boolean>>();
    const can = (key: string, check: () => Promise<unknown>, forbiddenIsOpen = false) => {
      let hit = checked.get(key);
      if (!hit) {
        hit = check().then(
          () => true,
          (err) => {
            if (err instanceof NotFoundError) return false;
            if (err instanceof ForbiddenError) return forbiddenIsOpen;
            throw err;
          },
        );
        checked.set(key, hit);
      }
      return hit;
    };
    const opens = (kind: keyof Places, id: string, place: Found): Promise<boolean> => {
      // A role without the policy still reaches its workspace.
      if (kind === "workspace")
        return can(`workspace ${id}`, () => access.workspace(who, id, "project:read"), true);
      if (kind === "project")
        return can(`project ${id} ${OPENS.project}`, () => access.project(who, id, OPENS.project));
      // Any member reaches the org shell; account pages check their own role.
      if (kind === "org") return can(`org ${id}`, () => access.org(who, id, "account:read"), true);
      if (!place.parentId) return Promise.resolve(false);
      // As chatFor: a colleague's private chat is not there.
      if (place.onlyFor !== undefined && place.onlyFor !== who.directusUserId)
        return Promise.resolve(false);
      const project = place.parentId;
      const policy = OPENS[kind];
      return can(`project ${project} ${policy}`, () => access.project(who, project, policy));
    };
    const out: Places = {};
    for (const [kind, places] of Object.entries(found) as [keyof Places, Places[keyof Places]][]) {
      const kept = await Promise.all(
        [...(places ?? [])].map(async ([id, place]) =>
          (await opens(kind, id, place)) ? ([[id, place]] as const) : [],
        ),
      );
      out[kind] = new Map(kept.flat());
    }
    return out;
  };
}

/** Thing pages the person can open, named; the rest are left out. */
export const openPlaces = (c: Conn, access: Access, who: Principal, paths: readonly string[]) =>
  namedThings(paths, openableLookup(c, access, who));

async function aboutFor(
  c: Conn,
  access: Access,
  who: Principal,
  path: string | null,
  picked: boolean,
) {
  const about = path ? aboutOf(path) : null;
  if (!path || !about) return null;
  return (await openPlaces(c, access, who, [path])).length ? { ...about, picked } : null;
}

/** The trail with only pages whose places the requester opens, so staff never see others' names. */
async function openTrail(
  c: Conn,
  access: Access,
  who: Principal,
  trail: Trail | null | undefined,
  log: Logger | undefined,
): Promise<Trail | null> {
  if (!trail) return null;
  const open = await namesAll(
    trail.pages.map((p) => p.path),
    openableLookup(c, access, who),
  ).catch((err) => {
    log?.warn({ err, signal: "support.trail_dropped" }, "trail lookup failed");
    return trail.pages.map(() => false);
  });
  const pages = trail.pages.filter((_, i) => open[i]);
  return pages.length || trail.errors.length ? { pages, errors: trail.errors } : null;
}

/** The page raised from, kept only when the requester opens every place in it. */
async function openPage(
  c: Conn,
  access: Access,
  who: Principal,
  page: string | null,
  log: Logger | undefined,
): Promise<string | null> {
  if (!page) return null;
  const [open] = await namesAll([page], openableLookup(c, access, who)).catch((err) => {
    log?.warn({ err, signal: "support.page_dropped" }, "page lookup failed");
    return [false];
  });
  return open ? page : null;
}

export async function raiseTicket(
  c: Conn,
  access: Access,
  who: Principal,
  i: {
    workspaceId: string | null;
    kind: "request" | "feedback";
    subject: string;
    body: string;
    suggestedCategory: TicketCategory | null;
    pageUrl: string | null;
    client?: ClientContext | null;
    trail?: Trail | null;
    aboutPath?: string | null;
    /** Chosen in the picker, not kept as suggested. */
    aboutPicked?: boolean;
    /** Lets dembrane staff join the workspace for a day; ignored without a workspace. */
    offerAccess?: boolean;
    /** A client id: a replay answers the first ticket. */
    id?: string | undefined;
    now: When;
    attach?: Attach;
    log?: Logger | undefined;
    notices?: ReplyEmail | undefined;
  },
): Promise<Ticket> {
  const ws = i.workspaceId
    ? (await access.workspace(who, i.workspaceId, RAISE_ON_WORKSPACE)).workspace
    : null;
  const offeredIn = ws && i.offerAccess ? ws.id : null;
  if (offeredIn && !(await mayOfferAccess(c, who, offeredIn)))
    throw new ForbiddenError("access.forbidden");
  const about = await aboutFor(c, access, who, i.aboutPath ?? null, i.aboutPicked ?? false).catch(
    (err) => {
      i.log?.warn({ err, signal: "support.about_dropped" }, "about lookup failed");
      return null;
    },
  );
  const trail = await openTrail(c, access, who, i.trail, i.log);
  return raise(c, who.directusUserId, ws, {
    id: i.id,
    kind: i.kind,
    source: "app",
    subject: i.subject,
    body: i.body,
    suggestedCategory: i.suggestedCategory,
    context: {
      page_url: await openPage(c, access, who, i.pageUrl, i.log),
      ...(i.client && { client: i.client }),
      ...(trail && { trail }),
      ...(about && { about }),
    },
    now: i.now,
    attach: i.attach,
    offerAccess: offeredIn !== null,
    notices: i.notices,
    onWritten: offeredIn ? (tx, t) => offeredAccess(tx, who, offeredIn, t) : undefined,
  });
}

/** Admins always may; members when the workspace lets them; a staff support visit never, or it could renew itself. */
async function mayOfferAccess(c: Conn, who: Principal, workspaceId: string): Promise<boolean> {
  if ((await viewerFacts(c, who)).adminWorkspaceIds.has(workspaceId)) return true;
  const mine = await workspacesOf(c, who.directusUserId);
  return mine.some((w) => w.id === workspaceId) && (await membersCanOffer(c, workspaceId));
}

const offeredAccess = (tx: Conn, who: Principal, workspaceId: string, t: Ticket) =>
  insertAccessEvent(tx, {
    workspace_id: workspaceId,
    event_code: "ticket_access_offered",
    actor_user_id: who.appUserId,
    staff_user_id: null,
    params: { ticket_id: t.id, number: t.number, until: t.supportAccessUntil },
    created_at: t.createdAt,
  });

/** The message's first line, cut to fit a subject. */
export function ticketSubject(message: string, fallback: string): string {
  const line = [...(message.trim().split("\n")[0]?.trim() ?? "")];
  if (line.length <= SUBJECT_MAX) return line.join("") || fallback;
  const cut = line.slice(0, SUBJECT_MAX - 3).join("");
  return `${cut.trimEnd()}...`;
}

type Place = { ws: Workspace | null; projectId: string | null };
const UNPLACED: Place = { ws: null, projectId: null };

async function placeOf(
  c: Conn,
  access: Access,
  who: Principal,
  workspaceId: string | null,
  projectId: string | null,
): Promise<Place> {
  if (!workspaceId) return UNPLACED;
  const { workspace: ws } = await access.workspace(who, workspaceId, RAISE_ON_WORKSPACE);
  if (!projectId) return { ws, projectId: null };
  const project = (await placesById(c, [{ kind: "project", id: projectId }])).project;
  return { ws, projectId: project?.get(projectId)?.parentId === ws.id ? projectId : null };
}

/** Problems become requests, ideas feedback. */
export async function reportFeedback(
  c: Conn,
  access: Access,
  who: Principal,
  i: {
    category: "problem" | "idea";
    message: string;
    workspaceId: string | null;
    projectId: string | null;
    pageUrl: string | null;
    client: ClientContext | null;
    trail?: Trail | null;
    /** A client id: a replay answers the first ticket. */
    id?: string | undefined;
    now: When;
    attach?: Attach;
    log?: Logger | undefined;
    notices?: ReplyEmail | undefined;
  },
): Promise<Ticket> {
  const { ws, projectId } = await placeOf(c, access, who, i.workspaceId, i.projectId).catch(
    (err) => {
      if (!(err instanceof NotFoundError || err instanceof ForbiddenError))
        i.log?.warn({ err, signal: "support.feedback_unplaced" }, "feedback filed unplaced");
      return UNPLACED;
    },
  );
  const trail = await openTrail(c, access, who, i.trail, i.log);
  return raise(c, who.directusUserId, ws, {
    id: i.id,
    kind: i.category === "idea" ? "feedback" : "request",
    source: "feedback",
    subject: ticketSubject(i.message, "Feedback from the dashboard"),
    body: i.message,
    suggestedCategory: i.category,
    context: {
      page_url: await openPage(c, access, who, i.pageUrl, i.log),
      ...(projectId && { project_id: projectId }),
      ...(i.client && { client: i.client }),
      ...(trail && { trail }),
    },
    now: i.now,
    attach: i.attach,
    notices: i.notices,
  });
}

type AgentTicket = {
  source: "assistant" | "mcp";
  requesterUserId: string;
  workspaceId: string | null;
  /** First line (max 80 chars) becomes the subject. */
  title: string;
  body: string;
  suggestedCategory: TicketCategory | null;
  context: Record<string, unknown>;
  /** The assistant message, or MCP's retry window, the call came from: a retry answers its first ticket. */
  messageId?: string | null | undefined;
  now: string;
};

/** The ticket id one call stands for, so its retries meet the ticket it opened: a UUIDv8 from SHA-256. */
function agentTicketId(i: AgentTicket): string | undefined {
  if (!i.messageId) return undefined;
  const h = createHash("sha256")
    .update(JSON.stringify(["support.agent", i.source, i.requesterUserId, i.messageId, i.body]))
    .digest();
  h[6] = ((h[6] ?? 0) & 0x0f) | 0x80;
  h[8] = ((h[8] ?? 0) & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** Caller must have checked the requester's access. */
export async function openAgentTicket(
  c: Conn,
  i: AgentTicket,
  notices?: ReplyEmail,
): Promise<Ticket> {
  const id = i.workspaceId;
  const org = id
    ? (await placesById(c, [{ kind: "workspace", id }])).workspace?.get(id)?.org
    : null;
  return raise(c, i.requesterUserId, id && org ? { id, orgId: org.id } : null, {
    id: agentTicketId(i),
    kind: "request",
    source: i.source,
    subject: ticketSubject(i.title, "Request from the assistant"),
    body: i.body,
    suggestedCategory: i.suggestedCategory,
    context: i.context,
    now: i.now,
    notices,
  });
}

/** Per person, as the Support page's limit, so a looping agent cannot flood the inbox. */
export const AGENT_RAISE_LIMIT: Limit = {
  name: "support.agent_raise",
  capacity: 10,
  windowSeconds: 3600,
};

/** The assistant's and MCP's ticket port: openAgentTicket behind the per-person limit. */
export const limitedAgentTicket =
  (c: Conn, limiter: RateLimiter, notices?: ReplyEmail) =>
  async (i: AgentTicket): Promise<Ticket> => {
    // A retry is not a new ticket, so it never spends the limit.
    const id = agentTicketId(i);
    const prior = id ? await ticketById(c, id) : null;
    if (prior) return prior;
    await limiter.checkUser(AGENT_RAISE_LIMIT, i.requesterUserId);
    return openAgentTicket(c, i, notices);
  };

/** 100 after `before`, open first then by update, and where the next page starts; never internal tickets or notes. */
export async function myTickets(
  c: Conn,
  v: ViewerFacts,
  before: TicketKey | null = null,
): Promise<{ tickets: Ticket[]; next: TicketKey | null }> {
  const { tickets, next } = await ticketCandidatesFor(c, v, MY_TICKETS_LIMIT, before);
  return { tickets: tickets.filter((t) => canSee(v, t)).map((t) => shown(v, t)), next };
}

export async function myTicket(c: Conn, v: ViewerFacts, id: string): Promise<Ticket> {
  const t = isUuid(id) ? await ticketById(c, id) : null;
  if (!t || !canSee(v, t)) throw new NotFoundError("support.ticket_not_found");
  return shown(v, t);
}

/** As myTicket; its raiser opening it marks dembrane's messages so far as seen, before the read. */
export async function readMyTicket(c: Conn, v: ViewerFacts, id: string): Promise<Ticket> {
  if (isUuid(id)) await markSeen(c, id, v.userId);
  return myTicket(c, v, id);
}

export async function requesterReply(
  c: Conn,
  v: ViewerFacts,
  id: string,
  i: {
    body: string;
    now: When;
    attach?: Attach;
    /** A client id: a replay by the same person writes nothing. */
    id?: string | undefined;
    /** Emails the ticket's assignee; absent, nobody is emailed. */
    replyEmail?: ReplyEmail;
  },
): Promise<Ticket> {
  const t = await myTicket(c, v, id);
  const replied = await postMessage(c, {
    ticketId: t.id,
    authorUserId: v.userId,
    fromStaff: false,
    body: i.body,
    now: i.now,
    attach: i.attach,
    id: i.id,
    replyEmail: i.replyEmail,
  });
  return shown(v, replied);
}

export async function requesterResolve(
  c: Conn,
  v: ViewerFacts,
  id: string,
  now: string,
): Promise<Ticket> {
  const t = await myTicket(c, v, id);
  // Admins who see a member's ticket reply on it; only its requester marks it solved.
  if (t.requesterUserId !== v.userId) throw new ForbiddenError("access.forbidden");
  return shown(v, await resolveTicket(c, { ticketId: t.id, now }));
}
