import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  newId,
  RateLimitedError,
} from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { parse } from "@dembrane/http/zod";
import { and, asc, desc, eq, inArray, lte, type SQL, sql } from "drizzle-orm";
import { escapeIlike } from "../views-storage";
import {
  type AutomationDefinition,
  type AutomationServices,
  type AutomationStepDef,
  type AutomationStepKind,
  type Conn,
  type JsonObject,
  nextRunAt,
  type Outcome,
  scheduleNext,
  traceSafe,
  traceSafeObject,
  type WorkflowDomain,
} from "./dsl";
import { AUTOMATIONS } from "./registry";

/**
 * Runs the automations defined in code and keeps their record in Postgres. A run executes
 * its steps in order, in the process that started it. After every step the engine saves
 * what the step returned, so a failed run keeps the work of the steps before the failure
 * and "retry from step K" starts a child run that reuses them. A dry run executes the same
 * steps inside a read-only transaction that is rolled back: Postgres refuses every write,
 * and the email engine works in that same transaction with a mailer that refuses to send.
 *
 * ponytail: a run lives in one process. One that dies mid-run is marked failed after
 * STALE_RUN_MS and staff retry it from the step it reached; move the loop into a DBOS
 * workflow when runs must resume by themselves.
 */

const {
  automation_definition: definition,
  automation_run: run,
  automation_step_run: stepRun,
  directus_users,
} = schema;

export type AutomationRunStatus =
  | "queued"
  | "running"
  | "waiting"
  | "succeeded"
  | "failed"
  | "cancelled";
export type AutomationRunTrigger = "schedule" | "event" | "manual" | "dry_run" | "retry";
export type AutomationStepStatus =
  | "pending"
  | "running"
  | "succeeded"
  | "failed"
  | "skipped"
  | "reused"
  | "waiting";

export interface AutomationDefinitionDto {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly workflow_domain: WorkflowDomain;
  readonly trigger_kind: "schedule" | "event" | "manual";
  readonly event_name: string | null;
  readonly default_schedule: string | null;
  readonly schedule_override: string | null;
  readonly effective_schedule: string | null;
  readonly timezone: string;
  readonly enabled: boolean;
  readonly steps: readonly AutomationStepDef[];
  readonly input_schema: Record<string, unknown>;
  readonly source_file: string;
  readonly code_hash: string;
  readonly run_count: number;
  readonly failed_count_30d: number;
  readonly last_run_at: string | null;
  readonly last_status: AutomationRunStatus | null;
  readonly next_run_at: string | null;
  readonly updated_at: string;
}

export interface AutomationStepRunDto {
  readonly id: string;
  readonly run_id: string;
  readonly step_index: number;
  readonly step_key: string;
  readonly step_label: string;
  readonly step_kind: AutomationStepKind;
  readonly status: AutomationStepStatus;
  readonly input_json: unknown;
  readonly output_json: unknown;
  readonly logs: string[];
  readonly error_message: string | null;
  readonly attempt: number;
  readonly duration_ms: number | null;
  readonly started_at: string | null;
  readonly completed_at: string | null;
}

export interface AutomationRunDto {
  readonly id: string;
  readonly automation_slug: string;
  readonly automation_name: string;
  readonly workflow_domain: WorkflowDomain;
  readonly trigger_kind: AutomationRunTrigger;
  readonly status: AutomationRunStatus;
  readonly dry_run: boolean;
  readonly actor_email: string | null;
  readonly parent_run_id: string | null;
  readonly resume_from_step_index: number | null;
  readonly input_json: Record<string, unknown>;
  readonly output_json: Record<string, unknown> | null;
  readonly error_message: string | null;
  readonly duration_ms: number | null;
  readonly started_at: string | null;
  readonly completed_at: string | null;
  readonly created_at: string;
  readonly steps?: AutomationStepRunDto[];
}

export interface ImpactDto {
  readonly summary: string;
  readonly affected_count: number;
  readonly items: { label: string; entity_id?: string; action: string; detail?: string }[];
}

export interface AutomationEngineDeps {
  readonly db: Db;
  readonly services: AutomationServices;
  readonly now?: () => Date;
  /** The automations this process knows; the registry unless a test brings its own. */
  readonly automations?: readonly AutomationDefinition[];
  readonly logger?: { warn(o: object, m: string): void };
}

