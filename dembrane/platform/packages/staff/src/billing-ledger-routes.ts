import { requireStaff, type StaffAudit } from "@dembrane/access";
import {
  type Billing,
  checkoutUrl,
  type Mollie,
  type MollieObject,
  meta,
  str,
} from "@dembrane/billing";
import { BadRequestError, ConflictError, isUuid, NotFoundError, safeHttpUrl } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser } from "@dembrane/http";
import { parse } from "@dembrane/http/zod";
import { pyRound } from "@dembrane/legacy-shape";
import { Hono } from "hono";
import { z } from "zod";
import {
  type BillingAccountSnapshot,
  type BillingUsageRollupSnapshot,
  type InvoiceDocumentSnapshot,
  type LedgerChannel,
  type LedgerSource,
  type LedgerStatus,
  type StaffBillingLedgerStorage,
  staffBillingLedgerStorage,
} from "./billing-ledger-storage";
import { accountMonthlyForecast, isTrialAccount, PAID_TIERS } from "./rollup";

export interface BillingLedgerRow {
  readonly id: string;
  readonly source: LedgerSource;
  readonly document_id: string | null;
  readonly invoice_number: string | null;
  readonly org_id: string | null;
  readonly org_name: string;
  readonly deal_id: string | null;
  readonly channel: LedgerChannel;
  readonly status: LedgerStatus;
  readonly amount_eur: number;
  readonly currency: string;
  readonly issued_at: string | null;
  readonly due_at: string | null;
  readonly paid_at: string | null;
  readonly days_overdue: number;
  readonly payment_url: string | null;
  readonly reminded_at: string | null;
  readonly reminder_count: number;
}

export interface BillingMetricsSummary {
  readonly mrr_eur: number;
  readonly arr_eur: number;
  readonly forecast_overage_eur: number;
  readonly at_or_near_cap_count: number;
  readonly paid_accounts: number;
  readonly trial_accounts: number;
  readonly managed_accounts: number;
  readonly comped_accounts: number;
  readonly open_invoices_eur: number;
  readonly overdue_invoices_eur: number;
  readonly overdue_invoices_count: number;
}

export interface BillingTierMixRow {
  readonly tier: string;
  readonly accounts: number;
  readonly workspaces: number;
}

export interface BillingMonthlyRevenuePoint {
  readonly month: string;
  readonly invoiced_eur: number;
  readonly collected_eur: number;
}

export interface InvoiceReminderEvent {
  readonly invoice_id: string;
  readonly source: LedgerSource;
  readonly channel: LedgerChannel;
  readonly org_id: string | null;
  readonly org_name: string;
  readonly invoice_number: string | null;
  readonly amount_eur: number;
  readonly currency: string;
  readonly reminded_at: string;
  readonly note: string | null;
  readonly staff_user_id: string;
}

export type StaffBillingLedgerRouteDeps = {
  readonly staffAudit: StaffAudit;
  readonly billing?: Pick<Billing, "mollie"> | undefined;
  readonly mollie?: Mollie | undefined;
  readonly clock?: (() => Date) | undefined;
  readonly rollup?:
    | ((now: Date) => Promise<BillingUsageRollupSnapshot> | BillingUsageRollupSnapshot)
    | undefined;
  readonly onInvoiceReminded?: ((event: InvoiceReminderEvent) => Promise<void> | void) | undefined;
} & (
  | { readonly db: Db; readonly storage?: StaffBillingLedgerStorage | undefined }
  | { readonly db?: Db | undefined; readonly storage: StaffBillingLedgerStorage }
);

const DEFAULT_MOLLIE_PAYMENTS_PER_ACCOUNT = 50;

const MetricsQuerySchema = z.object({
  months: z.coerce.number().int().min(1).max(24).default(6),
});

