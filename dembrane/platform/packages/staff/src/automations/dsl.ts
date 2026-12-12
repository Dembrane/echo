import { createHash } from "node:crypto";
import type { Db } from "@dembrane/db";
import { z } from "zod";
import { type CommunicationsContext, isTimeZone } from "../communications-engine";

/**
 * How a staff automation is written. An automation is a typed definition in code: a slug, a
 * trigger, a zod schema for its input and an ordered list of steps. Each step is a function
 * that returns plain JSON; the engine saves that JSON after the step and hands exactly the
 * saved value to the steps that follow, so a retry that starts from step K sees what the
 * first run saw. The last step returns the outcome: what was done, or in a dry run what
 * would be done.
 *
 * Automations work on dembrane's own records only: accounts, billing, support metadata,
 * email flows, training and staff access. What customers record in their projects is out of
 * reach here, and a test fails if this folder names any of those tables.
 */

export const WORKFLOW_DOMAINS = [
  "support",
  "sales",
  "communications",
  "renewals",
  "accounting",
  "analytics",
  "access",
  "gtm",
] as const;
export type WorkflowDomain = (typeof WORKFLOW_DOMAINS)[number];

export const STEP_KINDS = [
  "trigger",
  "query",
  "branch",
  "for_each",
  "action",
  "delay",
  "approval",
  "notify",
] as const;
export type AutomationStepKind = (typeof STEP_KINDS)[number];

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/** A step as the dashboard draws it. Steps run in the order they are listed. */
export interface AutomationStepDef {
  readonly key: string;
  readonly label: string;
  readonly kind: AutomationStepKind;
  readonly description?: string;
  /** True when running the step twice changes nothing more than running it once. */
  readonly idempotent?: boolean;
}

/** One thing an automation did, or in a dry run would do. Ids and counts, never free text. */
export type OutcomeItem = {
  label: string;
  entity_id: string | null;
  action: string;
  detail: string | null;
};

/** What the last step of every automation returns. */
export type Outcome = {
  /** False in a dry run, and whenever nothing needed doing. */
  applied: boolean;
  summary: string;
  affected_count: number;
  items: OutcomeItem[];
};

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Conn = Db | Tx;

/** What a step may reach besides the database. */
export interface AutomationServices {
  /**
   * The email engine's context; null where email communications are not set up. In a dry
   * run its database is the run's read-only transaction and its mailer refuses to send.
   */
  readonly communications: CommunicationsContext | null;
}

export interface StepContext<I> {
  /** In a dry run this is a read-only transaction: Postgres refuses any write. */
  readonly db: Conn;
  readonly now: Date;
  readonly dryRun: boolean;
  readonly input: I;
  readonly runId: string;
  /** Directus user id of the staff member who started the run; null for the schedule. */
  readonly actorUserId: string | null;
  readonly services: AutomationServices;
  /** A line for the step's log in the run trace. Ids and counts only. */
  log(line: string): void;
}

/** A step with its function, as the engine runs it. */
export interface StepImpl extends AutomationStepDef {
  // A method, not a function property, so each step keeps its own input and state types.
  run(ctx: StepContext<unknown>, prev: Record<string, JsonObject>): Promise<JsonObject>;
}

type NoSteps = Record<never, never>;

/** Builds the step list. `prev` in each step is typed by the steps before it. */
export class Steps<I, S extends Record<string, JsonObject>> {
  private constructor(readonly list: readonly StepImpl[]) {}

  static start<I>(): Steps<I, NoSteps> {
    return new Steps<I, NoSteps>([]);
  }

  step<K extends string, O extends JsonObject>(
    def: AutomationStepDef & { readonly key: K },
    run: (ctx: StepContext<I>, prev: S) => Promise<O>,
  ): Steps<I, S & Record<K, O>> {
    return new Steps<I, S & Record<K, O>>([...this.list, { ...def, run }]);
  }

  /** The closing step, which returns the outcome. */
  last(
    def: AutomationStepDef,
    run: (ctx: StepContext<I>, prev: S) => Promise<Outcome>,
  ): SealedSteps {
    return { sealed: true, list: [...this.list, { ...def, run }] };
  }
}