/** A run still marked running this long after it started belongs to a process that died. */
export const STALE_RUN_MS = 15 * 60_000;
const RECENT_RUNS = 20;
const MAX_RUNS = 200;

type DefinitionRow = typeof definition.$inferSelect;
type RunRow = typeof run.$inferSelect;
type StepRow = typeof stepRun.$inferSelect;

const clockOf = (d: AutomationEngineDeps) => d.now?.() ?? new Date();
const known = (d: AutomationEngineDeps) => d.automations ?? AUTOMATIONS;
const iso = (v: Date | null) => v?.toISOString() ?? null;

function definitionOf(d: AutomationEngineDeps, slug: string): AutomationDefinition {
  const def = known(d).find((a) => a.slug === slug);
  if (!def) throw new NotFoundError("request.route_not_found", { message: "Automation not found" });
  return def;
}

// ── boot sync ─────────────────────────────────────────────────────────────────

/**
 * Writes what the code says about each automation into automation_definition. It never
 * touches what staff own (enabled, schedule_override, timezone) or the run summary, and it
 * leaves rows of automations this process does not know alone: another release may. Safe
 * to run from every replica at every start.
 */
export async function syncAutomationsToDb(
  db: Db,
  automations: readonly AutomationDefinition[] = AUTOMATIONS,
  now: Date = new Date(),
): Promise<{ synced: number }> {
  const prior = new Map(
    (
      await db
        .select({
          slug: definition.slug,
          enabled: definition.enabled,
          scheduleOverride: definition.scheduleOverride,
          defaultSchedule: definition.defaultSchedule,
          timezone: definition.timezone,
        })
        .from(definition)
    ).map((r) => [r.slug, r]),
  );
  for (const def of automations) {
    const code = {
      name: def.name,
      description: def.description,
      workflowDomain: def.workflowDomain,
      triggerKind: def.triggerKind,
      eventName: def.eventName,
      defaultSchedule: def.defaultSchedule,
      stepsJson: [...def.stepDefs],
      inputSchemaJson: def.inputSchemaJson,
      sourceFile: def.sourceFile,
      codeHash: def.codeHash,
      syncedAt: now,
    };
    const was = prior.get(def.slug);
    // Switched on and following the code's schedule: a changed default moves the next run.
    const moved =
      was?.enabled && !was.scheduleOverride && was.defaultSchedule !== def.defaultSchedule;
    await db
      .insert(definition)
      .values({ ...code, slug: def.slug, timezone: def.timezone, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: definition.slug,
        set: {
          ...code,
          updatedAt: sql`case when ${definition.codeHash} is distinct from ${def.codeHash}
            then ${now.toISOString()}::timestamptz else ${definition.updatedAt} end`,
          ...(moved && {
            nextRunAt: def.defaultSchedule
              ? nextRunAt(def.defaultSchedule, was.timezone, now)
              : null,
          }),
        },
      });
  }
  return { synced: automations.length };
}

/**
 * The sync, run once per process on first use: every caller awaits the same write, and one
 * that failed is tried again by the next caller. Nothing happens until it is called.
 */
export function syncedOnce(
  db: Db,
  automations: readonly AutomationDefinition[] = AUTOMATIONS,
  now?: () => Date,
): () => Promise<unknown> {
  let synced: Promise<unknown> | null = null;
  return () => {
    synced ??= syncAutomationsToDb(db, automations, now?.()).catch((err: unknown) => {
      synced = null;
      throw err;
    });
    return synced;
  };
}

// ── reading ───────────────────────────────────────────────────────────────────

const failed30d = (now: Date) =>
  sql<number>`(select count(*)::int from ${run} r where r.automation_slug = ${definition.slug}
    and r.status = 'failed' and r.dry_run = false
    and r.created_at >= ${new Date(now.getTime() - 30 * 86_400_000).toISOString()}::timestamptz)`;

