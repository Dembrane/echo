import type { Access, Policy, Principal, WorkspaceAccess } from "@dembrane/access";
import { ForbiddenError, isUuid, NotFoundError } from "@dembrane/core";
import type { Logger } from "@dembrane/observability";
import type { Limit, RateLimiter } from "@dembrane/ratelimit";
import type { Attach } from "./attachments";
import type { ClientContext } from "./contract";
import type { Ticket, TicketCategory, TicketSource, ViewerFacts } from "./model";
import { openTicket, postMessage, resolveTicket } from "./service";
import { type Conn, placesById, ticketById, ticketCandidatesFor } from "./storage";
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
  kind: "request" | "feedback";
  source: TicketSource;
  subject: string;
  body: string;
  suggestedCategory: TicketCategory | null;
  context: Record<string, unknown>;
  now: string;
  attach?: Attach | undefined;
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
    now: string;
    attach?: Attach;
  },
): Promise<Ticket> {
  const ws = i.workspaceId
    ? (await access.workspace(who, i.workspaceId, RAISE_ON_WORKSPACE)).workspace
    : null;
  return raise(c, who.directusUserId, ws, {
    kind: i.kind,
    source: "app",
    subject: i.subject,
    body: i.body,
    suggestedCategory: i.suggestedCategory,
    context: { page_url: i.pageUrl, ...(i.client && { client: i.client }) },
    now: i.now,
    attach: i.attach,
  });
}

function subjectOf(message: string, fallback: string): string {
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
    now: string;
    attach?: Attach;
    log?: Logger | undefined;
  },
): Promise<Ticket> {
  const { ws, projectId } = await placeOf(c, access, who, i.workspaceId, i.projectId).catch(
    (err) => {
      if (!(err instanceof NotFoundError || err instanceof ForbiddenError))
        i.log?.warn({ err, signal: "support.feedback_unplaced" }, "feedback filed unplaced");
      return UNPLACED;
    },
  );
  return raise(c, who.directusUserId, ws, {
    kind: i.category === "idea" ? "feedback" : "request",
    source: "feedback",
    subject: subjectOf(i.message, "Feedback from the dashboard"),
    body: i.message,
    suggestedCategory: i.category,
    context: {
      page_url: i.pageUrl,
      ...(projectId && { project_id: projectId }),
      ...(i.client && { client: i.client }),
    },
    now: i.now,
    attach: i.attach,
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
  now: string;
};

/** Caller must have checked the requester's access. */
export async function openAgentTicket(c: Conn, i: AgentTicket): Promise<Ticket> {
  const id = i.workspaceId;
  const org = id
    ? (await placesById(c, [{ kind: "workspace", id }])).workspace?.get(id)?.org
    : null;
  return raise(c, i.requesterUserId, id && org ? { id, orgId: org.id } : null, {
    kind: "request",
    source: i.source,
    subject: subjectOf(i.title, "Request from the assistant"),
    body: i.body,
    suggestedCategory: i.suggestedCategory,
    context: i.context,
    now: i.now,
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
  (c: Conn, limiter: RateLimiter) =>
  async (i: AgentTicket): Promise<Ticket> => {
    await limiter.checkUser(AGENT_RAISE_LIMIT, i.requesterUserId);
    return openAgentTicket(c, i);
  };

/** The newest 100 by update; never internal tickets or notes. */
export async function myTickets(c: Conn, v: ViewerFacts): Promise<Ticket[]> {
  return (await ticketCandidatesFor(c, v, MY_TICKETS_LIMIT))
    .filter((t) => canSee(v, t))
    .map((t) => shown(v, t));
}

export async function myTicket(c: Conn, v: ViewerFacts, id: string): Promise<Ticket> {
  const t = isUuid(id) ? await ticketById(c, id) : null;
  if (!t || !canSee(v, t)) throw new NotFoundError("support.ticket_not_found");
  return shown(v, t);
}

export async function requesterReply(
  c: Conn,
  v: ViewerFacts,
  id: string,
  body: string,
  now: string,
  attach?: Attach,
): Promise<Ticket> {
  const t = await myTicket(c, v, id);
  const replied = await postMessage(c, {
    ticketId: t.id,
    authorUserId: v.userId,
    fromStaff: false,
    body,
    now,
    attach,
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
