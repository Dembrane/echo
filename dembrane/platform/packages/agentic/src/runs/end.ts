import type { Logger } from "@dembrane/observability";
import type postgres from "postgres";
import { publishEvent } from "./live";
import { payloadToDict } from "./sanitize";
import type { Row, RunStatus, RunsStorage } from "./storage";
import type { TurnArgs } from "./turn";

export interface UserTurnText {
  readonly seq: number;
  readonly agentMessage: string;
  readonly hostMessage: string;
}

/**
 * The turn a user.message event asks for, model input and host text kept apart: the prompt
 * carries participant-controlled names and is model input only; the host's own words are the
 * only text that may be shown back to them.
 */
export function userTurnOf(event: Row | null): UserTurnText | null {
  if (!event) return null;
  const p = payloadToDict(event.payload);
  const host = typeof p.content === "string" && p.content.trim() ? p.content : "";
  let agent = typeof p.agent_prompt_content === "string" ? p.agent_prompt_content : "";
  // Runs that predate the assembled prompt used the host's text as model input.
  if (!agent.trim()) agent = host;
  if (!agent) return null;
  const seq = Number(event.seq ?? 0);
  if (!(seq > 0)) return null;
  return { seq, agentMessage: agent, hostMessage: host };
}

export interface EndDeps {
  readonly store: RunsStorage;
  readonly logger: Logger;
  readonly now: () => Date;
  /**
   * Queues the turn of a message that arrived during this one, in the transaction that marks
   * the run queued. False when that turn is already queued or has run.
   */
  readonly startNext: (next: TurnArgs, tx: postgres.TransactionSql) => Promise<boolean>;
}

export interface TurnEnd {
  /** The statuses this ending may replace. */
  readonly from: readonly RunStatus[];
  readonly status: "completed" | "failed" | "timeout";
  readonly event?: { readonly type: "run.failed" | "run.timeout"; readonly payload: unknown };
  readonly latestOutput?: string | null;
  readonly latestError?: string;
  readonly latestErrorCode?: string;
}

/**
 * Ends one turn under the run's lock, so a message or a Stop lands either before (and is seen
 * here) or after (and sees the ending). The run takes `status`, unless the host wrote during
 * the turn: then it is queued again and that turn is started. Null when nothing changed.
 */
export async function endTurn(d: EndDeps, a: TurnArgs, end: TurnEnd): Promise<RunStatus | null> {
  const done = await d.store.transaction(async (tx) => {
    const run = await d.store.lock(a.runId, tx);
    const status = run?.status as RunStatus | undefined;
    if (!status || !end.from.includes(status)) return null;
    const turn = userTurnOf(await d.store.latestEvent(a.runId, "user.message", tx));
    const next = turn && turn.seq > a.turnSeq ? turn : null;
    if (next) {
      // A newer message on a run not yet started has its own start on the way.
      if (status !== "running") return null;
      const started = await d.startNext(
        {
          runId: a.runId,
          turnSeq: next.seq,
          projectId: a.projectId,
          userMessage: next.agentMessage,
          hostUserMessage: next.hostMessage,
        },
        tx,
      );
      if (!started) return null;
    }
    const event = end.event
      ? await d.store.appendEvent(a.runId, end.event.type, end.event.payload, d.now(), tx)
      : null;
    const to = next ? "queued" : end.status;
    await d.store.setStatus(a.runId, to, d.now(), {
      ifStatus: [status],
      latestOutput: end.latestOutput ?? null,
      latestError: end.latestError ?? null,
      latestErrorCode: end.latestErrorCode ?? null,
      tx,
    });
    return { to: to as RunStatus, event };
  });
  if (done?.event) await publishEvent(d.store.sql, a.runId, done.event, d.logger);
  return done?.to ?? null;
}