function definitionDto(r: DefinitionRow, failed: number): AutomationDefinitionDto {
  return {
    slug: r.slug,
    name: r.name,
    description: r.description,
    workflow_domain: r.workflowDomain as WorkflowDomain,
    trigger_kind: r.triggerKind as AutomationDefinitionDto["trigger_kind"],
    event_name: r.eventName,
    default_schedule: r.defaultSchedule,
    schedule_override: r.scheduleOverride,
    effective_schedule: r.scheduleOverride ?? r.defaultSchedule,
    timezone: r.timezone,
    enabled: r.enabled,
    steps: r.stepsJson as AutomationStepDef[],
    input_schema: r.inputSchemaJson,
    source_file: r.sourceFile,
    code_hash: r.codeHash,
    run_count: r.runCount,
    failed_count_30d: failed,
    last_run_at: iso(r.lastRunAt),
    last_status: r.lastStatus as AutomationRunStatus | null,
    next_run_at: iso(r.nextRunAt),
    updated_at: r.updatedAt.toISOString(),
  };
}

const stepDto = (s: StepRow): AutomationStepRunDto => ({
  id: s.id,
  run_id: s.runId,
  step_index: s.stepIndex,
  step_key: s.stepKey,
  step_label: s.stepLabel,
  step_kind: s.stepKind as AutomationStepKind,
  status: s.status as AutomationStepStatus,
  input_json: s.inputJson ?? null,
  output_json: s.outputJson ?? null,
  logs: s.logs,
  error_message: s.errorMessage,
  attempt: s.attempt,
  duration_ms: s.durationMs,
  started_at: iso(s.startedAt),
  completed_at: iso(s.completedAt),
});

type RunJoined = { r: RunRow; name: string; domain: string; actorEmail: string | null };

const runDto = (j: RunJoined, steps?: readonly StepRow[]): AutomationRunDto => ({
  id: j.r.id,
  automation_slug: j.r.automationSlug,
  automation_name: j.name,
  workflow_domain: j.domain as WorkflowDomain,
  trigger_kind: j.r.triggerKind as AutomationRunTrigger,
  status: j.r.status as AutomationRunStatus,
  dry_run: j.r.dryRun,
  actor_email: j.actorEmail,
  parent_run_id: j.r.parentRunId,
  resume_from_step_index: j.r.resumeFromStepIndex,
  input_json: j.r.inputJson,
  output_json: j.r.outputJson ?? null,
  error_message: j.r.errorMessage,
  duration_ms: j.r.durationMs,
  started_at: iso(j.r.startedAt),
  completed_at: iso(j.r.completedAt),
  created_at: j.r.createdAt.toISOString(),
  ...(steps && { steps: steps.map(stepDto) }),
});

const runs = (db: Db) =>
  db
    .select({
      r: run,
      name: definition.name,
      domain: definition.workflowDomain,
      actorEmail: directus_users.email,
    })
    .from(run)
    .innerJoin(definition, eq(definition.slug, run.automationSlug))
    .leftJoin(directus_users, eq(directus_users.id, run.actorUserId));

export interface AutomationFilter {
  readonly domain?: WorkflowDomain | undefined;
  readonly enabled?: boolean | undefined;
  readonly q?: string | undefined;
}

export async function listAutomations(
  d: AutomationEngineDeps,
  f: AutomationFilter = {},
): Promise<AutomationDefinitionDto[]> {
  const slugs = known(d).map((a) => a.slug);
  if (!slugs.length) return [];
  const where: SQL[] = [inArray(definition.slug, slugs)];
  if (f.domain) where.push(eq(definition.workflowDomain, f.domain));
  if (f.enabled !== undefined) where.push(eq(definition.enabled, f.enabled));
  if (f.q) {
    const like = `%${escapeIlike(f.q)}%`;
    where.push(
      sql`(${definition.slug} ilike ${like} escape '!' or ${definition.name} ilike ${like} escape '!'
        or ${definition.description} ilike ${like} escape '!')`,
    );
  }
  const rows = await d.db
    .select({ row: definition, failed: failed30d(clockOf(d)) })
    .from(definition)
    .where(and(...where))
    .orderBy(asc(definition.workflowDomain), asc(definition.slug));
  return rows.map((r) => definitionDto(r.row, r.failed));
}

export async function getAutomation(
  d: AutomationEngineDeps,
  slug: string,
): Promise<{ automation: AutomationDefinitionDto; recent_runs: AutomationRunDto[] }> {
  definitionOf(d, slug);
  const [row] = await d.db
    .select({ row: definition, failed: failed30d(clockOf(d)) })
    .from(definition)
    .where(eq(definition.slug, slug));
  if (!row) throw new NotFoundError("request.route_not_found", { message: "Automation not found" });
  const recent = await runs(d.db)
    .where(eq(run.automationSlug, slug))
    .orderBy(desc(run.createdAt), desc(run.id))
    .limit(RECENT_RUNS);
  return {
    automation: definitionDto(row.row, row.failed),
    recent_runs: recent.map((j) => runDto(j)),
  };
}

