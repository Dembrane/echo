import { recordSystem } from "@dembrane/audit";
import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import type { Marked } from "./intent";

interface Batch {
  readonly batchId: string;
  readonly orgId: string | null;
  readonly workspaces: Set<string | null>;
  count: number;
}

/**
 * What one job run destroyed, for the audit trail: one entry for each batch in each
 * organisation, by id and count only. The destruction records hold the items.
 */
export function batchTrail(d: { db: Db; logger: Logger }) {
  const batches = new Map<string, Batch>();
  return {
    add(records: readonly Marked[]) {
      for (const r of records) {
        const key = `${r.batchId}:${r.orgId}`;
        const batch = batches.get(key) ?? {
          batchId: r.batchId,
          orgId: r.orgId,
          workspaces: new Set<string | null>(),
          count: 0,
        };
        batch.workspaces.add(r.workspaceId);
        batch.count++;
        batches.set(key, batch);
      }
    },
    async write() {
      for (const b of batches.values())
        await recordSystem(d, {
          action: "deletion.destroy",
          orgId: b.orgId,
          workspaceId: b.workspaces.size === 1 ? ([...b.workspaces][0] ?? null) : null,
          object: { type: "deletion_batch", id: b.batchId },
          count: b.count,
        });
      batches.clear();
    },
  };
}
