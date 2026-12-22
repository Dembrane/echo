import { newId } from "@dembrane/core";
import { opensTo } from "./open";
import { batches, inTransaction, type Sql } from "./sql";
import { METERING_SOURCE } from "./types";

/** Which conversations of a workspace a bulk delete takes: all the given filters at once. */
export interface BulkFilters {
  readonly projectIds: readonly string[];
  readonly tagIds: readonly string[];
  /** Conversations whose last recording (or creation, with none) is before this instant. */
  readonly endedBefore: string | null;
}

const matching = (sql: Sql, workspaceId: string, f: BulkFilters, only: string | null) => sql`
  p.workspace_id = ${workspaceId} and p.deleted_at is null and not p.is_sample
  and ${opensTo(sql, "p", only)}
  and c.deleted_at is null and c.source is distinct from ${METERING_SOURCE}
  and (${f.projectIds.length === 0} or c.project_id = any(${f.projectIds as string[]}::uuid[]))
  and (${f.tagIds.length === 0} or exists (select 1 from conversation_project_tag t
    where t.conversation_id = c.id and t.project_tag_id = any(${f.tagIds as string[]}::uuid[])))
  and (${f.endedBefore === null} or coalesce(
    (select max(k.timestamp) from conversation_chunk k where k.conversation_id = c.id),
    c.created_at) < ${f.endedBefore}::timestamptz)`;

export async function selected(
  sql: Sql,
  workspaceId: string,
  f: BulkFilters,
  only: string | null,
): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    select c.id from conversation c join project p on p.id = c.project_id
    where ${matching(sql, workspaceId, f, only)} order by c.id`;
  return rows.map((r) => r.id);
}

/** How many a bulk delete may take per transaction; there is no limit on the whole. */
const BATCH = 2000;

/**
 * Soft-deletes exactly these conversations and books their destruction records under one
 * batch. A conversation that stopped matching since it was selected is left alone.
 */
export async function bulkSoftDelete(
  sql: Sql,
  workspaceId: string,
  f: BulkFilters,
  ids: readonly string[],
  by: string,
  now: string,
  withReports: boolean,
  only: string | null,
): Promise<{ batchId: string; deleted: number }> {
  const batchId = newId();
  let deleted = 0;
  for (const batch of batches(ids, BATCH))
    deleted += await inTransaction(sql, async (tx) => {
      const rows = await tx`
        with gone as (
          update conversation c set deleted_at = ${now}, updated_at = ${now}
          from project p
          where p.id = c.project_id and c.id = any(${batch}::uuid[])
            and ${matching(tx, workspaceId, f, only)}
          returning c.id
        )
        insert into destruction_record (id, batch_id, org_id, workspace_id, object_type,
          object_id, aggregation_level, status, trigger, requested_by, requested_at, with_reports)
        select gen_random_uuid(), ${batchId}, w.org_id, w.id, 'conversation', gone.id, 'record',
          'scheduled', 'bulk', ${by}, ${now}, ${withReports}
        from gone cross join workspace w where w.id = ${workspaceId}
        on conflict (object_type, object_id) do update set
          batch_id = excluded.batch_id, parent_id = null, org_id = excluded.org_id,
          workspace_id = excluded.workspace_id, trigger = excluded.trigger,
          requested_by = excluded.requested_by, requested_at = excluded.requested_at,
          with_reports = excluded.with_reports
        where destruction_record.status = 'scheduled'
        returning object_id`;
      return rows.length;
    });
  return { batchId, deleted };
}