export interface RunFilter {
  readonly slug?: string | undefined;
  readonly domain?: WorkflowDomain | undefined;
  readonly status?: AutomationRunStatus | undefined;
  readonly dryRun?: boolean | undefined;
  readonly limit?: number | undefined;
}

export async function listRuns(d: AutomationEngineDeps, f: RunFilter = {}) {
  const where: SQL[] = [];
  if (f.slug) where.push(eq(run.automationSlug, f.slug));
  if (f.domain) where.push(eq(definition.workflowDomain, f.domain));
  if (f.status) where.push(eq(run.status, f.status));
  if (f.dryRun !== undefined) where.push(eq(run.dryRun, f.dryRun));
  const rows = await runs(d.db)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(run.createdAt), desc(run.id))
    .limit(Math.min(Math.max(f.limit ?? 100, 1), MAX_RUNS));
  return rows.map((j) => runDto(j));
}

/** One run with its step trace. */
export async function getRun(d: AutomationEngineDeps, id: string): Promise<AutomationRunDto> {
  const [j] = await runs(d.db).where(eq(run.id, id));
  if (!j) throw new NotFoundError("request.route_not_found", { message: "Run not found" });
  const steps = await d.db
    .select()
    .from(stepRun)
    .where(eq(stepRun.runId, id))
    .orderBy(asc(stepRun.stepIndex));
  return runDto(j, steps);
}

// ── what staff change ─────────────────────────────────────────────────────────

export interface AutomationPatch {
  readonly enabled?: boolean | undefined;
  readonly schedule_override?: string | null | undefined;
  readonly timezone?: string | undefined;
}

/** Switches an automation on or off and sets its schedule; the next run follows from both. */
export async function patchAutomation(
  d: AutomationEngineDeps,
  slug: string,
  patch: AutomationPatch,
  actorUserId: string,
): Promise<AutomationDefinitionDto> {
  definitionOf(d, slug);
  const now = clockOf(d);
  const notFound = () =>
    new NotFoundError("request.route_not_found", { message: "Automation not found" });
  const [seen] = await d.db.select().from(definition).where(eq(definition.slug, slug));
  if (!seen) throw notFound();
  const scheduled = seen.triggerKind === "schedule";
  if (patch.schedule_override && !scheduled)
    throw new BadRequestError("request.invalid", {
      message: "This automation does not run on a schedule",
    });
  const override =
    patch.schedule_override === undefined ? seen.scheduleOverride : patch.schedule_override;
  const timezone = patch.timezone ?? seen.timezone;
  const enabled = patch.enabled ?? seen.enabled;
  const schedule = scheduled ? (override ?? seen.defaultSchedule) : null;
  // The schedule is checked and its next run worked out in one pass, before the row is
  // locked: a sparse schedule is a long look ahead, and nothing waits on a lock for it.
  // An automation without a schedule still has its timezone checked.
  const planned = scheduleNext(schedule ?? "* * * * *", timezone, now);
  if ("problem" in planned)
    throw new BadRequestError("request.invalid", { message: planned.problem });
  await d.db.transaction(async (tx) => {
    const [row] = await tx.select().from(definition).where(eq(definition.slug, slug)).for("update");
    if (!row) throw notFound();
    // The next run was worked out from the row as it was read. Changed since, it is not
    // worked out again under the lock: the caller looks and saves again.
    if (
      row.enabled !== seen.enabled ||
      row.scheduleOverride !== seen.scheduleOverride ||
      row.defaultSchedule !== seen.defaultSchedule ||
      row.timezone !== seen.timezone
    )
      throw new ConflictError("request.invalid", {
        message: "This automation was changed just now. Look at it again, then save.",
      });
    await tx
      .update(definition)
      .set({
        enabled,
        scheduleOverride: override,
        timezone,
        nextRunAt: enabled && schedule ? planned.next : null,
        updatedBy: actorUserId,
        updatedAt: now,
      })
      .where(eq(definition.slug, slug));
  });
  return (await getAutomation(d, slug)).automation;
}