export interface SealedSteps {
  readonly sealed: true;
  readonly list: readonly StepImpl[];
}

export type AutomationTrigger =
  | {
      readonly kind: "schedule";
      /** Five fields: minute, hour, day of month, month, day of week. */
      readonly cron: string;
      /** IANA name; Europe/Amsterdam when left out. Staff can change it per automation. */
      readonly timezone?: string;
    }
  | { readonly kind: "manual" }
  | { readonly kind: "event"; readonly event: string };

type InputSchema = z.ZodType<Record<string, unknown>>;

export interface AutomationSpec<S extends InputSchema> {
  /** Lowercase words joined by dashes. It is the row's key, so it never changes. */
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly domain: WorkflowDomain;
  readonly trigger: AutomationTrigger;
  /** Path of the file that defines it, from the repository root. */
  readonly sourceFile: string;
  readonly input: S;
  readonly steps: (s: Steps<z.output<S>, NoSteps>) => SealedSteps;
}

export interface AutomationDefinition {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly workflowDomain: WorkflowDomain;
  readonly triggerKind: AutomationTrigger["kind"];
  readonly eventName: string | null;
  readonly defaultSchedule: string | null;
  readonly timezone: string;
  readonly sourceFile: string;
  readonly input: InputSchema;
  readonly steps: readonly StepImpl[];
  /** The steps without their functions: what is stored and drawn. */
  readonly stepDefs: readonly AutomationStepDef[];
  /** JSON Schema of the input, from the zod schema, so the run form matches the validator. */
  readonly inputSchemaJson: Record<string, unknown>;
  /** SHA-256 of the slug, steps, input schema and default schedule. */
  readonly codeHash: string;
}

export const DEFAULT_TIMEZONE = "Europe/Amsterdam";
const SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;
const STEP_KEY = /^[a-z][a-z0-9_]{1,47}$/;

/** Checks a definition when the module loads, so a mistake fails the tests and never a run. */
export function defineAutomation<S extends InputSchema>(
  spec: AutomationSpec<S>,
): AutomationDefinition {
  const fail = (message: string): never => {
    throw new Error(`automation ${spec.slug}: ${message}`);
  };
  if (!SLUG.test(spec.slug) || spec.slug.length > 64)
    fail("the slug is lowercase words joined by dashes");
  if (!spec.slug.startsWith(`${spec.domain === "communications" ? "comms" : spec.domain}-`))
    fail("the slug starts with its workflow domain");
  const steps = spec.steps(Steps.start<z.output<S>>()).list;
  if (steps.length < 2) fail("needs at least two steps");
  const seen = new Set<string>();
  for (const s of steps) {
    if (!STEP_KEY.test(s.key)) fail(`step key ${s.key} is lowercase letters, digits, underscores`);
    if (seen.has(s.key)) fail(`step key ${s.key} is used twice`);
    seen.add(s.key);
  }
  const trigger = spec.trigger;
  const timezone = (trigger.kind === "schedule" && trigger.timezone) || DEFAULT_TIMEZONE;
  if (!isTimeZone(timezone)) fail(`unknown timezone ${timezone}`);
  const defaultSchedule = trigger.kind === "schedule" ? trigger.cron : null;
  if (defaultSchedule !== null) {
    const problem = cronProblem(defaultSchedule, timezone);
    if (problem) fail(problem);
  }
  const stepDefs = steps.map(
    (s): AutomationStepDef => ({
      key: s.key,
      label: s.label,
      kind: s.kind,
      ...(s.description !== undefined && { description: s.description }),
      ...(s.idempotent !== undefined && { idempotent: s.idempotent }),
    }),
  );
  // Defaults count as optional in the form: io "input" is what a caller may send.
  const inputSchemaJson = z.toJSONSchema(spec.input, {
    io: "input",
    unrepresentable: "any",
  }) as Record<string, unknown>;
  const codeHash = createHash("sha256")
    .update(
      JSON.stringify({
        slug: spec.slug,
        steps: stepDefs,
        schema: inputSchemaJson,
        defaultSchedule,
      }),
    )
    .digest("hex");
  return {
    slug: spec.slug,
    name: spec.name,
    description: spec.description,
    workflowDomain: spec.domain,
    triggerKind: trigger.kind,
    eventName: trigger.kind === "event" ? trigger.event : null,
    defaultSchedule,
    timezone,
    sourceFile: spec.sourceFile,
    input: spec.input,
    steps,
    stepDefs,
    inputSchemaJson,
    codeHash,
  };
}

