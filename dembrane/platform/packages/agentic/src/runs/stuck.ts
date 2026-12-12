import type { Logger } from "@dembrane/observability";
import { publishEvent } from "./live";
import { runFailurePayload } from "./sanitize";
import type { RunsStorage } from "./storage";

// The queue holding both the job that starts a turn and the turn workflow itself.
const QUEUE = "agentic.turn";
const turnId = (runId: string, seq: number) => `agentic-turn:${runId}:${seq}`;

export interface StuckRun {
  readonly runId: string;
  /**
   * never_started: no turn for the newest message. turn_ended: its turn finished and left the
   * run open. turn_stalled: its turn counts as running and has written nothing for long.
   */
  readonly kind: "never_started" | "turn_ended" | "turn_stalled";
  /** Turn workflows still marked running, cancelled on release so they cannot resume. */
  readonly workflows: readonly string[];
}

export interface StuckDeps {
  readonly store: RunsStorage;
  readonly logger: Logger;
  readonly now: () => Date;
  readonly cancel: (workflowId: string) => Promise<void>;
}

const cutoff = (now: Date, quietMs: number) => new Date(now.getTime() - quietMs);

/** Open runs that nothing has written to for `quietMs` and that no queued turn will pick up. */
export async function stuckRuns(
  store: RunsStorage,
  now: Date,
  quietMs: number,
  limit = 200,
): Promise<StuckRun[]> {
  const sql = store.sql;
  const open = await sql<{ id: string }[]>`
    select id from project_agentic_run
    where status in ('queued', 'running')
      and coalesce(updated_at, created_at) < ${cutoff(now, quietMs).toISOString()}
    order by created_at, id limit ${limit}`;
  if (!open.length) return [];
  const live = await sql<{ id: string; key: string | null; status: string }[]>`
    select workflow_uuid as id, deduplication_id as key, status from dbos.workflow_status
    where queue_name = ${QUEUE} and status in ('ENQUEUED', 'PENDING')`;
  const out: StuckRun[] = [];
  for (const { id } of open) {
    const mine = live.filter(
      (w) =>
        w.id.startsWith(`agentic-turn:${id}:`) ||
        w.id.startsWith(`agentic-turn-job:${id}:`) ||
        w.key?.startsWith(`${QUEUE}:${id}:`),
    );
    // Waiting for a free slot: it will run.
    if (mine.some((w) => w.status === "ENQUEUED")) continue;
    const message = await store.latestEvent(id, "user.message");
    const [ran] = await sql`
      select 1 from dbos.workflow_status
      where workflow_uuid = ${turnId(id, Number(message?.seq ?? 0))}`;
    out.push({
      runId: id,
      kind: mine.length ? "turn_stalled" : ran ? "turn_ended" : "never_started",
      workflows: mine.map((w) => w.id),
    });
  }
  return out;
}

/** Ends a stuck run as failed, unless something has written to it since it was found. */
async function release(d: StuckDeps, run: StuckRun, quietMs: number): Promise<void> {
  for (const id of run.workflows) await d.cancel(id);
  const event = await d.store.transaction(async (tx) => {
    const row = await d.store.lock(run.runId, tx);
    const touched = new Date(String(row?.updated_at ?? row?.created_at));
    if (!row || touched >= cutoff(d.now(), quietMs)) return null;
    const ended = await d.store.setStatus(run.runId, "failed", d.now(), {
      ifStatus: ["queued", "running"],
      latestError: "The turn did not finish",
      latestErrorCode: "AGENT_UNEXPECTED_ERROR",
      tx,
    });
    if (!ended) return null;
    const payload = runFailurePayload("AGENT_UNEXPECTED_ERROR");
    return d.store.appendEvent(run.runId, "run.failed", payload, d.now(), tx);
  });
  if (event) await publishEvent(d.store.sql, run.runId, event, d.logger);
}

/** Counts and logs what is stuck; changes it only with `apply`. */
export async function releaseStuckRuns(
  d: StuckDeps,
  opts: { apply: boolean; quietMs: number },
): Promise<StuckRun[]> {
  const found = await stuckRuns(d.store, d.now(), opts.quietMs);
  if (!found.length) return found;
  const of = (kind: StuckRun["kind"]) => found.filter((r) => r.kind === kind).map((r) => r.runId);
  d.logger.warn(
    {
      signal: "agent_run.stuck",
      apply: opts.apply,
      neverStarted: of("never_started"),
      turnEnded: of("turn_ended"),
      turnStalled: of("turn_stalled"),
      workflows: found.flatMap((r) => r.workflows),
    },
    opts.apply
      ? `ending ${found.length} stuck agent run(s)`
      : `${found.length} stuck agent run(s), none changed`,
  );
  if (!opts.apply) return found;
  for (const run of found) {
    try {
      await release(d, run, opts.quietMs);
    } catch (err) {
      d.logger.error(
        { err, runId: run.runId, signal: "agent_run.release_failed" },
        "ending a stuck agent run failed",
      );
    }
  }
  return found;
}