// ── running ───────────────────────────────────────────────────────────────────

export interface RunOptions {
  readonly input?: unknown;
  readonly dryRun: boolean;
  readonly trigger: AutomationRunTrigger;
  readonly actorUserId: string | null;
  /** The same key on the same automation answers the first run instead of starting another. */
  readonly idempotencyKey?: string | null | undefined;
}

export interface RunResult {
  readonly run: AutomationRunDto;
  readonly impact: ImpactDto;
  /** True when the idempotency key had started a run before: this is that run, nothing new. */
  readonly replayed: boolean;
}

const NO_IMPACT: ImpactDto = { summary: "Nothing was done", affected_count: 0, items: [] };

/** The outcome a run saved, in the shape the dashboard reads: absent values left out. */
export function impactOf(output: Record<string, unknown> | null | undefined): ImpactDto {
  if (!output || typeof output.summary !== "string") return NO_IMPACT;
  const items = Array.isArray(output.items) ? (output.items as Outcome["items"]) : [];
  return {
    summary: output.summary,
    affected_count: typeof output.affected_count === "number" ? output.affected_count : 0,
    items: items.map((i) => ({
      label: i.label,
      action: i.action,
      ...(i.entity_id !== null && { entity_id: i.entity_id }),
      ...(i.detail !== null && { detail: i.detail }),
    })),
  };
}

/**
 * Ends runs whose process died: a run still queued or running STALE_RUN_MS after it began.
 * Called before every start and on every schedule tick, so a dead run never blocks its
 * automation for longer than that, with or without a worker.
 */
export async function reapStaleRuns(d: AutomationEngineDeps): Promise<void> {
  const now = clockOf(d);
  const cutoff = new Date(now.getTime() - STALE_RUN_MS).toISOString();
  const why = "The run stopped before it finished: the process that ran it restarted";
  await d.db.execute(sql`
    with reaped as (
      update automation_run set status = 'failed', error_message = ${why},
        completed_at = ${now.toISOString()}::timestamptz
      where status in ('queued', 'running') and coalesce(started_at, created_at) < ${cutoff}::timestamptz
      returning id, automation_slug, dry_run
    ), steps as (
      update automation_step_run s
      set status = case when s.status = 'running' then 'failed' else 'skipped' end,
        error_message = case when s.status = 'running' then ${why} end,
        completed_at = ${now.toISOString()}::timestamptz
      from reaped where s.run_id = reaped.id and s.status in ('running', 'pending')
    )
    update automation_definition a set last_status = 'failed'
    from reaped where a.slug = reaped.automation_slug and reaped.dry_run = false`);
}

type Reused = {
  readonly parent: RunRow;
  readonly steps: readonly StepRow[];
  readonly from: number;
};

/**
 * How many dry runs one process lets in at a time: the one running and those waiting their
 * turn behind it. Each waits in memory with its run already on record, so without a bound a
 * burst of requests would queue work that runs on long after its callers have gone.
 */
export const MAX_DRY_RUNS_IN_LINE = 4;
let dryRunsInLine = 0;

/** Starts a run. A dry run beyond the line is refused first, before anything is written. */
async function start(
  d: AutomationEngineDeps,
  def: AutomationDefinition,
  o: RunOptions,
  reused: Reused | null,
): Promise<RunResult> {
  if (!o.dryRun) return begin(d, def, o, reused);
  if (dryRunsInLine >= MAX_DRY_RUNS_IN_LINE)
    throw new RateLimitedError("rate_limit.exceeded", {
      message: "Too many dry runs are waiting their turn. Try again in a moment.",
    });
  dryRunsInLine++;
  try {
    return await begin(d, def, o, reused);
  } finally {
    dryRunsInLine--;
  }
}

