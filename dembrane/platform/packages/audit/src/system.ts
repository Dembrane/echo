import { newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { auditWriter } from "./writer";

/** Something dembrane did on its own, in a job, with no request and no person behind it. */
export interface SystemEvent {
  /** `object.verb`, as in the request rules: "audit.purge". */
  readonly action: string;
  /** The organisation whose trail records it; null when it concerns none. */
  readonly orgId: string | null;
  readonly workspaceId?: string | null;
  readonly projectId?: string | null;
  /** What was acted on, by type and id. Ids only: never a name or any content. */
  readonly object?: { readonly type: string; readonly id: string };
  /** How many items one entry stands for. */
  readonly count?: number;
  /** Defaults to "ok". */
  readonly result?: "ok" | "failed";
}

/**
 * Writes one entry with actor kind `system`. Call it after the work is done, once for each
 * organisation concerned. It never throws, so a job is not repeated because its entry
 * could not be written: the write is retried, then logged under `audit.write_failed`.
 */
export async function recordSystem(
  d: { db: Db; logger: Logger },
  event: SystemEvent,
): Promise<void> {
  const writer = auditWriter(d.db, d.logger);
  const result = event.result ?? "ok";
  writer.record(
    async () => [
      {
        id: newId(),
        eventId: newId(),
        occurredAt: new Date(),
        orgId: event.orgId,
        workspaceId: event.workspaceId ?? null,
        projectId: event.projectId ?? null,
        actorKind: "system",
        action: event.action,
        objectType: event.object?.type ?? null,
        objectId: event.object?.id ?? null,
        itemCount: event.count ?? null,
        status: result === "ok" ? 200 : 500,
        result,
        host: "worker",
        application: "worker",
      },
    ],
    { action: event.action, orgId: event.orgId },
  );
  await writer.flush();
}
