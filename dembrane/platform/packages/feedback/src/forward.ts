import { withoutTrailingSlashes } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { defineJob, type Queue } from "@dembrane/queue";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

const { support_request, workspace } = schema;

/**
 * The support outbox. Every support request (the assistant's reachOutToDembraneSupport,
 * the MCP report_issue tool, and dashboard reports filed before tickets) is a
 * support_request row with status "new"; this job posts each one to sam, which puts it in
 * #gen-engineering. Without it a host is told "logged for the team" and nobody hears.
 * Every 2 minutes (UTC), one run at a time, so two runs never post the same row at once.
 */
export const forwardSupportRequests = defineJob("feedback.forward-support", z.object({}), {
  policy: "singleton",
  retryLimit: 0,
  expireInSeconds: 5 * 60,
});
export const SUPPORT_FORWARD_CRON = "*/2 * * * *";
const BATCH = 50;

/** Delivers one payload; answers the receiver's status, or throws on a network failure. */
export interface SupportForwarder {
  post(payload: Record<string, unknown>): Promise<{ status: number; text: string }>;
}

export interface SupportRow {
  readonly id: string;
  readonly message: string | null;
  readonly page_context: string | null;
  readonly source: string | null;
  readonly created_at: string | null;
  readonly chat_id: string | null;
  readonly project_id: string | null;
  readonly workspace_id: string | null;
  readonly app_user_id: string | null;
  readonly directus_user_id: string | null;
  /** The workspace's organisation; null when the workspace is unset or unknown. */
  readonly org_id: string | null;
}

/**
 * What sam may learn of a request. full is the whole row; pointer is ids, times and a link
 * to where the request is read, so an EU deployment's customer text never leaves it.
 */
export type SupportContent = { mode: "full" } | { mode: "pointer"; readUrl: string };

/** Resolves the config pair; pointer mode without a read URL is a boot error, not a silent full send. */
export function supportContent(
  mode: "full" | "pointer",
  readUrl: string | undefined,
): SupportContent {
  if (mode === "full") return { mode };
  if (!readUrl?.includes("{id}"))
    throw new Error(
      "SUPPORT_FORWARD_CONTENT=pointer needs SUPPORT_READ_URL, a URL containing {id}",
    );
  return { mode, readUrl };
}

/**
 * The webhook payload, the contract sam's product-support recipe reads: id, environment
 * and message always; every other field omitted when empty, never sent as null. No
 * transcript content. Sam deduplicates on id, which makes redelivery safe.
 */
export function supportPayload(
  row: SupportRow,
  environment: string,
  dashboardUrl: string,
  content: SupportContent = { mode: "full" },
): Record<string, unknown> {
  const pointer = content.mode === "pointer";
  const p: Record<string, unknown> = {
    id: String(row.id),
    environment,
    // sam requires a message; a placeholder keeps an empty row deliverable instead of
    // leaving it at the head of the outbox forever.
    message: pointer ? "" : row.message || "(empty message)",
  };
  if (pointer) {
    const link = content.readUrl.replaceAll("{id}", encodeURIComponent(String(row.id)));
    p.read_link = link;
    p.message = `Support request ${row.id} in ${environment}. Its text stays in that environment; read it here: ${link}`;
  }
  for (const k of [
    ...(pointer ? [] : (["page_context"] as const)),
    "source",
    "created_at",
    "chat_id",
    "project_id",
    "workspace_id",
    "app_user_id",
    "directus_user_id",
  ] as const) {
    const val = row[k];
    if (val) p[k] = String(val);
  }
  if (row.org_id) p.org_id = String(row.org_id);
  const base = withoutTrailingSlashes(dashboardUrl);
  if (base && row.workspace_id && row.project_id)
    p.origin_link = `${base}/en-US/w/${row.workspace_id}/projects/${row.project_id}`;
  return p;
}

/**
 * The inbox code of each place a support request is filed from. Named one by one: a new
 * source gets its own code and sam its own handler, never a guessed one.
 */
export const SUPPORT_INBOX_CODES: Readonly<Record<string, string>> = {
  // Support page and Give feedback tickets (support's ticket outbox) and older dashboard reports.
  dashboard: "echo_support_manual_escalated_v1",
  // The in-app chat assistant's reachOutToDembraneSupport (agentic).
  assistant: "echo_support_chat_escalated_v1",
  // An outside agent's report_issue tool over MCP (agent-access); its request_tool goes
  // to sam from agent-access as echo_support_mcp_tool_requested_v1, not through this outbox.
  agent_mcp: "echo_support_mcp_issue_reported_v1",
};

/**
 * The inbox message for one support payload: the same fields the team webhook gets, the
 * row id as the message id. Null for a source with no code, which leaves the row
 * unstamped and logged instead of sending sam something it has no handler for.
 */
