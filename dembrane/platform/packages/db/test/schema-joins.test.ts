import { expect, test } from "bun:test";
import { getTableColumns, getTableName, is } from "drizzle-orm";
import { PgArray, PgTable } from "drizzle-orm/pg-core";
import { schema } from "../src";

/** Lists that predate the rule, each to become a join table when its code next changes. */
const KNOWN: Record<string, string> = {
  "agent_grant.org_ids": "the organisations an agent's grant reaches (agent access, from v3)",
};

/**
 * A link between two objects is a join table with its own columns (who granted it, when, at
 * which level), never a list of ids on one side. A list hides who added each link and when,
 * and nothing in Postgres checks that its ids exist. staff_policy_grant is the model: one row
 * per staff member and policy, with the grant's level, approver, reason and end date.
 *
 * This fails for any column that holds several references: an array of uuids, or a column
 * named like a list of ids. Lists of plain values (labels, scopes, email domains) are fine.
 */
test("no table keeps a list of references to other objects", () => {
  const offenders: string[] = [];
  for (const table of Object.values(schema)) {
    if (!is(table, PgTable)) continue;
    for (const column of Object.values(getTableColumns(table))) {
      const name = `${getTableName(table)}.${column.name}`;
      const uuidList = is(column, PgArray) && column.baseColumn.getSQLType() === "uuid";
      if ((uuidList || /_ids$/.test(column.name)) && !(name in KNOWN)) offenders.push(name);
    }
  }
  expect(offenders).toEqual([]);
});
