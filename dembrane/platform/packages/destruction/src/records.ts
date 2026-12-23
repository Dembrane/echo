import { opensTo } from "./open";
import type { Derived, Effect } from "./rows/touched";
import type { Row, Sql } from "./sql";

/**
 * Whose records are read: one workspace's, or a whole organisation's. `only` names a person
 * who sees their workspace's records for what they can open.
 */
export type Scope =
  | { readonly workspaceId: string; readonly only: string | null }
  | { readonly orgId: string };

export interface RecordFilters {
  readonly from?: string | null;
  readonly to?: string | null;
  readonly type?: string | null;
  readonly batchId?: string | null;
}

export interface RecordRow {
  readonly id: string;
  readonly batch_id: string;
  readonly object_type: "conversation" | "project" | "workspace" | "audio";
  readonly object_id: string;
  readonly aggregation_level: string;
  readonly status: string;
  readonly trigger: string;
  readonly requested_at: string | null;
  readonly requested_by: string | null;
  readonly requested_by_name: string | null;
  readonly executor: string | null;
  readonly executed_by: string | null;
  readonly executed_by_name: string | null;
  readonly executed_at: string | null;
  readonly backup_expires_at: string | null;
  readonly workspace_id: string | null;
  readonly workspace_name: string | null;
  readonly metadata: Row | null;
  readonly with_reports: boolean;
  /** What was made from the item and was destroyed or changed. */
  readonly derived: Derived[] | null;
}

/**
 * A record of a project that still exists is for those who can open it. Where the project is
 * gone, or the record does not keep it, only the person who asked for the deletion.
 */
const seenBy = (sql: Sql, only: string) => {
  const project = sql`case r.object_type when 'project' then r.object_id else coalesce(
    (select c.project_id from conversation c where c.id = r.object_id),
    (r.metadata->>'project_id')::uuid,
    (select up.object_id from destruction_record up
      where up.id = r.parent_id and up.object_type = 'project')) end`;
  return sql`case when exists (select 1 from project p where p.id = ${project})
    then exists (select 1 from project p where p.id = ${project} and ${opensTo(sql, "p", only)})
    else r.requested_by = ${only} end`;
};

const inScope = (sql: Sql, scope: Scope) => {
  if ("orgId" in scope) return sql`r.org_id = ${scope.orgId}`;
  const workspace = sql`r.workspace_id = ${scope.workspaceId}`;
  return scope.only ? sql`${workspace} and ${seenBy(sql, scope.only)}` : workspace;
};

/** A batch is what one action did: its own records and everything destroyed as part of them. */
const batchTree = (sql: Sql, batchId: string) => sql`r.id in (
  with recursive tree as (
    select id from destruction_record where batch_id = ${batchId}
    union
    select c.id from destruction_record c join tree t on c.parent_id = t.id
  ) select id from tree)`;

const where = (sql: Sql, scope: Scope, f: RecordFilters) => sql`
  ${inScope(sql, scope)} and r.status in ('destroying', 'destroyed')
  and (${!f.from} or r.executed_at >= ${f.from ?? null}::timestamptz)
  and (${!f.to} or r.executed_at < ${f.to ?? null}::timestamptz)
  and (${!f.type} or r.object_type = ${f.type ?? null})
  and ${f.batchId ? batchTree(sql, f.batchId) : sql`true`}`;

/** Names are resolved at read time, so a record of an erased person shows only their id. */
export async function readRecords(
  sql: Sql,
  scope: Scope,
  f: RecordFilters,
  page: { limit: number; offset: number } | null,
): Promise<RecordRow[]> {
  return sql<RecordRow[]>`
    select r.id, r.batch_id, r.object_type, r.object_id, r.aggregation_level, r.status,
      r.trigger, r.requested_at, r.requested_by,
      coalesce(nullif(asked.display_name, ''), asked.email) as requested_by_name,
      r.executor, r.executed_by,
      coalesce(nullif(did.display_name, ''), did.email) as executed_by_name,
      r.executed_at, r.backup_expires_at, r.workspace_id, w.name as workspace_name, r.metadata,
      r.with_reports, r.derived
    from destruction_record r
    left join app_user asked on asked.id = r.requested_by
    left join app_user did on did.id = r.executed_by
    left join workspace w on w.id = r.workspace_id
    where ${where(sql, scope, f)}
    order by r.executed_at desc nulls first,
      array_position(array['workspace', 'project', 'conversation'], r.object_type), r.object_id
    ${page ? sql`limit ${page.limit} offset ${page.offset}` : sql``}`;
}

export async function countRecords(sql: Sql, scope: Scope, f: RecordFilters): Promise<number> {
  const [r] = await sql`select count(*)::int as n from destruction_record r
    where ${where(sql, scope, f)}`;
  return Number(r?.n ?? 0);
}

/** Items of a batch that are deleted but not destroyed yet. */
export async function pendingInBatch(sql: Sql, scope: Scope, batchId: string): Promise<number> {
  const [r] = await sql`select count(*)::int as n from destruction_record r
    where ${inScope(sql, scope)} and r.status <> 'destroyed' and ${batchTree(sql, batchId)}`;
  return Number(r?.n ?? 0);
}

const CSV_COLUMNS = [
  "record_id",
  "batch_id",
  "object_type",
  "aggregation_level",
  "object_id",
  "status",
  "trigger",
  "requested_at",
  "requested_by",
  "requested_by_name",
  "executed_by_type",
  "executed_by",
  "executed_by_name",
  "executed_at",
  "backup_expires_at",
  "workspace_id",
  "created_at",
  "duration_seconds",
  "language",
  "project_id",
  "title",
  "derived_destroyed",
  "derived_changed",
] as const;

/** A value a spreadsheet must not read as a formula starts with a quote mark. */
function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export const isoOf = (v: string | null) => (v ? new Date(v).toISOString() : null);

/** `report:12; chat:…`, the derived items of a record with one effect. */
const listed = (r: RecordRow, effect: Effect) =>
  (r.derived ?? [])
    .filter((d) => d.effect === effect)
    .map((d) => `${d.type}:${d.id}`)
    .join("; ");

export function toCsv(rows: readonly RecordRow[]): string {
  const lines = rows.map((r) => {
    const m = r.metadata ?? {};
    const values: Record<(typeof CSV_COLUMNS)[number], unknown> = {
      record_id: r.id,
      batch_id: r.batch_id,
      object_type: r.object_type,
      aggregation_level: r.aggregation_level,
      object_id: r.object_id,
      status: r.status,
      trigger: r.trigger,
      requested_at: isoOf(r.requested_at),
      requested_by: r.requested_by,
      requested_by_name: r.requested_by_name,
      executed_by_type: r.executor,
      executed_by: r.executed_by,
      executed_by_name: r.executed_by_name,
      executed_at: isoOf(r.executed_at),
      backup_expires_at: isoOf(r.backup_expires_at),
      workspace_id: r.workspace_id,
      created_at: m.created_at,
      duration_seconds: m.duration_seconds,
      language: m.language,
      project_id: m.project_id,
      title: m.title,
      derived_destroyed: listed(r, "destroyed"),
      derived_changed: listed(r, "changed"),
    };
    return CSV_COLUMNS.map((c) => cell(values[c])).join(",");
  });
  // The byte order mark makes Excel read the file as UTF-8.
  return `﻿${[CSV_COLUMNS.join(","), ...lines].join("\r\n")}\r\n`;
}
