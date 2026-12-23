import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  json,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Permanent deletion (packages/destruction). No foreign keys on purpose: a record outlives
// the workspace and organisation it is about, and the engine removes the setting rows itself.

const at = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });

/**
 * One row per conversation, project or workspace that was deleted, and one of type `audio`
 * per conversation whose audio alone was deleted, always `destroyed`. `scheduled` while it can
 * still be restored (a restore removes the row), `destroying` once destruction has started
 * and `destroyed` when nothing of it is left. A destroyed row is the destruction record: it
 * holds ids, types, dates and who, and in `metadata` only what the workspace chose to keep.
 */
export const destruction_record = pgTable(
  "destruction_record",
  {
    id: uuid("id").primaryKey(),
    /** One action's records share it: one delete, one bulk delete, one scheduled run. */
    batchId: uuid("batch_id").notNull(),
    /** The record of the project or workspace this one was destroyed as part of. */
    parentId: uuid("parent_id"),
    orgId: uuid("org_id"),
    workspaceId: uuid("workspace_id"),
    objectType: text("object_type").notNull(),
    objectId: uuid("object_id").notNull(),
    /** Archival level: record (conversation), file (project) or series (workspace). */
    aggregationLevel: text("aggregation_level").notNull(),
    status: text("status").notNull(),
    trigger: text("trigger").notNull(),
    /** app_user ids only, so an erased person leaves an id that no longer resolves. */
    requestedBy: uuid("requested_by"),
    requestedAt: at("requested_at"),
    executor: text("executor"),
    executedBy: uuid("executed_by"),
    startedAt: at("started_at"),
    executedAt: at("executed_at"),
    /** executed_at plus the database provider's backup retention. */
    backupExpiresAt: at("backup_expires_at"),
    metadata: json("metadata"),
    /**
     * Whether reports that used the conversation go with it. Chosen in the delete dialog and
     * fixed with the deletion, so a later run cannot change it.
     */
    withReports: boolean("with_reports").default(false).notNull(),
    /** What was made from the item and was destroyed or changed: ids and types only. */
    derived: json("derived"),
  },
  (t) => [
    unique("destruction_record_object_unique").on(t.objectType, t.objectId),
    index("destruction_record_workspace_index").on(t.workspaceId, t.executedAt),
    index("destruction_record_org_index").on(t.orgId, t.executedAt),
    index("destruction_record_batch_index").on(t.batchId),
    index("destruction_record_parent_index").on(t.parentId),
    index("destruction_record_status_index").on(t.status),
    check(
      "destruction_record_type_check",
      sql`${t.objectType} in ('conversation', 'project', 'workspace', 'audio')`,
    ),
    check(
      "destruction_record_status_check",
      sql`${t.status} in ('scheduled', 'destroying', 'destroyed')`,
    ),
  ],
);

/** How long an organisation's deleted items can be restored before they are destroyed. */
export const org_destruction_setting = pgTable(
  "org_destruction_setting",
  {
    orgId: uuid("org_id").primaryKey(),
    graceDays: integer("grace_days").notNull(),
    updatedBy: uuid("updated_by"),
    updatedAt: at("updated_at").notNull(),
  },
  (t) => [check("org_destruction_setting_grace_check", sql`${t.graceDays} between 0 and 30`)],
);

/** What a workspace's destruction records keep about a destroyed item. */
export const workspace_destruction_setting = pgTable(
  "workspace_destruction_setting",
  {
    workspaceId: uuid("workspace_id").primaryKey(),
    metadataMode: text("metadata_mode").notNull(),
    updatedBy: uuid("updated_by"),
    updatedAt: at("updated_at").notNull(),
  },
  (t) => [
    check(
      "workspace_destruction_setting_mode_check",
      sql`${t.metadataMode} in ('delete', 'anonymise', 'keep')`,
    ),
  ],
);

/**
 * Reports, analysis runs and maps that stay although they were built partly on data that has
 * since been destroyed: the dashboard says so beside them.
 */
export const destruction_notice = pgTable(
  "destruction_notice",
  {
    kind: text("kind").notNull(),
    itemId: text("item_id").notNull(),
    projectId: uuid("project_id").notNull(),
    notedAt: at("noted_at").notNull(),
  },
  (t) => [
    primaryKey({ name: "destruction_notice_pkey", columns: [t.kind, t.itemId] }),
    index("destruction_notice_project_index").on(t.projectId),
    check("destruction_notice_kind_check", sql`${t.kind} in ('report', 'analysis_run', 'map')`),
  ],
);

/**
 * The notice that a project's audio will be deleted after inactivity. `noticed` until it is
 * cancelled or its day comes, `deleting` while the audio goes, then `deleted`. The 30 days
 * only run for a notice whose email was sent (`emailed_at`).
 */
export const audio_inactivity_notice = pgTable(
  "audio_inactivity_notice",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /** The notices one email to one organisation lists. */
    batchId: uuid("batch_id").notNull(),
    status: text("status").notNull(),
    lastActivityAt: at("last_activity_at").notNull(),
    noticedAt: at("noticed_at").notNull(),
    /** Calendar day in Europe/Amsterdam on which the audio may be deleted. */
    deleteOn: date("delete_on", { mode: "string" }).notNull(),
    emailedAt: at("emailed_at"),
    closedAt: at("closed_at"),
    cancelReason: text("cancel_reason"),
  },
  (t) => [
    // One open notice a project, however many workers look at once.
    uniqueIndex("audio_inactivity_notice_open_unique")
      .on(t.projectId)
      .where(sql`${t.status} in ('noticed', 'deleting')`),
    index("audio_inactivity_notice_project_index").on(t.projectId, t.noticedAt),
    index("audio_inactivity_notice_batch_index").on(t.batchId),
    index("audio_inactivity_notice_status_index").on(t.status, t.deleteOn),
    check(
      "audio_inactivity_notice_status_check",
      sql`${t.status} in ('noticed', 'cancelled', 'deleting', 'deleted')`,
    ),
  ],
);

/** Who a notice email goes to, and whether it has gone, so no retry sends it twice. */
export const audio_inactivity_email = pgTable(
  "audio_inactivity_email",
  {
    batchId: uuid("batch_id").notNull(),
    userId: uuid("user_id").notNull(),
    sentAt: at("sent_at"),
  },
  (t) => [primaryKey({ name: "audio_inactivity_email_pkey", columns: [t.batchId, t.userId] })],
);

/** A project whose organisation asked to keep its audio. Removing the row undoes it. */
export const audio_keep = pgTable("audio_keep", {
  projectId: uuid("project_id").primaryKey(),
  keptBy: uuid("kept_by"),
  keptAt: at("kept_at").notNull(),
});

/** An organisation whose audio is never deleted for inactivity: its contract says so. */
export const audio_exemption = pgTable("audio_exemption", {
  orgId: uuid("org_id").primaryKey(),
  setBy: uuid("set_by"),
  setAt: at("set_at").notNull(),
});
