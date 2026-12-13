import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const inList = (xs: readonly string[]) => sql.raw(`(${xs.map((x) => `'${x}'`).join(", ")})`);
// Mirrors the lists in @dembrane/staff's automations (db cannot import it); a staff test pins them.
export const AUTOMATION_LISTS = {
  domain: [
    "support",
    "sales",
    "communications",
    "renewals",
    "accounting",
    "analytics",
    "access",
    "gtm",
  ],
  definitionTrigger: ["schedule", "event", "manual"],
  runTrigger: ["schedule", "event", "manual", "dry_run", "retry"],
  runStatus: ["queued", "running", "waiting", "succeeded", "failed", "cancelled"],
  stepStatus: ["pending", "running", "succeeded", "failed", "skipped", "reused", "waiting"],
} as const;
const L = AUTOMATION_LISTS;

/**
 * One row per automation defined in code. The boot sync overwrites what the code owns (name,
 * description, domain, trigger, default schedule, steps, input schema, source file, hash) and
 * never what staff own: enabled, schedule_override, timezone and the run summary.
 */
export const automation_definition = pgTable(
  "automation_definition",
  {
    slug: text("slug").primaryKey(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    workflowDomain: text("workflow_domain").notNull(),
    triggerKind: text("trigger_kind").notNull(),
    eventName: text("event_name"),
    /** Five-field cron from the code; null unless the trigger is a schedule. */
    defaultSchedule: text("default_schedule"),
    /** Staff's cron, used instead of the default when set. */
    scheduleOverride: text("schedule_override"),
    timezone: text("timezone").notNull().default("Europe/Amsterdam"),
    /** Off until staff switch it on: a new automation never starts by being deployed. */
    enabled: boolean("enabled").notNull().default(false),
    stepsJson: jsonb("steps_json").$type<unknown[]>().notNull().default([]),
    inputSchemaJson: jsonb("input_schema_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    sourceFile: text("source_file").notNull(),
    /** SHA-256 of the slug, steps, input schema and default schedule. */
    codeHash: text("code_hash").notNull(),
    /** Live runs only; a dry run changes nothing here. */
    runCount: integer("run_count").notNull().default(0),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    lastStatus: text("last_status"),
    /** When the schedule fires next; null while switched off or not scheduled. */
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    /** Directus user id of the staff member who last changed what staff own. */
    updatedBy: uuid("updated_by"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("automation_definition_workflow_domain_index").on(t.workflowDomain),
    index("automation_definition_due_index")
      .on(t.nextRunAt)
      .where(sql`${t.enabled} = true AND ${t.nextRunAt} IS NOT NULL`),
    check(
      "automation_definition_workflow_domain_check",
      sql`${t.workflowDomain} IN ${inList(L.domain)}`,
    ),
    check(
      "automation_definition_trigger_kind_check",
      sql`${t.triggerKind} IN ${inList(L.definitionTrigger)}`,
    ),
  ],
);

/**
 * One execution: live, dry, or a retry that resumes a parent run from one of its steps. At
 * most one live run per automation is queued or running at a time (the partial unique index).
 */
export const automation_run = pgTable(
  "automation_run",
  {
    id: uuid("id").primaryKey(),
    automationSlug: text("automation_slug")
      .notNull()
      .references(() => automation_definition.slug, { onDelete: "cascade" }),
    triggerKind: text("trigger_kind").notNull(),
    status: text("status").notNull().default("queued"),
    dryRun: boolean("dry_run").notNull().default(false),
    /** A schedule slot or a caller's key: the same key never starts a second run. */
    idempotencyKey: text("idempotency_key"),
    /** Directus user id of the staff member who started it; null for the schedule. */
    actorUserId: uuid("actor_user_id"),
    parentRunId: uuid("parent_run_id").references((): AnyPgColumn => automation_run.id, {
      onDelete: "set null",
    }),
    resumeFromStepIndex: integer("resume_from_step_index"),
    /** The definition's hash when the run started. */
    codeHash: text("code_hash").notNull(),
    inputJson: jsonb("input_json").$type<Record<string, unknown>>().notNull().default({}),
    outputJson: jsonb("output_json").$type<Record<string, unknown>>(),
    errorMessage: text("error_message"),
    durationMs: integer("duration_ms"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("automation_run_idempotency_key_unique")
      .on(t.automationSlug, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} IS NOT NULL`),
    uniqueIndex("automation_run_one_live_unique")
      .on(t.automationSlug)
      .where(sql`${t.dryRun} = false AND ${t.status} IN ('queued', 'running')`),
    index("automation_run_slug_created_at_index").on(t.automationSlug, t.createdAt),
    index("automation_run_created_at_index").on(t.createdAt),
    index("automation_run_parent_run_id_index")
      .on(t.parentRunId)
      .where(sql`${t.parentRunId} IS NOT NULL`),
    check("automation_run_trigger_kind_check", sql`${t.triggerKind} IN ${inList(L.runTrigger)}`),
    check("automation_run_status_check", sql`${t.status} IN ${inList(L.runStatus)}`),
  ],
);

/** One step of one run: what went in, what came out, and the lines it logged. */
export const automation_step_run = pgTable(
  "automation_step_run",
  {
    id: uuid("id").primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => automation_run.id, { onDelete: "cascade" }),
    stepIndex: integer("step_index").notNull(),
    stepKey: text("step_key").notNull(),
    stepLabel: text("step_label").notNull(),
    stepKind: text("step_kind").notNull(),
    status: text("status").notNull().default("pending"),
    inputJson: jsonb("input_json"),
    /** What a retry hands to the steps after this one, in place of running it again. */
    outputJson: jsonb("output_json"),
    logs: jsonb("logs").$type<string[]>().notNull().default([]),
    errorMessage: text("error_message"),
    attempt: integer("attempt").notNull().default(1),
    durationMs: integer("duration_ms"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    unique("automation_step_run_run_id_step_index_unique").on(t.runId, t.stepIndex),
    check("automation_step_run_status_check", sql`${t.status} IN ${inList(L.stepStatus)}`),
  ],
);