const InvoicesQuerySchema = z.object({
  status: z.enum(["all", "draft", "open", "paid", "overdue", "void"]).default("all"),
  channel: z
    .enum(["all", "mollie", "peppol", "manual", "managed"])
    .default("all")
    .transform((val) => (val === "managed" ? "manual" : val)),
  org_id: z
    .string()
    .optional()
    .transform((val) => {
      const trimmed = val?.trim();
      return trimmed ? trimmed : undefined;
    })
    .refine((val) => val === undefined || isUuid(val), {
      message: "org_id must be a valid UUID",
    }),
});

const RemindBodySchema = z.object({
  note: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((val) => (val && val.length > 0 ? val : null)),
});

/** Normalizes a YYYY-MM-DD date or timestamp string into an ISO-8601 UTC string. */
export function normalizeIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T00:00:00.000Z`;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function utcDayStartMs(isoOrDate: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoOrDate);
  if (match) {
    return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return Number.NaN;
  return Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
}

/** Computes whole calendar days past `dueAt` in UTC, returning 0 if not past due. */
export function computeOverdueDays(dueAt: string | null, now: Date): number {
  if (!dueAt) return 0;
  const dueMs = utcDayStartMs(dueAt);
  if (Number.isNaN(dueMs)) return 0;
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const diff = Math.floor((todayMs - dueMs) / 86_400_000);
  return diff > 0 ? diff : 0;
}

/** Returns the last `count` UTC months ending at `now`, ordered oldest-to-newest (`YYYY-MM`). */
export function recentMonthsWindow(now: Date, count = 6): string[] {
  const out: string[] = [];
  for (let offset = -(count - 1); offset <= 0; offset++) {
    let year = now.getUTCFullYear();
    let month = now.getUTCMonth() + 1 + offset;
    while (month < 1) {
      month += 12;
      year -= 1;
    }
    while (month > 12) {
      month -= 12;
      year += 1;
    }
    out.push(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`);
  }
  return out;
}

function resolveDocumentChannel(doc: InvoiceDocumentSnapshot): LedgerChannel {
  if (doc.invoice_delivery === "peppol" || doc.peppol_id?.trim()) {
    return "peppol";
  }
  if (doc.payment_url?.toLowerCase().includes("mollie.")) {
    return "mollie";
  }
  return "manual";
}

/** Normalizes an `account_document` (`kind = 'invoice'`) snapshot into a unified ledger row. */
export function normalizeInvoiceDocumentRow(
  doc: InvoiceDocumentSnapshot,
  now: Date,
): BillingLedgerRow {
  const issuedAt =
    normalizeIsoDate(doc.issued_on) ??
    normalizeIsoDate(doc.sent_at) ??
    normalizeIsoDate(doc.created_at);
  const dueAt = normalizeIsoDate(doc.due_on);
  const paidAt = normalizeIsoDate(doc.paid_at);
  const pastDueDays = computeOverdueDays(dueAt, now);

  let status: LedgerStatus;
  let daysOverdue = 0;

  if (doc.status === "void" || doc.invoice_status === "void" || doc.voided_at !== null) {
    status = "void";
  } else if (doc.invoice_status === "paid" || paidAt !== null) {
    status = "paid";
  } else if (doc.status === "draft" && doc.invoice_status === null) {
    status = "draft";
  } else if (doc.invoice_status === "overdue" || pastDueDays > 0) {
    status = "overdue";
    daysOverdue = pastDueDays;
  } else {
    status = "open";
  }

  const cents = doc.total_cents ?? doc.subtotal_cents ?? 0;

  return {
    id: doc.id,
    source: "invoice_document",
    document_id: doc.id,
    invoice_number: doc.reference ?? null,
    org_id: doc.org_id,
    org_name: doc.org_name || "Unknown organisation",
    deal_id: doc.deal_id,
    channel: resolveDocumentChannel(doc),
    status,
    amount_eur: pyRound(cents / 100, 2),
    currency: (doc.currency || "EUR").toUpperCase(),
    issued_at: issuedAt,
    due_at: dueAt,
    paid_at: paidAt,
    days_overdue: daysOverdue,
    // Shown as a button: a stored link that is not http or https is never served.
    payment_url: safeHttpUrl(doc.payment_url),
    reminded_at: doc.reminded_at,
    reminder_count: doc.reminder_count ?? (doc.reminded_at ? 1 : 0),
  };
}

