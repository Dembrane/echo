import { ConflictError, isUuid } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { sql } from "drizzle-orm";
import { pgErrorCode } from "./views-storage";

export const TRIAGE_ITEM_KINDS = [
  "proposal",
  "ticket",
  "signal",
  "feedback",
  "training",
  "task",
] as const;

export type TriageItemKind = (typeof TRIAGE_ITEM_KINDS)[number];

export const TRIAGE_FILTER_KINDS = ["all", ...TRIAGE_ITEM_KINDS] as const;
export type TriageFilterKind = (typeof TRIAGE_FILTER_KINDS)[number];

export const TRIAGE_FILTER_STATES = ["open", "snoozed", "done"] as const;
export type TriageFilterState = (typeof TRIAGE_FILTER_STATES)[number];

export const TRIAGE_PRIORITIES = ["urgent", "high", "normal", "low"] as const;
export type TriagePriority = (typeof TRIAGE_PRIORITIES)[number];

export const TRIAGE_STATES = ["open", "snoozed", "done", "dismissed"] as const;
export type TriageItemState = (typeof TRIAGE_STATES)[number];

export const TRIAGE_ACTIONS = ["done", "dismiss", "snooze", "reopen", "assign"] as const;
export type TriageAction = (typeof TRIAGE_ACTIONS)[number];

export const PROPOSAL_DECISIONS = ["approved", "dismissed"] as const;
export type ProposalDecision = (typeof PROPOSAL_DECISIONS)[number];

export interface StaffOverviewKpis {
  readonly active_orgs: number;
  readonly paid_accounts: number;
  readonly open_pipeline_cents: number;
  readonly open_triage_count: number;
  readonly unassigned_tickets: number;
  readonly active_practitioners: number;
  readonly expiring_practitioners_60d: number;
  readonly pending_proposals: number;
}

export interface StaffOverviewTicketsMonthly {
  readonly month: string;
  readonly opened: number;
  readonly resolved: number;
}

export interface StaffOverviewSignupsMonthly {
  readonly month: string;
  readonly orgs_created: number;
  readonly deals_created: number;
}

export interface StaffOverviewDealStage {
  readonly stage: string;
  readonly count: number;
  readonly value_cents: number;
}

export interface StaffOverviewTierBreakdown {
  readonly tier: string;
  readonly count: number;
}

export interface StaffOverviewResponse {
  readonly kpis: StaffOverviewKpis;
  readonly tickets_monthly: StaffOverviewTicketsMonthly[];
  readonly signups_monthly: StaffOverviewSignupsMonthly[];
  readonly deal_stages: StaffOverviewDealStage[];
  readonly tier_breakdown: StaffOverviewTierBreakdown[];
}

export interface StaffTriageItem {
  readonly item_kind: TriageItemKind;
  readonly item_id: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly summary: string | null;
  readonly priority: TriagePriority;
  readonly created_at: string;
  readonly org_id: string | null;
  readonly org_name: string | null;
  readonly actor_email: string | null;
  readonly href: string;
  readonly state: TriageItemState;
  readonly snoozed_until: string | null;
  readonly meta: Record<string, unknown>;
}

export interface StaffTriageCounts {
  readonly total_open: number;
  readonly proposal: number;
  readonly ticket: number;
  readonly signal: number;
  readonly feedback: number;
  readonly training: number;
  readonly task: number;
  readonly snoozed: number;
}

export interface StaffTriageResponse {
  readonly items: StaffTriageItem[];
  readonly counts: StaffTriageCounts;
}

export interface StaffTriageQuery {
  readonly kind: TriageFilterKind;
  readonly state: TriageFilterState;
  readonly now: Date;
  readonly allowedKinds?: readonly TriageItemKind[];
}

export interface StaffTriageStateRecord {
  readonly item_kind: TriageItemKind;
  readonly item_id: string;
  readonly state: TriageItemState;
  readonly snoozed_until: string | null;
  readonly assigned_staff_user_id: string | null;
  readonly linked_ticket_id: string | null;
  readonly updated_by: string | null;
  readonly updated_at: string;
}

export interface ActTriageInput {
  readonly item_kind: TriageItemKind;
  readonly item_id: string;
  readonly action: TriageAction;
  readonly snoozed_until?: string | null;
  readonly assigned_staff_user_id?: string | null;
  readonly linked_ticket_id?: string | null;
  readonly updated_by: string;
  readonly nowIso: string;
}

export interface StaffProposal {
  readonly id: string;
  readonly source: string;
  readonly kind: string;
  readonly title: string;
  readonly summary: string | null;
  readonly org_id: string | null;
  readonly deal_id: string | null;
  readonly person_email: string | null;
  readonly payload: Record<string, unknown>;
  readonly status: string;
  readonly decided_by: string | null;
  readonly decided_at: string | null;
  readonly created_at: string;
}

export interface CreateProposalInput {
  readonly id: string;
  readonly source: string;
  readonly kind: string;
  readonly title: string;
  readonly summary: string | null;
  readonly org_id: string | null;
  readonly deal_id: string | null;
  readonly person_email: string | null;
  readonly payload: Record<string, unknown>;
  readonly nowIso: string;
}

export interface DecideProposalInput {
  readonly proposal_id: string;
  readonly decision: ProposalDecision;
  readonly decided_by: string;
  readonly nowIso: string;
}

export interface StaffOverviewTriageStorage {
  getOverview(now: Date): Promise<StaffOverviewResponse>;
  listTriage(query: StaffTriageQuery): Promise<StaffTriageResponse>;
  actOnTriageItem(input: ActTriageInput): Promise<StaffTriageStateRecord>;
  createProposal(input: CreateProposalInput): Promise<StaffProposal>;
  decideProposal(input: DecideProposalInput): Promise<StaffProposal | null>;
}

const PRIORITY_RANK: Readonly<Record<TriagePriority, number>> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};

const STAGE_ORDER: readonly string[] = [
  "prospect",
  "qualified",
  "proposal",
  "negotiation",
  "parked",
  "won",
  "closed_won",
  "lost",
  "closed_lost",
];

/** Stages outside the open pipeline: closed either way, or parked (on hold, so not forecast). */
const NOT_OPEN_STAGES: ReadonlySet<string> = new Set([
  "parked",
  "won",
  "closed_won",
  "lost",
  "closed_lost",
]);

