import { withoutTrailingSlashes } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { defineJob, type Queue } from "@dembrane/queue";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { FORWARDED_AS, type StaffTicket, type TicketContent, type TicketSource } from "./model";

const { support_ticket: ticket, support_ticket_message: message, directus_users } = schema;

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
  readonly body: string;
  readonly pageUrl: string | null;
  readonly replayUrl: string | null;
  readonly projectId: string | null;
  readonly chatId: string | null;
  /** The assistant's note on what the host was doing. */
  readonly note: string | null;
};

/** "pointer" content omits ticket text. */
export function ticketPayload(
  row: TicketRow,
  environment: string,
  dashboardUrl: string,
  content: TicketContent,
): Record<string, unknown> {
  const link = `${withoutTrailingSlashes(dashboardUrl)}/en-US/admin/support/${row.id}`;
  const from = row.requesterEmail ? `\nFrom: ${row.requesterEmail}` : "";
  const replay = row.replayUrl ? `\nSession replay: ${row.replayUrl}` : "";
  const p: Record<string, unknown> = {
    id: row.id,
    environment,
    message:
      content === "full"
        ? `Ticket #${row.number}: ${row.subject}${from}\n\n${row.body}\n\nRead it here: ${link}${replay}`
        : `Support ticket #${row.number} in ${environment}. Its text stays in that environment; read it here: ${link}`,
    source: FORWARDED_AS[row.source],
    created_at: row.createdAt,
  };
  if (row.workspaceId) p.workspace_id = row.workspaceId;
  if (row.orgId) p.org_id = row.orgId;
  if (row.requesterUserId) p.directus_user_id = row.requesterUserId;
  if (row.projectId) p.project_id = row.projectId;
  if (row.chatId) p.chat_id = row.chatId;
  p.read_link = link;
  if (content === "full") {
    if (row.requesterEmail) p.email = row.requesterEmail;
    const page = row.pageUrl ?? row.note;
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
};

/** Inbox message for a ticket payload; null if the source has no code. */
export function supportInboxMessage(
  payload: Record<string, unknown>,
): { code: string; json: Record<string, unknown>; id: string } | null {
  const code = SUPPORT_INBOX_CODES[String(payload.source ?? "")];
  return code ? { code, json: payload, id: String(payload.id) } : null;
}

const opening = sql<string | null>`(select ${message.body} from ${message}
  where ${message.ticketId} = ${ticket.id} order by ${message.createdAt}, ${message.id} limit 1)`;

export function ticketOutbox(db: Db) {
  return {
    async unforwarded(limit: number): Promise<TicketRow[]> {
      const rows = await db
        .select({
          id: ticket.id,
          number: ticket.number,
          source: ticket.source,
          subject: ticket.subject,
          body: opening,
          createdAt: ticket.createdAt,
          workspaceId: ticket.workspaceId,
          orgId: ticket.orgId,
          requesterUserId: ticket.requesterUserId,
          requesterEmail: directus_users.email,
          pageUrl: sql<string | null>`${ticket.context}->>'page_url'`,
          replayUrl: sql<string | null>`${ticket.context}->'client'->>'replay_url'`,
          projectId: sql<string | null>`${ticket.context}->>'project_id'`,
          chatId: sql<string | null>`${ticket.context}->>'chat_id'`,
          note: sql<string | null>`case when ${ticket.source} = 'assistant'
            then ${ticket.context}->>'page_context' end`,
        })
        .from(ticket)
        .leftJoin(directus_users, eq(directus_users.id, ticket.requesterUserId))
        .where(isNull(ticket.forwardedAt))
        .orderBy(asc(ticket.createdAt), asc(ticket.id))
        .limit(limit);
      return rows.map((r) => ({
        ...r,
        source: r.source as TicketSource,
        body: r.body ?? "",
        createdAt: r.createdAt.toISOString(),
      }));
    },

    async markForwarded(id: string, at: Date): Promise<void> {
      await db
        .update(ticket)
        .set({ forwardedAt: at })
        .where(and(eq(ticket.id, id), isNull(ticket.forwardedAt)));
    },
  };
}

export type TicketOutbox = ReturnType<typeof ticketOutbox>;

export interface TicketForwardDeps {
  readonly outbox: Pick<TicketOutbox, "unforwarded" | "markForwarded">;
  /** null disables forwarding. */
  readonly forwarder: TicketForwarder | null;
  readonly environment: string;
  readonly dashboardUrl: string;
  readonly content: TicketContent;
  readonly logger: Logger;
  readonly clock?: () => Date;
}

/** At-least-once, stamped on 2xx; 4xx is skipped, 5xx or network error ends the batch. */
export async function runForwardTickets(d: TicketForwardDeps): Promise<number> {
  if (!d.forwarder) return 0;
  const rows = await d.outbox.unforwarded(BATCH);
  let delivered = 0;
  for (const row of rows) {
    let res: { status: number; text: string };
    try {
      res = await d.forwarder.post(ticketPayload(row, d.environment, d.dashboardUrl, d.content));
    } catch (err) {
      d.logger.warn(
        { err, signal: "support.ticket_forward_failed" },
        "ticket forward failed; stopping batch, next run retries",
      );
      break;
    }
    if (res.status >= 200 && res.status < 300) {
      await d.outbox.markForwarded(row.id, (d.clock ?? (() => new Date()))());
      delivered++;
    } else if (res.status >= 400 && res.status < 500) {
      d.logger.error(
        {
          id: row.id,
          status: res.status,
          body: res.text,
          signal: "support.ticket_forward_rejected",
        },
        "ticket forward rejected; ticket stays unstamped until fixed",
      );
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
