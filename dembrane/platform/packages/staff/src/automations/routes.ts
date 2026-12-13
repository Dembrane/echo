import { hasStaffPolicy, requireStaff, type StaffAudit, type StaffPolicy } from "@dembrane/access";
import {
  BadRequestError,
  ForbiddenError,
  isUuid,
  NotFoundError,
  StatusError,
} from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import type { Limit, RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { type AutomationDefinition, type AutomationServices, WORKFLOW_DOMAINS } from "./dsl";
import {
  type AutomationEngineDeps,
  dryRunAutomation,
  getAutomation,
  getRun,
  listAutomations,
  listRuns,
  patchAutomation,
  retryRunFromStep,
  runAutomation,
  syncedOnce,
} from "./engine";
import { AUTOMATIONS } from "./registry";

/** A label on the ticket a proposal becomes. */
export interface ProposalLabel {
  readonly slug: string;
  readonly name: string;
}

/**
 * Opens the internal support ticket a proposal becomes and answers its id and number. The
 * API passes support's opener: staff never imports the support package.
 */
export type OpenProposalTicket = (ticket: {
  readonly subject: string;
  readonly body: string;
  /** Directus user id of the staff member who proposes. */
  readonly openedBy: string;
  readonly labels: readonly ProposalLabel[];
  readonly context: Record<string, unknown>;
}) => Promise<{ readonly id: string; readonly number: number; readonly subject: string }>;

export interface StaffAutomationsRouteDeps {
  readonly db: Db;
  readonly staffAudit: StaffAudit;
  /** Counts the proposals one staff member sends: each opens a ticket. */
  readonly limiter: RateLimiter;
  /** What steps reach besides the database; the email engine's context, or null. */
  readonly services: AutomationServices;
  readonly openProposalTicket: OpenProposalTicket;
  readonly now?: () => Date;
  /** The automations to serve; the registry unless a test brings its own. */
  readonly automations?: readonly AutomationDefinition[];
}

type Policies = readonly [StaffPolicy, ...StaffPolicy[]];
/**
 * Whoever works on automations, runs them or reads the audit log reads them, their runs and
 * each run's trace. Not whoever works on customer accounts: a trace holds billing totals,
 * staff key prefixes and support queues, which staff:accounts opens nowhere else.
 */
const READ: Policies = ["staff:automations", "staff:automations_run", "staff:audit"];
const CHANGE: Policies = ["staff:automations"];
const RUN: Policies = ["staff:automations_run"];

/** Ten proposals an hour from one staff member: each becomes a ticket in the support inbox. */
export const PROPOSAL_LIMIT: Limit = {
  name: "automation.propose",
  capacity: 10,
  windowSeconds: 3600,
};

// The largest thing sent here is a proposal's text. Past this a body is refused before it
// is parsed.
const bodySize = bodyLimit({
  maxSize: 64 * 1024,
  onError: () => {
    throw new StatusError(413, "request.too_large");
  },
});

const flag = z.enum(["true", "false"]).transform((v) => v === "true");
const Domain = z.enum(WORKFLOW_DOMAINS);
const Input = z.record(z.string(), z.unknown());

const ListQuery = z.object({
  domain: Domain.optional(),
  enabled: flag.optional(),
  q: z.string().trim().min(1).max(200).optional(),
});
const RunsQuery = z.object({
  slug: z.string().trim().min(1).max(64).optional(),
  domain: Domain.optional(),
  status: z.enum(["queued", "running", "waiting", "succeeded", "failed", "cancelled"]).optional(),
  dry_run: flag.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
const PatchBody = z.strictObject({
  enabled: z.boolean().optional(),
  schedule_override: z.string().trim().min(1).max(120).nullable().optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
});
const DryRunBody = z.object({ input: Input.optional() });
const RunBody = z.object({
  input: Input.optional(),
  idempotency_key: z.string().trim().min(1).max(128).optional(),
});
const RetryBody = z.object({
  from_step_index: z.number().int().min(0).max(100).optional(),
  dry_run: z.boolean().optional(),
});
const CHANGE_TYPES = [
  "modify_logic",
  "change_schedule",
  "fix_failure",
  "disable_or_retire",
] as const;
const ProposeChangeBody = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(1).max(8_000),
  change_type: z.enum(CHANGE_TYPES),
  run_id: z.guid().optional(),
  step_key: z.string().trim().min(1).max(48).optional(),
});
const ProposeNewBody = z.object({
  workflow_domain: Domain,
  title: z.string().trim().min(3).max(160),
  trigger_description: z.string().trim().min(1).max(2_000),
  desired_outcome: z.string().trim().min(1).max(8_000),
  target_objects: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
});

const CHANGE_TYPE_WORDS: Record<(typeof CHANGE_TYPES)[number], string> = {
  modify_logic: "Change what it does",
  change_schedule: "Change when it runs",
  fix_failure: "Fix a failing run",
  disable_or_retire: "Switch it off or retire it",
};

const AUTOMATION_LABEL: ProposalLabel = { slug: "automation", name: "Automation" };

/**
 * Staff automations under `/api/v2/admin/automations` and `/api/v2/admin/automation-runs`:
 * the list and each automation's switch and schedule, dry runs, live runs, retries from a
 * step, and proposals to change or add one, which open an internal support ticket. Every
 * call is checked against a named staff permission and recorded before it acts.
 *
 * Three permissions: staff:automations reads, switches off, dry-runs and proposes;
 * staff:automations_run starts and retries live runs; switching an automation on or
 * changing when it runs takes both, because the schedule then runs it live.
 */
export function createStaffAutomationsRoutes(deps: StaffAutomationsRouteDeps) {
  const automations = deps.automations ?? AUTOMATIONS;
  const engine: AutomationEngineDeps = {
    db: deps.db,
    services: deps.services,
    automations,
    ...(deps.now && { now: deps.now }),
  };
  // The definitions reach the database on the first request, once. Building the routes
  // touches nothing.
  const ready = syncedOnce(deps.db, automations, deps.now);

  /** Refuses a caller who holds none of the permissions, before anything they sent is read. */
  function allow(c: Ctx, anyOf: Policies) {
    const who = requireUser(c);
    if (!anyOf.some((p) => hasStaffPolicy(who, p)))
      throw new ForbiddenError("access.staff_only", { message: "Staff-only" });
    return who;
  }

  async function staff(
    c: Ctx,
    anyOf: Policies,
    action: string,
    target?: readonly [string, string],
    detail?: Record<string, unknown>,
  ) {
    const who = requireUser(c);
    // Recorded under the permission the caller holds; refused under the first when none.
    const permission = anyOf.find((p) => hasStaffPolicy(who, p)) ?? anyOf[0];
    await requireStaff(deps.staffAudit, who, {
      permission,
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    await ready();
    return who;
  }

  const definitionOf = (slug: string) => {
    const def = automations.find((a) => a.slug === slug);
    if (!def)
      throw new NotFoundError("request.route_not_found", { message: "Automation not found" });
    return def;
  };
  const runIdOf = (c: Ctx) => {
    const id = c.req.param("runId") ?? "";
    if (!isUuid(id))
      throw new NotFoundError("request.route_not_found", { message: "Run not found" });
    return id;
  };
  const target = (slug: string) => ["automation_definition", slug] as const;

  const app = new Hono<Env>();
  const A = "/api/v2/admin/automations";
  const R = "/api/v2/admin/automation-runs";
  app.use(`${A}/*`, bodySize);
  app.use(`${R}/*`, bodySize);

  app.get(A, async (c) => {
    allow(c, READ);
    const q = parse(
      ListQuery,
      {
        domain: c.req.query("domain") || undefined,
        enabled: c.req.query("enabled") || undefined,
        q: c.req.query("q")?.trim() || undefined,
      },
      "query",
    );
    await staff(c, READ, "automation.list");
    return c.json({ automations: await listAutomations(engine, q) });
  });

  // Before the routes that take a slug: "propose-new" is not one.
  app.post(`${A}/propose-new`, async (c) => {
    await deps.limiter.checkUser(PROPOSAL_LIMIT, allow(c, CHANGE).directusUserId);
    const b = await body(c, ProposeNewBody);
    const who = await staff(c, CHANGE, "automation.new.propose", undefined, {
      workflow_domain: b.workflow_domain,
    });
    const ticket = await deps.openProposalTicket({
      subject: `[New automation] ${b.title}`,
      body: [
        `**Proposal for a new automation** in the ${b.workflow_domain} workflow.`,
        `**What should start it**\n\n${b.trigger_description}`,
        `**What it should do**\n\n${b.desired_outcome}`,
        b.target_objects?.length ? `**Objects it works on:** ${b.target_objects.join(", ")}` : "",
        "**Where it goes:** a new definition in `dembrane/platform/packages/staff/src/automations/registry.ts`, added to `AUTOMATIONS`. It appears in the dashboard switched off after the next deploy.",
      ]
        .filter(Boolean)
        .join("\n\n"),
      openedBy: who.directusUserId,
      labels: [AUTOMATION_LABEL, { slug: "automation:new", name: "automation:new" }],
      context: {
        automation: {
          proposal_kind: "new",
          workflow_domain: b.workflow_domain,
          target_objects: b.target_objects ?? [],
        },
      },
    });
    return c.json(
      { ticket_id: ticket.id, ticket_number: ticket.number, subject: ticket.subject },
      201,
    );
  });

  app.get(`${A}/:slug`, async (c) => {
    const slug = c.req.param("slug");
    await staff(c, READ, "automation.read", target(slug));
    return c.json(await getAutomation(engine, slug));
  });

  app.patch(`${A}/:slug`, async (c) => {
    const slug = c.req.param("slug");
    allow(c, CHANGE);
    const patch = await body(c, PatchBody);
    if (Object.values(patch).every((v) => v === undefined))
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    // Switched on, an automation runs live on its schedule, and a schedule or timezone decides
    // when: whoever sets any of them starts live runs, so needs the permission to run one as
    // well. Switching one off takes only the permission to change it.
    const schedules =
      patch.enabled === true ||
      patch.schedule_override !== undefined ||
      patch.timezone !== undefined;
    if (schedules) allow(c, RUN);
    const who = await staff(c, schedules ? RUN : CHANGE, "automation.update", target(slug), patch);
    return c.json({ automation: await patchAutomation(engine, slug, patch, who.directusUserId) });
  });

  app.post(`${A}/:slug/dry-run`, async (c) => {
    const slug = c.req.param("slug");
    allow(c, CHANGE);
    const b = await body(c, DryRunBody);
    const who = await staff(c, CHANGE, "automation.dry_run", target(slug), {
      input_keys: Object.keys(b.input ?? {}),
    });
    const { run, impact } = await dryRunAutomation(engine, slug, b.input, who.directusUserId);
    return c.json({ run, impact });
  });

  app.post(`${A}/:slug/run`, async (c) => {
    const slug = c.req.param("slug");
    allow(c, RUN);
    const b = await body(c, RunBody);
    const who = await staff(c, RUN, "automation.run", target(slug), {
      input_keys: Object.keys(b.input ?? {}),
      has_idempotency_key: b.idempotency_key !== undefined,
    });
    const done = await runAutomation(engine, slug, {
      input: b.input,
      dryRun: false,
      trigger: "manual",
      actorUserId: who.directusUserId,
      idempotencyKey: b.idempotency_key,
    });
    // The same key again answers the first run: nothing was started, so not a 201.
    return c.json({ run: done.run }, done.replayed ? 200 : 201);
  });

  app.post(`${A}/:slug/propose-change`, async (c) => {
    const slug = c.req.param("slug");
    await deps.limiter.checkUser(PROPOSAL_LIMIT, allow(c, CHANGE).directusUserId);
    const b = await body(c, ProposeChangeBody);
    const who = await staff(c, CHANGE, "automation.change.propose", target(slug), {
      change_type: b.change_type,
      run_id: b.run_id ?? null,
      step_key: b.step_key ?? null,
    });
    const def = definitionOf(slug);
    const { automation } = await getAutomation(engine, slug);
    if (b.step_key && !def.stepDefs.some((s) => s.key === b.step_key))
      throw new BadRequestError("request.invalid", {
        message: "This automation has no step with that key",
      });
    const run = b.run_id ? await getRun(engine, b.run_id) : null;
    if (run && run.automation_slug !== slug)
      throw new BadRequestError("request.invalid", {
        message: "That run belongs to another automation",
      });
    const schedule = automation.effective_schedule
      ? `\`${automation.effective_schedule}\` (${automation.timezone})`
      : automation.trigger_kind;
    const ticket = await deps.openProposalTicket({
      subject: `[Automation: ${slug}] ${b.title}`,
      body: [
        `**Proposal to change the automation "${def.name}"** (\`${slug}\`, ${def.workflowDomain}).`,
        `**Kind of change:** ${CHANGE_TYPE_WORDS[b.change_type]}`,
        b.description,
        run
          ? `**About run** \`${run.id}\` (${run.dry_run ? "dry run" : run.trigger_kind}, ${run.status})${b.step_key ? `, step \`${b.step_key}\`` : ""}${run.error_message ? `\n\n> ${run.error_message}` : ""}`
          : b.step_key
            ? `**About step** \`${b.step_key}\``
            : "",
        `**Defined in** \`${def.sourceFile}\` (code hash \`${def.codeHash.slice(0, 12)}\`)\n\n**Runs:** ${schedule}, ${automation.enabled ? "switched on" : "switched off"}`,
        `**Steps**\n\n${def.stepDefs.map((s, i) => `${i + 1}. \`${s.key}\` (${s.kind}): ${s.label}`).join("\n")}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      openedBy: who.directusUserId,
      labels: [AUTOMATION_LABEL, { slug: `automation:${slug}`, name: `automation:${slug}` }],
      context: {
        automation: {
          proposal_kind: "change",
          slug,
          workflow_domain: def.workflowDomain,
          source_file: def.sourceFile,
          code_hash: def.codeHash,
          change_type: b.change_type,
          run_id: b.run_id ?? null,
          step_key: b.step_key ?? null,
        },
      },
    });
    return c.json(
      { ticket_id: ticket.id, ticket_number: ticket.number, subject: ticket.subject },
      201,
    );
  });

  app.get(R, async (c) => {
    allow(c, READ);
    const q = parse(
      RunsQuery,
      {
        slug: c.req.query("slug") || undefined,
        domain: c.req.query("domain") || undefined,
        status: c.req.query("status") || undefined,
        dry_run: c.req.query("dry_run") || undefined,
        limit: c.req.query("limit") || undefined,
      },
      "query",
    );
    await staff(c, READ, "automation_run.list");
    return c.json({
      runs: await listRuns(engine, {
        slug: q.slug,
        domain: q.domain,
        status: q.status,
        dryRun: q.dry_run,
        limit: q.limit,
      }),
    });
  });

  app.get(`${R}/:runId`, async (c) => {
    allow(c, READ);
    const id = runIdOf(c);
    await staff(c, READ, "automation_run.read", ["automation_run", id]);
    return c.json({ run: await getRun(engine, id) });
  });

  app.post(`${R}/:runId/retry`, async (c) => {
    allow(c, RUN);
    const id = runIdOf(c);
    const b = await body(c, RetryBody);
    const who = await staff(c, RUN, "automation_run.retry", ["automation_run", id], {
      from_step_index: b.from_step_index ?? null,
      dry_run: b.dry_run ?? null,
    });
    const { run } = await retryRunFromStep(engine, id, {
      fromStepIndex: b.from_step_index,
      dryRun: b.dry_run,
      actorUserId: who.directusUserId,
    });
    return c.json({ run }, 201);
  });

  return app;
}
