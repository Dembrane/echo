import type { Db } from "@dembrane/db";
import type postgres from "postgres";

export type Sql = postgres.Sql;
export type Row = Record<string, unknown>;

export const clientOf = (db: Db): Sql => db.$client as unknown as Sql;

/** A Drizzle transaction, for a change another area adds its own writes to. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The same transaction's connection, for this area's own SQL. */
export const sqlOf = (tx: Tx): Sql =>
  (tx as unknown as { session: { client: Sql } }).session.client;

/**
 * Room for the scans a destruction makes: the app's 30 second statement limit protects
 * requests, and would only stop a large destruction halfway.
 */
export async function allowLongStatements(tx: Sql): Promise<void> {
  await tx.unsafe("set local statement_timeout = '15min'");
}

/** One transaction of this area's own with that room. */
export function inTransaction<T>(sql: Sql, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await allowLongStatements(tx as unknown as Sql);
    return fn(tx as unknown as Sql);
  }) as Promise<T>;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * True when the text of `column` (a column name or SQL expression of ours, never a value)
 * names one of the ids. One pass over the text, however many ids are asked about.
 */
export const mentions = (sql: Sql, column: string, ids: readonly string[]) =>
  sql`exists (select 1 from regexp_matches((${sql.unsafe(column)})::text, ${UUID}, 'g') as found
    where found[1] = any(${ids as string[]}::text[]))`;

/** The same over several columns of one row. */
export const mentionsAny = (sql: Sql, columns: readonly string[], ids: readonly string[]) =>
  mentions(sql, joined(columns), ids);

const joined = (columns: readonly string[]) =>
  columns.map((c) => `coalesce((${c})::text, '')`).join(" || ' ' || ");

/** The ids among `ids` that these columns name, as an array. */
export const named = (sql: Sql, columns: readonly string[], ids: readonly string[]) =>
  sql`array(select distinct found[1] from regexp_matches(${sql.unsafe(joined(columns))}, ${UUID},
    'g') as found where found[1] = any(${ids as string[]}::text[]))`;

export const batches = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};