export function supportInboxMessage(
  payload: Record<string, unknown>,
): { code: string; json: Record<string, unknown>; id: string } | null {
  const code = SUPPORT_INBOX_CODES[String(payload.source ?? "")];
  return code ? { code, json: payload, id: String(payload.id) } : null;
}

export function supportOutbox(db: Db) {
  return {
    /** Oldest first, so a backlog drains in the order hosts asked. */
    async unforwarded(limit: number): Promise<SupportRow[]> {
      const rows = await db
        .select({
          id: support_request.id,
          message: support_request.message,
          page_context: support_request.page_context,
          source: support_request.source,
          created_at: support_request.created_at,
          chat_id: support_request.chat_id,
          project_id: support_request.project_id,
          workspace_id: support_request.workspace_id,
          app_user_id: support_request.app_user_id,
          directus_user_id: support_request.directus_user_id,
          org_id: workspace.org_id,
        })
        .from(support_request)
        // workspace_id is free text: a malformed id finds no workspace and the row goes
        // without org_id instead of failing the batch.
        .leftJoin(workspace, sql`${workspace.id}::text = ${support_request.workspace_id}`)
        .where(and(eq(support_request.status, "new"), isNull(support_request.forwarded_at)))
        .orderBy(asc(support_request.created_at), asc(support_request.id))
        .limit(limit);
      return rows.map((r) => ({ ...r, org_id: r.org_id ? String(r.org_id) : null }));
    },

    /** Stamps once: a row already stamped keeps its first delivery time. */
    async markForwarded(id: string, at: Date): Promise<void> {
      await db
        .update(support_request)
        .set({ forwarded_at: at.toISOString() })
        .where(and(eq(support_request.id, id), isNull(support_request.forwarded_at)));
    },
  };
}

export type SupportOutbox = ReturnType<typeof supportOutbox>;

export interface SupportForwardDeps {
  readonly outbox: Pick<SupportOutbox, "unforwarded" | "markForwarded">;
  /**
   * sam's inbox (supportInboxMessage) when SAM_INBOX_* is set, else the team webhook; null
   * when neither is configured: forwarding is off. The inbox forwarder answers 202 once the
   * message is queued with its envelope, so a row is stamped when sam's delivery job owns it.
   */
  readonly forwarder: SupportForwarder | null;
  /** production, echo-next, or the dashboard host: what sam labels the request with. */
  readonly environment: string;
  /** Where origin_link points. */
  readonly dashboardUrl: string;
  /** What sam is told; absent means full. */
  readonly content?: SupportContent;
  readonly logger: Logger;
  readonly clock?: () => Date;
}

/**
 * Posts every unforwarded request and stamps it only on a 2xx, so delivery is at least
 * once and the receiver's dedupe on id makes it exactly once per request. A 4xx is a
 * payload or config bug: logged, left unstamped, and the batch goes on. A 5xx or a network
 * failure means sam is down: the batch stops and the next run retries the same rows.
 * Returns how many were delivered.
 */
export async function runForwardSupport(d: SupportForwardDeps): Promise<number> {
  if (!d.forwarder) return 0;
  const rows = await d.outbox.unforwarded(BATCH);
  let delivered = 0;
  for (const row of rows) {
    let res: { status: number; text: string };
    try {
      res = await d.forwarder.post(supportPayload(row, d.environment, d.dashboardUrl, d.content));
    } catch (err) {
      d.logger.warn(
        { err, signal: "support.forward_failed" },
        "support forward failed; stopping batch, next run retries",
      );
      break;
    }
    if (res.status >= 200 && res.status < 300) {
      await d.outbox.markForwarded(row.id, (d.clock ?? (() => new Date()))());
      delivered++;
    } else if (res.status >= 400 && res.status < 500) {
      d.logger.error(
        { id: row.id, status: res.status, body: res.text, signal: "support.forward_rejected" },
        "support forward rejected; row stays unstamped until fixed",
      );
    } else {
      d.logger.warn(
        { status: res.status, signal: "support.forward_failed" },
        "support receiver failed; stopping batch, next run retries",
      );
      break;
    }
  }
  if (delivered) d.logger.info({ delivered }, "support requests forwarded to sam");
  return delivered;
}

export function supportForwardRegistration(d: SupportForwardDeps) {
  return {
    jobs: [forwardSupportRequests],
    async register(queue: Queue) {
      await queue.work(forwardSupportRequests, { concurrency: 1 }, async () => {
        await runForwardSupport(d);
      });
      await queue.schedule(forwardSupportRequests, SUPPORT_FORWARD_CRON, {}, "UTC");
    },
  };
}
