import { newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import { forgetRuns } from "@dembrane/queue";
import {
  type Marked,
  markDestroyed,
  type Pending,
  recordConversationIntents,
  recordIntent,
} from "./intent";
import {
  type Bucket,
  eraser,
  type ObjectDeps,
  rehome,
  removeChunkCuts,
  removeConversationObjects,
  sweepConversationPrefixes,
} from "./objects";
import { type ReportDeps, reportDestruction } from "./report";
import { planConversationChats, removeConversationChats } from "./rows/chats";
import {
  projectDerived,
  removeProjectRows,
  removeWorkspaceRows,
  workspaceLogos,
} from "./rows/containers";
import { removeConversationRows, removeMentions } from "./rows/conversations";
import { applyDerived, planDerived, recordDerived } from "./rows/derived";
import type { Derived, Touched } from "./rows/touched";
import { batches, clientOf, inTransaction, type Sql } from "./sql";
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
  /** Told which records became destroyed, as they do. */
  readonly onDestroyed?: (records: readonly Marked[]) => void;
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

/** Conversations that succeed or fail together, under one record batch. */
export interface Slice {
  readonly ids: readonly string[];
  readonly batchId?: string;
}

export interface SliceFailure {
  readonly ids: readonly string[];
  readonly error: unknown;
}

export interface Destroyed {
  /** Conversations destroyed (or, in report mode, that would be). */
  readonly destroyed: number;
  /** Slices that failed; the next run tries them again. */
  readonly failed: readonly SliceFailure[];
}

/** Conversations per row transaction: small enough to commit often and resume cheaply. */
const BATCH = 100;

/**
 * Destroys conversations, projects and workspaces for good. Each run records its intent,
 * removes queued work and storage objects, then what was made from the content, then rows,
 * then marks the records destroyed, so a run that stops anywhere is finished by running it
 * again. Only an item whose record says it is being destroyed is ever touched.
 */
export function destructionEngine(d: EngineDeps) {
  const sql = clientOf(d.db);
  const objects: ObjectDeps = {
    sql,
    audio: d.audio,
    audioPaths: d.audioPaths,
    logger: d.logger,
  };
  const reporting: ReportDeps = { sql, objects, files: d.files, logger: d.logger };
  const iso = () => d.now().toISOString();

  /** Those whose record still says they are being destroyed: read again before each removal. */
  async function destroying(
    on: Sql,
    type: Target["type"],
    ids: readonly string[],
  ): Promise<string[]> {
    if (!ids.length) return [];
    const rows = await on<{ id: string }[]>`select object_id as id from destruction_record
      where object_type = ${type} and object_id = any(${ids as string[]}::uuid[])
        and status = 'destroying'`;
    const still = new Set(rows.map((r) => r.id));
    return ids.filter((id) => still.has(id));
  }

  async function destroyed(type: Target["type"], ids: readonly string[]) {
    const marked = await markDestroyed(sql, type, ids, d.now(), d.backupRetentionDays);
    d.onDestroyed?.(marked);
  }

  const step = (fn: (tx: Sql) => Promise<unknown>) => inTransaction(sql, fn);
  /** Reads the queue's whole tables, so it gets a destruction's time limit. */
  const forget = (ids: readonly string[]) => step((tx) => forgetRuns(tx, ids));

  /**
   * What was made from the conversations, one transaction per project, so one project's
   * failure holds back its own conversations alone. Returns the ids queued work may name.
   */
  async function derived(
    ids: readonly string[],
    doomed: readonly string[],
    doomedProjects: readonly string[],
    failed: SliceFailure[],
  ): Promise<{ done: string[]; more: string[] }> {
    const rows = await sql<{ id: string; project_id: string | null }[]>`
      select id, project_id from conversation where id = any(${ids as string[]}::uuid[])`;
    const gone = new Set(doomedProjects);
    const projects = new Map<string | null, string[]>();
    for (const r of rows) {
      // Everything made from it goes with a project that is destroyed too.
      const key = r.project_id && !gone.has(r.project_id) ? r.project_id : null;
      projects.set(key, [...(projects.get(key) ?? []), r.id]);
    }
    // A conversation whose row is gone was handled before the run that removed it stopped.
    const present = new Set(rows.map((r) => r.id));
    const done = ids.filter((id) => !present.has(id));
    const more: string[] = [];
    for (const [projectId, list] of projects)
      try {
        await inTransaction(sql, async (tx) => {
          // Analysis, reports and sessions are read and rewritten: two runs in one project
          // at once would write each other's removals back.
          await tx`select pg_advisory_xact_lock(
            hashtext(${`destruction.derived:${projectId ?? ""}`}))`;
          const live = await destroying(tx, "conversation", list);
          if (!live.length) return;
          if (projectId === null) {
            // A chat of another project may link a conversation that has since moved.
            const chats = await planConversationChats(tx, live, [], doomed);
            more.push(...(await removeConversationChats(tx, chats, live, [])));
            return;
          }
          const asked = await tx<{ id: string }[]>`
            select object_id as id from destruction_record where object_type = 'conversation'
              and object_id = any(${live}::uuid[]) and with_reports`;
          const plan = await planDerived(tx, {
            projectId,
            ids: live,
            doomed,
            withReports: new Set(asked.map((r) => r.id)),
            now: iso(),
          });
          more.push(...(await applyDerived(tx, plan)));
          await recordDerived(tx, "conversation", byConversation(plan.touched));
        });
        done.push(...list);
      } catch (error) {
        failed.push({ ids: list, error });
      }
    return { done, more };
  }

  /** Gives surviving conversations their own copy of shared audio before it is erased. */
  async function rehomed(
    ids: readonly string[],
    doomed: readonly string[],
    failed: SliceFailure[],
  ): Promise<void> {
    const rows = await sql<{ id: string; project_id: string | null }[]>`
      select id, project_id from conversation where id = any(${ids as string[]}::uuid[])`;
    for (const list of Object.values(Object.groupBy(rows, (r) => r.project_id ?? ""))) {
      const mine = (list ?? []).map((r) => r.id);
      try {
        await rehome(objects, mine, doomed);
      } catch (error) {
        failed.push({ ids: mine, error });
      }
    }
  }

  /**
   * The conversations of one run. Anything that reads whole tables or buckets happens once
   * for all of them; storage and rows go slice by slice.
   */
  async function conversations(
    slices: readonly Slice[],
    scope: { doomed: readonly string[]; doomedProjects: readonly string[] },
  ): Promise<Destroyed> {
    const failed: SliceFailure[] = [];
    const all = await destroying(
      sql,
      "conversation",
      slices.flatMap((s) => s.ids),
    );
    if (!all.length) return { destroyed: 0, failed };
    const doomed = await destroying(sql, "conversation", scope.doomed);
    const chunks = await sql<{ id: string; owner: string }[]>`
      select id, conversation_id as owner from conversation_chunk
      where conversation_id = any(${all}::uuid[])`;
    /** The chunks of these conversations only: nothing of one that was skipped is touched. */
    const chunksOf = (ids: readonly string[]) => {
      const owners = new Set(ids);
      return chunks.filter((c) => owners.has(c.owner)).map((c) => c.id);
    };
    // Queued work stops first, so nothing writes while its subject goes.
    await forget([...all, ...chunksOf(all)]);
    await removeChunkCuts(objects, chunksOf(all));

    const times = new Map<Slice, number>();
    const timed = async (slice: Slice, work: () => Promise<void>) => {
      const from = performance.now();
      await work();
      times.set(slice, (times.get(slice) ?? 0) + performance.now() - from);
    };
    const failedIds = () => new Set(failed.flatMap((f) => f.ids));

    await rehomed(all, doomed, failed);
    const stored: string[] = [];
    for (const slice of slices) {
      try {
        await timed(slice, async () => {
          const skip = failedIds();
          const live = (await destroying(sql, "conversation", slice.ids)).filter(
            (id) => !skip.has(id),
          );
          await removeConversationObjects(objects, live, doomed);
          stored.push(...live);
        });
      } catch (error) {
        failed.push({ ids: slice.ids, error });
      }
    }

    const from = performance.now();
    const made = await derived(stored, doomed, scope.doomedProjects, failed);
    const ready = await destroying(sql, "conversation", made.done);
    if (ready.length) await removeMentions(step, ready, chunksOf(ready));
    d.logger.info(
      {
        signal: "destruction.scans",
        conversations: ready.length,
        ms: Math.round(performance.now() - from),
      },
      "handled what names them",
    );

    const removed: { slice: Slice; ids: string[] }[] = [];
    const late: string[] = [];
    const done = new Set(ready);
    for (const slice of slices) {
      const mine = slice.ids.filter((id) => done.has(id) && !failedIds().has(id));
      if (!mine.length) continue;
      try {
        await timed(slice, async () => {
          const ids = await inTransaction(sql, async (tx) => {
            const live = await destroying(tx, "conversation", mine);
            if (live.length) late.push(...(await removeConversationRows(tx, live)));
            return live;
          });
          removed.push({ slice, ids });
        });
      } catch (error) {
        failed.push({ ids: slice.ids, error });
      }
    }
    // Chunks an upload added while this ran.
    const known = new Set(chunks.map((c) => c.id));
    const added = late.filter((id) => !known.has(id));
    await removeChunkCuts(objects, added);
    const gone = removed.flatMap((r) => r.ids);
    await forget([...gone, ...chunksOf(gone), ...added, ...made.more]);

    let count = 0;
    for (const { slice, ids } of removed) {
      try {
        await timed(slice, async () => {
          await sweepConversationPrefixes(objects, ids, doomed);
          await destroyed("conversation", ids);
        });
        count += ids.length;
        d.logger.info(
          {
            signal: "destruction.batch",
            conversations: ids.length,
            ms: Math.round(times.get(slice) ?? 0),
          },
          "destroyed a batch",
        );
      } catch (error) {
        failed.push({ ids: slice.ids, error });
      }
    }
    return { destroyed: count, failed };
  }

  async function projects(ids: readonly string[]) {
    for (const id of ids) {
      if (!(await destroying(sql, "project", [id])).length) continue;
      await forgetRuns(sql, [id]);
      const more = await inTransaction(sql, async (tx) => {
        if (!(await destroying(tx, "project", [id])).length) return [];
        const made: Derived[] = await projectDerived(tx, [id]);
        await recordDerived(tx, "project", new Map([[id, made]]));
        return removeProjectRows(tx, [id]);
      });
      await forgetRuns(sql, [id, ...more]);
      await destroyed("project", [id]);
    }
  }

  async function workspaces(ids: readonly string[]) {
    for (const id of ids) {
      if (!(await destroying(sql, "workspace", [id])).length) continue;
      await forgetRuns(sql, [id]);
      const logos = await workspaceLogos(sql, [id]);
      const erase = eraser(d.files);
      for (const logo of logos) {
        if (logo.key) await erase.key(logo.key);
        // Resized copies are stored under the file's id.
        await erase.prefix(logo.id);
      }
      await inTransaction(sql, async (tx) => {
        if (!(await destroying(tx, "workspace", [id])).length) return;
        await removeWorkspaceRows(
          tx,
          [id],
          logos.map((l) => l.id),
        );
      });
      await destroyed("workspace", [id]);
    }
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
      const pending: Pending = intent.pending;
      count("workspaces", pending.workspaces);
      count("projects", pending.projects);
      count("conversations", pending.conversations);
      if (!pending.conversations.length) {
        await projects(pending.projects);
        await workspaces(pending.workspaces);
        return { status: "destroyed", counts: total };
      }
      const out = await conversations(
        batches(pending.conversations, BATCH).map((ids) => ({ ids })),
        { doomed: pending.conversations, doomedProjects: pending.projects },
      );
      if (out.failed.length) throw out.failed[0]?.error;
    }
  }

  return {
    mode: d.mode,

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

    /** Report mode: logs what destroying the targets would destroy and change. Reads only. */
    report(targets: readonly Target[]): Promise<Counts> {
      return reportDestruction(reporting, targets, iso());
    },

    /** Idempotent and resumable; in report mode it only says what it would do. */
    async destroy(target: Target, o: DestroyOptions = {}): Promise<Outcome> {
      if (d.mode !== "execute") return { status: "reported", counts: await this.report([target]) };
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

    /** Many separate conversations in one run, which shares its passes over whole tables. */
    async destroyConversations(
      slices: readonly Slice[],
      o: Omit<DestroyOptions, "batchId"> = {},
    ): Promise<Destroyed> {
      if (d.mode !== "execute") {
        const targets = slices.flatMap((s) =>
          s.ids.map((id) => ({ type: "conversation" as const, id })),
        );
        await this.report(targets);
        return { destroyed: targets.length, failed: [] };
      }
      const failed: SliceFailure[] = [];
      const ready: Slice[] = [];
      for (const slice of slices) {
        const batchId = slice.batchId ?? newId();
        try {
          const ids = await inTransaction(sql, (tx) =>
            recordConversationIntents(
              tx,
              slice.ids,
              { executor: o.executor ?? "schedule", userId: o.userId ?? null, batchId },
              { requireDeleted: o.requireDeleted ?? true, now: iso() },
            ),
          );
          if (ids.length) ready.push({ ids, batchId });
        } catch (error) {
          failed.push({ ids: slice.ids, error });
        }
      }
      const out = await conversations(ready, {
        doomed: ready.flatMap((s) => s.ids),
        doomedProjects: [],
      });
      return { destroyed: out.destroyed, failed: [...failed, ...out.failed] };
    },
  };
}

/** Per conversation, what its record lists. */
function byConversation(touched: readonly Touched[]): Map<string, Derived[]> {
  const map = new Map<string, Derived[]>();
  for (const { from, type, id, effect } of touched)
    for (const c of from) {
      const list = map.get(c) ?? [];
      list.push({ type, id, effect });
      map.set(c, list);
    }
  return map;
}

export type DestructionEngine = ReturnType<typeof destructionEngine>;
