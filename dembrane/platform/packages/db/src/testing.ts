import { readFileSync } from "node:fs";
import { assetPath } from "@dembrane/core";
import { sql } from "drizzle-orm";
import { createDb } from "./index";

export { createTestDatabase, migrationSchemaHash, type TestDatabaseOptions } from "./test-database";

export interface Statement {
  readonly q: string;
  readonly params: readonly unknown[];
}

// For tests: a Db that logs every statement it sends; relies on postgres-js calling options.debug per statement.
export function countingDb(url: string, poolMax = 2) {
  const made = createDb({ url, poolMax });
  const log: Statement[] = [];
  const debug = (_: number, q: string, params: readonly unknown[]) => {
    // Leaves out the driver's own type lookup on a new connection.
    if (!q.includes("pg_catalog.pg_type")) log.push({ q, params });
  };
  Object.assign(made.client.options, { debug });
  return { ...made, log };
}

/**
 * For tests that add staff after migrating: writes every policy down for each Administrator
 * who has none, exactly as migration 0084 did for the staff who existed then. Being an
 * Administrator alone grants nothing.
 */
export async function carryOverStaffGrants(db: {
  execute: (q: ReturnType<typeof sql.raw>) => Promise<unknown>;
}): Promise<void> {
  const file = readFileSync(
    assetPath("db", "migrations", "0084_expand_staff_security.sql"),
    "utf8",
  );
  const start = file.indexOf('INSERT INTO "staff_policy_grant"');
  await db.execute(sql.raw(file.slice(start, file.indexOf("--> statement-breakpoint", start))));
}
