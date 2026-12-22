import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { defineJob, type Queue } from "@dembrane/queue";
import { z } from "zod";
import { auditStore } from "./store";
import { recordSystem } from "./system";

export const auditPurge = defineJob("audit.purge", z.object({}), {
  policy: "singleton",
  expireInSeconds: 30 * 60,
});

export const AUDIT_PURGE_CRON = "35 2 * * *";
const BATCH = 5_000;

/**
 * Removes entries past retention, one organisation at a time and in small batches, so no
 * delete holds the table for long. Each organisation's trail says how many it lost. One
 * that fails is logged under `audit.purge_failed` and leaves the rest to go on; the run
 * then fails, so the queue shows it.
 */
export async function runAuditPurge(d: { db: Db; logger: Logger }, batch = BATCH): Promise<number> {
  const store = auditStore(d.db);
  let removed = 0;
  let failed = 0;
  const purge = async (orgId: string | null) => {
    let here = 0;
    try {
      for (;;) {
        const n = await store.purge(orgId, batch);
        here += n;
        if (n < batch) break;
      }
    } finally {
      // Recorded even when a later batch fails: these rows are gone.
      removed += here;
      if (here && orgId)
        await recordSystem(d, {
          action: "audit.purge",
          orgId,
          object: { type: "org", id: orgId },
          count: here,
        });
    }
  };
  for (const orgId of await store.organisationsInTrail())
    await purge(orgId).catch((err: Error) => {
      failed++;
      d.logger.error(
        { signal: "audit.purge_failed", orgId, err: { message: err.message } },
        "audit entries past retention not removed",
      );
    });
  d.logger.info({ signal: "audit.purged", removed }, "audit entries past retention removed");
  if (failed) throw new Error(`audit purge failed for ${failed} organisation(s)`);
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