async function begin(
  d: AutomationEngineDeps,
  def: AutomationDefinition,
  o: RunOptions,
  reused: Reused | null,
): Promise<RunResult> {
  // What the steps read is what is saved, so a retry reads the same input.
  const input = traceSafeObject(parse(def.input, o.input ?? {}));
  const now = clockOf(d);
  await reapStaleRuns(d);
  const id = newId();
  const [made] = await d.db
    .insert(run)
    .values({
      id,
      automationSlug: def.slug,
      triggerKind: o.trigger,
      status: "running",
      dryRun: o.dryRun,
      idempotencyKey: o.idempotencyKey ?? null,
      actorUserId: o.actorUserId,
      parentRunId: reused?.parent.id ?? null,
      resumeFromStepIndex: reused?.from ?? null,
      codeHash: def.codeHash,
      inputJson: input,
      startedAt: now,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: run.id });
  if (!made) {
    // Either this key already started a run, which is the answer, or a live run is under way.
    const [again] = o.idempotencyKey
      ? await d.db
          .select({ id: run.id })
          .from(run)
          .where(and(eq(run.automationSlug, def.slug), eq(run.idempotencyKey, o.idempotencyKey)))
      : [];
    if (again) {
      const prior = await getRun(d, again.id);
      return { run: prior, impact: impactOf(prior.output_json), replayed: true };
    }
    throw new ConflictError("request.invalid", {
      message: "This automation is already running. Wait for that run to finish.",
    });
  }
  const from = reused?.from ?? 0;
  const prev: Record<string, JsonObject> = Object.create(null);
  await d.db.insert(stepRun).values(
    def.steps.map((s, i) => {
      const kept = i < from ? reused?.steps[i] : undefined;
      if (kept) prev[s.key] = (kept.outputJson ?? {}) as JsonObject;
      return {
        id: newId(),
        runId: id,
        stepIndex: i,
        stepKey: s.key,
        stepLabel: s.label,
        stepKind: s.kind,
        status: kept ? "reused" : "pending",
        inputJson: kept?.inputJson ?? null,
        outputJson: kept?.outputJson ?? null,
        logs: kept?.logs ?? [],
        attempt: kept ? kept.attempt : 1,
        durationMs: kept ? 0 : null,
      };
    }),
  );
  const done = await execute(d, def, { id, input, dryRun: o.dryRun, o, now, from, prev }).catch(
    (err: unknown): Done => ({ status: "failed", outcome: null, error: messageOf(err) }),
  );
  const finished = clockOf(d);
  await d.db
    .update(run)
    .set({
      status: done.status,
      outputJson: done.outcome,
      errorMessage: done.error,
      completedAt: finished,
      durationMs: Math.max(0, finished.getTime() - now.getTime()),
    })
    .where(eq(run.id, id));
  // The summary on the automation counts what really ran: never a dry run.
  if (!o.dryRun)
    await d.db
      .update(definition)
      .set({
        runCount: sql`${definition.runCount} + 1`,
        lastRunAt: now,
        lastStatus: done.status,
      })
      .where(eq(definition.slug, def.slug));
  const saved = await getRun(d, id);
  return { run: saved, impact: impactOf(done.outcome), replayed: false };
}

const REFUSING_MAILER = {
  send: async () => {
    throw new Error("A dry run sends no email");
  },
};

const messageOf = (err: unknown): string => {
  const e = err as { message?: unknown; cause?: { message?: unknown } } | null;
  // Drizzle wraps the database's error and prints the whole query; the cause is the reason.
  const text = typeof e?.cause?.message === "string" ? e.cause.message : e?.message;
  return String(traceSafe(typeof text === "string" ? text : "The step failed")).slice(0, 500);
};

const ROLLBACK = Symbol("dry run");

interface Execution {
  readonly id: string;
  readonly input: Record<string, unknown>;
  readonly dryRun: boolean;
  readonly o: RunOptions;
  readonly now: Date;
  readonly from: number;
  readonly prev: Record<string, JsonObject>;
}

type Done = {
  status: "succeeded" | "failed";
  outcome: JsonObject | null;
  error: string | null;
};

