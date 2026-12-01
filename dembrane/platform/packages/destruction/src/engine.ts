import { newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { forgetRuns } from "@dembrane/queue";
import { markDestroyed, type Pending, recordConversationIntents, recordIntent } from "./intent";
import {
  type Bucket,
  eraser,
  type ObjectDeps,
  removeConversationObjects,
  sweepConversationPrefixes,
} from "./objects";
import { removeProjectRows, removeWorkspaceRows, workspaceLogos } from "./rows/containers";
import { removeConversationRows } from "./rows/conversations";
import { batches, clientOf, inTransaction } from "./sql";
import type { Actor, DestructionMode, Target } from "./types";

export interface EngineDeps {
  readonly db: Db;
  /** Participant audio. */
  readonly audio: Bucket;
  /** Uploaded files: where workspace logos are. */
  readonly files: Bucket;
  readonly audioPaths: ObjectDeps["audioPaths"];
  readonly logger: Logger;
  readonly mode: DestructionMode;
  /** Days the database provider keeps backups; dates the last copy's expiry on each record. */
  readonly backupRetentionDays: number;
  readonly now: () => Date;
}

export interface DestroyOptions {
  readonly executor?: Actor["executor"];
  readonly userId?: string | null;
  readonly batchId?: string;
  /** False for callers that destroy content nobody soft-deleted first. Default true. */
  readonly requireDeleted?: boolean;
}

export interface Counts {
  readonly workspaces: number;
  readonly projects: number;
  readonly conversations: number;
}

export type Outcome =
  | { readonly status: "destroyed"; readonly counts: Counts }
  /** Report mode: what would have been destroyed. Nothing changed. */
  | { readonly status: "reported"; readonly counts: Counts }
  | { readonly status: "skipped"; readonly reason: "not_deleted" | "has_live_projects" }
  | { readonly status: "missing" | "done" };

/** Conversations destroyed per transaction: small enough to commit often and resume cheaply. */
const BATCH = 100;

/**
 * Destroys conversations, projects and workspaces for good. Each run records its intent,
 * removes queued work and storage objects, then rows, then marks the records destroyed, so
 * a run that stops anywhere is finished by running it again.
 */
export function destructionEngine(d: EngineDeps) {
  const sql = clientOf(d.db);
  const objects: ObjectDeps = {
    sql,
    audio: d.audio,
    audioPaths: d.audioPaths,
    logger: d.logger,
  };
  const iso = () => d.now().toISOString();

  async function conversations(ids: readonly string[], pending: Pending) {
    const doomed = pending.conversations;
    for (const batch of batches(ids, BATCH)) {
      const chunks = (
        await sql<{ id: string }[]>`select id from conversation_chunk
          where conversation_id = any(${batch}::uuid[])`
      ).map((r) => r.id);
      // Queued work stops first, so nothing writes while its subject goes.
      await forgetRuns(sql, [...batch, ...chunks]);
      await removeConversationObjects(objects, batch, doomed);
      const more = await inTransaction(sql, (tx) =>
        removeConversationRows(tx, batch, {
          doomed,
          doomedProjects: pending.projects,
          now: iso(),
        }),
      );
      await forgetRuns(sql, [...batch, ...more]);
      await sweepConversationPrefixes(d, batch);
      await markDestroyed(sql, "conversation", batch, d.now(), d.backupRetentionDays);
    }
  }

  async function projects(ids: readonly string[]) {
    for (const id of ids) {
      await forgetRuns(sql, [id]);
      const more = await inTransaction(sql, (tx) => removeProjectRows(tx, [id]));
      await forgetRuns(sql, [id, ...more]);
      await markDestroyed(sql, "project", [id], d.now(), d.backupRetentionDays);
    }
  }

  async function workspaces(ids: readonly string[]) {
    for (const id of ids) {
      await forgetRuns(sql, [id]);
      const logos = await workspaceLogos(sql, [id]);
      const erase = eraser(d.files);
      for (const logo of logos) {
        if (logo.key) await erase.key(logo.key);
        // Resized copies are stored under the file's id.
        await erase.prefix(logo.id);
      }
      await inTransaction(sql, (tx) =>
        removeWorkspaceRows(
          tx,
          [id],
          logos.map((l) => l.id),
        ),
      );
      await markDestroyed(sql, "workspace", [id], d.now(), d.backupRetentionDays);
    }
  }

  /** What a destruction of this target would cover now, for report mode. */
  async function preview(target: Target): Promise<Counts> {
    const { id, type } = target;
    const [row] =
      type === "workspace"
        ? await sql<Counts[]>`select 1 as workspaces,
            (select count(*)::int from project where workspace_id = ${id}) as projects,
            (select count(*)::int from conversation c join project p on p.id = c.project_id
              where p.workspace_id = ${id}) as conversations`
        : type === "project"
          ? await sql<Counts[]>`select 0 as workspaces, 1 as projects,
              (select count(*)::int from conversation where project_id = ${id}) as conversations`
          : await sql<Counts[]>`select 0 as workspaces, 0 as projects, 1 as conversations`;
    return row as Counts;
  }

  /**
   * One pass over what the intent covers. Rows created under a deleted parent after the
   * intent are picked up by the caller's next pass, before the parent's rows go.
   */
  async function run(target: Target, actor: Actor, requireDeleted: boolean): Promise<Outcome> {
    const total = { workspaces: 0, projects: 0, conversations: 0 };
    const seen = new Set<string>();
    const count = (kind: keyof Counts, ids: readonly string[]) => {
      for (const id of ids)
        if (!seen.has(id)) {
          seen.add(id);
          total[kind]++;
        }
    };
    for (;;) {
      const intent = await inTransaction(sql, (tx) =>
        recordIntent(tx, target, actor, { requireDeleted, now: iso() }),
      );
      if (intent.status === "done" && seen.size) return { status: "destroyed", counts: total };
      if (intent.status !== "ready") return intent;
      const { pending } = intent;
      count("workspaces", pending.workspaces);
      count("projects", pending.projects);
      count("conversations", pending.conversations);
      if (!pending.conversations.length) {
        await projects(pending.projects);
        await workspaces(pending.workspaces);
        return { status: "destroyed", counts: total };
      }
      await conversations(pending.conversations, pending);
    }
  }

  return {
    /**
     * Finishes the destruction one record describes (a destroy now). Who asked and the
     * batch are already on the record.
     */
    async destroyRecorded(recordId: string): Promise<Outcome> {
      const [r] = await sql<
        { object_type: Target["type"]; object_id: string; executed_by: string | null }[]
      >`select object_type, object_id, executed_by from destruction_record where id = ${recordId}`;
      if (!r) return { status: "missing" };
      return this.destroy(
        { type: r.object_type, id: r.object_id },
        { executor: r.executed_by ? "user" : "schedule", userId: r.executed_by },
      );
    },

    /** Idempotent and resumable; in report mode it only says what it would do. */
    async destroy(target: Target, o: DestroyOptions = {}): Promise<Outcome> {
      if (d.mode !== "execute") {
        const counts = await preview(target);
        d.logger.info(
          { signal: "destruction.report", type: target.type, id: target.id, ...counts },
          "would destroy",
        );
        return { status: "reported", counts };
      }
      const outcome = await run(
        target,
        {
          executor: o.executor ?? "schedule",
          userId: o.userId ?? null,
          batchId: o.batchId ?? newId(),
        },
        o.requireDeleted ?? true,
      );
      if (outcome.status === "destroyed")
        d.logger.info(
          { signal: "destruction.destroyed", type: target.type, id: target.id, ...outcome.counts },
          "destroyed",
        );
      return outcome;
    },

    /**
     * Many separate conversations, in batches that share their derived-content passes.
     * Returns how many were destroyed (or would be, in report mode).
     */
    async destroyConversations(ids: readonly string[], o: DestroyOptions = {}): Promise<number> {
      if (d.mode !== "execute") {
        for (const batch of batches(ids, 1000))
          d.logger.info(
            { signal: "destruction.report", type: "conversation", ids: batch },
            "would destroy",
          );
        return ids.length;
      }
      const actor: Actor = {
        executor: o.executor ?? "schedule",
        userId: o.userId ?? null,
        batchId: o.batchId ?? newId(),
      };
      let n = 0;
      for (const batch of batches(ids, BATCH)) {
        const ready = await inTransaction(sql, (tx) =>
          recordConversationIntents(tx, batch, actor, {
            requireDeleted: o.requireDeleted ?? true,
            now: iso(),
          }),
        );
        await conversations(ready, { conversations: ready, projects: [], workspaces: [] });
        n += ready.length;
      }
      return n;
    },
  };
}

export type DestructionEngine = ReturnType<typeof destructionEngine>;
