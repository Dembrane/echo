import { newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import type { Logger } from "@dembrane/observability";
import type { DestructionEngine } from "./engine";
import { clientOf, type Sql } from "./sql";
import { DEFAULT_GRACE_DAYS, METERING_SOURCE, type Target } from "./types";

/** Deleted at least the organisation's undo window ago. `t` is the deleted row. */
const due = (sql: Sql, now: string) => sql`
  t.deleted_at is not null and t.deleted_at <= ${now}::timestamptz
    - make_interval(days => coalesce(s.grace_days, ${DEFAULT_GRACE_DAYS}::int))`;

export interface DueItem extends Target {
  readonly workspaceId: string | null;
}

/**
 * Everything whose undo window has passed. Sample projects are left alone (invented content
 * that the sample job would seed again), as are the rows that only meter transcriptions.
 * A workspace that still holds a live project is never destroyed.
 */
export async function dueItems(sql: Sql, now: string): Promise<DueItem[]> {
  const workspaces = await sql<DueItem[]>`
    select 'workspace' as type, t.id, t.id as "workspaceId" from workspace t
    left join org_destruction_setting s on s.org_id = t.org_id
    where ${due(sql, now)} and not exists (select 1 from project p
      where p.workspace_id = t.id and p.deleted_at is null and not p.is_sample)
    order by t.deleted_at, t.id`;
  const projects = await sql<DueItem[]>`
    select 'project' as type, t.id, t.workspace_id as "workspaceId" from project t
    left join workspace w on w.id = t.workspace_id
    left join org_destruction_setting s on s.org_id = w.org_id
    where ${due(sql, now)} and not t.is_sample
    order by t.deleted_at, t.id`;
  const conversations = await sql<DueItem[]>`
    select 'conversation' as type, t.id, p.workspace_id as "workspaceId" from conversation t
    join project p on p.id = t.project_id
    left join workspace w on w.id = p.workspace_id
    left join org_destruction_setting s on s.org_id = w.org_id
    where ${due(sql, now)} and not p.is_sample
      and t.source is distinct from ${METERING_SOURCE}
    order by t.deleted_at, t.id`;
  return [...workspaces, ...projects, ...conversations];
}

/** Destructions that started and have not finished: a stopped run, or one asked for now. */
export async function unfinished(sql: Sql): Promise<DueItem[]> {
  return sql<DueItem[]>`
    select object_type as type, object_id as id, workspace_id as "workspaceId"
    from destruction_record r
    where status = 'destroying' and not exists (select 1 from destruction_record up
      where up.id = r.parent_id and up.status = 'destroying')
    order by array_position(array['workspace', 'project', 'conversation'], object_type), id`;
}

export interface RunResult {
  readonly due: number;
  /** Destroyed in execute mode; only reported in report mode. */
  readonly handled: number;
  readonly failed: number;
}

/**
 * The daily run: finishes what was left half done, then destroys everything past its undo
 * window. One failure is logged and the rest go on; the next run tries it again. In report
 * mode the engine only logs.
 */
export async function runDue(d: {
  db: Db;
  engine: DestructionEngine;
  logger: Logger;
  now: () => Date;
}): Promise<RunResult> {
  const sql = clientOf(d.db);
  const items = [...(await unfinished(sql)), ...(await dueItems(sql, d.now().toISOString()))];
  // Records this run creates are one batch per workspace; a recorded deletion keeps its own.
  const batchIds = new Map<string | null, string>();
  const batchOf = (workspaceId: string | null) => {
    const known = batchIds.get(workspaceId);
    if (known) return known;
    const made = newId();
    batchIds.set(workspaceId, made);
    return made;
  };
  let handled = 0;
  let failed = 0;
  const attempt = async (what: object, run: () => Promise<number>) => {
    try {
      handled += await run();
    } catch (err) {
      failed++;
      d.logger.error({ err, signal: "destruction.failed", ...what }, "destruction failed");
    }
  };
  for (const item of items.filter((i) => i.type !== "conversation"))
    await attempt({ type: item.type, id: item.id }, async () => {
      const out = await d.engine.destroy(item, { batchId: batchOf(item.workspaceId) });
      return out.status === "destroyed" || out.status === "reported" ? 1 : 0;
    });
  const conversations = new Map<string | null, string[]>();
  for (const item of items)
    if (item.type === "conversation") {
      const list = conversations.get(item.workspaceId) ?? [];
      list.push(item.id);
      conversations.set(item.workspaceId, list);
    }
  // A failure holds back this slice of this workspace only.
  for (const [workspaceId, ids] of conversations)
    for (let i = 0; i < ids.length; i += 100) {
      const slice = ids.slice(i, i + 100);
      await attempt({ type: "conversation", workspaceId }, () =>
        d.engine.destroyConversations(slice, { batchId: batchOf(workspaceId) }),
      );
    }
  return { due: items.length, handled, failed };
}