async function execute(
  d: AutomationEngineDeps,
  def: AutomationDefinition,
  x: Execution,
): Promise<Done> {
  const at = (i: number) => and(eq(stepRun.runId, x.id), eq(stepRun.stepIndex, i));
  const comms = d.services.communications;
  const loop = async (conn: Conn): Promise<Done> => {
    // In a dry run the email engine works through the steps' own read-only transaction and
    // a mailer that refuses to send. What it writes Postgres refuses, and nothing it does
    // outlasts the rollback, whether or not a step remembers to ask if the run is dry.
    const services: AutomationServices = {
      communications: comms && {
        ...comms,
        now: () => x.now,
        ...(x.dryRun && { db: conn, mailer: REFUSING_MAILER, sendingEnabled: false }),
      },
    };
    let outcome: JsonObject | null = null;
    for (let i = x.from; i < def.steps.length; i++) {
      const step = def.steps[i];
      if (!step) break;
      const began = clockOf(d);
      const logs: string[] = [];
      await d.db
        .update(stepRun)
        .set({
          status: "running",
          startedAt: began,
          inputJson: traceSafeObject({ input: x.input, after_steps: Object.keys(x.prev) }),
        })
        .where(at(i));
      const took = () => Math.max(0, clockOf(d).getTime() - began.getTime());
      try {
        const out = traceSafeObject(
          await step.run(
            {
              db: conn,
              now: x.now,
              dryRun: x.dryRun,
              input: x.input,
              runId: x.id,
              actorUserId: x.o.actorUserId,
              services,
              log: (line) => {
                if (logs.length < 200) logs.push(String(traceSafe(line)));
              },
            },
            x.prev,
          ),
        );
        x.prev[step.key] = out;
        outcome = out;
        await d.db
          .update(stepRun)
          .set({
            status: "succeeded",
            outputJson: out,
            logs,
            completedAt: clockOf(d),
            durationMs: took(),
          })
          .where(at(i));
      } catch (err) {
        const message = messageOf(err);
        await d.db
          .update(stepRun)
          .set({
            status: "failed",
            errorMessage: message,
            logs,
            completedAt: clockOf(d),
            durationMs: took(),
          })
          .where(at(i));
        await d.db
          .update(stepRun)
          .set({ status: "skipped" })
          .where(and(eq(stepRun.runId, x.id), eq(stepRun.status, "pending")));
        return {
          status: "failed",
          outcome: null,
          error: `Step ${i + 1} (${step.label}) failed: ${message}`,
        };
      }
    }
    return { status: "succeeded", outcome, error: null };
  };
  if (!x.dryRun) return loop(d.db);
  // Read only, and rolled back whatever happened: a dry run leaves the trace and nothing else.
  const result: { done: Done | null } = { done: null };
  await oneDryRunAtATime(() =>
    d.db
      .transaction(
        async (tx) => {
          result.done = await loop(tx);
          throw ROLLBACK;
        },
        { accessMode: "read only" },
      )
      .catch((err: unknown) => {
        if (err !== ROLLBACK) throw err;
      }),
  );
  return result.done ?? { status: "failed", outcome: null, error: "The dry run did not finish" };
}

/**
 * Dry runs in one process take turns. Each holds a connection for its read-only transaction
 * and takes a second to save its trace; many at once could hold the whole pool, each waiting
 * for a connection another is holding. One at a time, a dry run needs two connections.
 */
let dryRuns: Promise<unknown> = Promise.resolve();
function oneDryRunAtATime<T>(dryRun: () => Promise<T>): Promise<T> {
  const mine = dryRuns.then(dryRun, dryRun);
  dryRuns = mine.catch(() => {});
  return mine;
}

/** Starts a run and waits for it: the run and what it did, or would do. */
export function runAutomation(
  d: AutomationEngineDeps,
  slug: string,
  o: RunOptions,
): Promise<RunResult> {
  return start(d, definitionOf(d, slug), o, null);
}

/** The same steps with nothing changed: what a live run would do right now. */
export function dryRunAutomation(
  d: AutomationEngineDeps,
  slug: string,
  input: unknown,
  actorUserId: string | null,
): Promise<RunResult> {
  return runAutomation(d, slug, { input, dryRun: true, trigger: "dry_run", actorUserId });
}

/**
 * Starts a child run that takes the parent's saved outputs for steps 0 to K-1, marked
 * reused, and runs step K and the ones after it. K is the first step that did not succeed
 * unless the caller names one. A dry run is only retried dry: what its steps planned was
 * never done, so a live run cannot build on it. A run that succeeded is only retried dry
 * too, and a run made before the automation's code changed is not retried at all.
 */