// ── cron ──────────────────────────────────────────────────────────────────────

export interface Cron {
  readonly minute: ReadonlySet<number>;
  readonly hour: ReadonlySet<number>;
  readonly dayOfMonth: ReadonlySet<number>;
  readonly month: ReadonlySet<number>;
  /** 0 is Sunday. */
  readonly dayOfWeek: ReadonlySet<number>;
  /** True when the field is `*`: with both days restricted, either one matching is enough. */
  readonly anyDayOfMonth: boolean;
  readonly anyDayOfWeek: boolean;
}

const CRON_FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day of week", min: 0, max: 7 },
] as const;
const CRON_PART = /^(?:(\*)|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/;

function cronField(raw: string, f: (typeof CRON_FIELDS)[number]): Set<number> {
  const out = new Set<number>();
  for (const part of raw.split(",")) {
    const m = CRON_PART.exec(part);
    if (!m) throw new Error(`cron ${f.name} "${raw}" is not a number, range, list or step`);
    const step = m[4] === undefined ? 1 : Number(m[4]);
    const lo = m[1] ? f.min : Number(m[2]);
    // "5/15" runs from 5 to the end; "5" alone is only 5.
    const hi = m[1] || (m[3] === undefined && m[4] !== undefined) ? f.max : Number(m[3] ?? m[2]);
    if (step < 1 || lo < f.min || hi > f.max || lo > hi)
      throw new Error(`cron ${f.name} "${raw}" is outside ${f.min}-${f.max}`);
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

/** Parses a strict five-field cron: numbers, ranges, lists and steps; no names, no seconds. */
export function parseCron(expr: string): Cron {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5 || expr.length > 120)
    throw new Error("cron needs five fields: minute hour day-of-month month day-of-week");
  const [minute, hour, dayOfMonth, month, dayOfWeek] = CRON_FIELDS.map((f, i) =>
    cronField(fields[i] as string, f),
  ) as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>];
  return {
    minute,
    hour,
    dayOfMonth,
    month,
    dayOfWeek: new Set([...dayOfWeek].map((d) => d % 7)),
    anyDayOfMonth: (fields[2] as string).startsWith("*"),
    anyDayOfWeek: (fields[4] as string).startsWith("*"),
  };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// Five years of hours: enough for "29 February", and a bound on a schedule that never fires.
const MAX_CRON_HOURS = 5 * 366 * 24;
// The most days each month ever has: 29 February comes, 31 February never does.
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * False for a cron that names only dates no calendar has (31 February, 31 April). With the
 * day of week restricted too, either one matching is enough, and every weekday comes.
 */
const hasPossibleDate = (cron: Cron): boolean =>
  cron.anyDayOfMonth ||
  !cron.anyDayOfWeek ||
  [...cron.month].some((m) =>
    [...cron.dayOfMonth].some((day) => day <= (DAYS_IN_MONTH[m - 1] ?? 0)),
  );

/**
 * The first minute after `after` that the cron matches in `timezone`; null when it never
 * does (31 February), which is answered at once: no clock is read for a date that cannot
 * come. It reads the wall clock of every candidate, so daylight saving needs no special
 * case: a time the clock skips is skipped, a time it repeats fires on the first.
 */
export function nextCronRun(cron: Cron, timezone: string, after: Date): Date | null {
  if (!hasPossibleDate(cron)) return null;
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
  });
  const wallClock = (t: number) => {
    const parts = format.formatToParts(new Date(t));
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return {
      month: Number(part("month")),
      day: Number(part("day")),
      hour: Number(part("hour")),
      minute: Number(part("minute")),
      weekday: WEEKDAYS.indexOf(part("weekday")),
    };
  };
  const dayMatches = (day: number, weekday: number) => {
    const dom = cron.dayOfMonth.has(day);
    const dow = cron.dayOfWeek.has(weekday);
    if (cron.anyDayOfMonth) return dow;
    if (cron.anyDayOfWeek) return dom;
    return dom || dow;
  };
  let t = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000;
  // ponytail: a day or month that does not match is skipped an hour at a time (at most
  // 44,000 steps for a yearly cron); skip by day if a schedule is ever computed in a hot path.
  for (let hours = 0; hours < MAX_CRON_HOURS; ) {
    const c = wallClock(t);
    if (!cron.month.has(c.month) || !dayMatches(c.day, c.weekday) || !cron.hour.has(c.hour)) {
      t += (60 - c.minute) * 60_000;
      hours++;
    } else if (!cron.minute.has(c.minute)) t += 60_000;
    else return new Date(t);
  }
  return null;
}

