import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { defineJob, type Queue } from "@dembrane/queue";
import { z } from "zod";
import { auditStore } from "./store";

export const auditPurge = defineJob("audit.purge", z.object({}), {
  policy: "singleton",
  expireInSeconds: 30 * 60,
});

export const AUDIT_PURGE_CRON = "35 2 * * *";
const BATCH = 5_000;

/** Removes entries past retention in small batches, so no delete holds the table for long. */
export async function runAuditPurge(d: { db: Db; logger: Logger }, batch = BATCH): Promise<number> {
  const store = auditStore(d.db);
  let removed = 0;
  for (;;) {
    const n = await store.purge(batch);
    removed += n;
    if (n < batch) break;
  }
  d.logger.info({ signal: "audit.purged", removed }, "audit entries past retention removed");
  return removed;
}

export function auditRegistration(d: { db: Db; logger: Logger }) {
  return {
    jobs: [auditPurge],
    async register(queue: Queue) {
      await queue.work(auditPurge, { concurrency: 1 }, async () => {
        await runAuditPurge(d);
      });
      await queue.schedule(auditPurge, AUDIT_PURGE_CRON, {}, "UTC");
    },
  };
}
