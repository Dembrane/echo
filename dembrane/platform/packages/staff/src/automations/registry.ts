import { schema } from "@dembrane/db";
import { and, inArray, lte, ne, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import {
  type CommunicationsContext,
  dryRunFlow,
  enrollFlow,
  maskEmail,
} from "../communications-engine";
import { listFlows } from "../communications-storage";
import { accountMonthlyForecast, PAID_TIERS } from "../rollup";
import {
  type AutomationDefinition,
  type AutomationTrigger,
  type Conn,
  defineAutomation,
  type JsonObject,
  type Outcome,
  type StepContext,
  stableId,
  type WorkflowDomain,
} from "./dsl";

/**
 * Every staff automation, one definition each. To add one: write a definition below, add it
 * to AUTOMATIONS, and it appears in the dashboard switched off after the next start.
 *
 * House rules, which the tests check:
 * - Every input field has a default, so the schedule can run it with no input.
 * - Steps return ids, counts and references. Nothing a customer wrote, no addresses.
 * - The last step does the work and says what it did. In a dry run it only says.
 * - An automation raises work for staff (a Triage item, a priority) and leaves writing to
 *   customers to the email engine, whose consent and approval rules it never bypasses.
 */

const SOURCE = "dembrane/platform/packages/staff/src/automations/registry.ts";
const { support_ticket, staff_proposal } = schema;

const limit = z.number().int().min(1).max(500).default(200);
const WAITING = ["waiting_on_dembrane", "open"];
const AMSTERDAM = "Europe/Amsterdam";

const at = (ctx: { now: Date }) => sql`${ctx.now.toISOString()}::timestamptz`;
const today = (ctx: { now: Date }) => sql`(${at(ctx)} at time zone ${AMSTERDAM})::date`;
// The one place a query's rows get their type: each query selects exactly the fields it names.
const rows = async <T extends Record<string, unknown>>(db: Conn, q: SQL): Promise<T[]> =>
  [...(await db.execute(q))] as T[];
/** "1 ticket", "3 tickets". */
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const days = (n: number) => count(n, "day");
const inDays = (n: number) => (n <= 0 ? "today" : `in ${days(n)}`);

// ── raising work for staff ────────────────────────────────────────────────────

type Priority = "urgent" | "high" | "normal" | "low";

/** Something staff should look at: becomes one Triage item, once. */
type Finding = {
  /** What makes it the same finding next time, so it is never raised twice. */
  key: string;
  entity_id: string;
  title: string;
  detail: string;
  org_id: string | null;
  deal_id: string | null;
  priority: Priority;
  payload: JsonObject;
};

const DAY_MS = 86_400_000;

/**
 * The closing step of an automation that finds things: each finding becomes a pending
 * Triage item under a stable id, so a second run, a retry or two workers at once add
 * nothing twice. Findings older than a day are refused: a retry that reuses an old search
 * would raise things that may have been dealt with since.
 */
async function raise(
  ctx: StepContext<unknown>,
  slug: string,
  found: { as_of: string; findings: Finding[] },
  noun: string,
): Promise<Outcome> {
  if (ctx.now.getTime() - Date.parse(found.as_of) > DAY_MS)
    throw new Error("These findings are more than a day old. Retry from the first step.");
  const ids = found.findings.map((f) => stableId(`${slug}:${f.key}`));
  const known = new Set(
    ids.length
      ? (
          await ctx.db
            .select({ id: staff_proposal.id })
            .from(staff_proposal)
            .where(inArray(staff_proposal.id, ids))
        ).map((r) => r.id)
      : [],
  );
  const fresh = found.findings.filter((_, i) => !known.has(ids[i] as string));
  if (!ctx.dryRun && fresh.length)
    await ctx.db
      .insert(staff_proposal)
      .values(
        fresh.map((f) => ({
          id: stableId(`${slug}:${f.key}`),
          source: "automation",
          kind: slug,
          title: f.title,
          summary: f.detail,
          orgId: f.org_id,
          dealId: f.deal_id,
          payload: { ...f.payload, priority: f.priority, automation: slug, run_id: ctx.runId },
          createdAt: ctx.now,
        })),
      )
      .onConflictDoNothing();
  ctx.log(`${fresh.length} new, ${found.findings.length - fresh.length} already in Triage`);
  const summary = fresh.length
    ? `${count(fresh.length, "Triage item")} ${ctx.dryRun ? "would be raised" : "raised"}`
    : found.findings.length
      ? `Nothing new: what was found (${found.findings.length}) is already in Triage`
      : `No ${noun} found`;
  return {
    applied: !ctx.dryRun && fresh.length > 0,
    summary,
    affected_count: fresh.length,
    items: fresh.slice(0, 100).map((f) => ({
      label: f.title,
      entity_id: f.entity_id,
      action: "raise Triage item",
      detail: f.detail,
    })),
  };
}

// ── support ───────────────────────────────────────────────────────────────────

const supportSlaEscalation = defineAutomation({
  slug: "support-sla-escalation",
  name: "Escalate tickets near or past their reply deadline",
  description:
    "Finds tickets waiting on dembrane whose reply deadline is close or has passed and raises their priority: past the deadline becomes urgent, close to it becomes high. It never lowers a priority and never writes to the customer.",
  domain: "support",
  trigger: { kind: "schedule", cron: "*/10 * * * *" },
  sourceFile: SOURCE,
  input: z.object({
    warning_minutes: z.number().int().min(5).max(1440).default(120),
    limit,
  }),
  steps: (s) =>
    s
      .step(
        {
          key: "scan_deadlines",
          label: "Find tickets near their deadline",
          kind: "query",
          description:
            "Open tickets that wait on dembrane, are not snoozed and are due within the warning window.",
        },
        async (ctx) => ({
          tickets: await rows<{
            id: string;
            number: number;
            priority: string;
            minutes_left: number;
          }>(
            ctx.db,
            sql`select k.id::text as id, k.number, k.priority,
                floor(extract(epoch from (k.sla_due_at - ${at(ctx)})) / 60)::int as minutes_left
              from support_ticket k
              where k.status in ('waiting_on_dembrane', 'open')
                and k.scope <> 'internal' and k.kind <> 'internal'
                and k.sla_due_at is not null
                and k.sla_due_at <= ${at(ctx)} + make_interval(mins => ${ctx.input.warning_minutes})
                and (k.snoozed_until is null or k.snoozed_until <= ${at(ctx)})
              order by k.sla_due_at
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        {
          key: "classify",
          label: "Sort into past deadline and at risk",
          kind: "branch",
          description: "Past the deadline goes to urgent; due soon and normal or low goes to high.",
        },
        async (_ctx, prev) => {
          const { tickets } = prev.scan_deadlines;
          const breached = tickets.filter((t) => t.minutes_left <= 0 && t.priority !== "urgent");
          const at_risk = tickets.filter(
            (t) => t.minutes_left > 0 && (t.priority === "normal" || t.priority === "low"),
          );
          return {
            breached,
            at_risk,
            unchanged: tickets.length - breached.length - at_risk.length,
          };
        },
      )
      .last(
        {
          key: "escalate",
          label: "Raise priority",
          kind: "action",
          idempotent: true,
          description:
            "Sets the new priority on tickets that still wait and are still below it. Only the priority changes.",
        },
        async (ctx, prev) => {
          const { breached, at_risk } = prev.classify;
          let urgent = new Set(breached.map((t) => t.id));
          let high = new Set(at_risk.map((t) => t.id));
          if (!ctx.dryRun) {
            // Checked again as it is written: a ticket answered since the search is left alone.
            const raised = async (ids: Set<string>, to: Priority, where: SQL | undefined) =>
              new Set(
                ids.size
                  ? (
                      await ctx.db
                        .update(support_ticket)
                        .set({ priority: to })
                        .where(
                          and(
                            inArray(support_ticket.id, [...ids]),
                            inArray(support_ticket.status, WAITING),
                            where,
                          ),
                        )
                        .returning({ id: support_ticket.id })
                    ).map((r) => r.id)
                  : [],
              );
            urgent = await raised(
              urgent,
              "urgent",
              and(ne(support_ticket.priority, "urgent"), lte(support_ticket.slaDueAt, ctx.now)),
            );
            high = await raised(high, "high", inArray(support_ticket.priority, ["normal", "low"]));
          }
          const items = [
            ...breached
              .filter((t) => urgent.has(t.id))
              .map((t) => ({
                label: `#${t.number}`,
                entity_id: t.id,
                action: "raise priority to urgent",
                detail: `${-t.minutes_left} minutes past the reply deadline`,
              })),
            ...at_risk
              .filter((t) => high.has(t.id))
              .map((t) => ({
                label: `#${t.number}`,
                entity_id: t.id,
                action: "raise priority to high",
                detail: `${t.minutes_left} minutes to the reply deadline`,
              })),
          ];
          return {
            applied: !ctx.dryRun && items.length > 0,
            summary: items.length
              ? `${urgent.size} to urgent and ${high.size} to high${ctx.dryRun ? " would be raised" : ""}`
              : "No ticket needs a higher priority",
            affected_count: items.length,
            items: items.slice(0, 100),
          };
        },
      ),
});

