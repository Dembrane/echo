import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { shortAddress } from "./address";

export type AuditEntry = Omit<typeof schema.audit_event.$inferInsert, "recordedAt">;

const ATTEMPTS = 4;
const BACKOFF_MS = 500;

type Build = () => Promise<AuditEntry[]>;
type Context = Record<string, unknown>;

/** The longest a response waits for its entry; the write carries on after that. */
const WAIT_MS = 5_000;

/** What of an entry may be written at all, to the table and to the log. */
const kept = (entry: AuditEntry): AuditEntry =>
  entry.actorKind === "participant" ? { ...entry, ip: shortAddress(entry.ip) } : entry;

/**
 * Writes audit entries. A change waits for its entry, so a process that stops after
 * answering has not lost it; a read does not wait. A failing database never fails the
 * request. An entry is never dropped quietly: one that cannot be written is logged whole
 * under `audit.write_failed`, which alerting counts and from which it can be written back.
 */
export function auditWriter(
  db: Db,
  logger: Logger,
  opts: { attempts?: number; backoffMs?: number; waitMs?: number } = {},
) {
  const attempts = opts.attempts ?? ATTEMPTS;
  const backoffMs = opts.backoffMs ?? BACKOFF_MS;
  const waitMs = opts.waitMs ?? WAIT_MS;
  const pending = new Set<Promise<void>>();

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

  const lost = (err: unknown, context: Context, entries: readonly unknown[]) =>
    logger.error(
      {
        signal: "audit.write_failed",
        requestId: context.requestId,
        err: { message: (err as Error).message },
        entries,
      },
      "audit entry not written",
    );

  /** Builds and writes one request's entries; never rejects. */
  function start(build: Build, context: Context, tries: number): Promise<void> {
    const task = (async () => {
      let entries: AuditEntry[];
      try {
        entries = (await build()).map(kept);
      } catch (err) {
        lost(err, context, [context]);
        return;
      }
      if (!entries.length) return;
      await insert(entries, tries).catch((err) => lost(err, context, entries));
    })().finally(() => pending.delete(task));
    pending.add(task);
    return task;
  }

  return {
    /**
     * Takes the work of building and writing one request's entries and returns at once;
     * a failed write is retried. `context` identifies the request in the log.
     */
    record(build: Build, context: Context): void {
      void start(build, context, attempts);
    },

    /**
     * Resolves once the entries are written, or logged as not written. One insert and no
     * retry, because the caller's response is waiting.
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

    /** Waits for every write in flight; for shutdown and tests. */
    async flush(): Promise<void> {
      while (pending.size) await Promise.allSettled([...pending]);
    },
  };
}

export type AuditWriter = ReturnType<typeof auditWriter>;
