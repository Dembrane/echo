import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { defineJob, type Queue } from "@dembrane/queue";
import { z } from "zod";
import { type DestructionEngine, destructionEngine, type EngineDeps } from "./engine";
import { runDue } from "./schedule";
import { batchTrail } from "./trail";

/** Daily: destroys everything deleted longer ago than its organisation's undo window. */
export const destroyDue = defineJob("destruction.due", z.object({}), {
  policy: "singleton",
  retryLimit: 0,
  expireInSeconds: 12 * 60 * 60,
});

/**
 * One item an admin asked to destroy now; its records already say it is being destroyed.
 * The payload names the record, never the item: the queue keeps its runs, and nothing but
 * the destruction record may keep a destroyed id.
 */
export const destroyNow = defineJob("destruction.now", z.object({ recordId: z.string() }), {
  retryLimit: 5,
  retryDelaySeconds: 60,
  expireInSeconds: 6 * 60 * 60,
});

export function destructionWorker(
  deps: Omit<EngineDeps, "now"> & {
    db: Db;
    logger: Logger;
    now?: () => Date;
    /** DESTRUCTION_SINCE: the daily run destroys nothing deleted before it. */
    since: Date | null;
  },
) {
  const now = deps.now ?? (() => new Date());
  /**
   * One job run with its own engine. What it destroyed goes on the audit trail afterwards,
   * also when it stops partway: that much is gone.
   */
  async function recorded(work: (engine: DestructionEngine) => Promise<void>) {
    const trail = batchTrail(deps);
    try {
      await work(destructionEngine({ ...deps, now, onDestroyed: trail.add }));
    } finally {
      await trail.write();
    }
  }
  return {
    jobs: [destroyDue, destroyNow],
    async register(queue: Queue) {
      await queue.work(destroyDue, { concurrency: 1 }, () =>
        recorded(async (engine) => {
          const out = await runDue({
            db: deps.db,
            engine,
            logger: deps.logger,
            now,
            since: deps.since,
          });
          if (out.due)
            deps.logger.info(
              { signal: "destruction.run", mode: deps.mode, ...out },
              "destruction run",
            );
        }),
      );
      await queue.work(destroyNow, { concurrency: 1 }, (p) =>
        recorded(async (engine) => {
          await engine.destroyRecorded(p.recordId);
        }),
      );
      await queue.schedule(destroyDue, "41 2 * * *", {}, "UTC");
    },
  };
}