/** Normalizes a Mollie customer payment object into a unified ledger row. */
export function normalizeSubscriptionPaymentRow(
  payment: MollieObject,
  account: BillingAccountSnapshot,
  remindedAt: string | null,
  now: Date,
  reminderCount?: number,
): BillingLedgerRow | null {
  const id = str(payment.id);
  if (!id) return null;

  const amt = (payment.amount ?? {}) as { value?: unknown; currency?: unknown };
  const rawValue = typeof amt.value === "string" ? Number(amt.value) : Number(amt.value ?? 0);
  const amountEur = Number.isFinite(rawValue) ? pyRound(rawValue, 2) : 0;
  const currency = (typeof amt.currency === "string" && amt.currency ? amt.currency : "EUR")
    .trim()
    .toUpperCase();

  const rawStatus = (str(payment.status) ?? "open").toLowerCase();
  const issuedAt = normalizeIsoDate(str(payment.createdAt));
  const dueAt = normalizeIsoDate(str(payment.dueDate) ?? str(payment.expiresAt));
  const paidAt = rawStatus === "paid" ? (normalizeIsoDate(str(payment.paidAt)) ?? issuedAt) : null;

  let status: LedgerStatus;
  let daysOverdue = 0;

  if (rawStatus === "paid") {
    status = "paid";
  } else if (rawStatus === "canceled" || rawStatus === "cancelled" || rawStatus === "expired") {
    status = "void";
  } else if (rawStatus === "failed") {
    status = "overdue";
    daysOverdue = computeOverdueDays(dueAt ?? issuedAt, now);
  } else {
    const pastDueDays = computeOverdueDays(dueAt, now);
    if (pastDueDays > 0) {
      status = "overdue";
      daysOverdue = pastDueDays;
    } else {
      status = "open";
    }
  }

  const metadata = meta(payment);
  const invoiceNumber = str(metadata.invoice_number) ?? null;
  const dealId = str(metadata.deal_id) ?? null;

  return {
    id,
    source: "subscription_payment",
    document_id: null,
    invoice_number: invoiceNumber,
    org_id: account.org_id,
    org_name: account.org_name || account.label || "Unknown organisation",
    deal_id: dealId,
    channel: "mollie",
    status,
    amount_eur: amountEur,
    currency,
    issued_at: issuedAt,
    due_at: dueAt,
    paid_at: paidAt,
    days_overdue: daysOverdue,
    payment_url: checkoutUrl(payment) ?? null,
    reminded_at: remindedAt,
    reminder_count: reminderCount ?? (remindedAt ? 1 : 0),
  };
}

