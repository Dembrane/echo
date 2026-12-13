#!/usr/bin/env bun
/**
 * bun run seed:automations-demo
 *
 * Fills the staff automations pages of a non-production database: the fifteen automations
 * defined in code, a run history with step traces, three of them switched on, and one sample
 * staff API key row. Run seed:staff-demo first: the runs read its organisations, tickets,
 * offers and invoices.
 *
 * It writes to four tables only: automation_definition, automation_run, automation_step_run
 * and staff_api_key. Nothing else changes: every run it makes is a dry run (read-only in
 * Postgres), or a revenue snapshot (whose only record is the run itself). It creates no
 * users and touches no login. Safe to run repeatedly: every run it makes is keyed, so a
 * second pass adds nothing.
 *
 * What the history is:
 * - A dry run of every automation, as staff would start one, against the data as it is now.
 * - Scheduled runs of the automations that search for work. Each is run read-only; one that
 *   finds nothing to do is recorded as the scheduled run it stands for, because a live run
 *   that finds nothing writes nothing either. One that finds work stays a dry run.
 * - Three monthly revenue snapshots, run for real.
 * - One revenue snapshot that fails at its third step (step index 2) with a failure made
 *   for the demo, so "Retry from step" has a run to try on.
 */
import { createHash, randomBytes } from "node:crypto";
import { createDb, schema } from "../packages/db/src";
import { AUTOMATIONS, communicationsSecrets, syncAutomationsToDb } from "../packages/staff/src";
import { stableId } from "../packages/staff/src/automations/dsl";
import {
  type AutomationEngineDeps,
  patchAutomation,
  runAutomation,
} from "../packages/staff/src/automations/engine";

const STAFF_EMAILS = ["staff@dembrane.test", "noor@dembrane.test"];
/** Switched on by the seed: each only raises Triage items or records its own run. */
const SWITCHED_ON = [
  "accounting-mrr-monthly-snapshot",
  "access-expiring-api-keys-notice",
  "renewals-plan-expiry-nudge",
];
/** The automations that search for work and say "nothing found" the same way dry or live. */
const SEARCHING = [
  "support-sla-escalation",
  "support-stale-ticket-nudge",
  "sales-offer-expiry-reminder",
  "renewals-plan-expiry-nudge",
  "renewals-compliance-expiry-alert",
  "renewals-training-cert-expiry",
  "accounting-overdue-invoice-dunning",
  "analytics-negative-feedback-digest",
  "access-expiring-api-keys-notice",
];
const SNAPSHOT = "accounting-mrr-monthly-snapshot";
const FAILING_STEP = 2;

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const appEnv = process.env.APP_ENV ?? "local";
if (appEnv === "prod") throw new Error("seed:automations-demo refuses to run on APP_ENV=prod.");

const database = createDb({ url, poolMax: 4 });
const db = database.db;
// Plain SQL for the seed's own reads and the few rows it sets itself.
const pg = database.client;
const today = new Date();
const daysAgo = (d: number, hour = 9) => {
  const t = new Date(today.getTime() - d * 86_400_000);
  t.setUTCHours(hour, 0, 0, 0);
  return t;
};

