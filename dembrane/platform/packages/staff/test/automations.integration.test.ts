import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DrizzleStaffAudit, NEVER_API_KEY_POLICIES, STAFF_POLICIES } from "@dembrane/access";
import { newId, PlatformError } from "@dembrane/core";
import { connect, createDb, migrate, schema } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { MemoryMailer } from "@dembrane/mail";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import type postgres from "postgres";
import { z } from "zod";
import {
  AUTOMATIONS,
  type AutomationDefinitionDto,
  type AutomationEngineDeps,
  type AutomationRunDto,
  automationsTick,
  communicationsSecrets,
  createStaffAutomationsRoutes,
  createStaffGovernanceRoutes,
  defineAutomation,
  dryRunAutomation,
  findUsableStaffKey,
  GrantError,
  hashStaffKey,
  type ImpactDto,
  type OpenProposalTicket,
  retryRunFromStep,
  runAutomation,
  runDueAutomations,
  type StaffApiKeyRow,
  staffGrants,
  staffKeyStorage,
  syncAutomationsToDb,
  WORKFLOW_DOMAINS,
} from "../src";
import {
  cronProblem,
  nextCronRun,
  parseCron,
  STEP_KINDS,
  stableId,
  traceSafe,
} from "../src/automations/dsl";
import { MAX_DRY_RUNS_IN_LINE, patchAutomation, STALE_RUN_MS } from "../src/automations/engine";
import { PROPOSAL_LIMIT } from "../src/automations/routes";
import { staffGovernanceStorage } from "../src/governance-storage";

const SRC = join(import.meta.dir, "../src/automations");
const SOURCE_PREFIX = "dembrane/platform/packages/staff/src/automations/";

// ── no database ───────────────────────────────────────────────────────────────

describe("automations keep to dembrane's own records", () => {
  // What customers record and the people in their projects: never an automation's to read.
  const FORBIDDEN =
    /conversation|project_report_notification_participants|participant_email|project_chat|project_context|account_room_view_event/i;

  test("no file under automations/ names a customer content table", () => {
    const files = readdirSync(SRC, { recursive: true })
      .map(String)
      .filter((f) => f.endsWith(".ts"));
    expect(files.sort()).toEqual(["dsl.ts", "engine.ts", "registry.ts", "routes.ts"]);
    const hits = files.flatMap((f) =>
      readFileSync(join(SRC, f), "utf8")
        .split("\n")
        .flatMap((line, i) => (FORBIDDEN.test(line) ? [`${f}:${i + 1}: ${line.trim()}`] : [])),
    );
    expect(hits).toEqual([]);
  });

  test("the check itself catches what it is for and lets the rest through", () => {
    for (const bad of [
      "select * from conversation c",
      "schema.project_report_notification_participants",
      "c.participant_email",
      // Written in two parts so the package map does not read it as an import of this test.
      `the ${"@dembrane"}/conversations package`,
      "from account_room_view_event",
    ])
      expect(FORBIDDEN.test(bad)).toBe(true);
    for (const fine of ["from support_ticket k", "billing_account", "email_flow", "staff_api_key"])
      expect(FORBIDDEN.test(fine)).toBe(false);
  });
});

describe("the registry", () => {
  const SLUGS = [
    "support-sla-escalation",
    "support-stale-ticket-nudge",
    "sales-offer-expiry-reminder",
    "sales-dataroom-followup",
    "sales-post-signing-welcome",
    "sales-account-task-reminders",
    "comms-org-onboarding-drip",
    "comms-legal-update-draft",
    "renewals-plan-expiry-nudge",
    "renewals-compliance-expiry-alert",
    "renewals-training-cert-expiry",
    "accounting-overdue-invoice-dunning",
    "accounting-mrr-monthly-snapshot",
    "accounting-recording-overage-alerts",
    "analytics-negative-feedback-digest",
    "analytics-ai-cost-alerts",
    "access-expiring-api-keys-notice",
    "gtm-expansion-signal",
    "gtm-partner-enablement-stalled",
    "gtm-content-distribution-nudge",
  ];

  test("twenty policy automations, every workflow domain, each slug once", () => {
    expect(AUTOMATIONS.map((a) => a.slug)).toEqual(SLUGS);
    expect([...new Set(AUTOMATIONS.map((a) => a.workflowDomain))].sort()).toEqual(
      [...WORKFLOW_DOMAINS].sort(),
    );
  });

  test("each has real steps, an input the schedule can run with nothing, and a JSON Schema of it", () => {
    for (const a of AUTOMATIONS) {
      expect(a.steps.length).toBeGreaterThanOrEqual(2);
      expect(a.steps.every((s) => (STEP_KINDS as readonly string[]).includes(s.kind))).toBe(true);
      // The step that does the work comes last, and is one that changes or tells something.
      expect(["action", "notify"]).toContain(a.steps.at(-1)?.kind as string);
      expect(a.input.safeParse({}).success).toBe(true);
      expect(a.inputSchemaJson).toMatchObject({ type: "object" });
      expect(a.codeHash).toMatch(/^[0-9a-f]{64}$/);
      expect(a.name.length).toBeGreaterThan(5);
      expect(a.description.length).toBeGreaterThan(40);
      if (a.triggerKind === "schedule")
        expect(cronProblem(a.defaultSchedule ?? "", a.timezone)).toBeNull();
      else expect(a.defaultSchedule).toBeNull();
    }
  });

  test("no input field is named like a credential: the trace would redact it", () => {
    for (const a of AUTOMATIONS) {
      const properties = (a.inputSchemaJson.properties ?? {}) as Record<string, unknown>;
      expect(traceSafe(Object.fromEntries(Object.keys(properties).map((k) => [k, 1])))).toEqual(
        Object.fromEntries(Object.keys(properties).map((k) => [k, 1])),
      );
    }
  });

  test("the source file each names exists in the repository", () => {
    for (const a of AUTOMATIONS) {
      expect(a.sourceFile.startsWith(SOURCE_PREFIX)).toBe(true);
      expect(existsSync(join(SRC, a.sourceFile.slice(SOURCE_PREFIX.length)))).toBe(true);
    }
  });

  test("the lists the database constrains are the lists the code uses", () => {
    expect([...schema.AUTOMATION_LISTS.domain]).toEqual([...WORKFLOW_DOMAINS]);
  });
});

describe("defineAutomation", () => {
  const spec = (over: { cron?: string; label?: string; slug?: string } = {}) => ({
    slug: over.slug ?? "support-test-definition",
    name: "A test definition",
    description: "Only here to be defined.",
    domain: "support" as const,
    trigger: { kind: "schedule" as const, cron: over.cron ?? "0 8 * * 1-5" },
    sourceFile: "packages/staff/test/automations.integration.test.ts",
    input: z.object({ days: z.number().int().min(1).default(3) }),
    steps: (s: Parameters<Parameters<typeof defineAutomation>[0]["steps"]>[0]) =>
      s
        .step({ key: "find", label: over.label ?? "Find", kind: "query" }, async () => ({ n: 1 }))
        .last({ key: "act", label: "Act", kind: "action" }, async () => ({
          applied: false,
          summary: "nothing",
          affected_count: 0,
          items: [],
        })),
  });

  test("the hash is the same for the same definition and moves with its steps and schedule", () => {
    const a = defineAutomation(spec());
    expect(defineAutomation(spec()).codeHash).toBe(a.codeHash);
    expect(defineAutomation(spec({ label: "Search" })).codeHash).not.toBe(a.codeHash);
    expect(defineAutomation(spec({ cron: "0 9 * * 1-5" })).codeHash).not.toBe(a.codeHash);
    // SHA-256 of the slug, the steps, the input's JSON Schema and the default schedule.
    expect(a.codeHash).toBe(
      createHash("sha256")
        .update(
          JSON.stringify({
            slug: a.slug,
            steps: a.stepDefs,
            schema: a.inputSchemaJson,
            defaultSchedule: a.defaultSchedule,
          }),
        )
        .digest("hex"),
    );
  });

  test("the input's JSON Schema comes from the zod schema: a default is optional to send", () => {
    expect(defineAutomation(spec()).inputSchemaJson).toMatchObject({
      type: "object",
      properties: { days: { type: "integer", minimum: 1, default: 3 } },
    });
    expect(defineAutomation(spec()).inputSchemaJson.required ?? []).toEqual([]);
  });

  test("a bad cron, a slug outside its domain and a repeated step key fail when defined", () => {
    expect(() => defineAutomation(spec({ cron: "61 * * * *" }))).toThrow(/minute/);
    expect(() => defineAutomation(spec({ cron: "0 8 * *" }))).toThrow(/five fields/);
    expect(() => defineAutomation(spec({ cron: "0 0 31 2 *" }))).toThrow(/never fires/);
    expect(() => defineAutomation(spec({ slug: "sales-test-definition" }))).toThrow(/domain/);
    expect(() =>
      defineAutomation({
        ...spec(),
        steps: (s) =>
          s
            .step({ key: "same", label: "One", kind: "query" }, async () => ({ n: 1 }))
            .last({ key: "same", label: "Two", kind: "action" }, async () => ({
              applied: false,
              summary: "",
              affected_count: 0,
              items: [],
            })),
      }),
    ).toThrow(/used twice/);
  });
});

/** How often the clock of a timezone is read while `work` runs. */
const clockReads = async (work: () => unknown) => {
  const real = Intl.DateTimeFormat.prototype.formatToParts;
  let reads = 0;
  Intl.DateTimeFormat.prototype.formatToParts = function (...args) {
    reads++;
    return real.apply(this, args);
  };
  try {
    await work();
  } finally {
    Intl.DateTimeFormat.prototype.formatToParts = real;
  }
  return reads;
};

describe("cron", () => {
  const next = (expr: string, tz: string, after: string) =>
    nextCronRun(parseCron(expr), tz, new Date(after))?.toISOString();

  test("the next run is read on the wall clock of the timezone, summer and winter", () => {
    expect(next("*/10 * * * *", "UTC", "2026-12-09T10:03:10Z")).toBe("2026-12-09T10:10:00.000Z");
    expect(next("0 8 * * *", "Europe/Amsterdam", "2026-12-09T10:00:00Z")).toBe(
      "2026-12-10T07:00:00.000Z",
    );
    expect(next("0 8 * * *", "Europe/Amsterdam", "2026-07-01T10:00:00Z")).toBe(
      "2026-07-02T06:00:00.000Z",
    );
    expect(next("0 7 * * 1-5", "Europe/Amsterdam", "2026-12-11T12:00:00Z")).toBe(
      "2026-12-14T06:00:00.000Z",
    );
    expect(next("0 6 1 * *", "UTC", "2026-12-09T00:00:00Z")).toBe("2027-01-01T06:00:00.000Z");
  });

  test("a time the clock skips is skipped; one it repeats fires once, the first time", () => {
    // 28 March 2027: 02:00 becomes 03:00 in Amsterdam, so 02:30 next exists the day after.
    expect(next("30 2 * * *", "Europe/Amsterdam", "2027-03-27T12:00:00Z")).toBe(
      "2027-03-29T00:30:00.000Z",
    );
    // 25 October 2026: 02:30 happens twice.
    expect(next("30 2 * * *", "Europe/Amsterdam", "2026-10-24T12:00:00Z")).toBe(
      "2026-10-25T00:30:00.000Z",
    );
    expect(next("15 0 * * *", "Europe/Amsterdam", "2027-03-27T23:20:00Z")).toBe(
      "2027-03-28T22:15:00.000Z",
    );
  });

  test("day of month and day of week together mean either; 7 is Sunday; 29 February waits", () => {
    expect(next("0 0 13 * 5", "UTC", "2026-12-09T00:00:00Z")).toBe("2026-12-11T00:00:00.000Z");
    expect(next("0 9 * * 7", "UTC", "2026-12-09T00:00:00Z")).toBe("2026-12-13T09:00:00.000Z");
    expect(next("0 0 29 2 *", "UTC", "2026-12-09T00:00:00Z")).toBe("2028-02-29T00:00:00.000Z");
    expect([...parseCron("5/15 * * * *").minute]).toEqual([5, 20, 35, 50]);
  });

  test("a date no calendar has is refused at once, without reading five years of hours", async () => {
    const never = ["0 0 31 2 *", "0 0 30,31 2 *", "59 23 31 2,4,6,9,11 *", "*/5 * 30-31 2 *"];
    const reads = await clockReads(() => {
      for (const expr of never) {
        expect([expr, cronProblem(expr, "Europe/Amsterdam")]).toEqual([
          expr,
          "This schedule never fires",
        ]);
        expect(nextCronRun(parseCron(expr), "UTC", new Date("2026-12-09T00:00:00Z"))).toBeNull();
      }
    });
    expect(reads).toBe(0);
    // A date that comes, however rarely, still does; so does one that a weekday can stand in for.
    expect(next("0 0 29 2 *", "UTC", "2026-12-09T00:00:00Z")).toBe("2028-02-29T00:00:00.000Z");
    expect(next("0 0 31 1,2 *", "UTC", "2026-12-09T00:00:00Z")).toBe("2027-01-31T00:00:00.000Z");
    expect(next("0 0 30 2,4 *", "UTC", "2026-12-09T00:00:00Z")).toBe("2027-04-30T00:00:00.000Z");
    expect(next("0 0 31 2 1", "UTC", "2026-12-09T00:00:00Z")).toBe("2027-02-01T00:00:00.000Z");
  });

  test("only five numeric fields in range are a cron, in a timezone that exists", () => {
    expect(cronProblem("5/15 8-10 1,15 */2 1-5", "Europe/Amsterdam")).toBeNull();
    for (const bad of ["* * * *", "60 * * * *", "*/0 * * * *", "MON * * * *", "* * * * * *", ""])
      expect(cronProblem(bad, "UTC")).not.toBeNull();
    expect(cronProblem("0 0 31 2 *", "UTC")).toBe("This schedule never fires");
    expect(cronProblem("0 8 * * *", "Mars/Olympus")).toBe("Unknown timezone Mars/Olympus");
  });
});