const supportStaleTicketNudge = defineAutomation({
  slug: "support-stale-ticket-nudge",
  name: "Nudge on tickets left waiting",
  description:
    "Each weekday morning, finds tickets that have waited on dembrane for several days without a reply and raises one Triage item per assignee, and one for the unassigned ones. Nothing is sent to the customer.",
  domain: "support",
  trigger: { kind: "schedule", cron: "0 7 * * 1-5" },
  sourceFile: SOURCE,
  input: z.object({ stale_days: z.number().int().min(1).max(60).default(3), limit }),
  steps: (s) =>
    s
      .step(
        {
          key: "find_stale",
          label: "Find tickets left waiting",
          kind: "query",
          description: "Tickets waiting on dembrane, not snoozed, with no activity for stale_days.",
        },
        async (ctx) => ({
          as_of: ctx.now.toISOString(),
          tickets: await rows<{
            id: string;
            number: number;
            assignee_id: string | null;
            days_waiting: number;
          }>(
            ctx.db,
            sql`select k.id::text as id, k.number, k.assignee_user_id::text as assignee_id,
                floor(extract(epoch from (${at(ctx)} - k.updated_at)) / 86400)::int as days_waiting
              from support_ticket k
              where k.status in ('waiting_on_dembrane', 'open')
                and k.scope <> 'internal' and k.kind <> 'internal'
                and (k.snoozed_until is null or k.snoozed_until <= ${at(ctx)})
                and k.updated_at <= ${at(ctx)} - make_interval(days => ${ctx.input.stale_days})
              order by k.updated_at
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        {
          key: "group_by_assignee",
          label: "Group by assignee",
          kind: "for_each",
          description:
            "One finding per staff member with stale tickets, and one for the unassigned.",
        },
        async (ctx, prev) => {
          const groups = new Map<string, typeof prev.find_stale.tickets>();
          for (const t of prev.find_stale.tickets)
            groups.set(t.assignee_id ?? "", [...(groups.get(t.assignee_id ?? "") ?? []), t]);
          const day = ctx.now.toISOString().slice(0, 10);
          const findings = [...groups].map(([assignee, tickets]): Finding => {
            const oldest = Math.max(...tickets.map((t) => t.days_waiting));
            const n = tickets.length === 1 ? "1 ticket" : `${tickets.length} tickets`;
            return {
              key: `${assignee || "unassigned"}:${day}`,
              entity_id: assignee || (tickets[0]?.id ?? ""),
              title: assignee
                ? `${n} assigned to one person waited ${ctx.input.stale_days}+ days for a reply`
                : `${n} without an assignee waited ${ctx.input.stale_days}+ days for a reply`,
              detail: `The longest wait is ${days(oldest)}: ${tickets
                .slice(0, 10)
                .map((t) => `#${t.number}`)
                .join(", ")}`,
              org_id: null,
              deal_id: null,
              priority: oldest >= 7 ? "high" : "normal",
              payload: {
                assignee_user_id: assignee || null,
                ticket_ids: tickets.map((t) => t.id),
                oldest_days: oldest,
              },
            };
          });
          return { as_of: prev.find_stale.as_of, findings };
        },
      )
      .last(
        { key: "nudge", label: "Raise in Triage", kind: "notify", idempotent: true },
        (ctx, prev) =>
          raise(ctx, "support-stale-ticket-nudge", prev.group_by_assignee, "stale tickets"),
      ),
});

// ── sales ─────────────────────────────────────────────────────────────────────

const salesOfferExpiryReminder = defineAutomation({
  slug: "sales-offer-expiry-reminder",
  name: "Remind on offers about to expire",
  description:
    "Each morning, finds offers that were sent but not signed and whose validity ends soon or has ended, and raises a Triage item on the deal so its owner can follow up or renew the offer.",
  domain: "sales",
  trigger: { kind: "schedule", cron: "0 8 * * *" },
  sourceFile: SOURCE,
  input: z.object({ warn_days: z.number().int().min(1).max(60).default(7), limit }),
  steps: (s) =>
    s
      .step(
        {
          key: "find_offers",
          label: "Find unsigned offers near their end date",
          kind: "query",
          description:
            "Offers sent or viewed, not signed, declined or voided, valid until warn_days from now.",
        },
        async (ctx) => ({
          as_of: ctx.now.toISOString(),
          offers: await rows<{
            id: string;
            org_id: string;
            deal_id: string | null;
            reference: string;
            org_name: string;
            valid_until: string;
            days_left: number;
          }>(
            ctx.db,
            sql`select d.id::text as id, d.org_id::text as org_id, d.deal_id::text as deal_id,
                coalesce(d.reference, 'without a number') as reference, o.name as org_name,
                d.valid_until::text as valid_until, (d.valid_until - ${today(ctx)})::int as days_left
              from account_document d
              join org o on o.id = d.org_id and o.deleted_at is null
              where d.kind = 'offer' and d.status in ('sent', 'viewed')
                and d.valid_until is not null
                and d.valid_until <= ${today(ctx)} + ${ctx.input.warn_days}::int
              order by d.valid_until
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        {
          key: "classify",
          label: "Sort into expired and expiring",
          kind: "branch",
        },
        async (_ctx, prev) => ({
          as_of: prev.find_offers.as_of,
          expired: prev.find_offers.offers.filter((o) => o.days_left < 0).length,
          findings: prev.find_offers.offers.map(
            (o): Finding => ({
              key: `${o.id}:${o.valid_until}`,
              entity_id: o.id,
              title:
                o.days_left < 0
                  ? `Offer ${o.reference} for ${o.org_name} expired ${days(-o.days_left)} ago`
                  : `Offer ${o.reference} for ${o.org_name} expires ${inDays(o.days_left)}`,
              detail: `Valid until ${o.valid_until}, not signed yet`,
              org_id: o.org_id,
              deal_id: o.deal_id,
              priority: o.days_left <= 2 ? "high" : "normal",
              payload: { document_id: o.id, valid_until: o.valid_until, days_left: o.days_left },
            }),
          ),
        }),
      )
      .last(
        {
          key: "remind_owner",
          label: "Raise on the deal in Triage",
          kind: "notify",
          idempotent: true,
        },
        (ctx, prev) => raise(ctx, "sales-offer-expiry-reminder", prev.classify, "expiring offers"),
      ),
});

// ── email flows as automations ────────────────────────────────────────────────

const comms = (ctx: StepContext<unknown>): CommunicationsContext => {
  const c = ctx.services.communications;
  if (!c) throw new Error("Email communications are not set up on this deployment");
  return c;
};

/**
 * An email flow, shown and run as an automation. The flow keeps its own switch, steps and
 * consent rules in Communications; the minute tick enrols for it while it is on. Here staff
 * see who it would reach, can run the enrolment by hand, and every run is on record. A
 * live run does what the tick does and no more: a flow that is switched off enrols nobody.
 */
function flowAutomation(o: {
  slug: string;
  name: string;
  description: string;
  domain: WorkflowDomain;
  flowSlug: string;
  trigger: AutomationTrigger;
  /** What the flow makes of each one it reaches: a person enrolled, a notice drafted. */
  one: string;
  many: string;
  done: string;
}): AutomationDefinition {
  const flowOf = async (db: Conn) => {
    const flow = (await listFlows(db)).find((f) => f.slug === o.flowSlug);
    if (!flow) throw new Error(`The email flow ${o.flowSlug} does not exist in this database`);
    return flow;
  };
  return defineAutomation({
    slug: o.slug,
    name: o.name,
    description: o.description,
    domain: o.domain,
    trigger: o.trigger,
    sourceFile: SOURCE,
    input: z.object({ lookback_days: z.number().int().min(1).max(90).default(14) }),
    steps: (s) =>
      s
        .step(
          {
            key: "load_flow",
            label: "Read the email flow",
            kind: "trigger",
            description: `The flow ${o.flowSlug}: whether it is switched on and since when.`,
          },
          async (ctx) => {
            const flow = await flowOf(ctx.db);
            return {
              flow_id: flow.id,
              active: flow.active,
              activated_at: flow.activatedAt?.toISOString() ?? null,
              trigger: flow.triggerKind,
              step_count: flow.steps.length,
            };
          },
        )
        .step(
          {
            key: "find_candidates",
            label: "Find who it would reach",
            kind: "query",
            description:
              "Everyone the flow's trigger names in the last lookback_days, each checked against consent, suppression and frequency rules.",
          },
          async (ctx) => {
            const found = await dryRunFlow(
              comms(ctx),
              await flowOf(ctx.db),
              ctx.input.lookback_days,
            );
            const excluded: Record<string, number> = Object.create(null);
            for (const c of found.candidates)
              if (!c.eligible && c.excludedReason)
                excluded[c.excludedReason] = (excluded[c.excludedReason] ?? 0) + 1;
            return {
              considered: found.candidates.length,
              would_enrol: found.wouldEnrollCount,
              excluded,
              sample: found.candidates
                .filter((c) => c.eligible)
                .slice(0, 25)
                .map((c) => ({
                  entity_id: c.triggerEntityId,
                  recipient: c.recipientEmail ? maskEmail(c.recipientEmail) : "",
                  org_name: c.orgName,
                })),
            };
          },
        )
        .last(
          {
            key: "enrol",
            label: "Enrol",
            kind: "action",
            idempotent: true,
            description:
              "Enrols the people named since the flow was switched on. One person is enrolled once per trigger; the flow's own steps send the emails.",
          },
          async (ctx, prev) => {
            const { would_enrol, sample } = prev.find_candidates;
            const planned = sample.map((c) => ({
              label: c.recipient || c.org_name || c.entity_id,
              entity_id: c.entity_id,
              action: "enrol",
              detail: c.org_name,
            }));
            if (ctx.dryRun)
              return {
                applied: false,
                summary: `${count(would_enrol, o.one, o.many)} would be ${o.done}${prev.load_flow.active ? "" : " once the flow is switched on in Communications"}`,
                affected_count: would_enrol,
                items: planned,
              };
            const flow = await flowOf(ctx.db);
            if (!flow.active)
              return {
                applied: false,
                summary:
                  "The flow is switched off, so nobody was enrolled. Switch it on in Communications first.",
                affected_count: 0,
                items: [],
              };
            const enrolled = await enrollFlow(comms(ctx), flow);
            ctx.log(`${enrolled} enrolled`);
            return {
              applied: enrolled > 0,
              summary: `${count(enrolled, o.one, o.many)} ${o.done}`,
              affected_count: enrolled,
              items: [],
            };
          },
        ),
  });
}

const salesDataroomFollowup = flowAutomation({
  slug: "sales-dataroom-followup",
  name: "Follow up on data room invitations",
  description:
    "The data room follow-up flow: people invited to a customer's data room get a reminder when it stays unopened. Shows who the flow would reach and lets staff run its enrolment by hand.",
  domain: "sales",
  flowSlug: "data-room-follow-up",
  trigger: { kind: "schedule", cron: "0 9 * * 1-5" },
  one: "invited person",
  many: "invited people",
  done: "enrolled",
});

const salesPostSigningWelcome = flowAutomation({
  slug: "sales-post-signing-welcome",
  name: "Welcome a customer after signing",
  description:
    "The rollout flow that starts when a deal is won: the organisation's owners and admins get the welcome and next steps. Shows who the flow would reach and lets staff run its enrolment by hand.",
  domain: "sales",
  flowSlug: "offer-signed-rollout",
  trigger: { kind: "schedule", cron: "30 * * * *" },
  one: "owner or admin",
  many: "owners and admins",
  done: "enrolled",
});

const commsOrgOnboardingDrip = flowAutomation({
  slug: "comms-org-onboarding-drip",
  name: "Onboarding tips for new organisations",
  description:
    "The onboarding tips flow for newly created organisations. Shows who the flow would reach and lets staff run its enrolment by hand; consent rules decide who is left out.",
  domain: "communications",
  flowSlug: "org-onboarding-tips",
  trigger: { kind: "schedule", cron: "15 * * * *" },
  one: "owner or admin",
  many: "owners and admins",
  done: "enrolled",
});

const commsLegalUpdateDraft = flowAutomation({
  slug: "comms-legal-update-draft",
  name: "Draft the notice for a published legal resource",
  description:
    "Run by hand after publishing a new version of a legal resource: drafts the service notice that announces it. The draft waits in Communications for approval; this never sends it.",
  domain: "communications",
  flowSlug: "legal-resource-published",
  trigger: { kind: "manual" },
  one: "notice",
  many: "notices",
  done: "drafted",
});

// ── customer onboarding & account policy reminders ────────────────────────────

const accountsTaskReminders = defineAutomation({
  slug: "sales-account-task-reminders",
  name: "Customer onboarding task reminders",
  description:
    "Each weekday morning, finds open customer onboarding tasks whose reminder date has passed (such as sign_offer, sign_dpa, or billing_details) and raises a Triage item per overdue task so staff can review or pause follow-ups.",
  domain: "sales",
  trigger: { kind: "schedule", cron: "0 9 * * 1-5" },
  sourceFile: SOURCE,
  input: z.object({ limit }),
  steps: (s) =>
    s
      .step(
        {
          key: "find_due_tasks",
          label: "Find overdue customer tasks",
          kind: "query",
          description: "Open account_task rows whose next_reminder_at is at or before now.",
        },
        async (ctx) => ({
          as_of: ctx.now.toISOString(),
          tasks: await rows<{
            id: string;
            org_id: string;
            org_name: string;
            title: string | null;
            code: string | null;
            reminders_sent: number;
            due_on: string | null;
          }>(
            ctx.db,
            sql`select t.id::text as id, t.org_id::text as org_id, o.name as org_name,
                t.title, t.code, t.reminders_sent,
                to_char(t.due_on, 'YYYY-MM-DD') as due_on
              from account_task t
              join org o on o.id = t.org_id and o.deleted_at is null
              where t.status = 'open'
                and t.next_reminder_at is not null
                and t.next_reminder_at <= ${at(ctx)}
              order by t.next_reminder_at asc
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        { key: "prepare", label: "Prepare one item per task", kind: "for_each" },
        async (_ctx, prev) => ({
          as_of: prev.find_due_tasks.as_of,
          findings: prev.find_due_tasks.tasks.map(
            (t): Finding => ({
              key: `${t.id}:${t.reminders_sent}`,
              entity_id: t.id,
              title: `${t.org_name}: customer task due (${t.title || t.code || "onboarding task"})`,
              detail: `${t.reminders_sent} reminder(s) already sent${t.due_on ? `; due ${t.due_on}` : ""}.`,
              org_id: t.org_id,
              deal_id: null,
              priority: t.reminders_sent >= 2 ? "high" : "normal",
              payload: { task_id: t.id, code: t.code, reminders_sent: t.reminders_sent },
            }),
          ),
        }),
      )
      .last(
        { key: "notify_owner", label: "Raise in Triage", kind: "notify", idempotent: true },
        (ctx, prev) =>
          raise(ctx, "sales-account-task-reminders", prev.prepare, "due customer tasks"),
      ),
});

const billingOverageAlerts = defineAutomation({
  slug: "accounting-recording-overage-alerts",
  name: "Concurrent recording overage alerts",
  description:
    "Checks for open concurrent recording overage episodes on billing accounts and raises a Triage item per affected organisation so staff can review plan capacity.",
  domain: "accounting",
  trigger: { kind: "schedule", cron: "*/15 * * * *" },
  sourceFile: SOURCE,
  input: z.object({ limit }),
  steps: (s) =>
    s
      .step(
        {
          key: "find_open_overages",
          label: "Find open recording overages",
          kind: "query",
          description: "Open recording_overage rows with excess > 0.",
        },
        async (ctx) => ({
          as_of: ctx.now.toISOString(),
          overages: await rows<{
            id: string;
            billing_account_id: string;
            org_id: string | null;
            org_name: string | null;
            cap: number | null;
            peak: number | null;
            excess: number | null;
          }>(
            ctx.db,
            sql`select r.id::text as id, r.billing_account_id::text as billing_account_id,
                b.org_id::text as org_id, o.name as org_name, r.cap, r.peak, r.excess
              from recording_overage r
              left join billing_account b on b.id = r.billing_account_id
              left join org o on o.id = b.org_id and o.deleted_at is null
              where r.ended_at is null and coalesce(r.excess, 0) > 0
              order by r.started_at desc
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        { key: "prepare", label: "Prepare one alert per overage", kind: "for_each" },
        async (_ctx, prev) => ({
          as_of: prev.find_open_overages.as_of,
          findings: prev.find_open_overages.overages.map(
            (o): Finding => ({
              key: o.id,
              entity_id: o.id,
              title: `${o.org_name ?? `Account ${o.billing_account_id.slice(0, 8)}`}: recording overage (peak ${o.peak ?? 0}/${o.cap ?? 0})`,
              detail: `Exceeding concurrent recording cap by ${o.excess ?? 0}. Review plan tier or upgrade offer.`,
              org_id: o.org_id,
              deal_id: null,
              priority: (o.excess ?? 0) >= 3 ? "high" : "normal",
              payload: {
                overage_id: o.id,
                billing_account_id: o.billing_account_id,
                cap: o.cap,
                peak: o.peak,
                excess: o.excess,
              },
            }),
          ),
        }),
      )
      .last(
        { key: "notify_owner", label: "Raise in Triage", kind: "notify", idempotent: true },
        (ctx, prev) =>
          raise(ctx, "accounting-recording-overage-alerts", prev.prepare, "recording overages"),
      ),
});

const meteringAiCostAlerts = defineAutomation({
  slug: "analytics-ai-cost-alerts",
  name: "Daily AI spend threshold alerts",
  description:
    "Each morning, totals the last 24 hours of model_call spend per billing account and raises a Triage alert when an organisation exceeds threshold_eur.",
  domain: "analytics",
  trigger: { kind: "schedule", cron: "0 8 * * *" },
  sourceFile: SOURCE,
  input: z.object({
    threshold_eur: z.number().positive().max(10_000).default(25),
    limit,
  }),
  steps: (s) =>
    s
      .step(
        {
          key: "aggregate_spend",
          label: "Aggregate 24h AI spend per account",
          kind: "query",
          description: "Sums model_call.cost_micro_eur over the trailing 24 hours.",
        },
        async (ctx) => {
          const thresholdMicro = Math.round(ctx.input.threshold_eur * 1_000_000);
          return {
            as_of: ctx.now.toISOString(),
            threshold_eur: ctx.input.threshold_eur,
            accounts: await rows<{
              account_id: string;
              org_id: string | null;
              org_name: string | null;
              cost_micro_eur: string;
            }>(
              ctx.db,
              sql`select m.billing_account_id::text as account_id,
                  b.org_id::text as org_id,
                  coalesce(o.name, b.label) as org_name,
                  sum(m.cost_micro_eur)::text as cost_micro_eur
                from model_call m
                left join billing_account b on b.id = m.billing_account_id
                left join org o on o.id = b.org_id and o.deleted_at is null
                where m.billing_account_id is not null
                  and m.started_at >= ${at(ctx)} - interval '24 hours'
                  and m.started_at < ${at(ctx)}
                group by 1, 2, 3
                having sum(m.cost_micro_eur) >= ${thresholdMicro}
                order by sum(m.cost_micro_eur) desc
                limit ${ctx.input.limit}`,
            ),
          };
        },
      )
      .step(
        { key: "prepare", label: "Prepare one alert per account", kind: "for_each" },
        async (ctx, prev) => {
          const day = ctx.now.toISOString().slice(0, 10);
          return {
            as_of: prev.aggregate_spend.as_of,
            findings: prev.aggregate_spend.accounts.map((a): Finding => {
              const eur = (Number(a.cost_micro_eur) / 1_000_000).toFixed(2);
              return {
                key: `${a.account_id}:${day}`,
                entity_id: a.account_id,
                title: `${a.org_name ?? `Account ${a.account_id.slice(0, 8)}`}: €${eur} AI spend in 24h`,
                detail: `Exceeded €${prev.aggregate_spend.threshold_eur} daily threshold over the last 24 hours.`,
                org_id: a.org_id,
                deal_id: null,
                priority: Number(eur) >= prev.aggregate_spend.threshold_eur * 2 ? "high" : "normal",
                payload: {
                  billing_account_id: a.account_id,
                  cost_eur: Number(eur),
                  threshold_eur: prev.aggregate_spend.threshold_eur,
                },
              };
            }),
          };
        },
      )
      .last(
        { key: "notify_owner", label: "Raise in Triage", kind: "notify", idempotent: true },
        (ctx, prev) => raise(ctx, "analytics-ai-cost-alerts", prev.prepare, "AI spend alerts"),
      ),
});

// ── renewals ──────────────────────────────────────────────────────────────────

const renewalsPlanExpiryNudge = defineAutomation({
  slug: "renewals-plan-expiry-nudge",
  name: "Nudge on plans about to end",
  description:
    "Each morning, finds paid plans whose end date is near and raises a Triage item for the account manager to talk about renewal. The customer's own warning email is sent by billing, not here.",
  domain: "renewals",
  trigger: { kind: "schedule", cron: "30 8 * * *" },
  sourceFile: SOURCE,
  input: z.object({ horizon_days: z.number().int().min(1).max(120).default(30), limit }),
  steps: (s) =>
    s
      .step(
        {
          key: "find_expiring_plans",
          label: "Find plans ending soon",
          kind: "query",
          description: "Billing accounts on a paid tier whose tier ends within horizon_days.",
        },
        async (ctx) => ({
          as_of: ctx.now.toISOString(),
          plans: await rows<{
            id: string;
            org_id: string;
            org_name: string;
            tier: string;
            expires_on: string;
            days_left: number;
            account_manager_id: string | null;
          }>(
            ctx.db,
            sql`select b.id::text as id, b.org_id::text as org_id, o.name as org_name, b.tier,
                to_char(b.tier_expires_at at time zone 'UTC', 'YYYY-MM-DD') as expires_on,
                ceil(extract(epoch from (b.tier_expires_at - ${at(ctx)})) / 86400)::int as days_left,
                b.account_manager_id::text as account_manager_id
              from billing_account b
              join org o on o.id = b.org_id and o.deleted_at is null
              where b.deleted_at is null and b.tier <> 'free'
                and b.tier_expires_at > ${at(ctx)}
                and b.tier_expires_at <= ${at(ctx)} + make_interval(days => ${ctx.input.horizon_days})
              order by b.tier_expires_at
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        { key: "prepare", label: "Prepare one item per plan", kind: "for_each" },
        async (_ctx, prev) => ({
          as_of: prev.find_expiring_plans.as_of,
          findings: prev.find_expiring_plans.plans.map(
            (p): Finding => ({
              key: `${p.id}:${p.expires_on}`,
              entity_id: p.id,
              title: `The ${p.tier} plan of ${p.org_name} ends ${inDays(p.days_left)}`,
              detail: `Ends on ${p.expires_on}`,
              org_id: p.org_id,
              deal_id: null,
              priority: p.days_left <= 7 ? "high" : "normal",
              payload: {
                billing_account_id: p.id,
                tier: p.tier,
                expires_on: p.expires_on,
                account_manager_id: p.account_manager_id,
              },
            }),
          ),
        }),
      )
      .last(
        { key: "nudge", label: "Raise in Triage", kind: "notify", idempotent: true },
        (ctx, prev) => raise(ctx, "renewals-plan-expiry-nudge", prev.prepare, "plans ending soon"),
      ),
});

const renewalsComplianceExpiryAlert = defineAutomation({
  slug: "renewals-compliance-expiry-alert",
  name: "Alert on compliance records about to expire",
  description:
    "Each morning, finds customers' compliance records (a DPA, an assessment, a certificate) that expire soon or have expired and raises a Triage item on the organisation.",
  domain: "renewals",
  trigger: { kind: "schedule", cron: "0 6 * * *" },
  sourceFile: SOURCE,
  input: z.object({ horizon_days: z.number().int().min(7).max(180).default(60), limit }),
  steps: (s) =>
    s
      .step(
        {
          key: "find_expiring_records",
          label: "Find records expiring soon",
          kind: "query",
          description:
            "Compliance records with an expiry date within horizon_days, expired ones included.",
        },
        async (ctx) => ({
          as_of: ctx.now.toISOString(),
          records: await rows<{
            id: string;
            org_id: string;
            org_name: string;
            framework: string;
            expires_on: string;
            days_left: number;
          }>(
            ctx.db,
            sql`select r.id::text as id, r.org_id::text as org_id, o.name as org_name, r.framework,
                to_char(r.expires_at at time zone 'UTC', 'YYYY-MM-DD') as expires_on,
                ceil(extract(epoch from (r.expires_at - ${at(ctx)})) / 86400)::int as days_left
              from account_compliance_record r
              join org o on o.id = r.org_id and o.deleted_at is null
              where r.expires_at is not null
                and r.expires_at <= ${at(ctx)} + make_interval(days => ${ctx.input.horizon_days})
              order by r.expires_at
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        { key: "classify", label: "Sort into expired and expiring", kind: "branch" },
        async (_ctx, prev) => ({
          as_of: prev.find_expiring_records.as_of,
          expired: prev.find_expiring_records.records.filter((r) => r.days_left <= 0).length,
          findings: prev.find_expiring_records.records.map(
            (r): Finding => ({
              key: `${r.id}:${r.expires_on}`,
              entity_id: r.id,
              title:
                r.days_left <= 0
                  ? `The ${r.framework} record of ${r.org_name} expired on ${r.expires_on}`
                  : `The ${r.framework} record of ${r.org_name} expires ${inDays(r.days_left)}`,
              detail: `Expiry date ${r.expires_on}`,
              org_id: r.org_id,
              deal_id: null,
              priority: r.days_left <= 14 ? "high" : "normal",
              payload: { record_id: r.id, framework: r.framework, expires_on: r.expires_on },
            }),
          ),
        }),
      )
      .last(
        { key: "alert", label: "Raise in Triage", kind: "notify", idempotent: true },
        (ctx, prev) =>
          raise(ctx, "renewals-compliance-expiry-alert", prev.classify, "expiring records"),
      ),
});

const renewalsTrainingCertExpiry = defineAutomation({
  slug: "renewals-training-cert-expiry",
  name: "Flag training licences about to expire",
  description:
    "Every Monday, counts each organisation's active training licences that expire soon and raises one Triage item per organisation, so a refresher can be offered in time.",
  domain: "renewals",
  trigger: { kind: "schedule", cron: "0 7 * * 1" },
  sourceFile: SOURCE,
  input: z.object({ horizon_days: z.number().int().min(7).max(180).default(45), limit }),
  steps: (s) =>
    s
      .step(
        {
          key: "find_expiring_licences",
          label: "Count licences expiring soon",
          kind: "query",
          description:
            "Active licences ending within horizon_days, counted per organisation. No names.",
        },
        async (ctx) => ({
          as_of: ctx.now.toISOString(),
          orgs: await rows<{
            org_id: string;
            org_name: string;
            licences: number;
            first_expiry: string;
            days_left: number;
          }>(
            ctx.db,
            sql`select l.org_id::text as org_id, o.name as org_name, count(*)::int as licences,
                to_char(min(l.expires_at) at time zone 'UTC', 'YYYY-MM-DD') as first_expiry,
                ceil(extract(epoch from (min(l.expires_at) - ${at(ctx)})) / 86400)::int as days_left
              from training_license l
              join org o on o.id = l.org_id and o.deleted_at is null
              where l.status = 'active' and l.expires_at > ${at(ctx)}
                and l.expires_at <= ${at(ctx)} + make_interval(days => ${ctx.input.horizon_days})
              group by l.org_id, o.name
              order by min(l.expires_at)
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        { key: "prepare", label: "Prepare one item per organisation", kind: "for_each" },
        async (ctx, prev) => ({
          as_of: prev.find_expiring_licences.as_of,
          findings: prev.find_expiring_licences.orgs.map(
            (o): Finding => ({
              key: `${o.org_id}:${o.first_expiry}`,
              entity_id: o.org_id,
              title: `${count(o.licences, "training licence")} at ${o.org_name} ${o.licences === 1 ? "expires" : "expire"} within ${days(ctx.input.horizon_days)}`,
              detail: `The first one ends on ${o.first_expiry}`,
              org_id: o.org_id,
              deal_id: null,
              priority: o.days_left <= 14 ? "high" : "normal",
              payload: { licences: o.licences, first_expiry: o.first_expiry },
            }),
          ),
        }),
      )
      .last(
        { key: "flag", label: "Raise in Triage", kind: "notify", idempotent: true },
        (ctx, prev) =>
          raise(ctx, "renewals-training-cert-expiry", prev.prepare, "expiring licences"),
      ),
});

// ── accounting ────────────────────────────────────────────────────────────────

const accountingOverdueInvoiceDunning = defineAutomation({
  slug: "accounting-overdue-invoice-dunning",
  name: "Queue reminders for overdue invoices",
  description:
    "Each weekday morning, finds invoices that are unpaid past their due date plus a grace period and raises a Triage item for finance, again every two weeks while it stays unpaid. Finance sends the reminder from Invoices; this never writes to the customer.",
  domain: "accounting",
  trigger: { kind: "schedule", cron: "0 9 * * 1-5" },
  sourceFile: SOURCE,
  input: z.object({ grace_days: z.number().int().min(0).max(60).default(7), limit }),
  steps: (s) =>
    s
      .step(
        {
          key: "find_overdue",
          label: "Find overdue invoices",
          kind: "query",
          description:
            "Invoices open or overdue, not paid or voided, due more than grace_days ago.",
        },
        async (ctx) => ({
          as_of: ctx.now.toISOString(),
          invoices: await rows<{
            id: string;
            org_id: string;
            org_name: string;
            reference: string;
            due_on: string;
            days_overdue: number;
            total_cents: number;
            currency: string;
          }>(
            ctx.db,
            sql`select d.id::text as id, d.org_id::text as org_id, o.name as org_name,
                coalesce(d.reference, 'without a number') as reference, d.due_on::text as due_on,
                (${today(ctx)} - d.due_on)::int as days_overdue,
                coalesce(d.total_cents, 0)::float8 as total_cents,
                coalesce(d.currency, 'EUR') as currency
              from account_document d
              join org o on o.id = d.org_id and o.deleted_at is null
              where d.kind = 'invoice' and d.invoice_status in ('open', 'overdue')
                and d.paid_at is null and d.voided_at is null
                and d.due_on < ${today(ctx)} - ${ctx.input.grace_days}::int
              order by d.due_on
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        {
          key: "bucket_by_age",
          label: "Sort by how long overdue",
          kind: "branch",
          description: "Under two weeks is normal, two to four weeks high, longer urgent.",
        },
        async (_ctx, prev) => ({
          as_of: prev.find_overdue.as_of,
          total_cents: prev.find_overdue.invoices.reduce((sum, i) => sum + i.total_cents, 0),
          findings: prev.find_overdue.invoices.map(
            (i): Finding => ({
              // A new item every two weeks it stays unpaid.
              key: `${i.id}:${Math.floor(i.days_overdue / 14)}`,
              entity_id: i.id,
              title: `Invoice ${i.reference} of ${i.org_name} is ${days(i.days_overdue)} overdue`,
              detail: `${(i.total_cents / 100).toFixed(2)} ${i.currency}, due on ${i.due_on}`,
              org_id: i.org_id,
              deal_id: null,
              priority: i.days_overdue >= 30 ? "urgent" : i.days_overdue >= 14 ? "high" : "normal",
              payload: {
                document_id: i.id,
                due_on: i.due_on,
                days_overdue: i.days_overdue,
                total_cents: i.total_cents,
                currency: i.currency,
              },
            }),
          ),
        }),
      )
      .last(
        {
          key: "queue_reminders",
          label: "Raise for finance in Triage",
          kind: "notify",
          idempotent: true,
        },
        (ctx, prev) =>
          raise(ctx, "accounting-overdue-invoice-dunning", prev.bucket_by_age, "overdue invoices"),
      ),
});

const MRR_GROUPS = 500;

const accountingMrrMonthlySnapshot = defineAutomation({
  slug: "accounting-mrr-monthly-snapshot",
  name: "Monthly recurring revenue snapshot",
  description:
    "On the first of the month, prices every paying account from its tier, provisioned seats, billing period and discount, and records the total per tier with the change since the last snapshot. The run is the record; nothing else is written. Trials and accounts without a payment method are left out.",
  domain: "accounting",
  trigger: { kind: "schedule", cron: "0 6 1 * *" },
  sourceFile: SOURCE,
  input: z.object({}),
  steps: (s) =>
    s
      .step(
        {
          key: "load_accounts",
          label: "Read paying accounts",
          kind: "query",
          description:
            "Accounts that pay through Mollie or by invoice, grouped by what sets their price.",
        },
        async (ctx) => {
          const groups = await rows<{
            tier: string;
            seats: number;
            billing_period: string | null;
            percent_discount: number | null;
            accounts: number;
          }>(
            ctx.db,
            sql`select b.tier, coalesce(b.provisioned_seats, 1)::int as seats, b.billing_period,
                b.percent_discount, count(*)::int as accounts
              from billing_account b
              where b.deleted_at is null and b.payment_mode in ('mollie', 'offline')
                and coalesce(b.type_discount, '') <> 'trial'
              group by 1, 2, 3, 4
              order by 1, 2
              limit ${MRR_GROUPS}`,
          );
          if (groups.length === MRR_GROUPS)
            throw new Error(`More than ${MRR_GROUPS} price groups: the total would be incomplete`);
          return { groups: groups.filter((g) => PAID_TIERS.has(g.tier)) };
        },
      )
      .step(
        {
          key: "price_accounts",
          label: "Price each group",
          kind: "for_each",
          description:
            "The discounted monthly amount, with the same arithmetic billing charges with.",
        },
        async (_ctx, prev) => {
          const tiers = new Map<string, { accounts: number; seats: number; cents: number }>();
          for (const g of prev.load_accounts.groups) {
            const t = tiers.get(g.tier) ?? { accounts: 0, seats: 0, cents: 0 };
            const monthly = accountMonthlyForecast(
              g.tier,
              g.seats,
              g.billing_period,
              g.percent_discount,
            );
            tiers.set(g.tier, {
              accounts: t.accounts + g.accounts,
              seats: t.seats + g.seats * g.accounts,
              cents: t.cents + Math.round(monthly * 100) * g.accounts,
            });
          }
          const by_tier = [...tiers].map(([tier, t]) => ({ tier, ...t }));
          return {
            by_tier,
            accounts: by_tier.reduce((n, t) => n + t.accounts, 0),
            mrr_cents: by_tier.reduce((n, t) => n + t.cents, 0),
          };
        },
      )
      .step(
        {
          key: "compare_previous",
          label: "Read the last snapshot",
          kind: "query",
          description:
            "The total of the last live run that succeeded and priced the accounts itself, never one that reused an older run's prices.",
        },
        async (ctx) => {
          const [last] = await rows<{ mrr_cents: number | null; on_day: string }>(
            ctx.db,
            sql`select (s.output_json ->> 'mrr_cents')::float8 as mrr_cents,
                to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD') as on_day
              from automation_step_run s
              join automation_run r on r.id = s.run_id
              where r.automation_slug = 'accounting-mrr-monthly-snapshot'
                and r.status = 'succeeded' and r.dry_run = false
                and s.step_key = 'price_accounts' and s.status = 'succeeded'
                and r.id <> ${ctx.runId}::uuid
              order by r.created_at desc
              limit 1`,
          );
          return {
            previous_mrr_cents: last?.mrr_cents ?? null,
            previous_on: last?.on_day ?? null,
          };
        },
      )
      .last(
        {
          key: "record_snapshot",
          label: "Record the snapshot",
          kind: "action",
          idempotent: true,
          description: "The run's own record is the snapshot: the next one compares with it.",
        },
        async (ctx, prev) => {
          const { by_tier, accounts, mrr_cents } = prev.price_accounts;
          const { previous_mrr_cents, previous_on } = prev.compare_previous;
          const eur = (cents: number) => `EUR ${(cents / 100).toFixed(2)}`;
          const change =
            previous_mrr_cents === null
              ? ""
              : `, ${mrr_cents >= previous_mrr_cents ? "up" : "down"} ${eur(Math.abs(mrr_cents - previous_mrr_cents))} since ${previous_on}`;
          return {
            applied: !ctx.dryRun,
            summary: `${eur(mrr_cents)} a month from ${count(accounts, "paying account")}${change}`,
            affected_count: accounts,
            items: by_tier.map((t) => ({
              label: t.tier,
              entity_id: null,
              action: ctx.dryRun ? "would record" : "recorded",
              detail: `${eur(t.cents)} from ${count(t.accounts, "account")}, ${count(t.seats, "seat")}`,
            })),
          };
        },
      ),
});

// ── analytics ─────────────────────────────────────────────────────────────────

const analyticsNegativeFeedbackDigest = defineAutomation({
  slug: "analytics-negative-feedback-digest",
  name: "Weekly digest of thumbs-down responses",
  description:
    "Every Monday, counts the thumbs-down ratings on AI responses of the past days by reason and by whether staff triaged them, and raises one Triage item when there are any. It reads the rating, the reason code and the dates only: never the response or what the person wrote.",
  domain: "analytics",
  trigger: { kind: "schedule", cron: "0 8 * * 1" },
  sourceFile: SOURCE,
  input: z.object({ window_days: z.number().int().min(1).max(90).default(7) }),
  steps: (s) =>
    s
      .step({ key: "window", label: "Set the period", kind: "trigger" }, async (ctx) => ({
        as_of: ctx.now.toISOString(),
        since: new Date(ctx.now.getTime() - ctx.input.window_days * DAY_MS).toISOString(),
      }))
      .step(
        {
          key: "count_ratings",
          label: "Count ratings by reason",
          kind: "query",
          description:
            "Thumbs-down ratings in the period by reason code and triage status, with the total of all ratings.",
        },
        async (ctx, prev) => {
          const since = sql`${prev.window.since}::timestamptz`;
          const by_reason = await rows<{ reason: string; triage_status: string; n: number }>(
            ctx.db,
            sql`select coalesce(f.reason, 'none') as reason, f.triage_status, count(*)::int as n
              from model_response_feedback f
              where f.rating = 'down' and f.date_created >= ${since} and f.date_created <= ${at(ctx)}
              group by 1, 2
              order by 3 desc, 1
              limit 100`,
          );
          const [all] = await rows<{ n: number }>(
            ctx.db,
            sql`select count(*)::int as n from model_response_feedback f
              where f.date_created >= ${since} and f.date_created <= ${at(ctx)}`,
          );
          return { by_reason, rated: all?.n ?? 0 };
        },
      )
      .step({ key: "summarise", label: "Write the digest", kind: "branch" }, async (ctx, prev) => {
        const { by_reason, rated } = prev.count_ratings;
        const down = by_reason.reduce((n, r) => n + r.n, 0);
        const untriaged = by_reason
          .filter((r) => r.triage_status === "untriaged")
          .reduce((n, r) => n + r.n, 0);
        const reasons = new Map<string, number>();
        for (const r of by_reason) reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + r.n);
        const top = [...reasons]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([reason, n]) => `${reason} ${n}`)
          .join(", ");
        const day = prev.window.as_of.slice(0, 10);
        const findings: Finding[] = down
          ? [
              {
                key: `${day}:${ctx.input.window_days}`,
                entity_id: stableId(`feedback-digest:${day}:${ctx.input.window_days}`),
                title: `${down} thumbs-down in the last ${days(ctx.input.window_days)}, ${untriaged} not triaged yet`,
                detail: `${rated} responses were rated. Most given reasons: ${top}`,
                org_id: null,
                deal_id: null,
                priority: untriaged >= 10 ? "high" : "normal",
                payload: { down, untriaged, rated, since: prev.window.since },
              },
            ]
          : [];
        return { as_of: prev.window.as_of, down, untriaged, findings };
      })
      .last(
        {
          key: "post_digest",
          label: "Raise the digest in Triage",
          kind: "notify",
          idempotent: true,
        },
        (ctx, prev) =>
          raise(ctx, "analytics-negative-feedback-digest", prev.summarise, "thumbs-down ratings"),
      ),
});

// ── access ────────────────────────────────────────────────────────────────────

const accessExpiringApiKeysNotice = defineAutomation({
  slug: "access-expiring-api-keys-notice",
  name: "Notice on staff API keys about to expire",
  description:
    "Each morning, finds staff API keys that are still valid but expire soon and raises a Triage item per key, so it can be replaced before whatever uses it stops working. It reads a key's label, prefix and dates: the key itself is not stored anywhere.",
  domain: "access",
  trigger: { kind: "schedule", cron: "30 7 * * *" },
  sourceFile: SOURCE,
  input: z.object({ warn_days: z.number().int().min(1).max(90).default(14), limit }),
  steps: (s) =>
    s
      .step(
        {
          key: "find_expiring_keys",
          label: "Find keys expiring soon",
          kind: "query",
          description: "Keys not revoked and not expired that end within warn_days.",
        },
        async (ctx) => ({
          as_of: ctx.now.toISOString(),
          keys: await rows<{
            id: string;
            label: string;
            prefix: string;
            principal_id: string;
            expires_on: string;
            days_left: number;
          }>(
            ctx.db,
            sql`select k.id::text as id, k.label, k.token_prefix as prefix,
                k.principal_user_id::text as principal_id,
                to_char(k.expires_at at time zone 'UTC', 'YYYY-MM-DD') as expires_on,
                ceil(extract(epoch from (k.expires_at - ${at(ctx)})) / 86400)::int as days_left
              from staff_api_key k
              where k.revoked_at is null and k.expires_at > ${at(ctx)}
                and k.expires_at <= ${at(ctx)} + make_interval(days => ${ctx.input.warn_days})
              order by k.expires_at
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        { key: "prepare", label: "Prepare one item per key", kind: "for_each" },
        async (_ctx, prev) => ({
          as_of: prev.find_expiring_keys.as_of,
          findings: prev.find_expiring_keys.keys.map(
            (k): Finding => ({
              key: `${k.id}:${k.expires_on}`,
              entity_id: k.id,
              title: `Staff API key ${k.label} (${k.prefix}) expires ${inDays(k.days_left)}`,
              detail: `Ends on ${k.expires_on}. Mint a new key and replace it where it is used.`,
              org_id: null,
              deal_id: null,
              priority: k.days_left <= 3 ? "high" : "normal",
              payload: { key_id: k.id, label: k.label, principal_user_id: k.principal_id },
            }),
          ),
        }),
      )
      .last(
        { key: "notify_owner", label: "Raise in Triage", kind: "notify", idempotent: true },
        (ctx, prev) => raise(ctx, "access-expiring-api-keys-notice", prev.prepare, "expiring keys"),
      ),
});

// ── gtm ───────────────────────────────────────────────────────────────────────

const PAID_TIER_SQL = sql.join(
  [...PAID_TIERS].map((t) => sql`${t}`),
  sql`, `,
);

const gtmExpansionSignal = defineAutomation({
  slug: "gtm-expansion-signal",
  name: "Flag paid organisations ready for seat or plan expansion",
  description:
    "Each Monday morning, finds paying organisations with at least four active members across their non-shared workspaces and no open expansion deal, and raises a Triage item so staff can plan an expansion check-in. Reads only billing and membership metadata.",
  domain: "gtm",
  trigger: { kind: "schedule", cron: "0 8 * * 1" },
  sourceFile: SOURCE,
  input: z.object({
    min_members: z.number().int().min(1).max(100).default(4),
    limit,
  }),
  steps: (s) =>
    s
      .step(
        {
          key: "find_paid_orgs",
          label: "Find paid organisations with active team adoption",
          kind: "query",
          description:
            "Paying organisations with at least min_members active non-shared workspace members and no open expansion deal.",
        },
        async (ctx) => ({
          as_of: ctx.now.toISOString(),
          orgs: await rows<{
            org_id: string;
            org_name: string;
            active_members: number;
            workspace_count: number;
          }>(
            ctx.db,
            sql`select
                o.id::text as org_id,
                o.name as org_name,
                count(distinct wm.user_id)::int as active_members,
                count(distinct w.id)::int as workspace_count
              from org o
              join workspace w
                on w.org_id = o.id
                and w.deleted_at is null
                and not exists (
                  select 1 from account_shared_workspace asw where asw.workspace_id = w.id
                )
              join workspace_membership wm
                on wm.workspace_id = w.id
                and wm.deleted_at is null
                and (wm.expires_at is null or wm.expires_at > ${at(ctx)})
                and wm.source <> 'staff_support'
              where o.deleted_at is null
                and exists (
                  select 1 from billing_account ba
                  where ba.deleted_at is null
                    and ba.tier in (${PAID_TIER_SQL})
                    and (
                      ba.org_id = o.id
                      or ba.id = w.billing_account_id
                    )
                )
                and not exists (
                  select 1 from account_deal d
                  where d.org_id = o.id
                    and d.motion = 'expansion'
                    and d.stage in ('prospect', 'qualified', 'proposal', 'negotiation')
                )
              group by o.id, o.name
              having count(distinct wm.user_id) >= ${ctx.input.min_members}
              order by count(distinct wm.user_id) desc, o.name asc
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        { key: "prepare", label: "Prepare one item per organisation", kind: "for_each" },
        async (_ctx, prev) => {
          const month = prev.find_paid_orgs.as_of.slice(0, 7);
          return {
            as_of: prev.find_paid_orgs.as_of,
            findings: prev.find_paid_orgs.orgs.map(
              (o): Finding => ({
                key: `${o.org_id}:${month}`,
                entity_id: o.org_id,
                title: `Expansion signal: ${o.org_name} (${count(o.active_members, "active member")})`,
                detail: `${count(o.active_members, "active member")} across ${count(o.workspace_count, "workspace")} with no open expansion deal.`,
                org_id: o.org_id,
                deal_id: null,
                priority: o.active_members >= 10 ? "high" : "normal",
                payload: {
                  org_id: o.org_id,
                  active_members: o.active_members,
                  workspace_count: o.workspace_count,
                },
              }),
            ),
          };
        },
      )
      .last(
        { key: "notify_owner", label: "Raise in Triage", kind: "notify", idempotent: true },
        (ctx, prev) => raise(ctx, "gtm-expansion-signal", prev.prepare, "expansion signals"),
      ),
});

const gtmPartnerEnablementStalled = defineAutomation({
  slug: "gtm-partner-enablement-stalled",
  name: "Flag active partners stalled in signed or training stage",
  description:
    "Each Monday morning, finds active partners that have remained in signed or training enablement stage for more than thirty days without reaching first co-delivery, and raises a Triage item so partner managers can unblock enablement.",
  domain: "gtm",
  trigger: { kind: "schedule", cron: "15 8 * * 1" },
  sourceFile: SOURCE,
  input: z.object({
    stalled_days: z.number().int().min(1).max(365).default(30),
    limit,
  }),
  steps: (s) =>
    s
      .step(
        {
          key: "find_stalled_partners",
          label: "Find partners stuck before first co-delivery",
          kind: "query",
          description:
            "Active partner_profile rows in signed or training whose updated_at is older than stalled_days.",
        },
        async (ctx) => ({
          as_of: ctx.now.toISOString(),
          partners: await rows<{
            org_id: string;
            org_name: string;
            enablement_stage: string;
            financing_model: string;
            days_stalled: number;
          }>(
            ctx.db,
            sql`select
                pp.org_id::text as org_id,
                o.name as org_name,
                pp.enablement_stage,
                pp.financing_model,
                floor(extract(epoch from (${at(ctx)} - coalesce(pp.updated_at, pp.created_at))) / 86400)::int as days_stalled
              from partner_profile pp
              join org o on o.id = pp.org_id and o.deleted_at is null
              where pp.status = 'active'
                and pp.enablement_stage in ('signed', 'training')
                and coalesce(pp.updated_at, pp.created_at) < ${at(ctx)} - make_interval(days => ${ctx.input.stalled_days})
              order by coalesce(pp.updated_at, pp.created_at) asc
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        { key: "prepare", label: "Prepare one item per stalled partner", kind: "for_each" },
        async (_ctx, prev) => ({
          as_of: prev.find_stalled_partners.as_of,
          findings: prev.find_stalled_partners.partners.map(
            (p): Finding => ({
              key: `${p.org_id}:${p.enablement_stage}`,
              entity_id: p.org_id,
              title: `Partner enablement stalled: ${p.org_name} (${p.enablement_stage})`,
              detail: `In ${p.enablement_stage} for ${days(p.days_stalled)} without reaching first_codelivery (financing: ${p.financing_model}).`,
              org_id: p.org_id,
              deal_id: null,
              priority: p.days_stalled >= 60 ? "high" : "normal",
              payload: {
                org_id: p.org_id,
                enablement_stage: p.enablement_stage,
                financing_model: p.financing_model,
                days_stalled: p.days_stalled,
              },
            }),
          ),
        }),
      )
      .last(
        { key: "notify_owner", label: "Raise in Triage", kind: "notify", idempotent: true },
        (ctx, prev) =>
          raise(ctx, "gtm-partner-enablement-stalled", prev.prepare, "stalled partners"),
      ),
});

const gtmContentDistributionNudge = defineAutomation({
  slug: "gtm-content-distribution-nudge",
  name: "Nudge distribution of published partner-kit assets",
  description:
    "Each Monday morning, finds non-archived resource items marked partner-kit eligible that are published but not yet distributed, and raises a Triage item so staff can push them into partner kits and data rooms.",
  domain: "gtm",
  trigger: { kind: "schedule", cron: "30 8 * * 1" },
  sourceFile: SOURCE,
  input: z.object({ limit }),
  steps: (s) =>
    s
      .step(
        {
          key: "find_undistributed_assets",
          label: "Find published partner-kit resources not yet distributed",
          kind: "query",
          description:
            "Active resource_item rows with partner_kit_eligible = true and editorial_stage = 'published'.",
        },
        async (ctx) => ({
          as_of: ctx.now.toISOString(),
          assets: await rows<{
            id: string;
            slug: string;
            title: string;
            asset_kind: string;
            category: string;
          }>(
            ctx.db,
            sql`select
                ri.id::text as id,
                ri.slug,
                coalesce(
                  (select rv.title
                   from resource_active_pointer rap
                   join resource_version rv on rv.id = rap.current_version_id
                   where rap.resource_id = ri.id
                   order by case when rap.locale = 'en' then 0 else 1 end, rap.locale
                   limit 1),
                  (select rd.title
                   from resource_draft rd
                   where rd.resource_id = ri.id
                   order by case when rd.locale = 'en' then 0 else 1 end, rd.locale
                   limit 1),
                  ri.slug
                ) as title,
                ri.asset_kind,
                ri.resource_type as category
              from resource_item ri
              where ri.archived = false
                and ri.partner_kit_eligible = true
                and ri.editorial_stage = 'published'
              order by ri.updated_at asc
              limit ${ctx.input.limit}`,
          ),
        }),
      )
      .step(
        { key: "prepare", label: "Prepare one item per asset", kind: "for_each" },
        async (_ctx, prev) => ({
          as_of: prev.find_undistributed_assets.as_of,
          findings: prev.find_undistributed_assets.assets.map(
            (a): Finding => ({
              key: `${a.id}:published`,
              entity_id: a.id,
              title: `Ready to distribute to partner kits: ${a.title}`,
              detail: `${a.asset_kind} (${a.category}, slug ${a.slug}) is published and eligible for partner kits.`,
              org_id: null,
              deal_id: null,
              priority: "normal",
              payload: {
                resource_id: a.id,
                slug: a.slug,
                asset_kind: a.asset_kind,
                category: a.category,
              },
            }),
          ),
        }),
      )
      .last(
        { key: "notify_owner", label: "Raise in Triage", kind: "notify", idempotent: true },
        (ctx, prev) =>
          raise(
            ctx,
            "gtm-content-distribution-nudge",
            prev.prepare,
            "partner-kit assets waiting for distribution",
          ),
      ),
});

/** Every automation, in the order the dashboard lists a domain's. */
export const AUTOMATIONS: readonly AutomationDefinition[] = [
  supportSlaEscalation,
  supportStaleTicketNudge,
  salesOfferExpiryReminder,
  salesDataroomFollowup,
  salesPostSigningWelcome,
  accountsTaskReminders,
  commsOrgOnboardingDrip,
  commsLegalUpdateDraft,
  renewalsPlanExpiryNudge,
  renewalsComplianceExpiryAlert,
  renewalsTrainingCertExpiry,
  accountingOverdueInvoiceDunning,
  accountingMrrMonthlySnapshot,
  billingOverageAlerts,
  analyticsNegativeFeedbackDigest,
  meteringAiCostAlerts,
  accessExpiringApiKeysNotice,
  gtmExpansionSignal,
  gtmPartnerEnablementStalled,
  gtmContentDistributionNudge,
];
