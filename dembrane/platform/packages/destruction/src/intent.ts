import type { Sql } from "./sql";
import type { Actor, Target } from "./types";

/**
 * What a destruction covers, read from its records: they are written before anything is
 * removed, so a run that stopped halfway finds everything again after the rows are gone.
 */
export interface Pending {
  readonly workspaces: string[];
  readonly projects: string[];
  readonly conversations: string[];
}

export type Intent =
  | { readonly status: "ready"; readonly pending: Pending }
  /** Restored in the meantime, or the workspace still holds live projects. */
  | { readonly status: "skipped"; readonly reason: "not_deleted" | "has_live_projects" }
  | { readonly status: "missing" }
  | { readonly status: "done" };

export interface IntentOptions {
  /**
   * False only for a caller that destroys content nobody soft-deleted first (an account
   * purge, a retention run). The default refuses, so a restore always wins a race.
   */
  readonly requireDeleted?: boolean;
  readonly now: string;
}

/**
 * Records the intent to destroy: the object and everything inside it get a record in state
 * `destroying`, with the metadata the workspace keeps taken from the rows while they exist.
 * From here a restore is refused. Safe to repeat; run it inside a transaction.
 */
export async function recordIntent(
  tx: Sql,
  target: Target,
  actor: Actor,
  o: IntentOptions,
): Promise<Intent> {
  const requireDeleted = o.requireDeleted ?? true;
  const { id, type } = target;
  const [existing] = await tx`select status from destruction_record
    where object_type = ${type} and object_id = ${id}`;
  if (existing?.status === "destroyed") return { status: "done" };
  const started = existing?.status === "destroying";
  // The row lock a restore also takes: one of the two wins, never both.
  const [row] = await tx`select deleted_at from ${tx(type)} where id = ${id} for update`;
  if (!row && !started) return { status: "missing" };
  if (row && !started && requireDeleted && !row.deleted_at)
    return { status: "skipped", reason: "not_deleted" };
  if (row && type === "workspace" && requireDeleted) {
    const [live] = await tx`select 1 from project
      where workspace_id = ${id} and deleted_at is null and not is_sample limit 1`;
    if (live) return { status: "skipped", reason: "has_live_projects" };
  }

  if (row) {
    if (type === "workspace") {
      await recordWorkspace(tx, id, actor, o.now);
      await recordProjects(tx, { workspaceId: id }, actor, o.now);
      await recordConversations(tx, { workspaceId: id }, actor, o.now);
    } else if (type === "project") {
      await recordProjects(tx, { projectId: id }, actor, o.now);
      await recordConversations(tx, { projectId: id }, actor, o.now);
    } else await recordConversations(tx, { ids: [id] }, actor, o.now);
  }
  return { status: "ready", pending: await pendingUnder(tx, target) };
}

/** Everything still to destroy under a record: itself and the records made as parts of it. */
export async function pendingUnder(sql: Sql, target: Target): Promise<Pending> {
  const rows = await sql<{ object_type: string; object_id: string }[]>`
    with recursive tree as (
      select id, object_type, object_id, status from destruction_record
        where object_type = ${target.type} and object_id = ${target.id}
      union
      select r.id, r.object_type, r.object_id, r.status from destruction_record r
        join tree t on r.parent_id = t.id
    )
    select object_type, object_id from tree where status = 'destroying'
    order by object_type, object_id`;
  const of = (t: string) => rows.filter((r) => r.object_type === t).map((r) => r.object_id);
  return {
    workspaces: of("workspace"),
    projects: of("project"),
    conversations: of("conversation"),
  };
}

type Scope =
  | { readonly workspaceId: string }
  | { readonly projectId: string }
  | { readonly ids: readonly string[] };

/** The upsert every kind shares: a scheduled record starts, a started one is left alone. */
const onConflict = (tx: Sql) => tx`
  on conflict (object_type, object_id) do update set
    status = 'destroying', parent_id = coalesce(excluded.parent_id, destruction_record.parent_id),
    org_id = excluded.org_id, workspace_id = excluded.workspace_id,
    executor = excluded.executor, executed_by = excluded.executed_by,
    started_at = excluded.started_at, metadata = excluded.metadata
  where destruction_record.status = 'scheduled'`;

async function recordWorkspace(tx: Sql, id: string, actor: Actor, now: string) {
  await tx`
    insert into destruction_record (id, batch_id, parent_id, org_id, workspace_id, object_type,
      object_id, aggregation_level, status, trigger, requested_by, requested_at, executor,
      executed_by, started_at, metadata)
    select gen_random_uuid(), ${actor.batchId}, null, w.org_id, w.id, 'workspace', w.id, 'series',
      'destroying', ${actor.executor === "schedule" ? "schedule" : "delete"}, ${actor.userId},
      coalesce(w.deleted_at, ${now}::timestamptz), ${actor.executor}, ${actor.userId}, ${now},
      case coalesce(s.metadata_mode, 'delete')
        when 'anonymise' then json_build_object('created_at', w.created_at)
        when 'keep' then json_build_object('created_at', w.created_at, 'title', w.name)
      end
    from workspace w
    left join workspace_destruction_setting s on s.workspace_id = w.id
    where w.id = ${id}
    ${onConflict(tx)}`;
}