describe("what a run trace may hold", () => {
  test("credentials are redacted by key, addresses masked, dates made text, long values cut", () => {
    expect(
      traceSafe({
        token: "dmb_sk_secret",
        nested: { api_key: "k", Authorization: "Bearer x", ids: ["a"] },
        note: "Write to jan.de.vries@example.org today",
        when: new Date("2026-01-01T00:00:00Z"),
        n: 2,
        big: 10n,
        missing: undefined,
      }),
    ).toEqual({
      token: "[redacted]",
      nested: { api_key: "[redacted]", Authorization: "[redacted]", ids: ["a"] },
      note: "Write to j***@example.org today",
      when: "2026-01-01T00:00:00.000Z",
      n: 2,
      big: "10",
      missing: null,
    });
    expect(String(traceSafe("x".repeat(5_000))).length).toBe(2_001);
    expect((traceSafe(Array.from({ length: 900 }, (_, i) => i)) as unknown[]).length).toBe(500);
  });

  test("imported keys remain data through redaction and storage", () => {
    const safe = traceSafe(
      JSON.parse('{"__proto__":{"secret":"private"},"constructor":"value","toString":"label"}'),
    );
    expect(Object.getPrototypeOf(safe)).toBe(Object.prototype);
    expect(Object.hasOwn(safe as object, "__proto__")).toBe(true);
    expect(JSON.parse(JSON.stringify(safe))).toEqual(
      JSON.parse('{"__proto__":{"secret":"[redacted]"},"constructor":"value","toString":"label"}'),
    );
  });

  test("a trace masks whole local parts before truncating a message", () => {
    expect(traceSafe("Élodie+sales@eu.example, o'neil@example.org and Kim@staff.test")).toBe(
      "É***@eu.example, o***@example.org and K***@staff.test",
    );
    const prefix = "A".repeat(1992);
    expect(traceSafe(`${prefix} contact.person@example.org`)).toBe(`${prefix} c***@ex…`);
    expect(traceSafe("Progress 25% today. @support")).toBe("Progress 25% today. @support");
  });

  test("a stable id is a uuid and the same for the same name", () => {
    expect(stableId("a:b")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(stableId("a:b")).toBe(stableId("a:b"));
    expect(stableId("a:b")).not.toBe(stableId("a:c"));
  });
});

// ── on a database ─────────────────────────────────────────────────────────────

// A fresh database with every migration: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `staff_automations_${process.pid}`;

const n = (prefix: string, i: number) =>
  `${prefix}000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const person = (i: number, o: Partial<Signed> = {}): Signed => ({
  appUserId: n("a0", i),
  directusUserId: n("d0", i),
  isStaff: false,
  ...o,
});
/** Who calls, by the `x-as` header. */
const PEOPLE = {
  // A signed-in staff member: every permission.
  admin: person(1, { isStaff: true, staffConfirmed: true, staffPolicies: STAFF_POLICIES }),
  second: person(2, { isStaff: true, staffConfirmed: true, staffPolicies: STAFF_POLICIES }),
  // Reads, switches, dry-runs and proposes; may not start a live run.
  operator: person(3, { staffPolicies: ["staff:automations"] }),
  // Starts live runs and retries, and reads runs; may not change or dry-run.
  runner: person(4, { authKind: "staff_api_key", staffPolicies: ["staff:automations_run"] }),
  // Works on customer accounts: automations and their runs are not theirs to read.
  accounts: person(5, { staffPolicies: ["staff:accounts"] }),
  customer: person(6),
  // Staff with a narrow set of permissions of their own.
  narrow: person(7, {
    isStaff: true,
    staffConfirmed: true,
    staffPolicies: ["staff:grant", "staff:automations"],
  }),
  // A key that somehow came to carry staff:grant.
  key: person(8, {
    staffPolicies: ["staff:grant", "staff:automations"],
    apiKey: { id: n("e0", 1), kind: "staff_api_key" },
  }),
  // Reads the audit log, and so automations and their runs; changes and runs nothing.
  auditor: person(9, { staffPolicies: ["staff:audit"] }),
  // Changes automations and runs them: the two it takes to switch one on or set its schedule.
  scheduler: person(10, {
    isStaff: true,
    staffConfirmed: true,
    staffPolicies: ["staff:automations", "staff:automations_run"],
  }),
} satisfies Record<string, Signed>;
type Who = keyof typeof PEOPLE;

const ORG = n("b0", 1);
const NOW = new Date("2026-12-09T10:00:00Z");
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000).toISOString();

run("automations on a database", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  let app: Hono<Env>;
  let engine: AutomationEngineDeps;
  const mailer = new MemoryMailer();
  const proposals: Parameters<OpenProposalTicket>[0][] = [];

  // A test's own automation, to watch which steps run. `fail` names the step that throws.
  const ran: string[] = [];
  let fail: string | null = null;
  const pipeline = defineAutomation({
    slug: "support-test-pipeline",
    name: "A pipeline to watch",
    description: "Four steps that record that they ran; one can be told to fail.",
    domain: "support",
    trigger: { kind: "manual" },
    sourceFile: "dembrane/platform/packages/staff/test/automations.integration.test.ts",
    input: z.object({ count: z.number().int().min(1).max(10).default(2) }),
    steps: (s) =>
      s
        .step({ key: "load", label: "Load", kind: "query" }, async (ctx) => {
          ran.push("load");
          return { ids: Array.from({ length: ctx.input.count }, (_, i) => `id-${i}`) };
        })
        .step({ key: "plan", label: "Plan", kind: "branch" }, async (ctx, prev) => {
          ran.push("plan");
          ctx.log(`${prev.load.ids.length} planned`);
          return { planned: prev.load.ids.map((id) => `${id}!`) };
        })
        .step({ key: "send", label: "Send", kind: "action" }, async (_ctx, prev) => {
          ran.push("send");
          if (fail === "send") throw new Error("The mail provider timed out after 30 s");
          return { sent: prev.plan.planned };
        })
        .last({ key: "finish", label: "Finish", kind: "notify" }, async (ctx, prev) => {
          ran.push("finish");
          return {
            applied: !ctx.dryRun,
            summary: `${prev.send.sent.length} sent`,
            affected_count: prev.send.sent.length,
            items: prev.send.sent.map((label) => ({
              label,
              entity_id: null,
              action: "send",
              detail: null,
            })),
          };
        }),
  });
  // Writes in whatever mode it runs: a dry run must not let that through.
  const writer = defineAutomation({
    slug: "support-test-writer",
    name: "A step that always writes",
    description: "Its last step inserts a row without asking whether the run is dry.",
    domain: "support",
    trigger: { kind: "manual" },
    sourceFile: "dembrane/platform/packages/staff/test/automations.integration.test.ts",
    input: z.object({}),
    steps: (s) =>
      s
        .step({ key: "ready", label: "Ready", kind: "trigger" }, async () => ({ ok: true }))
        .last({ key: "write", label: "Write", kind: "action" }, async (ctx) => {
          await ctx.db.insert(schema.staff_proposal).values({
            id: newId(),
            source: "test-writer",
            kind: "test",
            title: "Written by a step",
          });
          return { applied: true, summary: "wrote one row", affected_count: 1, items: [] };
        }),
  });
  // Writes through the email engine's database in whatever mode it runs, and tries to send.
  let commsDbIsTheStepsDb: boolean | null = null;
  const commsWriter = defineAutomation({
    slug: "support-test-comms-writer",
    name: "A step that writes through the email engine",
    description: "Its last step inserts a row through the email context without asking first.",
    domain: "support",
    trigger: { kind: "manual" },
    sourceFile: "dembrane/platform/packages/staff/test/automations.integration.test.ts",
    input: z.object({}),
    steps: (s) =>
      s
        .step({ key: "ready", label: "Ready", kind: "trigger" }, async () => ({ ok: true }))
        .last({ key: "write", label: "Write", kind: "action" }, async (ctx) => {
          const comms = ctx.services.communications;
          if (!comms) throw new Error("no email context");
          commsDbIsTheStepsDb = comms.db === ctx.db;
          await comms.db.insert(schema.staff_proposal).values({
            id: newId(),
            source: "test-comms-writer",
            kind: "test",
            title: "Written through the email engine",
          });
          return { applied: true, summary: "wrote one row", affected_count: 1, items: [] };
        }),
  });
  // Returns what no step should: the engine keeps it out of the trace and out of later steps.
  let seenByNext: unknown = null;
  const leaky = defineAutomation({
    slug: "support-test-leaky",
    name: "A step that returns too much",
    description: "Its first step returns a credential and an address.",
    domain: "support",
    trigger: { kind: "manual" },
    sourceFile: "dembrane/platform/packages/staff/test/automations.integration.test.ts",
    input: z.object({}),
    steps: (s) =>
      s
        .step({ key: "leak", label: "Leak", kind: "query" }, async (ctx) => {
          ctx.log("asked jan.de.vries@example.org");
          return { token: "dmb_sk_do_not_keep", who: "jan.de.vries@example.org", count: 1 };
        })
        .last({ key: "use", label: "Use", kind: "action" }, async (_ctx, prev) => {
          seenByNext = prev.leak;
          return { applied: false, summary: "done", affected_count: 0, items: [] };
        }),
  });
  const ALL = [...AUTOMATIONS, pipeline, writer, commsWriter, leaky];

  const databaseUrl = () =>
    `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
  const call = (as: Who | null, method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: {
        ...(as && { "x-as": as }),
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const json = async <T>(res: Response) => (await res.json()) as T;
  const A = "/api/v2/admin/automations";
  const R = "/api/v2/admin/automation-runs";
  const K = "/api/v2/admin/governance/staff-keys";
  /** The first row of a query. Each call runs it: a query object answers once and is then spent. */
  const first = async (
    q: postgres.PendingQuery<postgres.Row[]>,
  ): Promise<Record<string, unknown>> => ({
    ...(await q)[0],
  });
  const audited = async (who: Who) =>
    (
      await sql`select action, permission, target_type, target_id from staff_audit_event
        where staff_user_id = ${PEOPLE[who].directusUserId} order by created_at, id`
    ).map((r) => `${r.permission} ${r.action}${r.target_id ? ` ${r.target_id}` : ""}`);

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = databaseUrl();
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 5 });
    sql = connect(url, { max: 2, onnotice: () => {} });

    const role = n("f0", 1);
    await sql`insert into directus_roles (id, name) values (${role}, 'Administrator')`;
    for (const [name, who] of Object.entries(PEOPLE)) {
      const email = `${name}@dembrane.test`;
      await sql`insert into directus_users (id, email, first_name, last_name, role)
        values (${who.directusUserId}, ${email}, ${name}, 'Tester', ${who.isStaff ? role : null})`;
      await sql`insert into auth_user (id, name, email) values (${who.directusUserId}, ${name}, ${email})`;
      await sql`insert into app_user (id, directus_user_id, email, display_name)
        values (${who.appUserId}, ${who.directusUserId}, ${email}, ${name})`;
    }
    for (const who of [PEOPLE.admin, PEOPLE.second, PEOPLE.narrow]) {
      for (const policy of who.staffPolicies ?? [])
        await sql`insert into staff_policy_grant(id, app_user_id, policy, reason, created_at)
        values(gen_random_uuid(), ${who.appUserId}, ${policy}, 'Synthetic staff permissions', ${at(-1000)})`;
    }
    await sql`insert into org (id, name) values (${ORG}, 'Gemeente Utrecht')`;

    const secrets = communicationsSecrets("test", {});
    if (!secrets) throw new Error("test secrets");
    engine = {
      db: database.db,
      automations: ALL,
      now: () => NOW,
      services: {
        communications: {
          db: database.db,
          mailer,
          secrets,
          apiPublicUrl: "https://api.test",
          dashboardUrl: "https://dash.test",
          now: () => NOW,
          sendingEnabled: true,
        },
      },
    };
    const staffAudit = new DrizzleStaffAudit(database.db);
    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("requestId", "req-automations");
      c.set("principal", PEOPLE[c.req.header("x-as") as Who] ?? null);
      await next();
    });
    app.route(
      "/",
      createStaffAutomationsRoutes({
        db: database.db,
        staffAudit,
        // The clock stands still, so an hour's count is the count of the whole run.
        limiter: new RateLimiter(new MemoryRateCounter(), () => NOW),
        services: engine.services,
        automations: ALL,
        now: () => NOW,
        openProposalTicket: async (ticket) => {
          proposals.push(ticket);
          return {
            id: n("70", proposals.length),
            number: 100 + proposals.length,
            subject: ticket.subject,
          };
        },
      }),
    );
    app.route(
      "/",
      createStaffGovernanceRoutes({
        staffAudit,
        storage: staffGovernanceStorage(database.db),
        keys: staffKeyStorage(database.db),
        clock: () => NOW,
      }),
    );
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json({ code: err.code, detail: err.message }, err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  // ── boot sync ───────────────────────────────────────────────────────────────

  describe("the boot sync", () => {
    test("writes every definition once, switched off, and a second sync changes nothing", async () => {
      expect(await syncAutomationsToDb(database.db, AUTOMATIONS, NOW)).toEqual({
        synced: AUTOMATIONS.length,
      });
      const first = await sql`select slug, enabled, next_run_at, code_hash, updated_at, source_file,
        jsonb_array_length(steps_json) as steps from automation_definition order by slug`;
      expect(first.map((r) => r.slug)).toEqual(AUTOMATIONS.map((a) => a.slug).sort());
      expect(first.every((r) => r.enabled === false && r.next_run_at === null)).toBe(true);
      for (const r of first) {
        const def = AUTOMATIONS.find((a) => a.slug === r.slug);
        expect([r.code_hash, r.steps, r.source_file]).toEqual([
          def?.codeHash,
          def?.steps.length,
          def?.sourceFile,
        ]);
      }
      await syncAutomationsToDb(database.db, AUTOMATIONS, new Date(NOW.getTime() + 60_000));
      const second =
        await sql`select slug, code_hash, updated_at from automation_definition order by slug`;
      expect(second.map((r) => [r.slug, r.code_hash, String(r.updated_at)])).toEqual(
        first.map((r) => [r.slug, r.code_hash, String(r.updated_at)]),
      );
    });

    test("what the code owns is restored; what staff own and the run summary are left alone", async () => {
      const slug = "renewals-plan-expiry-nudge";
      await sql`update automation_definition set name = 'Renamed by hand', steps_json = '[]',
          code_hash = 'stale', input_schema_json = '{}', source_file = 'gone.ts',
          enabled = true, schedule_override = '15 9 * * *', timezone = 'Europe/London',
          run_count = 7, last_run_at = ${at(-60)}, last_status = 'failed',
          next_run_at = ${at(600)}, updated_by = ${PEOPLE.admin.directusUserId}
        where slug = ${slug}`;
      await syncAutomationsToDb(database.db, AUTOMATIONS, NOW);
      const def = AUTOMATIONS.find((a) => a.slug === slug);
      const row = await first(
        sql`select name, code_hash, source_file, jsonb_array_length(steps_json) as steps,
            input_schema_json ->> 'type' as schema_type, enabled, schedule_override, timezone,
            run_count, last_status, last_run_at, next_run_at, updated_by
          from automation_definition where slug = ${slug}`,
      );
      expect(row).toMatchObject({
        name: def?.name,
        code_hash: def?.codeHash,
        source_file: def?.sourceFile,
        steps: def?.steps.length,
        schema_type: "object",
        enabled: true,
        schedule_override: "15 9 * * *",
        timezone: "Europe/London",
        run_count: 7,
        last_status: "failed",
        updated_by: PEOPLE.admin.directusUserId,
      });
      expect(new Date(String(row.last_run_at)).toISOString()).toBe(at(-60));
      expect(new Date(String(row.next_run_at)).toISOString()).toBe(at(600));
      await sql`update automation_definition set enabled = false, schedule_override = null,
        timezone = 'Europe/Amsterdam', run_count = 0, last_run_at = null, last_status = null,
        next_run_at = null, updated_by = null where slug = ${slug}`;
    });

    test("a changed definition updates its steps and hash, and moves the next run of one that follows the code's schedule", async () => {
      const v1 = defineAutomation({
        slug: "support-test-versioned",
        name: "Versioned",
        description: "Defined twice to see the sync follow the code.",
        domain: "support",
        trigger: { kind: "schedule", cron: "0 8 * * *", timezone: "UTC" },
        sourceFile: "dembrane/platform/packages/staff/test/automations.integration.test.ts",
        input: z.object({}),
        steps: (s) =>
          s
            .step({ key: "find", label: "Find", kind: "query" }, async () => ({ n: 1 }))
            .last({ key: "act", label: "Act", kind: "action" }, async () => ({
              applied: false,
              summary: "",
              affected_count: 0,
              items: [],
            })),
      });
      const v2 = defineAutomation({
        slug: "support-test-versioned",
        name: "Versioned, second",
        description: "Defined twice to see the sync follow the code.",
        domain: "support",
        trigger: { kind: "schedule", cron: "30 9 * * *", timezone: "UTC" },
        sourceFile: "dembrane/platform/packages/staff/test/automations.integration.test.ts",
        input: z.object({ days: z.number().default(1) }),
        steps: (s) =>
          s
            .step({ key: "find", label: "Find", kind: "query" }, async () => ({ n: 1 }))
            .step({ key: "sort", label: "Sort", kind: "branch" }, async () => ({ n: 2 }))
            .last({ key: "act", label: "Act", kind: "action" }, async () => ({
              applied: false,
              summary: "",
              affected_count: 0,
              items: [],
            })),
      });
      await syncAutomationsToDb(database.db, [v1], NOW);
      await sql`update automation_definition set enabled = true, next_run_at = '2026-12-10T08:00:00Z'
        where slug = 'support-test-versioned'`;
      await syncAutomationsToDb(database.db, [v2], NOW);
      const row = await first(
        sql`select name, code_hash, default_schedule, enabled, next_run_at,
            jsonb_array_length(steps_json) as steps, input_schema_json -> 'properties' ? 'days' as has_days
          from automation_definition where slug = 'support-test-versioned'`,
      );
      expect(row).toMatchObject({
        name: "Versioned, second",
        code_hash: v2.codeHash,
        default_schedule: "30 9 * * *",
        enabled: true,
        steps: 3,
        has_days: true,
      });
      expect(new Date(String(row.next_run_at)).toISOString()).toBe("2026-12-10T09:30:00.000Z");
      // With staff's own schedule in place the code's new default moves nothing.
      await sql`update automation_definition set schedule_override = '0 12 * * *',
        next_run_at = '2026-12-09T12:00:00Z' where slug = 'support-test-versioned'`;
      await syncAutomationsToDb(database.db, [v1], NOW);
      expect(
        new Date(
          String(
            (
              await first(
                sql`select next_run_at from automation_definition where slug = 'support-test-versioned'`,
              )
            ).next_run_at,
          ),
        ).toISOString(),
      ).toBe("2026-12-09T12:00:00.000Z");
    });

    test("a row this process does not know is left exactly as it is", async () => {
      // Another release's automation: this one must not switch it off or retire it.
      const before = await first(
        sql`select enabled, next_run_at, synced_at from automation_definition where slug = 'support-test-versioned'`,
      );
      await syncAutomationsToDb(database.db, AUTOMATIONS, new Date(NOW.getTime() + 3_600_000));
      expect(
        await first(
          sql`select enabled, next_run_at, synced_at from automation_definition where slug = 'support-test-versioned'`,
        ),
      ).toEqual(before);
      await sql`delete from automation_definition where slug = 'support-test-versioned'`;
    });
  });

  // ── dry runs and live runs ──────────────────────────────────────────────────

  describe("runs", () => {
    const tickets = {
      breached: n("71", 1),
      atRisk: n("71", 2),
      fine: n("71", 3),
      urgent: n("71", 4),
      internal: n("71", 5),
      snoozed: n("71", 6),
      answered: n("71", 7),
    };
    const priorities = async () =>
      Object.fromEntries(
        (
          await sql`select id, priority from support_ticket where id in ${sql(Object.values(tickets))}`
        ).map((r) => [Object.entries(tickets).find(([, id]) => id === r.id)?.[0], r.priority]),
      );

    beforeAll(async () => {
      await syncAutomationsToDb(database.db, ALL, NOW);
      const ticket = (
        id: string,
        o: { due: number; priority?: string; status?: string; scope?: string; snoozed?: number },
      ) => sql`insert into support_ticket (id, kind, scope, org_id, subject, status, source, priority,
          sla_due_at, snoozed_until, created_at, updated_at)
        values (${id}, ${o.scope === "internal" ? "internal" : "request"}, ${o.scope ?? "account"},
          ${o.scope === "internal" ? null : ORG}, 'A subject a customer wrote', ${o.status ?? "waiting_on_dembrane"},
          'app', ${o.priority ?? "normal"}, ${at(o.due)}, ${o.snoozed ? at(o.snoozed) : null},
          ${at(-6000)}, ${at(-6000)})`;
      await ticket(tickets.breached, { due: -35 });
      await ticket(tickets.atRisk, { due: 45, priority: "low" });
      await ticket(tickets.fine, { due: 600 });
      await ticket(tickets.urgent, { due: -10, priority: "urgent" });
      await ticket(tickets.internal, { due: -500, scope: "internal" });
      await ticket(tickets.snoozed, { due: -90, snoozed: 120 });
      await ticket(tickets.answered, { due: -20, status: "waiting_on_customer" });
    });

    test("a dry run says what a live run would do, keeps its trace, and changes nothing", async () => {
      const before = await priorities();
      const { run: r, impact } = await dryRunAutomation(
        engine,
        "support-sla-escalation",
        {},
        PEOPLE.admin.directusUserId,
      );
      expect(impact).toEqual({
        summary: "1 to urgent and 1 to high would be raised",
        affected_count: 2,
        items: [
          {
            label: expect.stringMatching(/^#\d+$/),
            entity_id: tickets.breached,
            action: "raise priority to urgent",
            detail: "35 minutes past the reply deadline",
          },
          {
            label: expect.stringMatching(/^#\d+$/),
            entity_id: tickets.atRisk,
            action: "raise priority to high",
            detail: "45 minutes to the reply deadline",
          },
        ],
      });
      expect(r).toMatchObject({
        automation_slug: "support-sla-escalation",
        automation_name: "Escalate tickets near or past their reply deadline",
        workflow_domain: "support",
        trigger_kind: "dry_run",
        status: "succeeded",
        dry_run: true,
        actor_email: "admin@dembrane.test",
        parent_run_id: null,
        resume_from_step_index: null,
        input_json: { warning_minutes: 120, limit: 200 },
        error_message: null,
      });
      expect(r.steps?.map((s) => [s.step_index, s.step_key, s.step_kind, s.status])).toEqual([
        [0, "scan_deadlines", "query", "succeeded"],
        [1, "classify", "branch", "succeeded"],
        [2, "escalate", "action", "succeeded"],
      ]);
      // The trace names tickets by number and id, never by what the customer wrote.
      expect(JSON.stringify(r.steps)).not.toContain("A subject a customer wrote");
      expect(r.steps?.every((s) => s.duration_ms !== null && s.started_at && s.completed_at)).toBe(
        true,
      );
      expect(await priorities()).toEqual(before);
      // A dry run is not a run of the automation: its summary does not move.
      expect(
        await first(sql`select run_count, last_status, last_run_at from automation_definition
          where slug = 'support-sla-escalation'`),
      ).toEqual({ run_count: 0, last_status: null, last_run_at: null });
    });

    test("a step that writes in a dry run is stopped by the database, not by good manners", async () => {
      const { run: r, impact } = await dryRunAutomation(engine, "support-test-writer", {}, null);
      expect(r.status).toBe("failed");
      expect(r.steps?.map((s) => s.status)).toEqual(["succeeded", "failed"]);
      expect(r.steps?.[1]?.error_message).toMatch(/read-only transaction/);
      expect(r.error_message).toMatch(/^Step 2 \(Write\) failed: .*read-only transaction/);
      expect(impact.affected_count).toBe(0);
      const written = () =>
        first(sql`select count(*)::int as n from staff_proposal where source = 'test-writer'`);
      expect(await written()).toEqual({ n: 0 });
      // Live, the same step writes.
      const live = await runAutomation(engine, "support-test-writer", {
        dryRun: false,
        trigger: "manual",
        actorUserId: null,
      });
      expect(live.run.status).toBe("succeeded");
      expect(await written()).toEqual({ n: 1 });
    });

    test("in a dry run the email engine works in the same read-only transaction as the steps", async () => {
      const written = () =>
        first(
          sql`select count(*)::int as n from staff_proposal where source = 'test-comms-writer'`,
        );
      const { run: r } = await dryRunAutomation(engine, "support-test-comms-writer", {}, null);
      // The step never asked whether the run was dry: the database refused its write.
      expect(commsDbIsTheStepsDb).toBe(true);
      expect(r.steps?.map((s) => s.status)).toEqual(["succeeded", "failed"]);
      expect(r.error_message).toMatch(/^Step 2 \(Write\) failed: .*read-only transaction/);
      expect(await written()).toEqual({ n: 0 });
      // Live, the email engine keeps its own database, and the same step writes.
      const live = await runAutomation(engine, "support-test-comms-writer", {
        dryRun: false,
        trigger: "manual",
        actorUserId: null,
      });
      expect(live.run.status).toBe("succeeded");
      expect(await written()).toEqual({ n: 1 });
    });

    test("a live run does it, checks each ticket again as it writes, and a second run finds nothing left", async () => {
      // Answered between the search and the write: found, then left alone.
      const { run: r, impact } = await runAutomation(engine, "support-sla-escalation", {
        dryRun: false,
        trigger: "manual",
        actorUserId: PEOPLE.runner.directusUserId,
      });
      expect(r).toMatchObject({ status: "succeeded", dry_run: false, trigger_kind: "manual" });
      expect(impact.summary).toBe("1 to urgent and 1 to high");
      expect(await priorities()).toEqual({
        breached: "urgent",
        atRisk: "high",
        fine: "normal",
        urgent: "urgent",
        internal: "normal",
        snoozed: "normal",
        answered: "normal",
      });
      expect(r.output_json).toMatchObject({ applied: true, affected_count: 2 });
      expect(
        await first(sql`select run_count, last_status from automation_definition
          where slug = 'support-sla-escalation'`),
      ).toEqual({ run_count: 1, last_status: "succeeded" });
      const again = await runAutomation(engine, "support-sla-escalation", {
        dryRun: false,
        trigger: "manual",
        actorUserId: null,
      });
      expect(again.impact).toEqual({
        summary: "No ticket needs a higher priority",
        affected_count: 0,
        items: [],
      });
    });

    test("dry runs take turns, and no more than a few wait: the rest are refused with nothing written", async () => {
      // Each holds a connection for its read-only transaction and needs one more for its trace.
      // With a pool of two, two at once would wait on each other for good.
      const tight = createDb({ url: databaseUrl(), poolMax: 2 });
      const dryRuns = () =>
        first(sql`select count(*)::int as n from automation_run
          where automation_slug = 'support-test-pipeline' and dry_run`);
      const before = (await dryRuns()).n as number;
      try {
        const all = await Promise.allSettled(
          Array.from({ length: 12 }, () =>
            dryRunAutomation({ ...engine, db: tight.db }, "support-test-pipeline", {}, null),
          ),
        );
        const done = all.flatMap((r) => (r.status === "fulfilled" ? [r.value.run.status] : []));
        const refused = all.flatMap((r) => (r.status === "rejected" ? [r.reason] : []));
        expect(done).toEqual(Array.from({ length: MAX_DRY_RUNS_IN_LINE }, () => "succeeded"));
        expect(refused).toHaveLength(12 - MAX_DRY_RUNS_IN_LINE);
        for (const err of refused)
          expect(err).toMatchObject({
            status: 429,
            code: "rate_limit.exceeded",
            message: "Too many dry runs are waiting their turn. Try again in a moment.",
          });
        // A refused dry run was never started: no run on record, nothing left running.
        expect((await dryRuns()).n).toBe(before + MAX_DRY_RUNS_IN_LINE);
        expect(
          await first(sql`select count(*)::int as n from automation_run where status = 'running'`),
        ).toEqual({ n: 0 });
      } finally {
        await tight.close();
      }
      // The line is free again, and a live run never stood in it.
      expect((await dryRunAutomation(engine, "support-test-pipeline", {}, null)).run.status).toBe(
        "succeeded",
      );
    });

    test("an input outside the schema is refused before anything runs", async () => {
      const runs = () =>
        first(
          sql`select count(*)::int as n from automation_run where automation_slug = 'support-sla-escalation'`,
        );
      const before = await runs();
      await expect(
        runAutomation(engine, "support-sla-escalation", {
          input: { warning_minutes: 1 },
          dryRun: true,
          trigger: "dry_run",
          actorUserId: null,
        }),
      ).rejects.toMatchObject({ status: 422 });
      expect(await runs()).toEqual(before);
    });

    test("what a step returns is cleaned before it is saved, and the next step gets the saved value", async () => {
      const { run: r } = await runAutomation(engine, "support-test-leaky", {
        dryRun: false,
        trigger: "manual",
        actorUserId: null,
      });
      const saved = { token: "[redacted]", who: "j***@example.org", count: 1 };
      expect(r.steps?.[0]?.output_json).toEqual(saved);
      expect(r.steps?.[0]?.logs).toEqual(["asked j***@example.org"]);
      expect(seenByNext).toEqual(saved);
      const raw = JSON.stringify(
        await sql`select * from automation_step_run where run_id = ${r.id}`,
      );
      expect(raw).not.toContain("dmb_sk_do_not_keep");
      expect(raw).not.toContain("jan.de.vries");
    });
  });

  // ── findings become Triage items, once ──────────────────────────────────────

  describe("automations that raise work for staff", () => {
    const offers = { soon: n("72", 1), expired: n("72", 2), signed: n("72", 3), far: n("72", 4) };
    const triage = async (kind: string) =>
      (
        await sql`select title, summary, org_id, status, source, payload ->> 'priority' as priority
          from staff_proposal where kind = ${kind} order by title`
      ).map((r) => ({ ...r }));

    beforeAll(async () => {
      const offer = (id: string, reference: string, validUntil: string, status = "sent") =>
        sql`insert into account_document (id, org_id, kind, title, body, status, reference, valid_until)
          values (${id}, ${ORG}, 'offer', 'Offer', 'Offer text', ${status}, ${reference}, ${validUntil})`;
      await offer(offers.soon, "OFF-2026-014", "2026-12-11");
      await offer(offers.expired, "OFF-2026-009", "2026-12-06", "viewed");
      await offer(offers.signed, "OFF-2026-001", "2026-12-10", "signed");
      await offer(offers.far, "OFF-2026-020", "2027-03-01");
    });

    test("a dry run lists them; a live run raises one Triage item each; a second run raises none", async () => {
      const slug = "sales-offer-expiry-reminder";
      const dry = await dryRunAutomation(engine, slug, {}, null);
      expect(dry.impact).toEqual({
        summary: "2 Triage items would be raised",
        affected_count: 2,
        items: [
          {
            label: "Offer OFF-2026-009 for Gemeente Utrecht expired 3 days ago",
            entity_id: offers.expired,
            action: "raise Triage item",
            detail: "Valid until 2026-12-06, not signed yet",
          },
          {
            label: "Offer OFF-2026-014 for Gemeente Utrecht expires in 2 days",
            entity_id: offers.soon,
            action: "raise Triage item",
            detail: "Valid until 2026-12-11, not signed yet",
          },
        ],
      });
      expect(await triage(slug)).toEqual([]);

      const live = await runAutomation(engine, slug, {
        dryRun: false,
        trigger: "manual",
        actorUserId: null,
      });
      expect(live.impact.summary).toBe("2 Triage items raised");
      expect(await triage(slug)).toEqual([
        {
          title: "Offer OFF-2026-009 for Gemeente Utrecht expired 3 days ago",
          summary: "Valid until 2026-12-06, not signed yet",
          org_id: ORG,
          status: "pending",
          source: "automation",
          priority: "high",
        },
        {
          title: "Offer OFF-2026-014 for Gemeente Utrecht expires in 2 days",
          summary: "Valid until 2026-12-11, not signed yet",
          org_id: ORG,
          status: "pending",
          source: "automation",
          priority: "high",
        },
      ]);

      const again = await runAutomation(engine, slug, {
        dryRun: false,
        trigger: "manual",
        actorUserId: null,
      });
      expect(again.impact).toEqual({
        summary: "Nothing new: what was found (2) is already in Triage",
        affected_count: 0,
        items: [],
      });
      expect((await triage(slug)).length).toBe(2);
    });

    test("a retry that reuses a search more than a day old is refused: it may be out of date", async () => {
      const slug = "sales-offer-expiry-reminder";
      const [searched] = await sql`select id from automation_run
        where automation_slug = ${slug} and not dry_run order by created_at, id limit 1`;
      // As if its last step had failed then: a run that succeeded is never retried live.
      await sql`update automation_run set status = 'failed' where id = ${searched?.id ?? null}`;
      await sql`update automation_step_run set status = 'failed', output_json = null
        where run_id = ${searched?.id ?? null} and step_index = 2`;
      const later = { ...engine, now: () => new Date(NOW.getTime() + 2 * 86_400_000) };
      const { run: r } = await retryRunFromStep(later, String(searched?.id), {
        fromStepIndex: 2,
        actorUserId: null,
      });
      expect(r.steps?.map((s) => s.status)).toEqual(["reused", "reused", "failed"]);
      expect(r.error_message).toBe(
        "Step 3 (Raise on the deal in Triage) failed: These findings are more than a day old. Retry from the first step.",
      );
      // From the first step it searches again and goes through.
      expect(
        (
          await retryRunFromStep(later, String(searched?.id), {
            fromStepIndex: 0,
            actorUserId: null,
          })
        ).run.status,
      ).toBe("succeeded");
    });

    test("each of the others reads its own records and raises what it finds", async () => {
      await sql`insert into billing_account (id, tier, org_id, tier_expires_at, payment_mode, provisioned_seats, billing_period)
        values (${n("73", 1)}, 'pioneer', ${ORG}, ${at(5 * 1440)}, 'offline', 4, 'annual')`;
      await sql`insert into account_compliance_record (id, org_id, framework, status, expires_at)
        values (${n("74", 1)}, ${ORG}, 'DPA', 'signed', ${at(-2 * 1440)})`;
      await sql`insert into training_license (id, org_id, status, expires_at)
        values (${n("75", 1)}, ${ORG}, 'active', ${at(10 * 1440)}), (${n("75", 2)}, ${ORG}, 'active', ${at(20 * 1440)}),
          (${n("75", 3)}, ${ORG}, 'revoked', ${at(10 * 1440)})`;
      await sql`insert into account_document (id, org_id, kind, title, body, status, reference, invoice_status, due_on, total_cents, currency)
        values (${n("76", 1)}, ${ORG}, 'invoice', 'Invoice', 'Invoice text', 'sent', 'INV-2026-031', 'open', '2026-11-01', 121000, 'EUR'),
          (${n("76", 2)}, ${ORG}, 'invoice', 'Invoice', 'Invoice text', 'sent', 'INV-2026-040', 'open', '2026-12-08', 5000, 'EUR')`;
      await sql`insert into model_response_feedback (id, rating, target_id, target_type, reason, triage_status, date_created, comment, response_snapshot)
        values (${n("77", 1)}, 'down', 't1', 'chat_message', 'inaccurate', 'untriaged', ${at(-1440)}, 'A comment a person wrote', 'What the model said'),
          (${n("77", 2)}, 'down', 't2', 'chat_message', 'inaccurate', 'triaged', ${at(-2880)}, null, null),
          (${n("77", 3)}, 'up', 't3', 'chat_message', null, 'untriaged', ${at(-100)}, null, null),
          (${n("77", 4)}, 'down', 't4', 'chat_message', 'too_long', 'untriaged', ${at(-30 * 1440)}, null, null)`;
      await sql`insert into staff_api_key (id, label, token_prefix, token_hash, principal_user_id, scopes, created_by, expires_at)
        values (${n("78", 1)}, 'sam-automations', 'dmb_sk_0a1b2c3d', ${"h".repeat(64)}, ${PEOPLE.admin.directusUserId},
          '{staff:automations}', ${PEOPLE.admin.directusUserId}, ${at(3 * 1440)})`;

      const titles: Record<string, string[]> = {};
      for (const slug of [
        "renewals-plan-expiry-nudge",
        "renewals-compliance-expiry-alert",
        "renewals-training-cert-expiry",
        "accounting-overdue-invoice-dunning",
        "analytics-negative-feedback-digest",
        "access-expiring-api-keys-notice",
        "support-stale-ticket-nudge",
      ]) {
        const { run: r } = await runAutomation(engine, slug, {
          dryRun: false,
          trigger: "manual",
          actorUserId: null,
        });
        expect([slug, r.status, r.error_message]).toEqual([slug, "succeeded", null]);
        titles[slug] = (await triage(slug)).map((t) => String(t.title));
      }
      expect(titles).toEqual({
        "renewals-plan-expiry-nudge": ["The pioneer plan of Gemeente Utrecht ends in 5 days"],
        "renewals-compliance-expiry-alert": [
          "The DPA record of Gemeente Utrecht expired on 2026-12-07",
        ],
        "renewals-training-cert-expiry": [
          "2 training licences at Gemeente Utrecht expire within 45 days",
        ],
        // Due 1 November with a week's grace: 38 days. The one due yesterday is within grace.
        "accounting-overdue-invoice-dunning": [
          "Invoice INV-2026-031 of Gemeente Utrecht is 38 days overdue",
        ],
        "analytics-negative-feedback-digest": [
          "2 thumbs-down in the last 7 days, 1 not triaged yet",
        ],
        "access-expiring-api-keys-notice": [
          "Staff API key sam-automations (dmb_sk_0a1b2c3d) expires in 3 days",
        ],
        // Seven tickets were seeded waiting; the ones not snoozed, answered or internal are stale.
        "support-stale-ticket-nudge": ["4 tickets without an assignee waited 3+ days for a reply"],
      });
      // The digest counted ratings; what people wrote and what the model said stayed where they were.
      const traces = JSON.stringify(
        await sql`select s.output_json, s.logs from automation_step_run s join automation_run r on r.id = s.run_id
          where r.automation_slug = 'analytics-negative-feedback-digest'`,
      );
      expect(traces).not.toContain("A comment a person wrote");
      expect(traces).not.toContain("What the model said");
      expect(
        (
          await sql`select payload from staff_proposal where kind = 'analytics-negative-feedback-digest'`
        )[0]?.payload,
      ).toMatchObject({ down: 2, untriaged: 1, rated: 3, priority: "normal" });
    });

    test("the revenue snapshot prices paying accounts and compares with the snapshot before", async () => {
      const slug = "accounting-mrr-monthly-snapshot";
      const snapshot = () =>
        runAutomation(engine, slug, { dryRun: false, trigger: "manual", actorUserId: null });
      const first = await snapshot();
      expect(first.run.status).toBe("succeeded");
      expect(first.impact.affected_count).toBe(1);
      expect(first.impact.summary).toMatch(/^EUR \d+\.\d\d a month from 1 paying account$/);
      expect(first.impact.items).toEqual([
        {
          label: "pioneer",
          action: "recorded",
          detail: expect.stringMatching(/from 1 account, 4 seats$/),
        },
      ]);
      // A second paying account: the next snapshot says how much it went up since the first.
      await sql`insert into billing_account (id, tier, org_id, payment_mode, provisioned_seats, billing_period)
        values (${n("73", 2)}, 'pioneer', ${ORG}, 'mollie', 2, 'monthly'),
          (${n("73", 3)}, 'pioneer', ${ORG}, 'none', 9, 'monthly')`;
      const second = await snapshot();
      expect(second.impact.affected_count).toBe(2);
      expect(second.impact.summary).toMatch(
        /^EUR \d+\.\d\d a month from 2 paying accounts, up EUR \d+\.\d\d since 2026-12-09$/,
      );
      // A later run that only reused older prices is no snapshot of its day: the next one
      // still compares with a run that priced the accounts itself.
      const reusing = newId();
      await sql`insert into automation_run (id, automation_slug, trigger_kind, status, dry_run, code_hash, started_at, created_at)
        values (${reusing}, ${slug}, 'retry', 'succeeded', false, 'x', ${at(5)}, ${at(5)})`;
      await sql`insert into automation_step_run (id, run_id, step_index, step_key, step_label, step_kind, status, output_json)
        values (${newId()}, ${reusing}, 1, 'price_accounts', 'Price each group', 'for_each', 'reused',
          ${sql.json({ by_tier: [], accounts: 0, mrr_cents: 1 })})`;
      const saved = (r: AutomationRunDto, step: string) =>
        (r.steps?.find((s) => s.step_key === step)?.output_json ?? {}) as Record<string, unknown>;
      const third = await dryRunAutomation(engine, slug, {}, null);
      const compared = saved(third.run, "compare_previous");
      expect(compared.previous_on).toBe("2026-12-09");
      expect([
        saved(first.run, "price_accounts").mrr_cents,
        saved(second.run, "price_accounts").mrr_cents,
      ]).toContain(compared.previous_mrr_cents);
    });

    test("the email flows run as automations: who they would reach, and nothing while a flow is off", async () => {
      for (const slug of [
        "comms-org-onboarding-drip",
        "comms-legal-update-draft",
        "sales-dataroom-followup",
        "sales-post-signing-welcome",
      ]) {
        const dry = await dryRunAutomation(engine, slug, {}, null);
        expect([slug, dry.run.status, dry.run.error_message]).toEqual([slug, "succeeded", null]);
        expect(dry.impact.summary).toMatch(
          /would be (enrolled|drafted) once the flow is switched on in Communications$/,
        );
        const live = await runAutomation(engine, slug, {
          dryRun: false,
          trigger: "manual",
          actorUserId: null,
        });
        expect(live.impact).toEqual({
          summary:
            "The flow is switched off, so nobody was enrolled. Switch it on in Communications first.",
          affected_count: 0,
          items: [],
        });
      }
      // Operational policy automations surfaced from code run cleanly in dry-run mode.
      for (const slug of [
        "sales-account-task-reminders",
        "accounting-recording-overage-alerts",
        "analytics-ai-cost-alerts",
      ]) {
        const { run: dry, impact } = await dryRunAutomation(engine, slug, {}, null);
        expect(dry.status).toBe("succeeded");
        expect(impact.affected_count).toBe(0);
      }
      expect(await first(sql`select count(*)::int as n from email_flow_enrollment`)).toEqual({
        n: 0,
      });
      expect(await first(sql`select count(*)::int as n from email_campaign`)).toEqual({ n: 0 });
      expect(mailer.sent).toEqual([]);
    });

    test("without the email secrets an email step fails with the reason, and nothing else runs", async () => {
      const { run: r } = await dryRunAutomation(
        { ...engine, services: { communications: null } },
        "comms-org-onboarding-drip",
        {},
        null,
      );
      expect(r.steps?.map((s) => s.status)).toEqual(["succeeded", "failed", "skipped"]);
      expect(r.error_message).toBe(
        "Step 2 (Find who it would reach) failed: Email communications are not set up on this deployment",
      );
    });
  });

  // ── retry from a step ───────────────────────────────────────────────────────

  describe("retry from a failed step", () => {
    const trace = (r: AutomationRunDto) => r.steps?.map((s) => `${s.step_key}:${s.status}`);
    const runsOf = () =>
      first(sql`select count(*)::int as n from automation_run
        where automation_slug = 'support-test-pipeline'`);
    let failed: AutomationRunDto;

    test("a run that fails at step 3 keeps the work of steps 1 and 2", async () => {
      ran.length = 0;
      fail = "send";
      failed = (
        await runAutomation(engine, "support-test-pipeline", {
          input: { count: 3 },
          dryRun: false,
          trigger: "manual",
          actorUserId: PEOPLE.runner.directusUserId,
        })
      ).run;
      expect(ran).toEqual(["load", "plan", "send"]);
      expect(failed).toMatchObject({
        status: "failed",
        error_message: "Step 3 (Send) failed: The mail provider timed out after 30 s",
        output_json: null,
      });
      expect(trace(failed)).toEqual([
        "load:succeeded",
        "plan:succeeded",
        "send:failed",
        "finish:skipped",
      ]);
      expect(failed.steps?.[0]?.output_json).toEqual({ ids: ["id-0", "id-1", "id-2"] });
      expect(failed.steps?.[1]).toMatchObject({
        output_json: { planned: ["id-0!", "id-1!", "id-2!"] },
        logs: ["3 planned"],
        input_json: { input: { count: 3 }, after_steps: ["load"] },
      });
      expect(failed.steps?.[2]).toMatchObject({
        error_message: "The mail provider timed out after 30 s",
        output_json: null,
      });
      expect(
        await first(
          sql`select last_status from automation_definition where slug = 'support-test-pipeline'`,
        ),
      ).toEqual({ last_status: "failed" });
    });

    test("the retry is a child run that reuses steps 1 and 2 without running them and runs the rest", async () => {
      ran.length = 0;
      fail = null;
      const { run: child, impact } = await retryRunFromStep(engine, failed.id, {
        actorUserId: PEOPLE.runner.directusUserId,
      });
      // Only the failed step and the one after it ran.
      expect(ran).toEqual(["send", "finish"]);
      expect(child).toMatchObject({
        status: "succeeded",
        trigger_kind: "retry",
        parent_run_id: failed.id,
        resume_from_step_index: 2,
        dry_run: false,
        input_json: { count: 3 },
        actor_email: "runner@dembrane.test",
      });
      expect(trace(child)).toEqual([
        "load:reused",
        "plan:reused",
        "send:succeeded",
        "finish:succeeded",
      ]);
      expect(child.steps?.slice(0, 2).map((s) => s.output_json)).toEqual(
        failed.steps?.slice(0, 2).map((s) => s.output_json),
      );
      expect(child.steps?.[1]?.logs).toEqual(["3 planned"]);
      expect(impact).toMatchObject({ summary: "3 sent", affected_count: 3 });
      // The failed run is history: unchanged.
      expect(
        trace(
          (await json<{ run: AutomationRunDto }>(await call("admin", "GET", `${R}/${failed.id}`)))
            .run,
        ),
      ).toEqual(trace(failed));
    });

    test("it starts where the caller says, as long as every step before has a saved result", async () => {
      ran.length = 0;
      const fromSecond = await retryRunFromStep(engine, failed.id, {
        fromStepIndex: 1,
        actorUserId: null,
      });
      expect(ran).toEqual(["plan", "send", "finish"]);
      expect(trace(fromSecond.run)).toEqual([
        "load:reused",
        "plan:succeeded",
        "send:succeeded",
        "finish:succeeded",
      ]);
      // Step 3 failed in that run, so there is nothing to hand step 4.
      await expect(
        retryRunFromStep(engine, failed.id, { fromStepIndex: 3, actorUserId: null }),
      ).rejects.toMatchObject({
        status: 409,
        message: "Step 3 has no saved result, so the retry starts at step 3",
      });
      await expect(
        retryRunFromStep(engine, failed.id, { fromStepIndex: 4, actorUserId: null }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(retryRunFromStep(engine, newId(), { actorUserId: null })).rejects.toMatchObject({
        status: 404,
      });
    });

    test("a live run can be retried dry; a dry run is never retried live", async () => {
      ran.length = 0;
      const dry = await retryRunFromStep(engine, failed.id, { dryRun: true, actorUserId: null });
      expect(dry.run).toMatchObject({ dry_run: true, trigger_kind: "retry", status: "succeeded" });
      expect(dry.run.output_json).toMatchObject({ applied: false });
      // What a dry run planned was never done: a live run cannot build on it.
      await expect(
        retryRunFromStep(engine, dry.run.id, { dryRun: false, actorUserId: null }),
      ).rejects.toMatchObject({
        status: 409,
        message: "A dry run can only be retried as a dry run. Start a live run instead.",
      });
      expect(
        (await retryRunFromStep(engine, dry.run.id, { fromStepIndex: 3, actorUserId: null })).run,
      ).toMatchObject({
        dry_run: true,
        status: "succeeded",
      });
    });

    test("a run that succeeded is never retried live: its work would be done twice", async () => {
      const done = (
        await runAutomation(engine, "support-test-pipeline", {
          input: { count: 2 },
          dryRun: false,
          trigger: "manual",
          actorUserId: null,
        })
      ).run;
      expect(done.status).toBe("succeeded");
      const before = await runsOf();
      ran.length = 0;
      for (const fromStepIndex of [undefined, 0, 2, 3])
        await expect(
          retryRunFromStep(engine, done.id, { fromStepIndex, dryRun: false, actorUserId: null }),
        ).rejects.toMatchObject({
          status: 409,
          message: "This run succeeded. Start a new run, or retry it as a dry run.",
        });
      // Left to the run's own mode it is live too, and refused the same.
      await expect(retryRunFromStep(engine, done.id, { actorUserId: null })).rejects.toMatchObject({
        status: 409,
      });
      expect(ran).toEqual([]);
      expect(await runsOf()).toEqual(before);
      // Dry, it shows what its later steps would do with the results it saved.
      const dry = await retryRunFromStep(engine, done.id, {
        fromStepIndex: 2,
        dryRun: true,
        actorUserId: null,
      });
      expect(dry.run).toMatchObject({ dry_run: true, status: "succeeded", parent_run_id: done.id });
      expect(ran).toEqual(["send", "finish"]);
    });

    test("a run made by steps that have changed since is not retried at all", async () => {
      // The failed run above, as if an older release of the automation had made it.
      await sql`update automation_run set code_hash = ${"0".repeat(64)} where id = ${failed.id}`;
      const before = await runsOf();
      ran.length = 0;
      for (const dryRun of [false, true])
        await expect(
          retryRunFromStep(engine, failed.id, { dryRun, actorUserId: null }),
        ).rejects.toMatchObject({
          status: 409,
          message: "This automation changed since the run. Start a new run.",
        });
      expect(ran).toEqual([]);
      expect(await runsOf()).toEqual(before);
      // With the hash of the code that runs today, the same run is retried.
      await sql`update automation_run set code_hash = ${pipeline.codeHash} where id = ${failed.id}`;
      expect((await retryRunFromStep(engine, failed.id, { actorUserId: null })).run).toMatchObject({
        status: "succeeded",
        resume_from_step_index: 2,
      });
    });
  });

  // ── one live run at a time ──────────────────────────────────────────────────

  describe("one live run of an automation at a time", () => {
    const slug = "support-test-pipeline";
    const live = () =>
      runAutomation(engine, slug, { dryRun: false, trigger: "manual", actorUserId: null });

    test("a second live run waits for the first; a dry run does not; a run whose process died is ended", async () => {
      const stuck = newId();
      await sql`insert into automation_run (id, automation_slug, trigger_kind, status, dry_run, code_hash, started_at, created_at)
        values (${stuck}, ${slug}, 'manual', 'running', false, 'x', ${at(-5)}, ${at(-5)})`;
      await sql`insert into automation_step_run (id, run_id, step_index, step_key, step_label, step_kind, status)
        values (${newId()}, ${stuck}, 0, 'load', 'Load', 'query', 'running'),
          (${newId()}, ${stuck}, 1, 'plan', 'Plan', 'branch', 'pending')`;
      await expect(live()).rejects.toMatchObject({
        status: 409,
        message: "This automation is already running. Wait for that run to finish.",
      });
      expect((await dryRunAutomation(engine, slug, {}, null)).run.status).toBe("succeeded");
      // The same run, begun longer ago than a run may take: its process is gone.
      await sql`update automation_run set started_at = ${new Date(NOW.getTime() - STALE_RUN_MS - 1000).toISOString()}
        where id = ${stuck}`;
      expect((await live()).run.status).toBe("succeeded");
      expect(
        await first(sql`select status, error_message from automation_run where id = ${stuck}`),
      ).toEqual({
        status: "failed",
        error_message: "The run stopped before it finished: the process that ran it restarted",
      });
      expect(
        (
          await sql`select status from automation_step_run where run_id = ${stuck} order by step_index`
        ).map((r) => r.status),
      ).toEqual(["failed", "skipped"]);
    });

    test("the same idempotency key answers the first run and starts nothing", async () => {
      ran.length = 0;
      const key = `deploy-${newId()}`;
      const first = await runAutomation(engine, slug, {
        dryRun: false,
        trigger: "manual",
        actorUserId: null,
        idempotencyKey: key,
      });
      const again = await runAutomation(engine, slug, {
        dryRun: false,
        trigger: "manual",
        actorUserId: null,
        idempotencyKey: key,
      });
      expect([first.replayed, again.replayed, again.run.id]).toEqual([false, true, first.run.id]);
      expect(again.impact).toEqual(first.impact);
      expect(ran).toEqual(["load", "plan", "send", "finish"]);
    });
  });

  // ── the schedule ────────────────────────────────────────────────────────────

  describe("the schedule", () => {
    const slug = "support-sla-escalation";
    const scheduled = () =>
      sql`select id, trigger_kind, actor_user_id, idempotency_key, status from automation_run
        where automation_slug = ${slug} and trigger_kind = 'schedule' order by created_at`;

    test("an automation switched on and due runs once and moves to its next slot; one switched off never runs", async () => {
      await sql`update automation_definition set enabled = true, next_run_at = ${at(-3)} where slug = ${slug}`;
      await sql`update automation_definition set enabled = false, next_run_at = ${at(-3)}
        where slug = 'support-stale-ticket-nudge'`;
      // Two workers pass at the same moment.
      const passes = await Promise.all([runDueAutomations(engine), runDueAutomations(engine)]);
      expect(passes.reduce((sum, p) => sum + p.started, 0)).toBe(1);
      const runs = await scheduled();
      expect(runs.map((r) => [r.trigger_kind, r.actor_user_id, r.status])).toEqual([
        ["schedule", null, "succeeded"],
      ]);
      expect(runs[0]?.idempotency_key).toBe(`schedule:${at(-3)}`);
      // Every ten minutes: the slot after 10:00 is 10:10.
      expect(
        new Date(
          String(
            (await first(sql`select next_run_at from automation_definition where slug = ${slug}`))
              .next_run_at,
          ),
        ).toISOString(),
      ).toBe("2026-12-09T10:10:00.000Z");
      expect(await runDueAutomations(engine)).toEqual({ started: 0, skipped: 0 });
      expect((await scheduled()).length).toBe(1);
      expect(
        await first(
          sql`select count(*)::int as n from automation_run where automation_slug = 'support-stale-ticket-nudge' and trigger_kind = 'schedule'`,
        ),
      ).toEqual({ n: 0 });
      await sql`update automation_definition set enabled = false, next_run_at = null
        where slug in (${slug}, 'support-stale-ticket-nudge')`;
    });

    test("the worker's pass writes the definitions before its first run", async () => {
      await sql`delete from automation_definition where slug = 'access-expiring-api-keys-notice'`;
      expect(await automationsTick(engine)()).toEqual({ started: 0, skipped: 0 });
      expect(
        await first(
          sql`select enabled from automation_definition where slug = 'access-expiring-api-keys-notice'`,
        ),
      ).toEqual({ enabled: false });
    });
  });

  // ── the routes ──────────────────────────────────────────────────────────────

  describe("the routes", () => {
    test("the list and one automation, as the dashboard reads them", async () => {
      const list = await json<{ automations: AutomationDefinitionDto[] }>(
        await call("operator", "GET", A),
      );
      expect(list.automations.map((a) => a.slug).sort()).toEqual(ALL.map((a) => a.slug).sort());
      const filtered = await json<{ automations: AutomationDefinitionDto[] }>(
        await call("auditor", "GET", `${A}?domain=renewals&enabled=false&q=expir`),
      );
      expect(filtered.automations.map((a) => a.slug)).toEqual([
        "renewals-compliance-expiry-alert",
        "renewals-plan-expiry-nudge",
        "renewals-training-cert-expiry",
      ]);
      const res = await call("operator", "GET", `${A}/support-test-pipeline`);
      expect(res.status).toBe(200);
      const { automation, recent_runs } = await json<{
        automation: AutomationDefinitionDto;
        recent_runs: AutomationRunDto[];
      }>(res);
      expect(automation).toMatchObject({
        slug: "support-test-pipeline",
        workflow_domain: "support",
        trigger_kind: "manual",
        event_name: null,
        default_schedule: null,
        schedule_override: null,
        effective_schedule: null,
        timezone: "Europe/Amsterdam",
        enabled: false,
        input_schema: { type: "object" },
        code_hash: pipeline.codeHash,
        last_status: "succeeded",
        next_run_at: null,
      });
      expect(automation.steps).toEqual([
        { key: "load", label: "Load", kind: "query" },
        { key: "plan", label: "Plan", kind: "branch" },
        { key: "send", label: "Send", kind: "action" },
        { key: "finish", label: "Finish", kind: "notify" },
      ]);
      // Two failed live runs so far: the one retried above and the one whose process died.
      expect(automation.failed_count_30d).toBe(2);
      expect(automation.run_count).toBeGreaterThan(3);
      expect(recent_runs.length).toBeGreaterThan(3);
      expect(recent_runs[0]?.steps).toBeUndefined();
      expect((await call("operator", "GET", `${A}/no-such-automation`)).status).toBe(404);
      expect((await call("operator", "GET", `${A}?domain=finance`)).status).toBe(422);
    });

    test("the runs list filters by automation, domain, status and dry run", async () => {
      const runs = async (query: string) =>
        (await json<{ runs: AutomationRunDto[] }>(await call("auditor", "GET", `${R}?${query}`)))
          .runs;
      const failedRuns = await runs("slug=support-test-pipeline&status=failed");
      expect(failedRuns.length).toBe(2);
      expect((await runs("slug=support-test-pipeline&dry_run=true")).every((r) => r.dry_run)).toBe(
        true,
      );
      expect(
        (await runs("domain=accounting")).every((r) => r.workflow_domain === "accounting"),
      ).toBe(true);
      expect((await runs("limit=2")).length).toBe(2);
      expect((await call("auditor", "GET", `${R}?status=exploded`)).status).toBe(422);
      expect((await call("auditor", "GET", `${R}/not-a-run`)).status).toBe(404);
      expect((await call("auditor", "GET", `${R}/${newId()}`)).status).toBe(404);
    });

    test("who may do what: changing and running are two permissions, and reading takes either or the audit log's", async () => {
      const tries: [string, string, unknown][] = [
        ["GET", A, undefined],
        ["GET", `${A}/support-test-pipeline`, undefined],
        ["GET", R, undefined],
        ["PATCH", `${A}/support-test-pipeline`, { enabled: false }],
        ["POST", `${A}/support-test-pipeline/dry-run`, {}],
        ["POST", `${A}/support-test-pipeline/run`, {}],
        [
          "POST",
          `${A}/support-test-pipeline/propose-change`,
          { title: "Send later", description: "After nine.", change_type: "change_schedule" },
        ],
      ];
      const statuses = async (as: Who | null) => {
        const out: number[] = [];
        for (const [method, path, body] of tries)
          out.push((await call(as, method, path, body)).status);
        return out;
      };
      expect(await statuses("operator")).toEqual([200, 200, 200, 200, 200, 403, 201]);
      expect(await statuses("runner")).toEqual([200, 200, 200, 403, 403, 201, 403]);
      expect(await statuses("auditor")).toEqual([200, 200, 200, 403, 403, 403, 403]);
      // Working on customer accounts opens nothing here: not a list, not a run, not a proposal.
      expect(await statuses("accounts")).toEqual([403, 403, 403, 403, 403, 403, 403]);
      expect(await statuses("customer")).toEqual([403, 403, 403, 403, 403, 403, 403]);
      expect(await statuses(null)).toEqual([401, 401, 401, 401, 401, 401, 401]);
      // The retry is the runner's too: dry for a run that succeeded, which is never run live again.
      const last = (
        await json<{ runs: AutomationRunDto[] }>(
          await call(
            "operator",
            "GET",
            `${R}?slug=support-test-pipeline&status=succeeded&dry_run=false&limit=1`,
          ),
        )
      ).runs[0];
      expect((await call("operator", "POST", `${R}/${last?.id}/retry`, {})).status).toBe(403);
      expect(
        (await call("runner", "POST", `${R}/${last?.id}/retry`, { from_step_index: 2 })).status,
      ).toBe(409);
      expect(
        (
          await call("runner", "POST", `${R}/${last?.id}/retry`, {
            from_step_index: 2,
            dry_run: true,
          })
        ).status,
      ).toBe(201);
    });

    test("a run's trace is read with an automations permission or the audit log's, never with staff:accounts", async () => {
      // The key a script gets by default holds staff:accounts and no automations permission.
      const run = (
        await json<{ runs: AutomationRunDto[] }>(
          await call("operator", "GET", `${R}?slug=accounting-mrr-monthly-snapshot&limit=1`),
        )
      ).runs[0];
      expect(run?.workflow_domain).toBe("accounting");
      const before = (await audited("accounts")).length;
      for (const path of [
        `${R}/${run?.id}`,
        `${R}?domain=accounting`,
        `${R}?slug=access-expiring-api-keys-notice`,
        `${A}/accounting-mrr-monthly-snapshot`,
        `${A}?domain=access`,
      ])
        expect([path, (await call("accounts", "GET", path)).status]).toEqual([path, 403]);
      // Refused before anything is read or recorded.
      expect((await audited("accounts")).length).toBe(before);
      // Whoever may read it gets the trace, with what the steps saved.
      for (const who of ["operator", "runner", "auditor"] as const) {
        const res = await call(who, "GET", `${R}/${run?.id}`);
        expect([who, res.status]).toEqual([who, 200]);
        const { run: traced } = await json<{ run: AutomationRunDto }>(res);
        expect(
          traced.steps?.find((s) => s.step_key === "price_accounts")?.output_json,
        ).toHaveProperty("mrr_cents");
      }
    });

    test("every call is on the audit log under the permission it used; a refusal is not", async () => {
      const kinds = async (who: Who) =>
        [
          ...new Set((await audited(who)).map((line) => line.replace(/ [0-9a-f-]{36}$/, ""))),
        ].sort();
      expect(await kinds("customer")).toEqual([]);
      expect(await kinds("accounts")).toEqual([]);
      // Each reader is recorded under the permission that let them read.
      expect(await kinds("runner")).toEqual([
        "staff:automations_run automation.list",
        "staff:automations_run automation.read support-test-pipeline",
        "staff:automations_run automation.run support-test-pipeline",
        "staff:automations_run automation_run.list",
        "staff:automations_run automation_run.read",
        "staff:automations_run automation_run.retry",
      ]);
      expect(await kinds("auditor")).toEqual([
        "staff:audit automation.list",
        "staff:audit automation.read support-test-pipeline",
        "staff:audit automation_run.list",
        "staff:audit automation_run.read",
      ]);
      expect(await kinds("operator")).toEqual([
        "staff:automations automation.change.propose support-test-pipeline",
        "staff:automations automation.dry_run support-test-pipeline",
        "staff:automations automation.list",
        "staff:automations automation.read no-such-automation",
        "staff:automations automation.read support-test-pipeline",
        "staff:automations automation.update support-test-pipeline",
        "staff:automations automation_run.list",
        "staff:automations automation_run.read",
      ]);
      // Each call once: the operator's change is on the log before it is made.
      expect(
        (await audited("operator")).filter((line) =>
          line.endsWith("automation.update support-test-pipeline"),
        ),
      ).toHaveLength(1);
    });

    test("switching one on sets its next run; the schedule and timezone are checked", async () => {
      const slug = "renewals-plan-expiry-nudge";
      const patch = async (body: unknown) => {
        const res = await call("scheduler", "PATCH", `${A}/${slug}`, body);
        return {
          status: res.status,
          ...(await json<{ automation?: AutomationDefinitionDto; detail?: string }>(res)),
        };
      };
      // 08:30 in Amsterdam is 07:30 UTC in December; now is 10:00 UTC, so tomorrow.
      expect((await patch({ enabled: true })).automation).toMatchObject({
        enabled: true,
        effective_schedule: "30 8 * * *",
        next_run_at: "2026-12-10T07:30:00.000Z",
      });
      expect(
        (await patch({ schedule_override: "0 12 * * *", timezone: "UTC" })).automation,
      ).toMatchObject({
        schedule_override: "0 12 * * *",
        effective_schedule: "0 12 * * *",
        default_schedule: "30 8 * * *",
        timezone: "UTC",
        next_run_at: "2026-12-09T12:00:00.000Z",
      });
      expect((await patch({ schedule_override: null })).automation).toMatchObject({
        schedule_override: null,
        effective_schedule: "30 8 * * *",
        next_run_at: "2026-12-10T08:30:00.000Z",
      });
      expect(
        (await patch({ enabled: false, timezone: "Europe/Amsterdam" })).automation,
      ).toMatchObject({
        enabled: false,
        next_run_at: null,
      });
      expect(await patch({ schedule_override: "every day at nine" })).toMatchObject({
        status: 400,
        detail: expect.stringContaining("five fields"),
      });
      expect(await patch({ schedule_override: "0 0 31 2 *" })).toMatchObject({
        status: 400,
        detail: "This schedule never fires",
      });
      expect(await patch({ timezone: "Mars/Olympus" })).toMatchObject({
        status: 400,
        detail: "Unknown timezone Mars/Olympus",
      });
      expect((await patch({})).status).toBe(400);
      expect((await patch({ run_count: 99 })).status).toBe(422);
      // One that staff start by hand takes no schedule.
      expect(
        (
          await call("scheduler", "PATCH", `${A}/comms-legal-update-draft`, {
            schedule_override: "0 9 * * *",
          })
        ).status,
      ).toBe(400);
      expect(
        await first(
          sql`select enabled, schedule_override, updated_by from automation_definition where slug = ${slug}`,
        ),
      ).toEqual({
        enabled: false,
        schedule_override: null,
        updated_by: PEOPLE.scheduler.directusUserId,
      });
    });

    test("switching one on or changing when it runs takes the permission to run it too", async () => {
      const slug = "support-stale-ticket-nudge";
      const saved = () =>
        first(sql`select enabled, schedule_override, timezone, next_run_at
          from automation_definition where slug = ${slug}`);
      const off = { enabled: false, schedule_override: null, timezone: "Europe/Amsterdam" };
      expect(await saved()).toMatchObject({ ...off, next_run_at: null });
      // Whoever may change automations but not run them would otherwise run this one every
      // minute, live, under nobody's name: switched on, with a schedule of their own.
      const logged = (await audited("operator")).length;
      for (const body of [
        { enabled: true, schedule_override: "* * * * *" },
        { enabled: true },
        { schedule_override: "* * * * *" },
        { schedule_override: null },
        { timezone: "Pacific/Kiritimati" },
        { enabled: false, timezone: "UTC" },
      ]) {
        const res = await call("operator", "PATCH", `${A}/${slug}`, body);
        expect([body, res.status]).toEqual([body, 403]);
      }
      expect(await saved()).toMatchObject({ ...off, next_run_at: null });
      expect((await audited("operator")).length).toBe(logged);
      // Nor does the permission to run change anything by itself.
      expect((await call("runner", "PATCH", `${A}/${slug}`, { enabled: true })).status).toBe(403);

      // With both it is switched on, and the change is on record under the permission to run.
      const on = await call("scheduler", "PATCH", `${A}/${slug}`, {
        enabled: true,
        schedule_override: "*/30 * * * *",
      });
      expect(on.status).toBe(200);
      expect(await saved()).toMatchObject({ enabled: true, schedule_override: "*/30 * * * *" });
      expect((await audited("scheduler")).at(-1)).toBe(
        `staff:automations_run automation.update ${slug}`,
      );
      // Running, it is still not the operator's to reschedule: a timezone moves the next run.
      for (const body of [{ timezone: "Pacific/Kiritimati" }, { schedule_override: "* * * * *" }])
        expect((await call("operator", "PATCH", `${A}/${slug}`, body)).status).toBe(403);
      expect(await saved()).toMatchObject({
        schedule_override: "*/30 * * * *",
        timezone: "Europe/Amsterdam",
      });
      // Switching it off stops live runs, so the permission to change is enough.
      const stopped = await call("operator", "PATCH", `${A}/${slug}`, { enabled: false });
      expect(stopped.status).toBe(200);
      expect(await saved()).toMatchObject({ enabled: false, next_run_at: null });
      expect((await audited("operator")).at(-1)).toBe(
        `staff:automations automation.update ${slug}`,
      );
      await call("scheduler", "PATCH", `${A}/${slug}`, { schedule_override: null });
    });

    test("a schedule is checked and its next run worked out once, and never while the row is locked", async () => {
      const slug = "renewals-plan-expiry-nudge";
      const sparse = "0 0 29 2 *";
      // Looking ahead to the next 29 February reads the clock some ten thousand times.
      const once = await clockReads(() => nextCronRun(parseCron(sparse), "UTC", NOW));
      expect(once).toBeGreaterThan(5_000);
      let saved: AutomationDefinitionDto | undefined;
      const patching = await clockReads(async () => {
        saved = await patchAutomation(
          engine,
          slug,
          { enabled: true, schedule_override: sparse, timezone: "UTC" },
          PEOPLE.scheduler.directusUserId,
        );
      });
      expect(saved).toMatchObject({ enabled: true, next_run_at: "2028-02-29T00:00:00.000Z" });
      // Saving it looks ahead once: not once to check it and again to schedule it.
      expect(patching).toBeLessThan(once * 1.5);

      // A change saved between the look ahead and the lock is not worked out again under
      // the lock: the save is refused, and the other change stands.
      const racing = new Proxy(database.db, {
        get(db, property, receiver) {
          if (property !== "transaction") return Reflect.get(db, property, receiver);
          return async (...args: Parameters<typeof db.transaction>) => {
            await sql`update automation_definition set timezone = 'Europe/Amsterdam' where slug = ${slug}`;
            return db.transaction(...args);
          };
        },
      });
      await expect(
        patchAutomation(
          { ...engine, db: racing },
          slug,
          { enabled: false },
          PEOPLE.scheduler.directusUserId,
        ),
      ).rejects.toMatchObject({
        status: 409,
        message: "This automation was changed just now. Look at it again, then save.",
      });
      expect(
        await first(sql`select enabled, timezone from automation_definition where slug = ${slug}`),
      ).toEqual({ enabled: true, timezone: "Europe/Amsterdam" });
      await patchAutomation(
        engine,
        slug,
        { enabled: false, schedule_override: null },
        PEOPLE.scheduler.directusUserId,
      );
    });

    test("dry-run answers the run and its impact; run answers 201, and 200 for a key it has seen", async () => {
      const dry = await call("operator", "POST", `${A}/support-test-pipeline/dry-run`, {
        input: { count: 1 },
      });
      expect(dry.status).toBe(200);
      expect(await json<{ run: AutomationRunDto; impact: ImpactDto }>(dry)).toMatchObject({
        run: {
          dry_run: true,
          trigger_kind: "dry_run",
          status: "succeeded",
          actor_email: "operator@dembrane.test",
        },
        impact: {
          summary: "1 sent",
          affected_count: 1,
          items: [{ label: "id-0!", action: "send" }],
        },
      });
      expect(
        (
          await call("operator", "POST", `${A}/support-test-pipeline/dry-run`, {
            input: { count: 99 },
          })
        ).status,
      ).toBe(422);
      const key = `once-${newId()}`;
      const first = await call("runner", "POST", `${A}/support-test-pipeline/run`, {
        idempotency_key: key,
      });
      const again = await call("runner", "POST", `${A}/support-test-pipeline/run`, {
        idempotency_key: key,
      });
      expect([first.status, again.status]).toEqual([201, 200]);
      expect((await json<{ run: AutomationRunDto }>(again)).run.id).toBe(
        (await json<{ run: AutomationRunDto }>(first)).run.id,
      );
    });

    test("a retry over HTTP answers the child run with its trace", async () => {
      fail = "send";
      const failedRun = (
        await json<{ run: AutomationRunDto }>(
          await call("runner", "POST", `${A}/support-test-pipeline/run`, {}),
        )
      ).run;
      fail = null;
      expect(failedRun.status).toBe("failed");
      const res = await call("runner", "POST", `${R}/${failedRun.id}/retry`, {});
      expect(res.status).toBe(201);
      expect((await json<{ run: AutomationRunDto }>(res)).run).toMatchObject({
        parent_run_id: failedRun.id,
        resume_from_step_index: 2,
        trigger_kind: "retry",
        status: "succeeded",
        steps: [
          { status: "reused" },
          { status: "reused" },
          { status: "succeeded" },
          { status: "succeeded" },
        ],
      });
      expect(
        (await call("runner", "POST", `${R}/${failedRun.id}/retry`, { from_step_index: 3 })).status,
      ).toBe(409);
    });

    test("a proposed change becomes an internal ticket that names the automation, its file and the run", async () => {
      proposals.length = 0;
      const failedRun = (
        await json<{ runs: AutomationRunDto[] }>(
          await call("operator", "GET", `${R}?slug=support-test-pipeline&status=failed&limit=1`),
        )
      ).runs[0];
      const res = await call("operator", "POST", `${A}/support-test-pipeline/propose-change`, {
        title: "Retry the mail provider before failing",
        description: "The send step gives up on the first timeout.",
        change_type: "fix_failure",
        run_id: failedRun?.id,
        step_key: "send",
      });
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({
        ticket_id: n("70", 1),
        ticket_number: 101,
        subject: "[Automation: support-test-pipeline] Retry the mail provider before failing",
      });
      expect(proposals).toHaveLength(1);
      expect(proposals[0]).toMatchObject({
        subject: "[Automation: support-test-pipeline] Retry the mail provider before failing",
        openedBy: PEOPLE.operator.directusUserId,
        labels: [
          { slug: "automation", name: "Automation" },
          { slug: "automation:support-test-pipeline", name: "automation:support-test-pipeline" },
        ],
        context: {
          automation: {
            proposal_kind: "change",
            slug: "support-test-pipeline",
            workflow_domain: "support",
            source_file: pipeline.sourceFile,
            code_hash: pipeline.codeHash,
            change_type: "fix_failure",
            run_id: failedRun?.id,
            step_key: "send",
          },
        },
      });
      const body = proposals[0]?.body ?? "";
      for (const part of [
        "The send step gives up on the first timeout.",
        "**Kind of change:** Fix a failing run",
        `\`${failedRun?.id}\``,
        "step `send`",
        "The mail provider timed out after 30 s",
        pipeline.sourceFile,
        "3. `send` (action): Send",
      ])
        expect(body).toContain(part);
      // A run of another automation, a step it does not have, an automation that is not there.
      const other = (
        await json<{ runs: AutomationRunDto[] }>(
          await call("operator", "GET", `${R}?slug=support-sla-escalation&limit=1`),
        )
      ).runs[0];
      const propose = (slug: string, extra: object) =>
        call("operator", "POST", `${A}/${slug}/propose-change`, {
          title: "Change it",
          description: "Please.",
          change_type: "modify_logic",
          ...extra,
        });
      expect((await propose("support-test-pipeline", { run_id: other?.id })).status).toBe(400);
      expect((await propose("support-test-pipeline", { step_key: "nope" })).status).toBe(400);
      expect((await propose("no-such-automation", {})).status).toBe(404);
      expect((await propose("support-test-pipeline", { change_type: "rewrite" })).status).toBe(422);
      expect(proposals).toHaveLength(1);
    });

    test("a proposed new automation becomes an internal ticket labelled automation:new", async () => {
      proposals.length = 0;
      const res = await call("operator", "POST", `${A}/propose-new`, {
        workflow_domain: "sales",
        title: "Chase unsigned DPAs",
        trigger_description: "Every Monday morning.",
        desired_outcome: "A Triage item per DPA sent more than two weeks ago and not signed.",
        target_objects: ["quotes", "organisations"],
      });
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({
        ticket_number: 101,
        subject: "[New automation] Chase unsigned DPAs",
      });
      expect(proposals[0]).toMatchObject({
        openedBy: PEOPLE.operator.directusUserId,
        labels: [
          { slug: "automation", name: "Automation" },
          { slug: "automation:new", name: "automation:new" },
        ],
        context: {
          automation: {
            proposal_kind: "new",
            workflow_domain: "sales",
            target_objects: ["quotes", "organisations"],
          },
        },
      });
      expect(proposals[0]?.body).toContain(
        "A Triage item per DPA sent more than two weeks ago and not signed.",
      );
      expect(
        (
          await call("runner", "POST", `${A}/propose-new`, {
            workflow_domain: "sales",
            title: "No",
            trigger_description: "x",
            desired_outcome: "y",
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call("operator", "POST", `${A}/propose-new`, {
            workflow_domain: "finance",
            title: "Nope",
            trigger_description: "x",
            desired_outcome: "y",
          })
        ).status,
      ).toBe(422);
      // Proposing is for whoever works on automations: working on customer accounts, running
      // automations or reading the audit log does not open a ticket here.
      for (const who of ["accounts", "runner", "auditor", "customer"] as const)
        expect([
          who,
          (
            await call(who, "POST", `${A}/propose-new`, {
              workflow_domain: "sales",
              title: "Not mine to propose",
              trigger_description: "x",
              desired_outcome: "y",
            })
          ).status,
        ]).toEqual([who, 403]);
      expect(proposals).toHaveLength(1);
    });

    test("one person's proposals are counted: past ten an hour no more tickets are opened", async () => {
      proposals.length = 0;
      const change = () =>
        call("narrow", "POST", `${A}/support-test-pipeline/propose-change`, {
          title: "Again and again",
          description: "A script that does not stop.",
          change_type: "modify_logic",
        });
      const fresh = () =>
        call("narrow", "POST", `${A}/propose-new`, {
          workflow_domain: "support",
          title: "Again and again",
          trigger_description: "Whenever.",
          desired_outcome: "More tickets.",
        });
      // The two kinds of proposal are counted together.
      for (let i = 0; i < PROPOSAL_LIMIT.capacity; i++)
        expect((await (i % 2 ? fresh() : change())).status).toBe(201);
      const logged = (await audited("narrow")).length;
      for (const res of [await change(), await fresh()]) {
        expect(res.status).toBe(429);
        expect(await json<{ code: string }>(res)).toMatchObject({ code: "rate_limit.exceeded" });
      }
      expect(proposals).toHaveLength(PROPOSAL_LIMIT.capacity);
      expect((await audited("narrow")).length).toBe(logged);
      // Someone else's count is their own.
      expect(
        (
          await call("operator", "POST", `${A}/support-test-pipeline/propose-change`, {
            title: "One of mine",
            description: "Still within my ten.",
            change_type: "modify_logic",
          })
        ).status,
      ).toBe(201);
    });

    test("a body past 64 KB is refused before it is parsed; a dry run that finds the line full is refused, not queued", async () => {
      const big = { input: { note: "x".repeat(64 * 1024) } };
      for (const [who, path] of [
        ["operator", `${A}/support-test-pipeline/dry-run`],
        ["runner", `${A}/support-test-pipeline/run`],
        ["operator", `${A}/propose-new`],
        ["operator", `${A}/support-test-pipeline/propose-change`],
        ["customer", `${A}/support-test-pipeline/dry-run`],
        [null, `${A}/support-test-pipeline/run`],
      ] as const) {
        const res = await call(who, "POST", path, big);
        expect([who, path, res.status]).toEqual([who, path, 413]);
      }
      expect(
        (await call("operator", "PATCH", `${A}/support-test-pipeline`, { ...big, enabled: false }))
          .status,
      ).toBe(413);
      expect((await call("runner", "POST", `${R}/${newId()}/retry`, big)).status).toBe(413);
      // Under the limit the same call is read: the schema drops what the automation does not take.
      const fits = { input: { note: "x".repeat(32 * 1024) } };
      expect(
        (await call("operator", "POST", `${A}/support-test-pipeline/dry-run`, fits)).status,
      ).toBe(200);

      // With the line full, the route answers 429 at once instead of keeping the caller waiting.
      const held = Array.from({ length: MAX_DRY_RUNS_IN_LINE }, () =>
        dryRunAutomation(engine, "support-test-pipeline", {}, null),
      );
      const full = await call("operator", "POST", `${A}/support-test-pipeline/dry-run`, {});
      expect(full.status).toBe(429);
      expect(await json<{ code: string }>(full)).toMatchObject({ code: "rate_limit.exceeded" });
      await Promise.all(held);
      expect(
        (await call("operator", "POST", `${A}/support-test-pipeline/dry-run`, {})).status,
      ).toBe(200);
    });
  });

  // ── staff API keys ──────────────────────────────────────────────────────────

  describe("staff API keys", () => {
    type Minted = { key: StaffApiKeyRow; raw_token: string };
    const mint = (as: Who | null, body: object) => call(as, "POST", K, body);
    let minted: Minted;

    test("a staff member mints a key: shown once, stored as its SHA-256 only", async () => {
      const res = await mint("admin", {
        label: "Sam automations",
        scopes: ["staff:automations", "staff:accounts"],
        expires_in_days: 30,
      });
      expect(res.status).toBe(201);
      expect(res.headers.get("cache-control")).toBe("no-store");
      minted = await json<Minted>(res);
      expect(minted.raw_token).toMatch(/^dmb_sk_[0-9a-f]{64}$/);
      expect(minted.key).toEqual({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        label: "Sam automations",
        principal_app_user_id: n("a0", 1),
        principal_email: "admin@dembrane.test",
        principal_name: "admin Tester",
        token_prefix: minted.raw_token.slice(0, 15),
        scopes: ["staff:accounts", "staff:automations"],
        effective_scopes: ["staff:accounts", "staff:automations"],
        created_at: NOW.toISOString(),
        last_used_at: null,
        expires_at: at(30 * 1440),
        revoked_at: null,
        status: "active",
        legacy: false,
      });
      expect(minted.key.token_prefix).toMatch(/^dmb_sk_[0-9a-f]{8}$/);
      const row = await first(sql`select * from staff_api_key where id = ${minted.key.id}`);
      expect(row).toMatchObject({
        token_hash: createHash("sha256").update(minted.raw_token).digest("hex"),
        token_prefix: minted.raw_token.slice(0, 15),
        principal_user_id: PEOPLE.admin.directusUserId,
        created_by: PEOPLE.admin.directusUserId,
        scopes: ["staff:automations", "staff:accounts"],
      });
      expect(hashStaffKey(minted.raw_token)).toBe(row.token_hash as string);
      // The key itself is in no table: not with the key, not in a session, not on the audit log.
      const secret = minted.raw_token.slice(15);
      for (const table of ["staff_api_key", "auth_session", "staff_audit_event"]) {
        const dump = JSON.stringify(await sql`select * from ${sql(table)}`);
        expect([table, dump.includes(secret)]).toEqual([table, false]);
      }
      expect((await audited("admin")).at(-1)).toBe(
        `staff:grant governance.staff_key.mint ${minted.key.id}`,
      );
    });

    test("the list shows every key with its status and never a key or a hash", async () => {
      const res = await call("admin", "GET", K);
      expect(res.status).toBe(200);
      const text = await res.text();
      const { keys } = JSON.parse(text) as { keys: StaffApiKeyRow[] };
      expect(keys.find((k) => k.id === minted.key.id)).toEqual(minted.key);
      expect(text).not.toContain(hashStaffKey(minted.raw_token));
      expect(text).not.toContain("token_hash");
      expect(text).not.toContain(minted.raw_token);
      expect((await call("operator", "GET", K)).status).toBe(403);
      expect((await call(null, "GET", K)).status).toBe(401);
      // The roster the Access page already reads lists it beside the CLI's keys.
      const roster = await json<{ staff_keys: { id: string; label: string; scopes: string[] }[] }>(
        await call("admin", "GET", "/api/v2/admin/governance/staff-roster"),
      );
      expect(roster.staff_keys.find((k) => k.id === minted.key.id)).toMatchObject({
        label: "Sam automations",
        scopes: ["staff:accounts", "staff:automations"],
      });
    });

    test("a key never reaches further than the person minting it, and never grants or joins support", async () => {
      expect(
        (
          await mint("admin", {
            label: "mixed reader",
            scopes: ["staff:gtm_ingest", "staff:accounts"],
          })
        ).status,
      ).toBe(400);
      for (const p of NEVER_API_KEY_POLICIES) {
        const res = await mint("admin", { label: "too much", scopes: ["staff:accounts", p] });
        expect([p, res.status, (await json<{ detail: string }>(res)).detail]).toEqual([
          p,
          403,
          `A key never holds ${p}`,
        ]);
      }
      // Staff who hold two permissions cannot mint a key with a third.
      const beyond = await mint("narrow", {
        label: "more than mine",
        scopes: ["staff:automations", "staff:billing"],
      });
      expect([beyond.status, (await json<{ detail: string }>(beyond)).detail]).toEqual([
        403,
        "You do not hold staff:billing yourself",
      ]);
      expect(
        (await mint("narrow", { label: "exactly mine", scopes: ["staff:automations"] })).status,
      ).toBe(201);
      // Without staff:grant, no key at all.
      expect(
        (await mint("operator", { label: "no grant", scopes: ["staff:automations"] })).status,
      ).toBe(403);
      expect(
        (await mint("customer", { label: "customer", scopes: ["staff:automations"] })).status,
      ).toBe(403);
      expect((await mint(null, { label: "nobody", scopes: ["staff:automations"] })).status).toBe(
        401,
      );
      expect(
        (await mint("admin", { label: "unknown scope", scopes: ["staff:everything"] })).status,
      ).toBe(422);
      expect((await mint("admin", { label: "no scopes", scopes: [] })).status).toBe(422);
      expect(
        (
          await mint("admin", {
            label: "forever",
            scopes: ["staff:accounts"],
            expires_in_days: 366,
          })
        ).status,
      ).toBe(422);
    });

    test("a key cannot mint a key, even one that carries staff:grant", async () => {
      const res = await mint("key", { label: "from a key", scopes: ["staff:automations"] });
      expect(res.status).toBe(403);
      expect((await json<{ detail: string }>(res)).detail).toBe(
        "Staff API keys are minted from a signed-in staff session, never with a key",
      );
      expect(await audited("key")).toEqual([]);
    });

    test("a key acts as an active staff member who has signed in: by app user id or Directus id", async () => {
      const forSecond = await mint("admin", {
        label: "for a colleague",
        scopes: ["staff:accounts"],
        principal_app_user_id: PEOPLE.second.appUserId,
      });
      expect(forSecond.status).toBe(201);
      expect((await json<Minted>(forSecond)).key).toMatchObject({
        principal_app_user_id: PEOPLE.second.appUserId,
        principal_email: "second@dembrane.test",
      });
      expect(
        (
          await mint("admin", {
            label: "by directus id",
            scopes: ["staff:accounts"],
            principal_app_user_id: PEOPLE.second.directusUserId,
          })
        ).status,
      ).toBe(201);
      for (const notStaff of [PEOPLE.customer.appUserId, newId()])
        expect(
          (
            await mint("admin", {
              label: "not staff",
              scopes: ["staff:accounts"],
              principal_app_user_id: notStaff,
            })
          ).status,
        ).toBe(400);
      await sql`update directus_users set status = 'suspended' where id = ${PEOPLE.second.directusUserId}`;
      expect(
        (
          await mint("admin", {
            label: "suspended",
            scopes: ["staff:accounts"],
            principal_app_user_id: PEOPLE.second.appUserId,
          })
        ).status,
      ).toBe(400);
      await sql`update directus_users set status = 'active' where id = ${PEOPLE.second.directusUserId}`;
    });

    test("a presented key is found by its hash while it is neither revoked nor expired, and its use is noted", async () => {
      const found = await findUsableStaffKey(database.db, minted.raw_token, NOW);
      expect(found).toEqual({
        id: minted.key.id,
        principalUserId: PEOPLE.admin.directusUserId,
        scopes: ["staff:accounts", "staff:automations"],
      });
      const lastUsed = async () => {
        const used = (
          await first(sql`select last_used_at from staff_api_key where id = ${minted.key.id}`)
        ).last_used_at;
        return used instanceof Date ? used.toISOString() : null;
      };
      expect(await lastUsed()).toBe(NOW.toISOString());
      // Within five minutes the row is not written again; after, it is.
      await findUsableStaffKey(database.db, minted.raw_token, new Date(NOW.getTime() + 60_000));
      expect(await lastUsed()).toBe(NOW.toISOString());
      await findUsableStaffKey(database.db, minted.raw_token, new Date(NOW.getTime() + 6 * 60_000));
      expect(await lastUsed()).toBe(at(6));
      for (const wrong of [
        `${minted.raw_token}0`,
        minted.raw_token.slice(0, -1),
        "dmb_sk_",
        minted.raw_token.slice(7),
        `dmb_sk_${"0".repeat(64)}`,
      ])
        expect(await findUsableStaffKey(database.db, wrong, NOW)).toBeNull();
      // The day it expires it is over.
      expect(
        await findUsableStaffKey(database.db, minted.raw_token, new Date(at(30 * 1440))),
      ).toBeNull();
      // A scope a key may never hold is dropped even if a row came to carry it.
      await sql`update staff_api_key set scopes = '{staff:accounts,staff:grant,staff:support_join,staff:made_up}' where id = ${minted.key.id}`;
      expect((await findUsableStaffKey(database.db, minted.raw_token, NOW))?.scopes).toEqual([
        "staff:accounts",
      ]);
      await sql`update staff_api_key set scopes = '{staff:automations,staff:accounts}' where id = ${minted.key.id}`;
    });

    test("revoking ends a key at once, once; only staff:grant revokes", async () => {
      expect((await call("operator", "POST", `${K}/${minted.key.id}/revoke`)).status).toBe(403);
      expect(await findUsableStaffKey(database.db, minted.raw_token, NOW)).not.toBeNull();
      const res = await call("admin", "POST", `${K}/${minted.key.id}/revoke`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, revoked_at: NOW.toISOString() });
      expect(await findUsableStaffKey(database.db, minted.raw_token, NOW)).toBeNull();
      expect(
        await first(sql`select revoked_by from staff_api_key where id = ${minted.key.id}`),
      ).toEqual({ revoked_by: PEOPLE.admin.directusUserId });
      // Again: the same answer, nothing changes.
      expect(await (await call("second", "POST", `${K}/${minted.key.id}/revoke`)).json()).toEqual({
        ok: true,
        revoked_at: NOW.toISOString(),
      });
      const { keys } = await json<{ keys: StaffApiKeyRow[] }>(await call("admin", "GET", K));
      expect(keys.find((k) => k.id === minted.key.id)).toMatchObject({
        status: "revoked",
        revoked_at: NOW.toISOString(),
      });
      expect((await call("admin", "POST", `${K}/${newId()}/revoke`)).status).toBe(404);
      expect((await call("admin", "POST", `${K}/not-a-key/revoke`)).status).toBe(404);
      expect(await audited("admin")).toContain(
        `staff:grant governance.staff_key.revoke ${minted.key.id}`,
      );
    });

    test("an expired key lists as expired; a key the CLI made lists as legacy and is revoked by deleting it", async () => {
      const short = await json<Minted>(
        await mint("admin", { label: "short", scopes: ["staff:accounts"], expires_in_days: 1 }),
      );
      await sql`update staff_api_key set expires_at = ${at(-1)} where id = ${short.key.id}`;
      const legacy = newId();
      await sql`insert into auth_session (id, user_id, token, expires_at, user_agent, created_at, updated_at)
        values (${legacy}, ${PEOPLE.second.directusUserId}, ${`legacy-${newId()}`}, ${at(90 * 1440)},
          ${`staff-api-key:old-cli-key|until=${Math.floor(Date.parse(at(60 * 1440)) / 1000)}|scope=staff:accounts`}, ${at(-1440)}, ${at(-1440)})`;
      const { keys } = await json<{ keys: StaffApiKeyRow[] }>(await call("admin", "GET", K));
      expect(keys.find((k) => k.id === short.key.id)?.status).toBe("expired");
      expect(keys.find((k) => k.id === legacy)).toEqual({
        id: legacy,
        label: "old-cli-key",
        principal_app_user_id: n("a0", 2),
        principal_email: "second@dembrane.test",
        principal_name: "second",
        token_prefix: null,
        scopes: ["staff:accounts"],
        effective_scopes: [],
        created_at: at(-1440),
        last_used_at: null,
        expires_at: at(60 * 1440),
        revoked_at: null,
        status: "active",
        legacy: true,
      });
      expect((await call("admin", "POST", `${K}/${legacy}/revoke`)).status).toBe(200);
      expect(
        await first(sql`select count(*)::int as n from auth_session where id = ${legacy}`),
      ).toEqual({ n: 0 });
      // A session that is not a key is not one to revoke here.
      const browser = newId();
      await sql`insert into auth_session (id, user_id, token, expires_at, user_agent)
        values (${browser}, ${PEOPLE.second.directusUserId}, ${`browser-${newId()}`}, ${at(1440)}, 'Mozilla/5.0')`;
      expect((await call("admin", "POST", `${K}/${browser}/revoke`)).status).toBe(404);
      expect(
        await first(sql`select count(*)::int as n from auth_session where id = ${browser}`),
      ).toEqual({ n: 1 });
    });

    test("a session that only carries a key's user agent is listed as a key for active staff alone", async () => {
      const marked = async (userId: string, agent: string) => {
        const id = newId();
        await sql`insert into auth_session (id, user_id, token, expires_at, user_agent, created_at, updated_at)
          values (${id}, ${userId}, ${`marked-${newId()}`}, ${at(90 * 1440)}, ${agent}, ${at(-10)}, ${at(-10)})`;
        return id;
      };
      const claim = "staff-api-key:forged|until=4102444800|scope=staff:accounts";
      // A customer and a colleague without the staff role: whatever their session says.
      const notStaff = [
        await marked(PEOPLE.customer.directusUserId, claim),
        await marked(PEOPLE.operator.directusUserId, claim),
      ];
      // Staff, with scopes no key may hold written into the session.
      const staff = await marked(
        PEOPLE.second.directusUserId,
        "staff-api-key:cli|scope=staff:accounts,staff:support_join,staff:grant",
      );
      const listed = async () => {
        const { keys } = await json<{ keys: StaffApiKeyRow[] }>(await call("admin", "GET", K));
        const roster = await json<{
          staff_keys: { id: string; scopes: string[]; policies: string[] }[];
        }>(await call("admin", "GET", "/api/v2/admin/governance/staff-roster"));
        return { keys, roster: roster.staff_keys };
      };
      const seen = await listed();
      for (const id of notStaff) {
        expect(seen.keys.some((k) => k.id === id)).toBe(false);
        expect(seen.roster.some((k) => k.id === id)).toBe(false);
      }
      expect(seen.keys.find((k) => k.id === staff)).toMatchObject({
        label: "cli",
        scopes: ["staff:accounts"],
        status: "active",
        legacy: true,
      });
      expect(seen.roster.find((k) => k.id === staff)).toMatchObject({
        scopes: ["staff:accounts"],
        policies: [],
      });
      expect(seen.keys.find((k) => k.id === staff)?.effective_scopes).toEqual([]);
      // Suspended, the same session is nobody's key; active again, it is listed again.
      await sql`update directus_users set status = 'suspended' where id = ${PEOPLE.second.directusUserId}`;
      const suspended = await listed();
      expect(suspended.keys.some((k) => k.id === staff)).toBe(false);
      expect(suspended.roster.some((k) => k.id === staff)).toBe(false);
      await sql`update directus_users set status = 'active' where id = ${PEOPLE.second.directusUserId}`;
      expect((await listed()).keys.some((k) => k.id === staff)).toBe(true);
      // Listed or not, such a session can be ended by its id.
      for (const id of [staff, ...notStaff])
        expect((await call("admin", "POST", `${K}/${id}/revoke`)).status).toBe(200);
      expect(
        await first(sql`select count(*)::int as n from auth_session
          where user_agent like 'staff-api-key:%'`),
      ).toEqual({ n: 0 });
    });

    test("taking staff away from someone revokes their keys for good", async () => {
      const theirs = await json<Minted>(
        await mint("admin", {
          label: "theirs",
          scopes: ["staff:accounts"],
          principal_app_user_id: PEOPLE.second.appUserId,
        }),
      );
      await sql`insert into staff_policy_grant (id, app_user_id, policy, reason)
        values (gen_random_uuid(), ${PEOPLE.admin.appUserId}, 'staff:grant', 'Test role administrator')
        on conflict do nothing`;
      const grants = staffGrants(database.db);
      await expect(
        grants.revoke("admin@dembrane.test", "admin@dembrane.test"),
      ).rejects.toBeInstanceOf(GrantError);
      expect(await grants.revoke("second@dembrane.test", "admin@dembrane.test")).toMatchObject({
        changed: true,
      });
      expect(
        await first(sql`select count(*)::int as n from staff_api_key
          where principal_user_id = ${PEOPLE.second.directusUserId} and revoked_at is null`),
      ).toEqual({ n: 0 });
      expect(
        await first(sql`select revoked_by from staff_api_key where id = ${theirs.key.id}`),
      ).toEqual({ revoked_by: PEOPLE.admin.directusUserId });
      // Staff again later: the old keys stay dead.
      await sql`update directus_users set role = ${n("f0", 1)} where id = ${PEOPLE.second.directusUserId}`;
      expect(await findUsableStaffKey(database.db, theirs.raw_token, NOW)).toBeNull();
    });

    test("sensitive actions require a person even when a key claims the policy", () => {
      expect(STAFF_POLICIES.filter((p) => !NEVER_API_KEY_POLICIES.includes(p))).toContain(
        "staff:automations_run",
      );
      expect([...NEVER_API_KEY_POLICIES]).toEqual([
        "staff:grant",
        "staff:support_join",
        "staff:privacy",
        "staff:webhooks",
        "staff:communications_send",
        "staff:gtm_signals",
        "staff:gtm_match",
        "staff:support",
        "staff:resources_publish",
      ]);
    });
  });
});
