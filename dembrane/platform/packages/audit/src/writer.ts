import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";

export type AuditEntry = Omit<typeof schema.audit_event.$inferInsert, "recordedAt">;

const ATTEMPTS = 4;
const BACKOFF_MS = 500;

/**
 * Writes entries after the response is on its way, so a slow or failing database never
 * slows or fails the request. An entry is never dropped quietly: a write is retried, and
 * one that still fails is logged whole under `audit.write_failed`, which alerting counts
 * and from which the entry can be written back.
 */
export function auditWriter(
  db: Db,
  logger: Logger,
  opts: { attempts?: number; backoffMs?: number } = {},
) {
  const attempts = opts.attempts ?? ATTEMPTS;
  const backoffMs = opts.backoffMs ?? BACKOFF_MS;
  const pending = new Set<Promise<void>>();

  async function insert(entries: AuditEntry[]): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await db.insert(schema.audit_event).values(entries).onConflictDoNothing();
        return;
      } catch (err) {
        if (attempt >= attempts) throw err;
        await Bun.sleep(backoffMs * 2 ** (attempt - 1));
      }
    }
  }

  const lost = (err: unknown, entries: readonly unknown[]) =>
    logger.error(
      {
        signal: "audit.write_failed",
        err: { message: (err as Error).message },
        entries,
      },
      "audit entry not written",
    );

  return {
    /**
     * Takes the work of building and writing one request's entries. `context` identifies
     * the request in the log when building them fails.
     */
    record(build: () => Promise<AuditEntry[]>, context: Record<string, unknown>): void {
      const task = (async () => {
        let entries: AuditEntry[];
        try {
          entries = await build();
        } catch (err) {
          lost(err, [context]);
          return;
        }
        if (!entries.length) return;
        await insert(entries).catch((err) => lost(err, entries));
      })().finally(() => pending.delete(task));
      pending.add(task);
    },

    /** Waits for every write in flight; for shutdown and tests. */
    async flush(): Promise<void> {
      while (pending.size) await Promise.allSettled([...pending]);
    },
  };
}

export type AuditWriter = ReturnType<typeof auditWriter>;