function toIso(value: Date | string | null | undefined, fallbackIso?: string): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value;
  }
  return fallbackIso ?? new Date(0).toISOString();
}

function toNullableIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return toIso(value);
}

function normalizeRecord(raw: unknown): Record<string, unknown> {
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return {};
}

export function normalizePriority(
  raw: unknown,
  fallback: TriagePriority = "normal",
): TriagePriority {
  if (typeof raw === "string") {
    const v = raw.trim().toLowerCase();
    if (v === "urgent" || v === "high" || v === "normal" || v === "low") {
      return v;
    }
  }
  return fallback;
}

/** Computes the 6 contiguous UTC YYYY-MM buckets ending at `now`, oldest first. */
export function lastSixMonthWindow(now: Date): {
  months: string[];
  startIso: string;
  endIso: string;
} {
  const year = now.getUTCFullYear();
  const monthIndex = now.getUTCMonth(); // 0..11
  const months: string[] = [];

  for (let offset = -5; offset <= 0; offset++) {
    const d = new Date(Date.UTC(year, monthIndex + offset, 1));
    const ym = `${String(d.getUTCFullYear()).padStart(4, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    months.push(ym);
  }

  const start = new Date(Date.UTC(year, monthIndex - 5, 1));
  const end = new Date(Date.UTC(year, monthIndex + 1, 1));
  return {
    months,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

/** Resolves effective triage state given persisted `staff_triage_state` and current time. */
export function resolveEffectiveTriageState(
  persistedState: string | null | undefined,
  snoozedUntilIso: string | null,
  nowMs: number,
): TriageItemState {
  if (persistedState === "done") return "done";
  if (persistedState === "dismissed") return "dismissed";
  if (snoozedUntilIso) {
    const untilMs = Date.parse(snoozedUntilIso);
    if (Number.isFinite(untilMs) && untilMs > nowMs) {
      return "snoozed";
    }
    return "open";
  }
  if (persistedState === "snoozed") return "snoozed";
  return "open";
}

/**
 * Resolves the active snooze deadline across `staff_triage_state` and `support_ticket`.
 * Picks the newer active timestamp, ignores expired timestamps, and wakes the ticket if
 * `support_ticket.updated_at` advanced past `staff_triage_state.updated_at` with no active
 * ticket snooze (e.g. a customer reply cleared `support_ticket.snoozed_until`).
 */
export function resolveTicketSnoozedUntil(
  tsSnoozedUntil: string | null,
  ticketSnoozedUntil: string | null,
  nowMs: number,
  tsUpdatedAt?: string | null,
  ticketUpdatedAt?: string | null,
): string | null {
  const tsMs = tsSnoozedUntil ? Date.parse(tsSnoozedUntil) : Number.NaN;
  const ticketMs = ticketSnoozedUntil ? Date.parse(ticketSnoozedUntil) : Number.NaN;
  const tsActive = Number.isFinite(tsMs) && tsMs > nowMs;
  const ticketActive = Number.isFinite(ticketMs) && ticketMs > nowMs;

  if (!ticketActive && tsActive && tsUpdatedAt && ticketUpdatedAt) {
    const tsUpdMs = Date.parse(tsUpdatedAt);
    const ticketUpdMs = Date.parse(ticketUpdatedAt);
    if (Number.isFinite(tsUpdMs) && Number.isFinite(ticketUpdMs) && ticketUpdMs > tsUpdMs) {
      return null;
    }
  }

  if (tsActive && ticketActive) {
    return ticketMs >= tsMs ? ticketSnoozedUntil : tsSnoozedUntil;
  }
  if (ticketActive) return ticketSnoozedUntil;
  if (tsActive) return tsSnoozedUntil;
  return null;
}

export function sortTriageItems(items: readonly StaffTriageItem[]): StaffTriageItem[] {
  return [...items].sort((a, b) => {
    const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (pDiff !== 0) return pDiff;
    const aMs = Date.parse(a.created_at);
    const bMs = Date.parse(b.created_at);
    if (Number.isFinite(aMs) && Number.isFinite(bMs) && bMs !== aMs) {
      return bMs - aMs;
    }
    return a.item_id.localeCompare(b.item_id);
  });
}

export function assembleTriageResponse(
  candidates: readonly StaffTriageItem[],
  filter: { readonly kind: TriageFilterKind; readonly state: TriageFilterState },
): StaffTriageResponse {
  const countsByKind: Record<TriageItemKind, number> = {
    proposal: 0,
    ticket: 0,
    signal: 0,
    feedback: 0,
    training: 0,
    task: 0,
  };
  let snoozed = 0;

  for (const item of candidates) {
    if (item.state === "open") {
      countsByKind[item.item_kind] += 1;
    } else if (item.state === "snoozed") {
      snoozed += 1;
    }
  }

  const totalOpen =
    countsByKind.proposal +
    countsByKind.ticket +
    countsByKind.signal +
    countsByKind.feedback +
    countsByKind.training +
    countsByKind.task;

  const filtered = candidates.filter((item) => {
    if (filter.kind !== "all" && item.item_kind !== filter.kind) return false;
    if (filter.state === "open") return item.state === "open";
    if (filter.state === "snoozed") return item.state === "snoozed";
    return item.state === "done" || item.state === "dismissed";
  });

  return {
    items: sortTriageItems(filtered),
    counts: {
      total_open: totalOpen,
      proposal: countsByKind.proposal,
      ticket: countsByKind.ticket,
      signal: countsByKind.signal,
      feedback: countsByKind.feedback,
      training: countsByKind.training,
      task: countsByKind.task,
      snoozed,
    },
  };
}

function formatTaskTitle(code: string | null, title: string | null, kind: string): string {
  if (title?.trim()) return title.trim();
  if (code?.trim()) {
    const normalized = code.trim().toLowerCase();
    if (normalized === "sign_offer") return "Sign offer";
    if (normalized === "sign_dpa") return "Sign DPA";
    if (normalized === "billing_details") return "Billing details";
    const cleaned = normalized.replace(/[_-]+/g, " ").trim();
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return `Customer task (${kind})`;
}

async function safeRows<T extends Record<string, unknown>>(
  run: () => Promise<Iterable<T>>,
): Promise<T[]> {
  try {
    return [...(await run())];
  } catch (err) {
    const code = pgErrorCode(err);
    if (code === "42P01" || code === "42703") return [];
    throw err;
  }
}

type RawProposalRow = {
  id: string;
  source: string;
  kind: string;
  title: string;
  summary: string | null;
  org_id: string | null;
  deal_id: string | null;
  person_email: string | null;
  payload: unknown;
  status: string;
  decided_by: string | null;
  decided_at: Date | string | null;
  created_at: Date | string;
};

type RawTriageStateRow = {
  item_kind: string;
  item_id: string;
  state: string;
  snoozed_until: Date | string | null;
  assigned_staff_user_id: string | null;
  linked_ticket_id: string | null;
  updated_by: string | null;
  updated_at: Date | string;
};

function mapProposal(r: RawProposalRow): StaffProposal {
  return {
    id: r.id,
    source: r.source,
    kind: r.kind,
    title: r.title,
    summary: r.summary ?? null,
    org_id: r.org_id ?? null,
    deal_id: r.deal_id ?? null,
    person_email: r.person_email ?? null,
    payload: normalizeRecord(r.payload),
    status: r.status,
    decided_by: r.decided_by ?? null,
    decided_at: toNullableIso(r.decided_at),
    created_at: toIso(r.created_at),
  };
}

function mapTriageState(r: RawTriageStateRow): StaffTriageStateRecord {
  const rawState = r.state;
  const state: TriageItemState =
    rawState === "snoozed" || rawState === "done" || rawState === "dismissed" ? rawState : "open";
  return {
    item_kind: r.item_kind as TriageItemKind,
    item_id: r.item_id,
    state,
    snoozed_until: toNullableIso(r.snoozed_until),
    assigned_staff_user_id: r.assigned_staff_user_id ?? null,
    linked_ticket_id: r.linked_ticket_id ?? null,
    updated_by: r.updated_by ?? null,
    updated_at: toIso(r.updated_at),
  };
}

export function staffOverviewTriageStorage(db: Db): StaffOverviewTriageStorage {
  async function loadTriageCandidates(
    now: Date,
    includeCompleted: boolean,
    allowedKinds?: ReadonlySet<TriageItemKind>,
  ): Promise<StaffTriageItem[]> {
    const nowIso = now.toISOString();
    const nowMs = now.getTime();
    const since30dIso = new Date(nowMs - 30 * 86_400_000).toISOString();
    const want = (kind: TriageItemKind) => !allowedKinds || allowedKinds.has(kind);

    const [proposals, tickets, signals, feedbacks, trainings, tasks] = await Promise.all([
      want("proposal")
        ? safeRows<{
            id: string;
            source: string;
            kind: string;
            title: string;
            summary: string | null;
            org_id: string | null;
            org_name: string | null;
            deal_id: string | null;
            person_email: string | null;
            payload: unknown;
            status: string;
            created_at: Date | string;
            ts_state: string | null;
            ts_snoozed_until: Date | string | null;
            ts_assigned: string | null;
            ts_linked_ticket: string | null;
          }>(() =>
            db.execute(sql`
              SELECT
                sp.id,
                sp.source,
                sp.kind,
                sp.title,
                sp.summary,
                sp.org_id,
                o.name AS org_name,
                sp.deal_id,
                sp.person_email,
                sp.payload,
                sp.status,
                sp.created_at,
                ts.state AS ts_state,
                ts.snoozed_until AS ts_snoozed_until,
                ts.assigned_staff_user_id AS ts_assigned,
                ts.linked_ticket_id AS ts_linked_ticket
              FROM staff_proposal sp
              LEFT JOIN org o ON o.id = sp.org_id AND o.deleted_at IS NULL
              LEFT JOIN staff_triage_state ts
                ON ts.item_kind = 'proposal' AND ts.item_id = sp.id::text
              WHERE ${
                includeCompleted
                  ? sql`(sp.status = 'pending' OR ts.state IN ('done', 'dismissed'))`
                  : sql`sp.status = 'pending' AND COALESCE(ts.state, 'open') NOT IN ('done', 'dismissed')`
              }
              ORDER BY sp.created_at DESC
              LIMIT 300
            `),
          )
        : Promise.resolve([]),

      want("ticket")
        ? safeRows<{
            id: string;
            number: number | null;
            subject: string;
            status: string;
            category: string | null;
            scope: string;
            priority: string | null;
            sla_due_at: Date | string | null;
            ticket_snoozed_until: Date | string | null;
            ticket_updated_at?: Date | string | null;
            org_id: string | null;
            org_name: string | null;
            actor_email: string | null;
            snippet: string | null;
            created_at: Date | string;
            ts_state: string | null;
            ts_snoozed_until: Date | string | null;
            ts_updated_at?: Date | string | null;
            ts_assigned: string | null;
            ts_linked_ticket: string | null;
          }>(() =>
            db.execute(sql`
              SELECT
                st.id,
                st.number,
                st.subject,
                st.status,
                st.category,
                st.scope,
                st.priority,
                st.sla_due_at,
                st.snoozed_until AS ticket_snoozed_until,
                st.updated_at AS ticket_updated_at,
                st.org_id,
                o.name AS org_name,
                du.email AS actor_email,
                msg.snippet,
                st.created_at,
                ts.state AS ts_state,
                ts.snoozed_until AS ts_snoozed_until,
                ts.updated_at AS ts_updated_at,
                ts.assigned_staff_user_id AS ts_assigned,
                ts.linked_ticket_id AS ts_linked_ticket
              FROM support_ticket st
              LEFT JOIN org o ON o.id = st.org_id AND o.deleted_at IS NULL
              LEFT JOIN directus_users du ON du.id = COALESCE(st.requester_user_id, st.opened_by)
              LEFT JOIN LATERAL (
                SELECT left(m.body, 240) AS snippet
                FROM support_ticket_message m
                WHERE m.ticket_id = st.id AND m.visibility = 'public'
                ORDER BY m.created_at DESC
                LIMIT 1
              ) msg ON true
              LEFT JOIN staff_triage_state ts
                ON ts.item_kind = 'ticket' AND ts.item_id = st.id::text
              WHERE ${
                includeCompleted
                  ? sql`(st.status IN ('waiting_on_dembrane', 'open') OR ts.state IN ('done', 'dismissed'))`
                  : sql`st.status IN ('waiting_on_dembrane', 'open') AND COALESCE(ts.state, 'open') NOT IN ('done', 'dismissed')`
              }
              ORDER BY st.created_at DESC
              LIMIT 300
            `),
          )
        : Promise.resolve([]),

      want("signal")
        ? safeRows<{
            id: string;
            reference: string | null;
            status: string | null;
            email: string | null;
            org_id: string | null;
            resolved_org_id: string | null;
            org_name: string | null;
            volume_bucket: string | null;
            concurrency_bucket: string | null;
            booking_status: string | null;
            created_at: Date | string | null;
            submitted_at: Date | string | null;
            ts_state: string | null;
            ts_snoozed_until: Date | string | null;
            ts_assigned: string | null;
            ts_linked_ticket: string | null;
          }>(() =>
            db.execute(sql`
              SELECT
                pc.id,
                pc.reference,
                pc.status,
                pc.email,
                pc.org_id,
                o.id::text AS resolved_org_id,
                o.name AS org_name,
                pc.volume_bucket,
                pc.concurrency_bucket,
                pc.booking_status,
                pc.created_at,
                pc.submitted_at,
                ts.state AS ts_state,
                ts.snoozed_until AS ts_snoozed_until,
                ts.assigned_staff_user_id AS ts_assigned,
                ts.linked_ticket_id AS ts_linked_ticket
              FROM pricing_configuration pc
              LEFT JOIN org o ON o.id::text = pc.org_id AND o.deleted_at IS NULL
              LEFT JOIN staff_triage_state ts
                ON ts.item_kind = 'signal' AND ts.item_id = pc.id::text
              WHERE ${
                includeCompleted
                  ? sql`(
                      (
                        pc.is_internal = false
                        AND pc.booking_uid IS NULL
                        AND COALESCE(pc.booking_status, 'none') IN ('none', 'unbooked', 'cancelled')
                        AND COALESCE(pc.submitted_at, pc.created_at, ${nowIso}::timestamptz) >= ${since30dIso}::timestamptz
                      )
                      OR ts.state IN ('done', 'dismissed')
                    )`
                  : sql`
                      pc.is_internal = false
                      AND pc.booking_uid IS NULL
                      AND COALESCE(pc.booking_status, 'none') IN ('none', 'unbooked', 'cancelled')
                      AND COALESCE(pc.submitted_at, pc.created_at, ${nowIso}::timestamptz) >= ${since30dIso}::timestamptz
                      AND COALESCE(ts.state, 'open') NOT IN ('done', 'dismissed')
                    `
              }
              ORDER BY COALESCE(pc.submitted_at, pc.created_at) DESC NULLS LAST
              LIMIT 300
            `),
          )
        : Promise.resolve([]),

      want("feedback")
        ? safeRows<{
            id: string;
            reason: string | null;
            comment: string | null;
            chat_mode: string | null;
            target_type: string;
            target_id: string;
            response_snapshot: string | null;
            triage_status: string;
            linked_ticket_id: string | null;
            date_created: Date | string | null;
            org_id: string | null;
            org_name: string | null;
            actor_email: string | null;
            ts_state: string | null;
            ts_snoozed_until: Date | string | null;
            ts_assigned: string | null;
            ts_linked_ticket: string | null;
          }>(() =>
            db.execute(sql`
              SELECT
                mrf.id,
                mrf.reason,
                mrf.comment,
                mrf.chat_mode,
                mrf.target_type,
                mrf.target_id,
                mrf.response_snapshot,
                mrf.triage_status,
                mrf.linked_ticket_id,
                mrf.date_created,
                o.id AS org_id,
                o.name AS org_name,
                du.email AS actor_email,
                ts.state AS ts_state,
                ts.snoozed_until AS ts_snoozed_until,
                ts.assigned_staff_user_id AS ts_assigned,
                ts.linked_ticket_id AS ts_linked_ticket
              FROM model_response_feedback mrf
              LEFT JOIN project p ON p.id = mrf.project_id
              LEFT JOIN workspace w ON w.id = p.workspace_id
              LEFT JOIN org o ON o.id = w.org_id AND o.deleted_at IS NULL
              LEFT JOIN directus_users du ON du.id = mrf.user_id
              LEFT JOIN staff_triage_state ts
                ON ts.item_kind = 'feedback' AND ts.item_id = mrf.id::text
              WHERE mrf.rating = 'down'
                AND ${
                  includeCompleted
                    ? sql`(mrf.triage_status = 'untriaged' OR ts.state IN ('done', 'dismissed'))`
                    : sql`mrf.triage_status = 'untriaged' AND COALESCE(ts.state, 'open') NOT IN ('done', 'dismissed')`
                }
              ORDER BY mrf.date_created DESC NULLS LAST
              LIMIT 300
            `),
          )
        : Promise.resolve([]),

      want("training")
        ? safeRows<{
            id: string;
            type: string | null;
            status: string | null;
            notes: string | null;
            scheduled_at: Date | string | null;
            included_participants: number | null;
            extra_participants: number | null;
            org_id: string | null;
            org_name: string | null;
            actor_email: string | null;
            created_at: Date | string | null;
            ts_state: string | null;
            ts_snoozed_until: Date | string | null;
            ts_assigned: string | null;
            ts_linked_ticket: string | null;
          }>(() =>
            db.execute(sql`
              SELECT
                tr.id,
                tr.type,
                tr.status,
                tr.notes,
                tr.scheduled_at,
                tr.included_participants,
                tr.extra_participants,
                tr.org_id,
                o.name AS org_name,
                au.email AS actor_email,
                tr.created_at,
                ts.state AS ts_state,
                ts.snoozed_until AS ts_snoozed_until,
                ts.assigned_staff_user_id AS ts_assigned,
                ts.linked_ticket_id AS ts_linked_ticket
              FROM training tr
              LEFT JOIN org o ON o.id = tr.org_id AND o.deleted_at IS NULL
              LEFT JOIN app_user au ON au.id = tr.requested_by
              LEFT JOIN staff_triage_state ts
                ON ts.item_kind = 'training' AND ts.item_id = tr.id::text
              WHERE ${
                includeCompleted
                  ? sql`(tr.status = 'requested' OR ts.state IN ('done', 'dismissed'))`
                  : sql`tr.status = 'requested' AND COALESCE(ts.state, 'open') NOT IN ('done', 'dismissed')`
              }
              ORDER BY tr.created_at DESC NULLS LAST
              LIMIT 300
            `),
          )
        : Promise.resolve([]),

      want("task")
        ? safeRows<{
            id: string;
            org_id: string;
            org_name: string | null;
            code: string | null;
            title: string | null;
            body: string | null;
            kind: string;
            status: string;
            due_on: string | null;
            response_text: string | null;
            opened_at: Date | string | null;
            submitted_at: Date | string | null;
            created_at: Date | string;
            actor_email: string | null;
            ts_state: string | null;
            ts_snoozed_until: Date | string | null;
            ts_assigned: string | null;
            ts_linked_ticket: string | null;
          }>(() =>
            db.execute(sql`
              SELECT
                at.id,
                at.org_id,
                o.name AS org_name,
                at.code,
                at.title,
                at.body,
                at.kind,
                at.status,
                at.due_on::text AS due_on,
                at.response_text,
                at.opened_at,
                at.submitted_at,
                at.created_at,
                COALESCE(du.email, au.email) AS actor_email,
                ts.state AS ts_state,
                ts.snoozed_until AS ts_snoozed_until,
                ts.assigned_staff_user_id AS ts_assigned,
                ts.linked_ticket_id AS ts_linked_ticket
              FROM account_task at
              LEFT JOIN org o ON o.id = at.org_id AND o.deleted_at IS NULL
              LEFT JOIN directus_users du ON du.id = at.submitted_by
              LEFT JOIN app_user au ON au.id = at.submitted_by
              LEFT JOIN staff_triage_state ts
                ON ts.item_kind = 'task' AND ts.item_id = at.id::text
              WHERE ${
                includeCompleted
                  ? sql`(at.status IN ('open', 'submitted') OR ts.state IN ('done', 'dismissed'))`
                  : sql`at.status IN ('open', 'submitted') AND COALESCE(ts.state, 'open') NOT IN ('done', 'dismissed')`
              }
              ORDER BY COALESCE(at.submitted_at, at.opened_at, at.created_at) DESC
              LIMIT 300
            `),
          )
        : Promise.resolve([]),
    ]);

    const items: StaffTriageItem[] = [];

    for (const r of proposals) {
      const payload = normalizeRecord(r.payload);
      const snoozedUntil = toNullableIso(r.ts_snoozed_until);
      const state = resolveEffectiveTriageState(r.ts_state, snoozedUntil, nowMs);
      items.push({
        item_kind: "proposal",
        item_id: r.id,
        title: r.title,
        subtitle: r.org_name ?? r.person_email ?? r.kind,
        summary: r.summary ?? null,
        priority: normalizePriority(payload.priority, "high"),
        created_at: toIso(r.created_at, nowIso),
        org_id: r.org_id ?? null,
        org_name: r.org_name ?? null,
        actor_email: r.person_email ?? null,
        href: r.deal_id
          ? `/admin/deals/${r.deal_id}`
          : r.org_id
            ? `/admin/accounts/${r.org_id}`
            : "/admin/triage",
        state,
        snoozed_until: snoozedUntil,
        meta: {
          source: r.source,
          kind: r.kind,
          deal_id: r.deal_id ?? null,
          status: r.status,
          payload,
          assigned_staff_user_id: r.ts_assigned ?? null,
          linked_ticket_id: r.ts_linked_ticket ?? null,
        },
      });
    }

    for (const r of tickets) {
      const tsSnoozedUntil = toNullableIso(r.ts_snoozed_until);
      const ticketSnoozedUntil = toNullableIso(r.ticket_snoozed_until);
      const snoozedUntil = resolveTicketSnoozedUntil(
        tsSnoozedUntil,
        ticketSnoozedUntil,
        nowMs,
        toNullableIso(r.ts_updated_at),
        toNullableIso(r.ticket_updated_at),
      );
      const effectivePersistedState =
        r.ts_state === "snoozed" && !snoozedUntil && tsSnoozedUntil !== null ? "open" : r.ts_state;
      const state = resolveEffectiveTriageState(effectivePersistedState, snoozedUntil, nowMs);
      const slaOverdue =
        r.sla_due_at != null &&
        Number.isFinite(Date.parse(String(r.sla_due_at))) &&
        Date.parse(String(r.sla_due_at)) <= nowMs;
      items.push({
        item_kind: "ticket",
        item_id: r.id,
        title: r.number != null ? `#${r.number} ${r.subject}` : r.subject,
        subtitle: r.org_name ?? r.category ?? r.scope,
        summary: r.snippet ?? null,
        priority: slaOverdue ? "urgent" : normalizePriority(r.priority, "normal"),
        created_at: toIso(r.created_at, nowIso),
        org_id: r.org_id ?? null,
        org_name: r.org_name ?? null,
        actor_email: r.actor_email ?? null,
        href: `/admin/support/${r.id}`,
        state,
        snoozed_until: snoozedUntil,
        meta: {
          number: r.number ?? null,
          category: r.category ?? null,
          scope: r.scope,
          status: r.status,
          sla_due_at: toNullableIso(r.sla_due_at),
          assigned_staff_user_id: r.ts_assigned ?? null,
          linked_ticket_id: r.ts_linked_ticket ?? null,
        },
      });
    }

    for (const r of signals) {
      const snoozedUntil = toNullableIso(r.ts_snoozed_until);
      const state = resolveEffectiveTriageState(r.ts_state, snoozedUntil, nowMs);
      const resolvedOrgId = r.resolved_org_id ?? (r.org_id && isUuid(r.org_id) ? r.org_id : null);
      const summaryParts = [
        r.status ? `Status: ${r.status}` : null,
        r.volume_bucket ? `Volume: ${r.volume_bucket}` : null,
        r.concurrency_bucket ? `Concurrency: ${r.concurrency_bucket}` : null,
      ].filter((p): p is string => Boolean(p));

      items.push({
        item_kind: "signal",
        item_id: r.id,
        title: r.reference
          ? `Pricing calculator ${r.reference}`
          : r.email
            ? `Pricing calculator (${r.email})`
            : "Unbooked pricing configuration",
        subtitle: r.org_name ?? r.email ?? r.volume_bucket ?? null,
        summary: summaryParts.length > 0 ? summaryParts.join(", ") : null,
        priority: r.status === "submitted" ? "high" : "normal",
        created_at: toIso(r.submitted_at ?? r.created_at, nowIso),
        org_id: resolvedOrgId,
        org_name: r.org_name ?? null,
        actor_email: r.email ?? null,
        href: resolvedOrgId ? `/admin/accounts/${resolvedOrgId}` : "/admin/quotes",
        state,
        snoozed_until: snoozedUntil,
        meta: {
          reference: r.reference ?? null,
          status: r.status ?? null,
          booking_status: r.booking_status ?? null,
          volume_bucket: r.volume_bucket ?? null,
          concurrency_bucket: r.concurrency_bucket ?? null,
          assigned_staff_user_id: r.ts_assigned ?? null,
          linked_ticket_id: r.ts_linked_ticket ?? null,
        },
      });
    }

    for (const r of feedbacks) {
      const snoozedUntil = toNullableIso(r.ts_snoozed_until);
      const state = resolveEffectiveTriageState(r.ts_state, snoozedUntil, nowMs);
      items.push({
        item_kind: "feedback",
        item_id: r.id,
        title: r.reason ? `Negative AI feedback: ${r.reason}` : "Negative AI response feedback",
        subtitle: r.org_name ?? r.actor_email ?? r.chat_mode ?? r.target_type,
        summary: r.comment ?? (r.response_snapshot ? r.response_snapshot.slice(0, 240) : null),
        priority: "normal",
        created_at: toIso(r.date_created, nowIso),
        org_id: r.org_id ?? null,
        org_name: r.org_name ?? null,
        actor_email: r.actor_email ?? null,
        href: "/admin/response-feedback",
        state,
        snoozed_until: snoozedUntil,
        meta: {
          reason: r.reason ?? null,
          chat_mode: r.chat_mode ?? null,
          target_type: r.target_type,
          target_id: r.target_id,
          triage_status: r.triage_status,
          assigned_staff_user_id: r.ts_assigned ?? null,
          linked_ticket_id: r.ts_linked_ticket ?? r.linked_ticket_id ?? null,
        },
      });
    }

    for (const r of trainings) {
      const snoozedUntil = toNullableIso(r.ts_snoozed_until);
      const state = resolveEffectiveTriageState(r.ts_state, snoozedUntil, nowMs);
      items.push({
        item_kind: "training",
        item_id: r.id,
        title: r.org_name
          ? `Training request: ${r.org_name}`
          : `Training request (${r.type ?? "online"})`,
        subtitle: r.org_name ?? r.actor_email ?? r.type ?? null,
        summary: r.notes ?? null,
        priority: "normal",
        created_at: toIso(r.created_at, nowIso),
        org_id: r.org_id ?? null,
        org_name: r.org_name ?? null,
        actor_email: r.actor_email ?? null,
        href: "/admin/training",
        state,
        snoozed_until: snoozedUntil,
        meta: {
          type: r.type ?? null,
          status: r.status ?? null,
          scheduled_at: toNullableIso(r.scheduled_at),
          included_participants: r.included_participants ?? 0,
          extra_participants: r.extra_participants ?? 0,
          assigned_staff_user_id: r.ts_assigned ?? null,
          linked_ticket_id: r.ts_linked_ticket ?? null,
        },
      });
    }

    for (const r of tasks) {
      const snoozedUntil = toNullableIso(r.ts_snoozed_until);
      const state = resolveEffectiveTriageState(r.ts_state, snoozedUntil, nowMs);
      const todayIsoDate = nowIso.slice(0, 10);
      const duePast = Boolean(r.due_on && r.due_on < todayIsoDate);
      const priority: TriagePriority = r.status === "submitted" || duePast ? "high" : "normal";

      items.push({
        item_kind: "task",
        item_id: r.id,
        title: formatTaskTitle(r.code, r.title, r.kind),
        subtitle: r.org_name ?? r.status,
        summary: r.response_text ?? r.body ?? null,
        priority,
        created_at: toIso(r.submitted_at ?? r.opened_at ?? r.created_at, nowIso),
        org_id: r.org_id,
        org_name: r.org_name ?? null,
        actor_email: r.actor_email ?? null,
        href: `/admin/accounts/${r.org_id}`,
        state,
        snoozed_until: snoozedUntil,
        meta: {
          code: r.code ?? null,
          kind: r.kind,
          status: r.status,
          due_on: r.due_on ?? null,
          assigned_staff_user_id: r.ts_assigned ?? null,
          linked_ticket_id: r.ts_linked_ticket ?? null,
        },
      });
    }

    return items;
  }

  return {
    async getOverview(now) {
      const nowIso = now.toISOString();
      const { months, startIso, endIso } = lastSixMonthWindow(now);

      const [
        orgRows,
        paidRows,
        dealStageRows,
        unassignedTicketRows,
        practitionerRows,
        proposalCountRows,
        ticketsOpenedRows,
        ticketsResolvedRows,
        orgsMonthlyRows,
        dealsMonthlyRows,
        tierRows,
        triageCandidates,
      ] = await Promise.all([
        safeRows<{ n: number }>(() =>
          db.execute(sql`
            SELECT COUNT(*)::int AS n
            FROM org
            WHERE deleted_at IS NULL
              AND (account_stage IS NULL OR account_stage != 'churned')
          `),
        ),
        safeRows<{ n: number }>(() =>
          db.execute(sql`
            SELECT COUNT(*)::int AS n
            FROM billing_account
            WHERE deleted_at IS NULL
              AND lower(tier) != 'free'
          `),
        ),
        safeRows<{ stage: string; count: number; value_cents: number | string }>(() =>
          db.execute(sql`
            SELECT
              stage,
              COUNT(*)::int AS count,
              COALESCE(SUM(expected_value_cents), 0)::bigint AS value_cents
            FROM account_deal
            GROUP BY stage
          `),
        ),
        safeRows<{ n: number }>(() =>
          db.execute(sql`
            SELECT COUNT(*)::int AS n
            FROM support_ticket
            WHERE status NOT IN ('resolved', 'closed')
              AND assignee_user_id IS NULL
          `),
        ),
        safeRows<{ active_n: number; expiring_60d_n: number }>(() =>
          db.execute(sql`
            SELECT
              COUNT(*) FILTER (
                WHERE status = 'active'
                  AND (expires_at IS NULL OR expires_at > ${nowIso}::timestamptz)
              )::int AS active_n,
              COUNT(*) FILTER (
                WHERE status = 'active'
                  AND expires_at IS NOT NULL
                  AND expires_at > ${nowIso}::timestamptz
                  AND expires_at <= (${nowIso}::timestamptz + interval '60 days')
              )::int AS expiring_60d_n
            FROM training_license
          `),
        ),
        safeRows<{ n: number }>(() =>
          db.execute(sql`
            SELECT COUNT(*)::int AS n
            FROM staff_proposal
            WHERE status = 'pending'
          `),
        ),
        safeRows<{ month: string; n: number }>(() =>
          db.execute(sql`
            SELECT
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
              COUNT(*)::int AS n
            FROM support_ticket
            WHERE created_at >= ${startIso}::timestamptz
              AND created_at < ${endIso}::timestamptz
            GROUP BY 1
          `),
        ),
        safeRows<{ month: string; n: number }>(() =>
          db.execute(sql`
            SELECT
              to_char(resolved_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
              COUNT(*)::int AS n
            FROM support_ticket
            WHERE resolved_at IS NOT NULL
              AND resolved_at >= ${startIso}::timestamptz
              AND resolved_at < ${endIso}::timestamptz
            GROUP BY 1
          `),
        ),
        safeRows<{ month: string; n: number }>(() =>
          db.execute(sql`
            SELECT
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
              COUNT(*)::int AS n
            FROM org
            WHERE deleted_at IS NULL
              AND created_at >= ${startIso}::timestamptz
              AND created_at < ${endIso}::timestamptz
            GROUP BY 1
          `),
        ),
        safeRows<{ month: string; n: number }>(() =>
          db.execute(sql`
            SELECT
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
              COUNT(*)::int AS n
            FROM account_deal
            WHERE created_at >= ${startIso}::timestamptz
              AND created_at < ${endIso}::timestamptz
            GROUP BY 1
          `),
        ),
        safeRows<{ tier: string; count: number }>(() =>
          db.execute(sql`
            SELECT tier, COUNT(*)::int AS count
            FROM billing_account
            WHERE deleted_at IS NULL
            GROUP BY tier
            ORDER BY count DESC, tier ASC
          `),
        ),
        loadTriageCandidates(now, false),
      ]);

      const triageSummary = assembleTriageResponse(triageCandidates, {
        kind: "all",
        state: "open",
      });

      const openedByMonth = new Map(ticketsOpenedRows.map((r) => [r.month, Number(r.n)]));
      const resolvedByMonth = new Map(ticketsResolvedRows.map((r) => [r.month, Number(r.n)]));
      const orgsByMonth = new Map(orgsMonthlyRows.map((r) => [r.month, Number(r.n)]));
      const dealsByMonth = new Map(dealsMonthlyRows.map((r) => [r.month, Number(r.n)]));

      const tickets_monthly: StaffOverviewTicketsMonthly[] = months.map((month) => ({
        month,
        opened: openedByMonth.get(month) ?? 0,
        resolved: resolvedByMonth.get(month) ?? 0,
      }));

      const signups_monthly: StaffOverviewSignupsMonthly[] = months.map((month) => ({
        month,
        orgs_created: orgsByMonth.get(month) ?? 0,
        deals_created: dealsByMonth.get(month) ?? 0,
      }));

      const deal_stages: StaffOverviewDealStage[] = dealStageRows
        .map((r) => ({
          stage: r.stage,
          count: Number(r.count),
          value_cents: Number(r.value_cents),
        }))
        .sort((a, b) => {
          const ai = STAGE_ORDER.indexOf(a.stage.toLowerCase());
          const bi = STAGE_ORDER.indexOf(b.stage.toLowerCase());
          if (ai !== -1 && bi !== -1) return ai - bi;
          if (ai !== -1) return -1;
          if (bi !== -1) return 1;
          return a.stage.localeCompare(b.stage);
        });

      const openPipelineCents = deal_stages
        .filter((s) => !NOT_OPEN_STAGES.has(s.stage.toLowerCase()))
        .reduce((sum, s) => sum + s.value_cents, 0);

      const tier_breakdown: StaffOverviewTierBreakdown[] = tierRows.map((r) => ({
        tier: r.tier,
        count: Number(r.count),
      }));

      return {
        kpis: {
          active_orgs: Number(orgRows[0]?.n ?? 0),
          paid_accounts: Number(paidRows[0]?.n ?? 0),
          open_pipeline_cents: openPipelineCents,
          open_triage_count: triageSummary.counts.total_open,
          unassigned_tickets: Number(unassignedTicketRows[0]?.n ?? 0),
          active_practitioners: Number(practitionerRows[0]?.active_n ?? 0),
          expiring_practitioners_60d: Number(practitionerRows[0]?.expiring_60d_n ?? 0),
          pending_proposals: Number(proposalCountRows[0]?.n ?? 0),
        },
        tickets_monthly,
        signups_monthly,
        deal_stages,
        tier_breakdown,
      };
    },

    async listTriage(query) {
      const allowedKindsSet = query.allowedKinds
        ? new Set<TriageItemKind>(query.allowedKinds)
        : undefined;
      const candidates = await loadTriageCandidates(
        query.now,
        query.state === "done",
        allowedKindsSet,
      );
      return assembleTriageResponse(candidates, {
        kind: query.kind,
        state: query.state,
      });
    },

    async actOnTriageItem(input) {
      return db.transaction(async (tx) => {
        const nextStateOnInsert: TriageItemState =
          input.action === "done"
            ? "done"
            : input.action === "dismiss"
              ? "dismissed"
              : input.action === "snooze"
                ? "snoozed"
                : "open";

        const snoozedVal =
          input.action === "snooze"
            ? (input.snoozed_until ?? null)
            : input.action === "done" || input.action === "dismiss" || input.action === "reopen"
              ? null
              : (input.snoozed_until ?? null);

        const updateStateExpr =
          input.action === "assign" ? sql`staff_triage_state.state` : sql`${nextStateOnInsert}`;

        const updateSnoozedExpr =
          input.action === "assign" && input.snoozed_until === undefined
            ? sql`staff_triage_state.snoozed_until`
            : sql`${snoozedVal}::timestamptz`;

        const updateAssignedExpr =
          input.assigned_staff_user_id !== undefined
            ? sql`${input.assigned_staff_user_id}::uuid`
            : sql`staff_triage_state.assigned_staff_user_id`;

        const updateLinkedTicketExpr =
          input.linked_ticket_id !== undefined
            ? sql`${input.linked_ticket_id}::uuid`
            : sql`staff_triage_state.linked_ticket_id`;

        const [row] = await tx.execute<RawTriageStateRow>(sql`
          INSERT INTO staff_triage_state (
            item_kind,
            item_id,
            state,
            snoozed_until,
            assigned_staff_user_id,
            linked_ticket_id,
            updated_by,
            updated_at
          )
          VALUES (
            ${input.item_kind},
            ${input.item_id},
            ${nextStateOnInsert},
            ${snoozedVal}::timestamptz,
            ${input.assigned_staff_user_id ?? null}::uuid,
            ${input.linked_ticket_id ?? null}::uuid,
            ${input.updated_by}::uuid,
            ${input.nowIso}::timestamptz
          )
          ON CONFLICT (item_kind, item_id) DO UPDATE SET
            state = ${updateStateExpr},
            snoozed_until = ${updateSnoozedExpr},
            assigned_staff_user_id = ${updateAssignedExpr},
            linked_ticket_id = ${updateLinkedTicketExpr},
            updated_by = ${input.updated_by}::uuid,
            updated_at = ${input.nowIso}::timestamptz
          RETURNING *
        `);

        if (input.item_kind === "feedback" && isUuid(input.item_id)) {
          if (input.action === "done" || input.action === "dismiss") {
            const feedbackStatus = input.action === "done" ? "reviewed" : "dismissed";
            const linkedTicketFragment =
              input.linked_ticket_id !== undefined
                ? sql`, linked_ticket_id = ${input.linked_ticket_id}::uuid`
                : sql``;
            await tx.execute(sql`
              UPDATE model_response_feedback
              SET triage_status = ${feedbackStatus},
                  reviewed_by = ${input.updated_by}::uuid
                  ${linkedTicketFragment}
              WHERE id = ${input.item_id}::uuid
            `);
          } else if (input.action === "reopen") {
            await tx.execute(sql`
              UPDATE model_response_feedback
              SET triage_status = 'untriaged'
              WHERE id = ${input.item_id}::uuid
            `);
          } else if (input.linked_ticket_id !== undefined) {
            await tx.execute(sql`
              UPDATE model_response_feedback
              SET linked_ticket_id = ${input.linked_ticket_id}::uuid
              WHERE id = ${input.item_id}::uuid
            `);
          }
        }

        if (
          input.item_kind === "proposal" &&
          isUuid(input.item_id) &&
          (input.action === "done" || input.action === "dismiss")
        ) {
          const proposalStatus: ProposalDecision =
            input.action === "done" ? "approved" : "dismissed";
          await tx.execute(sql`
            UPDATE staff_proposal
            SET status = ${proposalStatus},
                decided_by = ${input.updated_by}::uuid,
                decided_at = ${input.nowIso}::timestamptz
            WHERE id = ${input.item_id}::uuid
              AND status = 'pending'
          `);
        }

        if (
          input.item_kind === "ticket" &&
          isUuid(input.item_id) &&
          (input.action === "snooze" || input.action === "reopen")
        ) {
          const ticketSnoozed = input.action === "snooze" ? snoozedVal : null;
          await tx.execute(sql`
            UPDATE support_ticket
            SET snoozed_until = ${ticketSnoozed}::timestamptz
            WHERE id = ${input.item_id}::uuid
          `);
        }

        if (!row) {
          throw new Error("Failed to upsert staff_triage_state");
        }
        return mapTriageState(row);
      });
    },

    async createProposal(input) {
      const [row] = await db.execute<RawProposalRow>(sql`
        INSERT INTO staff_proposal (
          id,
          source,
          kind,
          title,
          summary,
          org_id,
          deal_id,
          person_email,
          payload,
          status,
          created_at
        )
        VALUES (
          ${input.id}::uuid,
          ${input.source},
          ${input.kind},
          ${input.title},
          ${input.summary},
          ${input.org_id}::uuid,
          ${input.deal_id}::uuid,
          ${input.person_email},
          ${JSON.stringify(input.payload)}::jsonb,
          'pending',
          ${input.nowIso}::timestamptz
        )
        RETURNING *
      `);
      if (!row) {
        throw new Error("Failed to create staff_proposal");
      }
      return mapProposal(row);
    },

    async decideProposal(input) {
      return db.transaction(async (tx) => {
        const [proposal] = await tx.execute<RawProposalRow>(sql`
          UPDATE staff_proposal
          SET status = ${input.decision},
              decided_by = ${input.decided_by}::uuid,
              decided_at = ${input.nowIso}::timestamptz
          WHERE id = ${input.proposal_id}::uuid
            AND status = 'pending'
          RETURNING *
        `);
        if (!proposal) {
          const [existing] = await tx.execute<{ id: string; status: string }>(sql`
            SELECT id, status
            FROM staff_proposal
            WHERE id = ${input.proposal_id}::uuid
            LIMIT 1
          `);
          if (existing) {
            throw new ConflictError("request.invalid", {
              message: `Proposal is already ${existing.status}`,
            });
          }
          return null;
        }

        const triageState: TriageItemState = input.decision === "approved" ? "done" : "dismissed";

        await tx.execute(sql`
          INSERT INTO staff_triage_state (
            item_kind,
            item_id,
            state,
            snoozed_until,
            updated_by,
            updated_at
          )
          VALUES (
            'proposal',
            ${input.proposal_id},
            ${triageState},
            NULL,
            ${input.decided_by}::uuid,
            ${input.nowIso}::timestamptz
          )
          ON CONFLICT (item_kind, item_id) DO UPDATE SET
            state = EXCLUDED.state,
            snoozed_until = NULL,
            updated_by = EXCLUDED.updated_by,
            updated_at = EXCLUDED.updated_at
        `);

        return mapProposal(proposal);
      });
    },
  };
}
