import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * The organisation's audit trail: who did what, on which object, from where, with which
 * result. One row per organisation the action concerns, so each organisation's trail is
 * complete on its own and keeps its own retention. Rows hold identifiers and the name of an
 * organisation's own item (object_name): never a request body, a transcript, the name of a
 * person, conversation, chat or report, or any other content.
 *
 * Append-only. The runtime database role may only INSERT and SELECT (grantRuntimeRole
 * revokes the rest after every deploy), and triggers refuse UPDATE, TRUNCATE and DELETE for
 * every role, the table owner included. The one way a row leaves is audit_event_purge(),
 * which removes rows past their organisation's retention. The functions and triggers live
 * in the migration that creates the table, because Drizzle does not model them.
 *
 * No foreign keys: deleting a person, project or organisation must leave its history.
 */
export const audit_event = pgTable(
  "audit_event",
  {
    /**
     * Rises with every insert, so a log forwarder can tail the table by it. Two concurrent
     * inserts can commit out of order: a forwarder reads only rows whose recorded_at is a
     * few seconds old, or it can step past one that is still committing.
     */
    seq: bigint("seq", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    id: uuid("id").notNull().unique(),
    /** Shared by the rows one action wrote into several organisations. */
    eventId: uuid("event_id").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    /** Set by the database; retention counts from here, so a caller cannot age a row. */
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    orgId: uuid("org_id"),
    workspaceId: uuid("workspace_id"),
    projectId: uuid("project_id"),
    /** app_user id; null for participants, anonymous callers and people not yet onboarded. */
    actorUserId: uuid("actor_user_id"),
    /** Sign-in account id, present for every identified person. */
    actorAccountId: uuid("actor_account_id"),
    /** The address at the time of the action; it stays when the account changes or goes. */
    actorEmail: text("actor_email"),
    actorKind: text("actor_kind").notNull(),
    action: text("action").notNull(),
    objectType: text("object_type"),
    objectId: text("object_id"),
    /**
     * What the object was called when it was acted on, so the entry still reads after the
     * object is renamed or gone. Only for the kinds in KEPT_NAMES of @dembrane/audit: a
     * name that can say who a participant is, or what was said, would outlive the deletion
     * of its object here, so those are read from the object while it exists.
     */
    objectName: text("object_name"),
    /** How many items one entry stands for, as a purge's removed entries; usually null. */
    itemCount: integer("item_count"),
    /**
     * What a change of settings was and is: roles, retention, time-outs and sign-in rules.
     * Values of settings only, never a person's name or anything anyone said.
     */
    details: jsonb("details").$type<{ field: string; from: unknown; to: unknown }[]>(),
    status: smallint("status").notNull(),
    result: text("result").notNull(),
    /** Left out for someone without an account, as is the browser. */
    ip: text("ip"),
    userAgent: text("user_agent"),
    requestId: text("request_id"),
    host: text("host").notNull(),
    application: text("application").notNull(),
  },
  (t) => [
    index("audit_event_org_seq_index").on(t.orgId, t.seq),
    index("audit_event_org_occurred_index").on(t.orgId, t.occurredAt),
    index("audit_event_account_seq_index").on(t.actorAccountId, t.seq),
    index("audit_event_event_index").on(t.eventId),
    index("audit_event_org_recorded_index").on(t.orgId, t.recordedAt),
    index("audit_event_project_index").on(t.projectId, t.occurredAt),
    check(
      "audit_event_actor_kind_check",
      sql`${t.actorKind} in ('user', 'participant', 'staff', 'agent', 'system')`,
    ),
    check("audit_event_result_check", sql`${t.result} in ('ok', 'denied', 'failed')`),
  ],
);

/**
 * How long an organisation keeps its audit trail. No row means 12 months. While
 * hold_until is today or later (set by staff for an incident) entries are kept 36 months.
 */
export const audit_retention = pgTable(
  "audit_retention",
  {
    orgId: uuid("org_id").primaryKey(),
    months: integer("months").notNull().default(12),
    holdUntil: date("hold_until", { mode: "string" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("audit_retention_months_check", sql`${t.months} between 6 and 24`)],
);
