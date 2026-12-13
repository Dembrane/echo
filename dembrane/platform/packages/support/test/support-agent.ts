import type postgres from "postgres";

/** Tests create administrator roles separately to exercise suspension and removal. */
export async function grantSupport(
  sql: postgres.Sql,
  directusId: string,
  access: "write" | "read" = "write",
  expiresAt: string | null = null,
) {
  await sql`insert into app_user(id,directus_user_id)
    select gen_random_uuid(), ${directusId}::uuid where not exists
    (select 1 from app_user where directus_user_id=${directusId})`;
  await sql`insert into staff_policy_grant (id, app_user_id, policy, access, reason, created_at, expires_at)
    select gen_random_uuid(), id, 'staff:support', ${access}, 'support test', '2020-01-01', ${expiresAt}::timestamptz from app_user where directus_user_id=${directusId}`;
}
