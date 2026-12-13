import { supportAssignees } from "@dembrane/access";
import { isUuid, withoutTrailingSlashes } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { defineJob, type Queue } from "@dembrane/queue";
import { and, asc, eq, gte, inArray, isNull, ne, or, type SQLWrapper, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { safeSupportPage } from "./came-from";
import { ticketSubject } from "./customer";
import {
  FORWARDED_AS,
  type StaffTicket,
  type Ticket,
  type TicketContent,
  type TicketSource,
} from "./model";
import type { ReplyEmail, SamNote } from "./reply-email";
import { openTicket } from "./service";

const {
  support_ticket: ticket,
  support_ticket_message: message,
  support_request: request,
  directus_users,
  workspace,
} = schema;

export const forwardTickets = defineJob("support.forward-tickets", z.object({}), {
  policy: "singleton",
  retryLimit: 0,
  expireInSeconds: 5 * 60,
});
export const TICKET_FORWARD_CRON = "*/2 * * * *";
const BATCH = 50;

/** Posts one payload; resolves with the receiver's status, throws on network failure. */
export interface TicketForwarder {
  post(payload: Record<string, unknown>): Promise<{ status: number; text: string }>;
}

export type TicketRow = Pick<
  StaffTicket,
  | "id"
  | "number"
  | "source"
  | "subject"
  | "createdAt"
  | "workspaceId"
  | "orgId"
  | "requesterUserId"
  | "requesterEmail"
> & {
  readonly assigneeEmail: string | null;
  readonly body: string;
  readonly pageUrl: string | null;
  readonly projectId: string | null;
  readonly chatId: string | null;
  /** The assistant's note on what the host was doing. */
  readonly note: string | null;
};

export const staffTicketLink = (dashboardUrl: string, id: string) =>
  `${withoutTrailingSlashes(dashboardUrl)}/en-US/admin/support/${id}`;

/** Staff intake may contain a private case or a manually copied message. Only link to it. */
export function ticketPayload(
  row: TicketRow,
  environment: string,
  dashboardUrl: string,
  content: TicketContent,
): Record<string, unknown> {
  const full = content === "full" && row.source !== "staff";
  const link = staffTicketLink(dashboardUrl, row.id);
  const from = row.requesterEmail ? `\nFrom: ${row.requesterEmail}` : "";
  const p: Record<string, unknown> = {
    id: row.id,
    number: row.number,
    environment,
    message: full
      ? `Ticket #${row.number}: ${row.subject}${from}\n\n${row.body}\n\nRead it here: ${link}`
      : `Support ticket #${row.number} in ${environment}. Its text stays in that environment; read it here: ${link}`,
    source: FORWARDED_AS[row.source],
    created_at: row.createdAt,
  };
  p.read_link = link;
  if (full) {
    if (row.workspaceId) p.workspace_id = row.workspaceId;
    if (row.orgId) p.org_id = row.orgId;
    if (row.requesterUserId) p.directus_user_id = row.requesterUserId;
    if (row.projectId) p.project_id = row.projectId;
    if (row.chatId) p.chat_id = row.chatId;
    if (row.assigneeEmail) p.assignee_email = row.assigneeEmail;
    p.subject = row.subject;
    if (row.requesterEmail) p.email = row.requesterEmail;
    const page = safeSupportPage(row.pageUrl) ?? row.note;
    if (page) p.page_context = page;
  }
  return p;
}

/** sam inbox code per forwarded source (FORWARDED_AS). */
export const SUPPORT_INBOX_CODES: Readonly<Record<string, string>> = {
  dashboard: "echo_support_manual_escalated_v1",
  assistant: "echo_support_chat_escalated_v1",
  // request_tool goes to sam from agent-access, not this outbox.
  agent_mcp: "echo_support_mcp_issue_reported_v1",
  staff: "echo_support_manual_escalated_v1",
};

export const SUPPORT_UNASSIGNED_REPLY_CODE = "echo_support_unassigned_reply_v1";

/** A customer reply nobody is assigned to, for sam to post; one per message. */
export function unassignedReplyMessage(
  t: Pick<Ticket, "id" | "number" | "subject" | "source">,
  messageId: string,
  at: string,
  d: Pick<ReplyEmail, "dashboardUrl" | "content">,
): SamNote {
  const full = d.content === "full" && t.source !== "staff";
  return {
    code: SUPPORT_UNASSIGNED_REPLY_CODE,
    id: messageId,
    json: {
      id: messageId,
      ticket_id: t.id,
      number: t.number,
      message: full ? `Ticket #${t.number}: ${t.subject}` : `Ticket #${t.number}`,
      read_link: staffTicketLink(d.dashboardUrl, t.id),
      created_at: at,
      ...(full && { subject: t.subject }),
    },
  };
}

/** Inbox message for a ticket payload; null if the source has no code. */
export function supportInboxMessage(
  payload: Record<string, unknown>,
): { code: string; json: Record<string, unknown>; id: string } | null {
  const code = SUPPORT_INBOX_CODES[String(payload.source ?? "")];
  return code ? { code, json: payload, id: String(payload.id) } : null;
}

const assignee = alias(directus_users, "assignee");
const opening = sql<string | null>`(select ${message.body} from ${message}
  where ${message.ticketId} = ${ticket.id} and ${message.visibility} = 'public'
  and not ${message.fromStaff} and ${message.createdAt} = ${ticket.createdAt}
  order by ${message.id} limit 1)`;

export function ticketOutbox(db: Db) {
  return {
    async unforwarded(limit: number, content: TicketContent = "full"): Promise<TicketRow[]> {
      // Keep staff intake and pointer-only deployments out of the result set's detail columns.
      const detail = (field: SQLWrapper) =>
        content === "full"
          ? sql<string | null>`case when ${ticket.source} <> 'staff' then ${field} end`
          : sql<string | null>`null`;
      const rows = await db
        .select({
          id: ticket.id,
          number: ticket.number,
          source: ticket.source,
          subject: detail(ticket.subject),
          body: detail(opening),
          createdAt: ticket.createdAt,
          workspaceId: detail(ticket.workspaceId),
          orgId: detail(ticket.orgId),
          requesterUserId: detail(ticket.requesterUserId),
          requesterEmail: detail(directus_users.email),
          assigneeEmail: detail(assignee.email),
          pageUrl: detail(sql`${ticket.context}->>'page_url'`),
          projectId: detail(sql`${ticket.context}->>'project_id'`),
          chatId: detail(sql`${ticket.context}->>'chat_id'`),
          note: detail(sql`case when ${ticket.source} = 'assistant'
            then ${ticket.context}->>'page_context' end`),
        })
        .from(ticket)
        .leftJoin(directus_users, eq(directus_users.id, ticket.requesterUserId))
        .leftJoin(
          assignee,
          and(eq(assignee.id, ticket.assigneeUserId), inArray(assignee.id, supportAssignees(db))),
        )
        .where(
          and(
            isNull(ticket.forwardedAt),
            inArray(ticket.source, Object.keys(FORWARDED_AS)),
            ne(ticket.scope, "account"),
            or(
              eq(ticket.source, "staff"),
              and(ne(ticket.scope, "internal"), ne(ticket.kind, "internal")),
            ),
          ),
        )
        .orderBy(asc(ticket.createdAt), asc(ticket.id))
        .limit(limit);
      return rows.map((r) => ({
        ...r,
        source: r.source as TicketSource,
        subject: r.subject ?? "",
        body: r.body ?? "",
        createdAt: r.createdAt.toISOString(),
      }));
    },

    // Leaves version alone: staff never see the stamp, so it must not refuse their next write.
    async markForwarded(id: string, at: Date): Promise<void> {
      await db
        .update(ticket)
        .set({ forwardedAt: at })
        .where(and(eq(ticket.id, id), isNull(ticket.forwardedAt)));
    },

    /** Removed in the contract release: up to BATCH support requests the previous release wrote, as tickets under their ids. */
    async adoptRequests(now: Date): Promise<number> {
      return db.transaction(async (tx) => {
        const rows = await tx
          .select({ r: request, orgId: workspace.org_id, workspaceId: workspace.id })
          .from(request)
          .leftJoin(
            workspace,
            and(sql`${workspace.id}::text = ${request.workspace_id}`, isNull(workspace.deleted_at)),
          )
          .where(
            and(
              isNull(request.forwarded_at),
              eq(request.status, "new"),
              gte(request.created_at, new Date(now.getTime() - ADOPT_WINDOW_MS).toISOString()),
            ),
          )
          .orderBy(asc(request.created_at), asc(request.id))
          .limit(BATCH)
          .for("update", { of: request });
        for (const { r, orgId, workspaceId } of rows) {
          const requester =
            r.directus_user_id && isUuid(r.directus_user_id) ? r.directus_user_id : null;
          const body = r.message?.trim() ? r.message : "(empty message)";
          await openTicket(tx, {
            id: r.id,
            orgId: workspaceId ? orgId : null,
            workspaceId,
            scope: workspaceId ? "workspace" : "unplaced",
            kind: "request",
            source: ADOPTED_AS[r.source ?? ""] ?? "feedback",
            subject: ticketSubject(body, "Support request"),
            body,
            openedBy: requester,
            by: "requester",
            requesterUserId: requester,
            context: { project_id: r.project_id, chat_id: r.chat_id, page_context: r.page_context },
            now: new Date(r.created_at ?? now).toISOString(),
          });
          await tx
            .update(request)
            .set({ forwarded_at: now.toISOString() })
            .where(eq(request.id, r.id));
        }
        return rows.length;
      });
    },
  };
}

// Only the rollout window; older unforwarded rows predate this release.
const ADOPT_WINDOW_MS = 24 * 3_600_000;
const ADOPTED_AS: Readonly<Record<string, TicketSource>> = {
  assistant: "assistant",
  agent_mcp: "mcp",
};

export type TicketOutbox = ReturnType<typeof ticketOutbox>;

export interface TicketForwardDeps {
  readonly outbox: Pick<TicketOutbox, "unforwarded" | "markForwarded" | "adoptRequests">;
  /** null disables forwarding. */
  readonly forwarder: TicketForwarder | null;
  readonly environment: string;
  readonly dashboardUrl: string;
  readonly content: TicketContent;
  readonly logger: Logger;
  readonly clock?: () => Date;
}

// As sam's inbox reads answers: 408, 429 and 5xx are busy or down; any other refusal is final.
const busy = (status: number) => status === 408 || status === 429 || status >= 500;
// A bad token or a moved route refuses every ticket, so nothing is stamped until it is fixed.
const misconfigured = (status: number) => status === 401 || status === 403 || status === 404;

/** At-least-once, stamped on 2xx; a refusal is logged and stamped; busy, misconfigured or a network error ends the batch. */
export async function runForwardTickets(d: TicketForwardDeps): Promise<number> {
  const now = d.clock ?? (() => new Date());
  await d.outbox.adoptRequests(now()).catch((err: unknown) => {
    d.logger.error({ err, signal: "support.request_adopt_failed" }, "support requests not adopted");
  });
  if (!d.forwarder) return 0;
  const rows = await d.outbox.unforwarded(BATCH, d.content);
  let delivered = 0;
  for (const row of rows) {
    let res: { status: number; text: string };
    try {
      res = await d.forwarder.post(ticketPayload(row, d.environment, d.dashboardUrl, d.content));
    } catch {
      d.logger.warn(
        { signal: "support.ticket_forward_failed" },
        "ticket forward failed; stopping batch, next run retries",
      );
      break;
    }
    if (res.status >= 200 && res.status < 300) {
      await d.outbox.markForwarded(row.id, now());
      delivered++;
    } else if (misconfigured(res.status)) {
      d.logger.error(
        { status: res.status, signal: "support.ticket_forward_misconfigured" },
        "ticket receiver refused the token or route; stopping batch, nothing stamped until fixed",
      );
      break;
    } else if (!busy(res.status)) {
      d.logger.error(
        {
          id: row.id,
          status: res.status,
          signal: "support.ticket_forward_rejected",
        },
        "ticket forward rejected; stamped so newer tickets go on",
      );
      await d.outbox.markForwarded(row.id, now());
    } else {
      d.logger.warn(
        { status: res.status, signal: "support.ticket_forward_failed" },
        "ticket receiver failed; stopping batch, next run retries",
      );
      break;
    }
  }
  if (delivered) d.logger.info({ delivered }, "support tickets forwarded to sam");
  return delivered;
}

export function ticketForwardRegistration(d: TicketForwardDeps) {
  return {
    jobs: [forwardTickets],
    async register(queue: Queue) {
      await queue.work(forwardTickets, { concurrency: 1 }, async () => {
        await runForwardTickets(d);
      });
      await queue.schedule(forwardTickets, TICKET_FORWARD_CRON, {}, "UTC");
    },
  };
}
