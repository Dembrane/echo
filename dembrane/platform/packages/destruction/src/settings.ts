import type { Sql } from "./sql";
import { DEFAULT_GRACE_DAYS, type MetadataMode } from "./types";

export function destructionSettings(sql: Sql) {
  return {
    async graceDays(orgId: string | null): Promise<number> {
      if (!orgId) return DEFAULT_GRACE_DAYS;
      const [r] = await sql`select grace_days from org_destruction_setting
        where org_id = ${orgId}`;
      return (r?.grace_days as number | undefined) ?? DEFAULT_GRACE_DAYS;
    },
    /**
     * The window, held until the transaction ends, so a change is compared with what it
     * replaces. A row is made first: there is nothing to hold without one.
     */
    async lockGraceDays(orgId: string, by: string, now: string): Promise<number> {
      await sql`insert into org_destruction_setting (org_id, grace_days, updated_by, updated_at)
        values (${orgId}, ${DEFAULT_GRACE_DAYS}, ${by}, ${now}) on conflict (org_id) do nothing`;
      const [r] = await sql`select grace_days from org_destruction_setting
        where org_id = ${orgId} for update`;
      return r?.grace_days as number;
    },
    async setGraceDays(orgId: string, days: number, by: string, now: string) {
      await sql`insert into org_destruction_setting (org_id, grace_days, updated_by, updated_at)
        values (${orgId}, ${days}, ${by}, ${now})
        on conflict (org_id) do update set grace_days = excluded.grace_days,
          updated_by = excluded.updated_by, updated_at = excluded.updated_at`;
    },
    async metadataMode(workspaceId: string): Promise<MetadataMode> {
      const [r] = await sql`select metadata_mode from workspace_destruction_setting
        where workspace_id = ${workspaceId}`;
      return (r?.metadata_mode as MetadataMode | undefined) ?? "delete";
    },
    async setMetadataMode(workspaceId: string, mode: MetadataMode, by: string, now: string) {
      await sql`insert into workspace_destruction_setting
          (workspace_id, metadata_mode, updated_by, updated_at)
        values (${workspaceId}, ${mode}, ${by}, ${now})
        on conflict (workspace_id) do update set metadata_mode = excluded.metadata_mode,
          updated_by = excluded.updated_by, updated_at = excluded.updated_at`;
    },
  };
}
