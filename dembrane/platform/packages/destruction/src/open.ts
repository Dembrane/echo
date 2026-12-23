import type { Sql } from "./sql";

/**
 * Whether the project row aliased `p` opens to someone who is neither admin nor owner of
 * its workspace, as resolveProject in @dembrane/access decides it: every project that is
 * not private, and the private ones shared with them. A null `only` opens them all.
 */
export const opensTo = (sql: Sql, p: string, only: string | null) =>
  only === null
    ? sql`true`
    : sql`(${sql(p)}.visibility is distinct from 'private' or exists (
        select 1 from project_membership pm
        where pm.project_id = ${sql(p)}.id and pm.user_id = ${only}))`;