try {
  const log: string[] = [];
  const { synced } = await syncAutomationsToDb(db);
  log.push(`${synced} automations synced from code`);

  // Staff hold every named staff permission as Administrators, the two new ones included.
  // Read only: this seed makes no users and changes no role.
  const staff = await pg<{ id: string; email: string; role: string | null; status: string }[]>`
    select u.id, u.email, r.name as role, u.status
    from directus_users u left join directus_roles r on r.id = u.role
    where u.email in ${pg(STAFF_EMAILS)}`;
  for (const email of STAFF_EMAILS) {
    const who = staff.find((s) => s.email === email);
    log.push(
      who?.role === "Administrator" && who.status === "active"
        ? `${email} is staff: holds staff:automations and staff:automations_run`
        : `${email} is not active staff here: run seed:staff-demo first`,
    );
  }
  const actor = staff.find((s) => s.email === STAFF_EMAILS[0] && s.role === "Administrator");

  // The email engine as the API wires it, for the dry runs of the flows: its secrets, and no
  // way to send. Without the secrets those dry runs record why they could not look.
  const secrets = communicationsSecrets(appEnv, {
    suppressionHmacKey: process.env.EMAIL_SUPPRESSION_HMAC_KEY,
    unsubscribeSecret: process.env.MAIL_UNSUBSCRIBE_SECRET,
  });
  /** The engine with its clock set to `at`, moving a little with each reading. */
  const engineAt = (
    at: Date,
    automations: AutomationEngineDeps["automations"] = AUTOMATIONS,
  ): AutomationEngineDeps => {
    let reads = 0;
    const now = () => new Date(at.getTime() + reads++ * 173);
    return {
      db,
      automations,
      now,
      services: {
        communications: secrets && {
          db,
          secrets,
          mailer: {
            send: async () => {
              throw new Error("the automations seed sends no email");
            },
          },
          apiPublicUrl: process.env.API_PUBLIC_URL ?? "http://localhost:8080",
          dashboardUrl: process.env.DASHBOARD_URL ?? "http://localhost:5173",
          now,
          sendingEnabled: false,
        },
      },
    };
  };
  let made = 0;
  const dryRun = async (slug: string, at: Date, key: string, actorUserId: string | null) => {
    const done = await runAutomation(engineAt(at), slug, {
      dryRun: true,
      trigger: "dry_run",
      actorUserId,
      idempotencyKey: `seed:${key}`,
    });
    if (!done.replayed) made++;
    return done;
  };

  // 1. A dry run of every automation, as staff would start one.
  for (const [i, def] of AUTOMATIONS.entries())
    await dryRun(def.slug, daysAgo(1 + (i % 5), 10 + (i % 6)), "dry", actor?.id ?? null);

  // 2. The schedule's runs of the automations that search for work.
  let recordedAsScheduled = 0;
  for (const [i, slug] of SEARCHING.entries())
    for (const day of [6, 4, 2]) {
      const done = await dryRun(slug, daysAgo(day, 6 + (i % 4)), `schedule:${day}`, null);
      // Nothing found: exactly what the scheduled run would have recorded, and it wrote nothing.
      if (done.replayed || done.run.status !== "succeeded" || done.impact.affected_count !== 0)
        continue;
      await pg`update automation_run set dry_run = false, trigger_kind = 'schedule'
        where id = ${done.run.id}`;
      recordedAsScheduled++;
    }

  // 3. Three monthly revenue snapshots, run for real: the run is all a snapshot writes.
  const firstOfMonth = (monthsAgo: number) =>
    new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - monthsAgo, 1, 6, 0, 0));
  for (const monthsAgo of [2, 1, 0]) {
    const at = firstOfMonth(monthsAgo);
    const done = await runAutomation(engineAt(at), SNAPSHOT, {
      dryRun: false,
      trigger: "schedule",
      actorUserId: null,
      idempotencyKey: `seed:snapshot:${at.toISOString().slice(0, 7)}`,
    });
    if (!done.replayed) made++;
  }

  // 4. One snapshot that fails at its third step, for "Retry from step". The steps before it
  // only read, and the failing one stops before it does anything.
  const snapshot = AUTOMATIONS.find((a) => a.slug === SNAPSHOT);
  if (!snapshot) throw new Error(`${SNAPSHOT} is not defined`);
  if (snapshot.steps.slice(0, FAILING_STEP).some((s) => s.kind === "action" || s.kind === "notify"))
    throw new Error("the steps before the seeded failure must only read");
  const failing = {
    ...snapshot,
    steps: snapshot.steps.map((s, i) =>
      i === FAILING_STEP
        ? {
            ...s,
            run: async () => {
              throw new Error(
                "The last snapshot could not be read: the connection was reset (a failure made for the demo, so the retry can be tried)",
              );
            },
          }
        : s,
    ),
  };
  const failed = await runAutomation(
    engineAt(new Date(today.getTime() - 2 * 3_600_000), [failing]),
    SNAPSHOT,
    {
      dryRun: false,
      trigger: "manual",
      actorUserId: actor?.id ?? null,
      idempotencyKey: "seed:snapshot:failed",
    },
  );
  if (!failed.replayed) made++;

  // The summary on each automation is its history: counted from the runs just made.
  await pg`
    update automation_definition a set
      run_count = s.runs, last_run_at = s.last_at, last_status = s.last_status
    from (
      select r.automation_slug, count(*)::int as runs, max(r.started_at) as last_at,
        (array_agg(r.status order by r.started_at desc, r.id desc))[1] as last_status
      from automation_run r where r.dry_run = false group by r.automation_slug
    ) s where s.automation_slug = a.slug`;

  // 5. Three switched on, unless staff have set them since: a later run leaves their choice.
  if (actor) {
    const untouched = await pg<{ slug: string }[]>`
      select slug from automation_definition
      where slug in ${pg(SWITCHED_ON)} and enabled = false and updated_by is null`;
    for (const { slug } of untouched)
      await patchAutomation(
        { db, services: { communications: null } },
        slug,
        { enabled: true },
        actor.id,
      );
    log.push(
      untouched.length
        ? `switched on: ${untouched.map((u) => u.slug).join(", ")}`
        : "switched on: nothing new (already set by staff or an earlier run)",
    );
  }

  // 6. A sample key row for the keys table. Its token is 32 random bytes that are hashed and
  // thrown away here, so the row can be looked at and revoked and never signed in with.
  let keyNote = "no sample key: staff@dembrane.test has not signed up here";
  const [principal] = actor
    ? await pg<{ id: string }[]>`select id from auth_user where id = ${actor.id}`
    : [];
  if (principal) {
    const discarded = `dmb_sk_${randomBytes(32).toString("hex")}`;
    const [key] = await db
      .insert(schema.staff_api_key)
      .values({
        id: stableId("seed-automations-demo:sample-key"),
        label: "Sam automations (sample)",
        tokenPrefix: discarded.slice(0, 15),
        tokenHash: createHash("sha256").update(discarded).digest("hex"),
        principalUserId: principal.id,
        scopes: ["staff:accounts", "staff:automations"],
        createdBy: principal.id,
        expiresAt: new Date(today.getTime() + 90 * 86_400_000),
      })
      .onConflictDoNothing()
      .returning({ id: schema.staff_api_key.id });
    keyNote = key
      ? "1 sample staff API key row (its token was never kept: it cannot be used)"
      : "sample staff API key row already there";
  }

  const [counts] = await pg<
    {
      definitions: number;
      enabled: number;
      runs: number;
      succeeded: number;
      failed: number;
      dry: number;
      steps: number;
      keys: number;
    }[]
  >`select
    (select count(*)::int from automation_definition) as definitions,
    (select count(*)::int from automation_definition where enabled) as enabled,
    (select count(*)::int from automation_run) as runs,
    (select count(*)::int from automation_run where status = 'succeeded' and not dry_run) as succeeded,
    (select count(*)::int from automation_run where status = 'failed' and not dry_run) as failed,
    (select count(*)::int from automation_run where dry_run) as dry,
    (select count(*)::int from automation_step_run) as steps,
    (select count(*)::int from staff_api_key) as keys`;
  const [retry] = await pg<{ id: string; trace: string }[]>`
    select r.id, string_agg(s.step_key || ':' || s.status, ' ' order by s.step_index) as trace
    from automation_run r join automation_step_run s on s.run_id = r.id
    where r.automation_slug = ${SNAPSHOT} and r.status = 'failed' and not r.dry_run
    group by r.id, r.created_at order by r.created_at desc limit 1`;
  log.push(
    `${made} runs made in this pass (${recordedAsScheduled} recorded as scheduled runs that found nothing)`,
    keyNote,
    `now in the database: ${counts?.definitions} automations (${counts?.enabled} switched on), ${counts?.runs} runs (${counts?.succeeded} succeeded live, ${counts?.failed} failed live, ${counts?.dry} dry), ${counts?.steps} step traces, ${counts?.keys} staff API keys`,
    retry ? `to try "Retry from step": run ${retry.id} (${retry.trace})` : "no failed run to retry",
  );
  process.stdout.write(`${log.join("\n")}\n`);
} finally {
  await database.close();
}
