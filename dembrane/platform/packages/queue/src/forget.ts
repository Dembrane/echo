import type postgres from "postgres";

/** Everywhere DBOS keeps what a run was given and what its steps returned. */
const RUN_TABLES = [
  ["workflow_status", ["workflow_uuid", "inputs", "output", "error", "deduplication_id"]],
  ["workflow_input", ["inputs"]],
  ["workflow_output", ["output", "error"]],
  ["operation_outputs", ["output", "error"]],
] as const;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * Removes every run, queued, running or finished, that names one of these ids, with its
 * inputs and step results. For permanent deletion: a finished transcription's step results
 * hold the words, and a queued run would work on rows that no longer exist. Returns how
 * many runs went.
 */
export async function forgetRuns(
  sql: postgres.Sql | postgres.TransactionSql,
  ids: readonly string[],
): Promise<number> {
  if (!ids.length) return 0;
  const [ready] = await sql`select to_regclass('dbos.workflow_status') is not null as v`;
  if (!ready?.v) return 0;
  const runs = new Set<string>();
  for (const [table, columns] of RUN_TABLES) {
    const [present] = await sql`select to_regclass(${`dbos.${table}`}) is not null as v`;
    if (!present?.v) continue;
    // One pass per table: every uuid in the row's text, matched against the whole list.
    const text = columns.map((c) => `coalesce(t.${c}::text, '')`).join(" || ' ' || ");
    const found = await sql.unsafe(
      `select distinct t.workflow_uuid as id from dbos.${table} t
        where exists (select 1 from regexp_matches(${text}, '${UUID}', 'g') m
          where m[1] = any($1::text[]))`,
      [ids as string[]],
    );
    for (const row of found) runs.add(row.id as string);
  }
  if (!runs.size) return 0;
  const gone = [...runs];
  for (const [table] of [...RUN_TABLES].reverse()) {
    const [present] = await sql`select to_regclass(${`dbos.${table}`}) is not null as v`;
    if (present?.v)
      await sql.unsafe(`delete from dbos.${table} where workflow_uuid = any($1::text[])`, [gone]);
  }
  return gone.length;
}