/**
 * When a schedule fires next after `after`, or why the cron or timezone cannot be used, in
 * words staff can act on. One pass does both: a sparse schedule (29 February) is a long
 * look ahead, so whoever needs the check and the time asks once.
 */
export function scheduleNext(
  expr: string,
  timezone: string,
  after: Date,
): { readonly next: Date } | { readonly problem: string } {
  if (!isTimeZone(timezone)) return { problem: `Unknown timezone ${timezone}` };
  try {
    const next = nextCronRun(parseCron(expr), timezone, after);
    return next ? { next } : { problem: "This schedule never fires" };
  } catch (err) {
    return { problem: err instanceof Error ? err.message : "Invalid cron" };
  }
}

/** Why a cron or timezone cannot be used; null when it is fine. */
export function cronProblem(expr: string, timezone: string): string | null {
  const checked = scheduleNext(expr, timezone, new Date());
  return "problem" in checked ? checked.problem : null;
}

/** When a schedule fires next. The caller has checked the cron with cronProblem. */
export function nextRunAt(expr: string, timezone: string, after: Date): Date | null {
  return nextCronRun(parseCron(expr), timezone, after);
}

// ── what may be saved in a run trace ───────────────────────────────────────────

const SECRET_KEY = /token|secret|password|authorization|api_?key|cookie|private_?key|signature/i;
// Read each possible local part once. Mask before truncation even if the domain is incomplete.
const ADDRESS_PART = /[\p{L}\p{M}\p{N}.!#$%&'*+/=?^_`{|}~-]+/gu;
const MAX_STRING = 2_000;
const MAX_ITEMS = 500;
export const MAX_TRACE_BYTES = 256 * 1024;

/**
 * What a step returned or logged, made safe to keep and to show: values under a key that
 * names a credential are redacted, email addresses are masked, long strings and long lists
 * are cut. Steps are written to return ids and counts, so this changes nothing in a
 * well-behaved step; it is the net under the ones that are not. The engine hands the steps
 * that follow this cleaned value, never the raw one, so nothing is used that is not saved.
 */
export function traceSafe(value: unknown, depth = 0): Json {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const masked = value.includes("@")
      ? value.replace(ADDRESS_PART, (part, offset: number) =>
          value[offset + part.length] === "@" ? `${part.match(/^./u)?.[0]}***` : part,
        )
      : value;
    return masked.length > MAX_STRING ? `${masked.slice(0, MAX_STRING)}…` : masked;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (depth > 12) return null;
  if (Array.isArray(value)) return value.slice(0, MAX_ITEMS).map((v) => traceSafe(v, depth + 1));
  if (typeof value === "object") {
    // Define own data properties, including "__proto__", on a JSON value Drizzle accepts.
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        SECRET_KEY.test(k) ? "[redacted]" : traceSafe(v, depth + 1),
      ]),
    );
  }
  return null;
}

/** A step's output as it is saved; throws when it is too large to checkpoint. */
export function traceSafeObject(value: unknown): JsonObject {
  const safe = traceSafe(value);
  const out = safe !== null && typeof safe === "object" && !Array.isArray(safe) ? safe : {};
  if (JSON.stringify(out).length > MAX_TRACE_BYTES)
    throw new Error("The step returned more than 256 KB; return ids and counts, and cap lists");
  return out;
}

/** A stable uuid for a name, so the same finding never makes a second row. */
export function stableId(name: string): string {
  const h = createHash("sha256").update(name).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