export async function retryRunFromStep(
  d: AutomationEngineDeps,
  runId: string,
  o: {
    readonly fromStepIndex?: number | undefined;
    readonly dryRun?: boolean | undefined;
    readonly actorUserId: string | null;
  },
): Promise<RunResult> {
  const [parent] = await d.db.select().from(run).where(eq(run.id, runId));
  if (!parent) throw new NotFoundError("request.route_not_found", { message: "Run not found" });
  const def = definitionOf(d, parent.automationSlug);
  const conflict = (message: string) => new ConflictError("request.invalid", { message });
  if (parent.status === "queued" || parent.status === "running")
    throw conflict("This run has not finished yet");
  const dryRun = o.dryRun ?? parent.dryRun;
  if (parent.dryRun && !dryRun)
    throw conflict("A dry run can only be retried as a dry run. Start a live run instead.");
  // The saved results were made by the steps as they were then: they are not handed to
  // steps that changed since.
  if (parent.codeHash !== def.codeHash)
    throw conflict("This automation changed since the run. Start a new run.");
  // A live retry is for what did not finish. Run live again, a run that succeeded would do
  // its work twice, on results as old as the run.
  if (!dryRun && parent.status === "succeeded")
    throw conflict("This run succeeded. Start a new run, or retry it as a dry run.");
  const steps = await d.db
    .select()
    .from(stepRun)
    .where(eq(stepRun.runId, runId))
    .orderBy(asc(stepRun.stepIndex));
  const kept = (s: StepRow | undefined) =>
    s !== undefined && (s.status === "succeeded" || s.status === "reused") && s.outputJson !== null;
  const firstOpen = steps.findIndex((s) => !kept(s));
  const from = o.fromStepIndex ?? (firstOpen === -1 ? 0 : firstOpen);
  if (!Number.isInteger(from) || from < 0 || from >= def.steps.length)
    throw new BadRequestError("request.invalid", {
      message: `from_step_index is 0 to ${def.steps.length - 1}`,
    });
  for (let i = 0; i < from; i++)
    if (!kept(steps[i]))
      throw conflict(`Step ${i + 1} has no saved result, so the retry starts at step ${i + 1}`);
  return start(
    d,
    def,
    {
      input: parent.inputJson,
      dryRun,
      trigger: "retry",
      actorUserId: o.actorUserId,
    },
    { parent, steps, from },
  );
}

// ── the schedule ──────────────────────────────────────────────────────────────

/**
 * One pass of the schedule: claims the automations whose next run is due, moves each to its
 * following slot and runs it. A slot is claimed under a row lock and keyed, so two workers
 * never run the same one; a slot missed while no worker ran is not caught up.
 */
export async function runDueAutomations(
  d: AutomationEngineDeps,
): Promise<{ started: number; skipped: number }> {
  const now = clockOf(d);
  await reapStaleRuns(d);
  const slugs = known(d).map((a) => a.slug);
  if (!slugs.length) return { started: 0, skipped: 0 };
  const due = await d.db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(definition)
      .where(
        and(
          eq(definition.enabled, true),
          lte(definition.nextRunAt, now),
          inArray(definition.slug, slugs),
        ),
      )
      .orderBy(asc(definition.nextRunAt))
      .limit(20)
      .for("update", { skipLocked: true });
    for (const r of rows) {
      const schedule = r.scheduleOverride ?? r.defaultSchedule;
      // A schedule staff saved was checked then; one that no longer parses stops, not loops.
      const planned = schedule ? scheduleNext(schedule, r.timezone, now) : null;
      await tx
        .update(definition)
        .set({ nextRunAt: planned && "next" in planned ? planned.next : null })
        .where(eq(definition.slug, r.slug));
    }
    return rows.map((r) => ({ slug: r.slug, slot: r.nextRunAt }));
  });
  let started = 0;
  for (const { slug, slot } of due) {
    try {
      await runAutomation(d, slug, {
        dryRun: false,
        trigger: "schedule",
        actorUserId: null,
        idempotencyKey: `schedule:${slot?.toISOString() ?? now.toISOString()}`,
      });
      started++;
    } catch (err) {
      // Still running from the slot before, or it could not start: this slot is skipped.
      d.logger?.warn({ err, automation: slug }, "scheduled automation not started");
    }
  }
  return { started, skipped: due.length - started };
}

/** The worker's pass, for its minute timer: the definitions are written once, then what is due runs. */
export function automationsTick(d: AutomationEngineDeps) {
  const ready = syncedOnce(d.db, known(d), d.now);
  return async () => {
    await ready();
    return runDueAutomations(d);
  };
}
