import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { shortAddress } from "./address";

export type AuditEntry = Omit<typeof schema.audit_event.$inferInsert, "recordedAt">;

const ATTEMPTS = 4;
const BACKOFF_MS = 500;
/** Between the later tries of an entry that would not be written: about twelve minutes. */
const RETRY_MS: readonly number[] = [1_000, 5_000, 15_000, 60_000, 60_000, 300_000, 300_000];
/** The most entries held for a later try, so a long outage cannot fill the memory. */
const MAX_WAITING = 5_000;

type Build = () => Promise<AuditEntry[]>;
type Context = Record<string, unknown>;

/** One request's entries that are not written yet. */
interface Job {
  readonly build: Build;
  readonly context: Context;
  /** Null until the entries could be built. */
  entries: AuditEntry[] | null;
  retry: number;
  timer?: Timer;
}

/** The longest a response waits for its entry; the write carries on after that. */
const WAIT_MS = 5_000;

/** What of an entry may be written at all, to the table and to the log. */
const kept = (entry: AuditEntry): AuditEntry =>
  entry.actorKind === "participant" ? { ...entry, ip: shortAddress(entry.ip) } : entry;

/**
 * Writes audit entries. A change waits for its first try, so a process that stops after
 * answering has not lost it; a read does not wait. A failing database never fails the
 * request, and what it refuses is tried again in the background.
 *
 * Nothing is dropped quietly. `audit.write_failed` is the one signal to alert on: an entry
 * is not in the trail and must be written back from that log line, which holds it whole.
 * The alert itself belongs to the deployment. `audit.write_retrying` says an entry is
 * waiting, and holds it too, in case the process stops before it is written.
 */
export function auditWriter(
  db: Db,
  logger: Logger,
  opts: {
    attempts?: number;
    backoffMs?: number;
    waitMs?: number;
    retryMs?: readonly number[];
    maxWaiting?: number;
  } = {},
) {
  const attempts = opts.attempts ?? ATTEMPTS;
  const backoffMs = opts.backoffMs ?? BACKOFF_MS;
  const waitMs = opts.waitMs ?? WAIT_MS;
  const retryMs = opts.retryMs ?? RETRY_MS;
  const maxWaiting = opts.maxWaiting ?? MAX_WAITING;
  const pending = new Set<Promise<unknown>>();
  const waiting = new Set<Job>();
  let held = 0;

  const size = (job: Job) => job.entries?.length || 1;

  async function insert(entries: AuditEntry[], tries: number): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await db.insert(schema.audit_event).values(entries).onConflictDoNothing();
        return;
      } catch (err) {
        if (attempt >= tries) throw err;
        await Bun.sleep(backoffMs * 2 ** (attempt - 1));
      }
    }
  }

  const said = (err: unknown, job: Job) => ({
    requestId: job.context.requestId,
    err: { message: (err as Error).message },
    entries: job.entries ?? [job.context],
  });

  const lost = (err: unknown, job: Job) =>
    logger.error({ signal: "audit.write_failed", ...said(err, job) }, "audit entry not written");

  async function once(job: Job, tries: number): Promise<void> {
    job.entries ??= (await job.build()).map(kept);
    if (job.entries.length) await insert(job.entries, tries);
  }

  function later(job: Job, err: unknown) {
    const delay = retryMs[job.retry];
    if (delay === undefined || held + size(job) > maxWaiting) return lost(err, job);
    if (job.retry === 0)
      logger.warn(
        { signal: "audit.write_retrying", ...said(err, job) },
        "audit entry waits to be written",
      );
    held += size(job);
    waiting.add(job);
    job.timer = setTimeout(() => void track(again(job)), delay);
    job.timer.unref?.();
  }

  function take(job: Job) {
    clearTimeout(job.timer);
    waiting.delete(job);
    held -= size(job);
  }

  async function again(job: Job): Promise<void> {
    take(job);
    try {
      await once(job, 1);
    } catch (err) {
      job.retry++;
      later(job, err);
    }
  }

  function track<T>(task: Promise<T>): Promise<T> {
    const tracked = task.finally(() => pending.delete(tracked));
    pending.add(tracked);
    return tracked;
  }

  /** Builds and writes one request's entries; never rejects. */
  function start(build: Build, context: Context, tries: number): Promise<void> {
    const job: Job = { build, context, entries: null, retry: 0 };
    return track(once(job, tries).catch((err) => later(job, err)));
  }

  return {
    /**
     * Takes the work of building and writing one request's entries and returns at once.
     * `context` identifies the request in the log.
     */
    record(build: Build, context: Context): void {
      void start(build, context, attempts);
    },

    /**
     * Resolves once the first try is over. One insert, because the caller's response is
     * waiting; the later tries do not hold it.
     */
    async write(build: Build, context: Context): Promise<void> {
      let timer: Timer | undefined;
      await Promise.race([
        start(build, context, 1),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, waitMs);
        }),
      ]);
      clearTimeout(timer);
    },

    /**
     * Waits for every write in flight and tries what still waits once more; for shutdown
     * and tests. What that last try cannot write is reported as not written.
     */
    async flush(): Promise<void> {
      while (pending.size) await Promise.allSettled([...pending]);
      let down: unknown;
      for (const job of [...waiting]) {
        take(job);
        // One refusal is enough to know: the rest are not tried against a database that is gone.
        if (!down)
          await once(job, 1).catch((err) => {
            down = err;
          });
        if (down) lost(down, job);
      }
    },
  };
}

export type AuditWriter = ReturnType<typeof auditWriter>;