async function collectUnifiedLedger(
  storage: StaffBillingLedgerStorage,
  mollie: Mollie | undefined,
  now: Date,
  opts?: {
    readonly orgId?: string | undefined;
    readonly includeMollie?: boolean | undefined;
    readonly accounts?: readonly BillingAccountSnapshot[] | undefined;
  },
): Promise<BillingLedgerRow[]> {
  const docs = await storage.listInvoiceDocuments(opts?.orgId ? { orgId: opts.orgId } : undefined);
  const docRows = docs.map((doc) => normalizeInvoiceDocumentRow(doc, now));

  const referencedPaymentIds = new Set(
    docs.map((d) => d.payment_reference?.trim()).filter((ref): ref is string => Boolean(ref)),
  );

  const paymentEntries: Array<{ payment: MollieObject; account: BillingAccountSnapshot }> = [];
  if ((opts?.includeMollie ?? true) && mollie?.enabled) {
    const accounts = opts?.accounts ?? (await storage.listBillingAccounts());
    const seenPaymentIds = new Set<string>();

    for (const acc of accounts) {
      if (!acc.mollie_customer_id) continue;
      if (opts?.orgId && acc.org_id !== opts.orgId) continue;

      let payments: MollieObject[];
      try {
        payments = await mollie.listCustomerPayments(acc.mollie_customer_id, {
          limit: DEFAULT_MOLLIE_PAYMENTS_PER_ACCOUNT,
        });
      } catch {
        // One failing Mollie customer must not break the unified billing ledger.
        continue;
      }

      for (const p of payments) {
        const pid = str(p.id);
        if (!pid || seenPaymentIds.has(pid) || referencedPaymentIds.has(pid)) continue;
        seenPaymentIds.add(pid);
        paymentEntries.push({ payment: p, account: acc });
      }
    }
  }

  const paymentIds = paymentEntries.map((entry) => str(entry.payment.id) ?? "").filter(Boolean);
  const [paymentReminders, paymentReminderCounts] =
    paymentIds.length > 0
      ? await Promise.all([
          storage.listPaymentReminders(paymentIds),
          storage.listPaymentReminderCounts
            ? storage.listPaymentReminderCounts(paymentIds)
            : Promise.resolve(new Map<string, number>()),
        ])
      : [new Map<string, string>(), new Map<string, number>()];

  const paymentRows: BillingLedgerRow[] = [];
  for (const { payment, account } of paymentEntries) {
    const pid = str(payment.id);
    const remindedAt = pid ? (paymentReminders.get(pid) ?? null) : null;
    const reminderCount = pid ? paymentReminderCounts.get(pid) : undefined;
    const normalized = normalizeSubscriptionPaymentRow(
      payment,
      account,
      remindedAt,
      now,
      reminderCount,
    );
    if (normalized) paymentRows.push(normalized);
  }

  const combined = [...docRows, ...paymentRows];
  combined.sort((a, b) => {
    const aSort = a.issued_at ?? a.due_at ?? a.paid_at ?? "";
    const bSort = b.issued_at ?? b.due_at ?? b.paid_at ?? "";
    if (aSort !== bSort) return bSort.localeCompare(aSort);
    return a.id.localeCompare(b.id);
  });
  return combined;
}

/**
 * Lago/Polar-grade staff billing metrics, unified cross-channel invoice & payment ledger,
 * and dunning reminder routes under `/api/v2/admin/billing`.
 */
