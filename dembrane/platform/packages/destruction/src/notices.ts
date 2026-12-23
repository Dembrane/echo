import type { Sql } from "./sql";

/**
 * What a project still shows that was built partly on data destroyed since: the reports, and
 * whether the analysis or map on screen is one of them. Built again, from what remains, the
 * analysis stops being marked.
 */
export async function readNotices(sql: Sql, projectId: string) {
  const reports = await sql<{ id: string }[]>`
    select n.item_id as id from destruction_notice n
    join project_report r on r.id::text = n.item_id and r.project_id = n.project_id
    where n.project_id = ${projectId} and n.kind = 'report' order by r.id`;
  const [analysis] = await sql<{ v: boolean }[]>`
    select exists (
      select 1 from destruction_notice n
      where n.project_id = ${projectId} and (
        (n.kind = 'analysis_run' and (
          exists (select 1 from analysis_scope s where s.project_id = n.project_id
            and s.current_run_id::text = n.item_id)
          or exists (select 1 from analysis_scope s
            join analysis_snapshot a on a.id = s.current_snapshot_id
            cross join lateral json_array_elements(case
              when json_typeof(a.manifest -> 'producers') = 'array' then a.manifest -> 'producers'
              else '[]'::json end) producer
            where s.project_id = n.project_id and producer ->> 'runId' = n.item_id)))
        or (n.kind = 'map' and n.item_id = (select m.id::text from map_result m
          where m.project_id = n.project_id and m.status = 'ready'
          order by m.created_at desc nulls last, m.id limit 1))
      )
    ) as v`;
  return { report_ids: reports.map((r) => Number(r.id)), analysis: Boolean(analysis?.v) };
}
