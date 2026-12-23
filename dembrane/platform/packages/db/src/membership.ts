import { getTableColumns, sql } from "drizzle-orm";
import { workspace_membership as m } from "./schema";

/**
 * The role a workspace membership counts as for seats, member lists and every check on a
 * role's name: member or external for a holder of an organisation's own role, the stored
 * role for everyone else. The stored column of a holder is narrower than that on purpose
 * (a release without custom roles reads it), so queries select and filter on this.
 * A staff support visit never reads a custom role.
 */
export const standingRole = sql<string>`case when ${m.custom_role_id} is not null and ${m.source} <> 'staff_support' then coalesce(${m.custom_role_standing}, ${m.role}) else ${m.role} end`;

/** Every column of a workspace membership, with `role` as `standingRole`. */
export const membershipColumns = { ...getTableColumns(m), role: standingRole };