async function recordProjects(tx: Sql, scope: Scope, actor: Actor, now: string) {
  const where =
    "workspaceId" in scope
      ? tx`p.workspace_id = ${scope.workspaceId}`
      : "projectId" in scope
        ? tx`p.id = ${scope.projectId}`
        : tx`false`;
  await tx`
    insert into destruction_record (id, batch_id, parent_id, org_id, workspace_id, object_type,
      object_id, aggregation_level, status, trigger, requested_by, requested_at, executor,
      executed_by, started_at, metadata)
    select gen_random_uuid(), coalesce(up.batch_id, ${actor.batchId}), up.id, w.org_id,
      p.workspace_id, 'project', p.id, 'file', 'destroying',
      coalesce(up.trigger, ${actor.executor === "schedule" ? "schedule" : "delete"}),
      coalesce(up.requested_by, ${actor.userId}::uuid),
      coalesce(p.deleted_at, up.requested_at, ${now}::timestamptz), ${actor.executor},
      ${actor.userId}, ${now},
      case coalesce(s.metadata_mode, 'delete')
        when 'anonymise' then json_build_object('created_at', p.created_at,
          'language', p.language, 'project_id', p.id)
        when 'keep' then json_build_object('created_at', p.created_at,
          'language', p.language, 'project_id', p.id, 'title', p.name)
      end
    from project p
    left join workspace w on w.id = p.workspace_id
    left join workspace_destruction_setting s on s.workspace_id = p.workspace_id
    left join destruction_record up on up.object_type = 'workspace'
      and up.object_id = p.workspace_id and up.status = 'destroying'
    where ${where}
    ${onConflict(tx)}`;
}

async function recordConversations(tx: Sql, scope: Scope, actor: Actor, now: string) {
  const where =
    "workspaceId" in scope
      ? tx`p.workspace_id = ${scope.workspaceId}`
      : "projectId" in scope
        ? tx`c.project_id = ${scope.projectId}`
        : tx`c.id = any(${scope.ids as string[]}::uuid[])`;
  await tx`
    insert into destruction_record (id, batch_id, parent_id, org_id, workspace_id, object_type,
      object_id, aggregation_level, status, trigger, requested_by, requested_at, executor,
      executed_by, started_at, metadata)
    select gen_random_uuid(), coalesce(up.batch_id, ${actor.batchId}), up.id, w.org_id,
      p.workspace_id, 'conversation', c.id, 'record', 'destroying',
      coalesce(up.trigger, ${actor.executor === "schedule" ? "schedule" : "delete"}),
      coalesce(up.requested_by, ${actor.userId}::uuid),
      coalesce(c.deleted_at, up.requested_at, ${now}::timestamptz), ${actor.executor},
      ${actor.userId}, ${now},
      case coalesce(s.metadata_mode, 'delete')
        when 'anonymise' then json_build_object('created_at', c.created_at,
          'duration_seconds', c.duration, 'language', coalesce(spoken.language, p.language),
          'project_id', c.project_id)
        when 'keep' then json_build_object('created_at', c.created_at,
          'duration_seconds', c.duration, 'language', coalesce(spoken.language, p.language),
          'project_id', c.project_id,
          'title', coalesce(nullif(c.title, ''), c.participant_name))
      end
    from conversation c
    join project p on p.id = c.project_id
    left join workspace w on w.id = p.workspace_id
    left join workspace_destruction_setting s on s.workspace_id = p.workspace_id
    left join destruction_record up on up.object_type = 'project' and up.object_id = c.project_id
      and up.status = 'destroying'
    left join lateral (
      select k.detected_language as language from conversation_chunk k
      where k.conversation_id = c.id and k.detected_language is not null
      group by 1 order by count(*) desc, 1 limit 1
    ) spoken on s.metadata_mode in ('anonymise', 'keep')
    where ${where}
    ${onConflict(tx)}`;
}

/**
 * The intent for many conversations at once: those still deleted, and those already being
 * destroyed, which a stopped run left. Returns their ids. Run inside a transaction.
 */
export async function recordConversationIntents(
  tx: Sql,
  ids: readonly string[],
  actor: Actor,
  o: IntentOptions,
): Promise<string[]> {
  const requireDeleted = o.requireDeleted ?? true;
  const list = ids as string[];
  // The row locks a restore also takes: one of the two wins, never both.
  const rows = await tx<{ id: string; deleted_at: string | null }[]>`
    select id, deleted_at from conversation where id = any(${list}::uuid[])
    order by id for update`;
  const eligible = rows.filter((r) => !requireDeleted || r.deleted_at).map((r) => r.id);
  if (eligible.length) await recordConversations(tx, { ids: eligible }, actor, o.now);
  const started = await tx<{ id: string }[]>`
    select object_id as id from destruction_record
    where object_type = 'conversation' and object_id = any(${list}::uuid[])
      and status = 'destroying' order by object_id`;
  return started.map((r) => r.id);
}

/** A record that has just become destroyed: where it belongs and under which batch. */
export interface Marked {
  readonly batchId: string;
  readonly orgId: string | null;
  readonly workspaceId: string | null;
}

/**
 * Marks records destroyed and dates the last backup copy's expiry. Returns those this call
 * marked, so each is counted once however often a destruction is run.
 */
export async function markDestroyed(
  sql: Sql,
  type: Target["type"],
  ids: readonly string[],
  now: Date,
  backupRetentionDays: number,
): Promise<Marked[]> {
  if (!ids.length) return [];
  const expires = new Date(now.getTime() + backupRetentionDays * 86_400_000).toISOString();
  return sql<Marked[]>`update destruction_record set status = 'destroyed',
    executed_at = ${now.toISOString()}, backup_expires_at = ${expires}
    where object_type = ${type} and object_id = any(${ids as string[]}::uuid[])
      and status = 'destroying'
    returning batch_id as "batchId", org_id as "orgId", workspace_id as "workspaceId"`;
}
