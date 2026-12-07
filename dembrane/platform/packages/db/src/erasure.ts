/**
 * What erasing a person (staff) and destroying content (packages/destruction) both need to
 * know about the tables, and the one write a delete makes so that its destruction can later
 * say who asked.
 */
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { destruction_record } from "./schema/destruction";

// biome-ignore lint/suspicious/noExplicitAny: a Db or any of its transactions.
type Conn = PgDatabase<PgQueryResultHKT, any, any>;

/**
 * Records that name their owner in plain columns without a foreign key, so nothing removes
 * them with it. `derived` rows hold text made from someone's content and are deleted with
 * their project or workspace; the others are dembrane's own correspondence and only lose
 * the reference.
 */
export const LOOSE_RECORDS = [
  {
    table: "agent_memory",
    person: ["directus_user_id"],
    project: "project_id",
    workspace: "workspace_id",
    chat: null,
    derived: true,
  },
  {
    table: "agent_insight",
    person: [],
    project: "project_id",
    workspace: "workspace_id",
    chat: "chat_id",
    derived: true,
  },
  {
    table: "usage_insight",
    person: ["directus_user_id", "app_user_id"],
    project: "project_id",
    workspace: "workspace_id",
    chat: "chat_id",
    derived: true,
  },
  {
    table: "support_request",
    person: ["directus_user_id", "app_user_id"],
    project: "project_id",
    workspace: "workspace_id",
    chat: "chat_id",
    derived: false,
  },
  {
    table: "pricing_configuration",
    person: ["user_id"],
    project: "project_id",
    workspace: "workspace_id",
    chat: null,
    derived: false,
  },
] as const;

/** support_request lives until the next release's contract drops it; its rows count until then. */
export async function hasLegacySupportRequests(db: Pick<Conn, "execute">): Promise<boolean> {
  const rows = await db.execute(sql`select to_regclass('public.support_request') is not null as v`);
  return (rows as unknown as { v: boolean }[])[0]?.v === true;
}

export type DestroyableType = "conversation" | "project" | "workspace";

export const AGGREGATION_LEVEL = {
  conversation: "record",
  project: "file",
  workspace: "series",
} as const satisfies Record<DestroyableType, string>;

export interface DeletionNote {
  readonly objectType: DestroyableType;
  readonly objectId: string;
  /** app_user id of whoever deleted it; null when unknown. */
  readonly requestedBy: string | null;
  readonly at: string;
  /** A conversation only: the reports that used it are destroyed with it. */
  readonly withReports?: boolean;
}

/**
 * Called in the same request as a soft delete: books the destruction record that later says
 * who asked and when. Deleting again after a restore books it afresh; a record that is
 * already being destroyed, or was, is left as it is.
 */
export async function noteDeletion(db: Conn, note: DeletionNote): Promise<void> {
  const id = note.objectId;
  const owner =
    note.objectType === "conversation"
      ? sql`select w.org_id, w.id as workspace_id from conversation c
          join project p on p.id = c.project_id left join workspace w on w.id = p.workspace_id
          where c.id = ${id}`
      : note.objectType === "project"
        ? sql`select w.org_id, w.id as workspace_id from project p
            left join workspace w on w.id = p.workspace_id where p.id = ${id}`
        : sql`select w.org_id, w.id as workspace_id from workspace w where w.id = ${id}`;
  await db.execute(sql`
    insert into ${destruction_record}
      (id, batch_id, org_id, workspace_id, object_type, object_id, aggregation_level, status,
       trigger, requested_by, requested_at, with_reports)
    select gen_random_uuid(), gen_random_uuid(), o.org_id, o.workspace_id, ${note.objectType},
      ${id}, ${AGGREGATION_LEVEL[note.objectType]}, 'scheduled', 'delete', ${note.requestedBy},
      ${note.at}, ${note.withReports ?? false}
    from (${owner}) o
    on conflict (object_type, object_id) do update set
      batch_id = excluded.batch_id, parent_id = null, org_id = excluded.org_id,
      workspace_id = excluded.workspace_id, trigger = excluded.trigger,
      requested_by = excluded.requested_by, requested_at = excluded.requested_at,
      with_reports = excluded.with_reports
    where destruction_record.status = 'scheduled'`);
}