export function createStaffBillingLedgerRoutes(deps: StaffBillingLedgerRouteDeps) {
  const storage = deps.storage ?? (deps.db ? staffBillingLedgerStorage(deps.db) : null);
  if (!storage) {
    throw new Error("createStaffBillingLedgerRoutes requires db or storage");
  }
  const mollie = deps.mollie ?? deps.billing?.mollie;
  const clock = deps.clock ?? (() => new Date());

  async function staff(
    c: Ctx,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
  ) {
    const who = requireUser(c);
    await requireStaff(deps.staffAudit, who, {
      permission: "staff:billing",
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  const app = new Hono<Env>();
  const B = "/api/v2/admin/billing";

  // ── 1. GET /api/v2/admin/billing/metrics ──────────────────────────────
  app.get(`${B}/metrics`, async (c) => {
    const query = parse(MetricsQuerySchema, { months: c.req.query("months") }, "query");
    await staff(c, "admin.billing.metrics.read", undefined, { months: query.months });

    const now = clock();
    const [accounts, usageRollup] = await Promise.all([
      storage.listBillingAccounts(),
      deps.rollup
        ? Promise.resolve(deps.rollup(now))
        : storage.getUsageRollupSummary
          ? storage.getUsageRollupSummary(now)
          : Promise.resolve(undefined),
    ]);
    const ledger = await collectUnifiedLedger(storage, mollie, now, { accounts });

    let mrrEur = 0;
    let fallbackOverageEur = 0;
    let fallbackAtOrNearCapCount = 0;
    let paidAccounts = 0;
    let trialAccounts = 0;
    let managedAccounts = 0;
    let compedAccounts = 0;

    const tierStats = new Map<
      string,
      { accounts: number; workspaces: number; mrr_eur: number; seats: number }
    >();

    for (const acc of accounts) {
      const tier = acc.tier || "free";
      const isTrial = isTrialAccount({
        typeDiscount: acc.type_discount,
        paymentMode: acc.payment_mode,
        tier,
        tierExpiresAt: acc.tier_expires_at,
        now,
      });
      const isManaged = acc.payment_mode === "offline";
      const hasPaidSticker = PAID_TIERS.has(tier);
      const isPayingMode = acc.payment_mode === "mollie" || acc.payment_mode === "offline";
      const isComped = isTrial || (!isPayingMode && hasPaidSticker);
      const isPaidAccount = !isComped && isPayingMode && tier !== "free";

      if (isTrial) trialAccounts += 1;
      if (isManaged) managedAccounts += 1;
      if (isComped) compedAccounts += 1;
      if (isPaidAccount) paidAccounts += 1;
      if (acc.at_or_near_cap) fallbackAtOrNearCapCount += 1;
      if (acc.forecast_overage_eur != null && !isComped) {
        fallbackOverageEur += acc.forecast_overage_eur;
      }

      const accountMrr =
        !isComped && tier !== "free" && tier !== "pilot"
          ? accountMonthlyForecast(
              tier,
              acc.billable_seats,
              acc.billing_period,
              acc.percent_discount,
            )
          : 0;
      mrrEur += accountMrr;

      const entry = tierStats.get(tier) ?? {
        accounts: 0,
        workspaces: 0,
        mrr_eur: 0,
        seats: 0,
      };
      entry.accounts += 1;
      entry.workspaces += acc.workspace_count;
      entry.mrr_eur += accountMrr;
      entry.seats += acc.billable_seats;
      tierStats.set(tier, entry);
    }

    let openInvoicesEur = 0;
    let overdueInvoicesEur = 0;
    let overdueInvoicesCount = 0;
    let paidLast30dEur = 0;
    const thirtyDaysAgoMs = now.getTime() - 30 * 86_400_000;

    const months = recentMonthsWindow(now, query.months);
    const monthlyTotals = new Map<string, { invoiced: number; collected: number }>(
      months.map((m) => [m, { invoiced: 0, collected: 0 }]),
    );

    for (const row of ledger) {
      if (row.status === "open") {
        openInvoicesEur += row.amount_eur;
      } else if (row.status === "overdue") {
        openInvoicesEur += row.amount_eur;
        overdueInvoicesEur += row.amount_eur;
        overdueInvoicesCount += 1;
      } else if (row.status === "paid") {
        const paidTimestamp = row.paid_at ?? row.issued_at;
        if (paidTimestamp) {
          const paidMs = Date.parse(paidTimestamp);
          if (!Number.isNaN(paidMs) && paidMs >= thirtyDaysAgoMs) {
            paidLast30dEur += row.amount_eur;
          }
        }
      }

      if (row.status !== "draft" && row.status !== "void" && row.issued_at) {
        const issuedMonth = row.issued_at.slice(0, 7);
        const bucket = monthlyTotals.get(issuedMonth);
        if (bucket) bucket.invoiced += row.amount_eur;
      }

      if (row.status === "paid") {
        const collectedMonth = (row.paid_at ?? row.issued_at)?.slice(0, 7);
        if (collectedMonth) {
          const bucket = monthlyTotals.get(collectedMonth);
          if (bucket) bucket.collected += row.amount_eur;
        }
      }
    }

    const roundedMrr = pyRound(mrrEur, 2);
    const roundedArr = pyRound(roundedMrr * 12, 2);
    const forecastOverageEur = pyRound(
      usageRollup ? usageRollup.forecast_overage_eur : fallbackOverageEur,
      2,
    );
    const atOrNearCapCount = usageRollup
      ? usageRollup.at_or_near_cap_count
      : fallbackAtOrNearCapCount;

    const summary: BillingMetricsSummary = {
      mrr_eur: roundedMrr,
      arr_eur: roundedArr,
      forecast_overage_eur: forecastOverageEur,
      at_or_near_cap_count: atOrNearCapCount,
      paid_accounts: paidAccounts,
      trial_accounts: trialAccounts,
      managed_accounts: managedAccounts,
      comped_accounts: compedAccounts,
      open_invoices_eur: pyRound(openInvoicesEur, 2),
      overdue_invoices_eur: pyRound(overdueInvoicesEur, 2),
      overdue_invoices_count: overdueInvoicesCount,
    };

    const sortedTierEntries = [...tierStats.entries()].sort((a, b) => {
      if (b[1].accounts !== a[1].accounts) return b[1].accounts - a[1].accounts;
      if (b[1].workspaces !== a[1].workspaces) return b[1].workspaces - a[1].workspaces;
      return a[0].localeCompare(b[0]);
    });

    const tier_mix: BillingTierMixRow[] = sortedTierEntries.map(([tier, s]) => ({
      tier,
      accounts: s.accounts,
      workspaces: s.workspaces,
    }));

    const by_tier = sortedTierEntries.map(([tier, s]) => ({
      tier,
      count: s.accounts,
      mrr_eur: pyRound(s.mrr_eur, 2),
      seats: s.seats,
    }));

    const monthly_revenue: BillingMonthlyRevenuePoint[] = months.map((month) => {
      const bucket = monthlyTotals.get(month) ?? { invoiced: 0, collected: 0 };
      return {
        month,
        invoiced_eur: pyRound(bucket.invoiced, 2),
        collected_eur: pyRound(bucket.collected, 2),
      };
    });

    return c.json({
      summary,
      tier_mix,
      monthly_revenue,
      mrr_eur: summary.mrr_eur,
      arr_eur: summary.arr_eur,
      forecast_overage_eur: summary.forecast_overage_eur,
      at_or_near_cap_count: summary.at_or_near_cap_count,
      paid_account_count: summary.paid_accounts,
      trial_account_count: summary.trial_accounts,
      managed_account_count: summary.managed_accounts,
      comped_account_count: summary.comped_accounts,
      open_invoices_eur: summary.open_invoices_eur,
      overdue_invoices_eur: summary.overdue_invoices_eur,
      overdue_invoice_count: summary.overdue_invoices_count,
      paid_last_30d_eur: pyRound(paidLast30dEur, 2),
      monthly_series: monthly_revenue,
      by_tier,
    });
  });

  // ── 2. GET /api/v2/admin/billing/invoices ─────────────────────────────
  app.get(`${B}/invoices`, async (c) => {
    const query = parse(
      InvoicesQuerySchema,
      {
        status: c.req.query("status"),
        channel: c.req.query("channel"),
        org_id: c.req.query("org_id"),
      },
      "query",
    );

    await staff(c, "admin.billing.invoices.list", undefined, {
      status: query.status,
      channel: query.channel,
      org_id: query.org_id ?? null,
    });

    const now = clock();
    const includeMollie = query.channel === "all" || query.channel === "mollie";
    const allRows = await collectUnifiedLedger(storage, mollie, now, {
      orgId: query.org_id,
      includeMollie,
    });

    const invoices = allRows.filter((row) => {
      if (query.status !== "all" && row.status !== query.status) return false;
      if (query.channel !== "all" && row.channel !== query.channel) return false;
      if (query.org_id && row.org_id !== query.org_id) return false;
      return true;
    });

    const thirtyDaysAgoMs = now.getTime() - 30 * 86_400_000;
    let openEur = 0;
    let overdueEur = 0;
    let overdueCount = 0;
    let paid30dEur = 0;
    for (const row of invoices) {
      if (row.status === "open") {
        openEur += row.amount_eur;
      } else if (row.status === "overdue") {
        openEur += row.amount_eur;
        overdueEur += row.amount_eur;
        overdueCount += 1;
      } else if (row.status === "paid") {
        const ts = row.paid_at ?? row.issued_at;
        if (ts) {
          const ms = Date.parse(ts);
          if (!Number.isNaN(ms) && ms >= thirtyDaysAgoMs) paid30dEur += row.amount_eur;
        }
      }
    }

    return c.json({
      invoices,
      total: invoices.length,
      summary: {
        open_eur: pyRound(openEur, 2),
        overdue_eur: pyRound(overdueEur, 2),
        overdue_count: overdueCount,
        paid_30d_eur: pyRound(paid30dEur, 2),
      },
    });
  });

  // ── 3. POST /api/v2/admin/billing/invoices/:invoice_id/remind ─────────
  app.post(`${B}/invoices/:invoice_id/remind`, async (c) => {
    const invoiceId = c.req.param("invoice_id").trim();
    if (!invoiceId) {
      throw new BadRequestError("request.invalid", { message: "invoice_id is required" });
    }

    let rawBody: unknown = {};
    const contentType = c.req.header("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const text = await c.req.text();
      if (text.trim().length > 0) {
        try {
          rawBody = JSON.parse(text);
        } catch {
          throw new BadRequestError("request.invalid_json");
        }
      }
    }
    const parsedBody = parse(RemindBodySchema, rawBody);

    const now = clock();
    const remindedAt = now.toISOString();

    const who = await staff(c, "admin.billing.invoice.remind", ["invoice", invoiceId], {
      reminded_at: remindedAt,
      ...(parsedBody.note ? { note: parsedBody.note } : {}),
    });

    let targetRow: BillingLedgerRow | null = null;
    if (isUuid(invoiceId)) {
      const doc = await storage.getInvoiceDocument(invoiceId);
      if (doc) {
        targetRow = normalizeInvoiceDocumentRow(doc, now);
      }
    }

    if (!targetRow && mollie?.enabled) {
      const ledger = await collectUnifiedLedger(storage, mollie, now, { includeMollie: true });
      targetRow = ledger.find((r) => r.id === invoiceId) ?? null;
    }

    if (!targetRow) {
      throw new NotFoundError("request.route_not_found", { message: "Invoice not found" });
    }

    if (
      targetRow.status === "paid" ||
      targetRow.status === "void" ||
      targetRow.status === "draft"
    ) {
      throw new ConflictError("request.invalid", {
        message: `Cannot send a reminder for a ${targetRow.status} invoice`,
      });
    }

    await storage.recordInvoiceReminder({
      invoiceId: targetRow.id,
      orgId: targetRow.org_id,
      source: targetRow.source,
      invoiceNumber: targetRow.invoice_number,
      note: parsedBody.note,
      staffUserId: who.directusUserId,
      now,
    });

    await deps.onInvoiceReminded?.({
      invoice_id: targetRow.id,
      source: targetRow.source,
      channel: targetRow.channel,
      org_id: targetRow.org_id,
      org_name: targetRow.org_name,
      invoice_number: targetRow.invoice_number,
      amount_eur: targetRow.amount_eur,
      currency: targetRow.currency,
      reminded_at: remindedAt,
      note: parsedBody.note,
      staff_user_id: who.directusUserId,
    });

    return c.json({
      ok: true,
      invoice_id: targetRow.id,
      reminded_at: remindedAt,
      reminder_count: targetRow.reminder_count + 1,
    });
  });

  return app;
}
