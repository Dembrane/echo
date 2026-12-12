import { describe, expect, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { FakeMollie, type Mollie, MollieError, type MollieObject } from "@dembrane/billing";
import { PlatformError } from "@dembrane/core";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import {
  type BillingLedgerRow,
  type BillingMetricsSummary,
  type BillingMonthlyRevenuePoint,
  type BillingTierMixRow,
  computeOverdueDays,
  createStaffBillingLedgerRoutes,
  type InvoiceReminderEvent,
  normalizeIsoDate,
  recentMonthsWindow,
} from "../src/billing-ledger-routes";
import type {
  BillingAccountSnapshot,
  BillingUsageRollupSnapshot,
  InvoiceDocumentSnapshot,
  RecordInvoiceReminderInput,
  StaffBillingLedgerStorage,
} from "../src/billing-ledger-storage";

const STAFF_USER: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000010",
  directusUserId: "d0000000-0000-4000-8000-000000000010",
  isStaff: true,
  staffConfirmed: true,
  staffPolicies: STAFF_POLICIES,
};

const CUSTOMER_USER: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000020",
  directusUserId: "d0000000-0000-4000-8000-000000000020",
  isStaff: false,
};

const ORG_MUNICIPALITY = "11111111-1111-4111-8111-111111111111";
const ORG_SAAS = "22222222-2222-4222-8222-222222222222";
const ORG_ENTERPRISE = "33333333-3333-4333-8333-333333333333";
const ORG_TRIAL = "44444444-4444-4444-8444-444444444444";

const DOC_PEPPOL_OVERDUE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const DOC_MANUAL_PAID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const DOC_MANUAL_OPEN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const DOC_DRAFT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4";
const DOC_VOID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5";
const DOC_LINKED_MOLLIE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6";

function makeAccount(
  partial: Partial<BillingAccountSnapshot> & Pick<BillingAccountSnapshot, "id">,
): BillingAccountSnapshot {
  return {
    label: null,
    org_id: null,
    org_name: null,
    workspace_id: null,
    tier: "free",
    status: "active",
    payment_mode: "none",
    billing_period: "annual",
    percent_discount: null,
    type_discount: null,
    tier_expires_at: null,
    provisioned_seats: null,
    mollie_customer_id: null,
    mollie_subscription_id: null,
    peppol_id: null,
    invoice_delivery: null,
    workspace_count: 1,
    billable_seats: 1,
    ...partial,
  };
}

function makeDoc(
  partial: Partial<InvoiceDocumentSnapshot> & Pick<InvoiceDocumentSnapshot, "id" | "org_id">,
): InvoiceDocumentSnapshot {
  return {
    org_name: "Org",
    deal_id: null,
    reference: "INV-2026-001",
    status: "sent",
    invoice_status: "open",
    subtotal_cents: 100_000,
    total_cents: 121_000,
    currency: "EUR",
    issued_on: "2026-11-01",
    due_on: "2026-12-01",
    paid_at: null,
    sent_at: "2026-11-01T09:00:00.000Z",
    voided_at: null,
    created_at: "2026-11-01T09:00:00.000Z",
    payment_url: null,
    payment_reference: null,
    peppol_id: null,
    invoice_delivery: null,
    reminded_at: null,
    ...partial,
  };
}

function createMemoryBillingLedgerStorage(seed?: {
  accounts?: BillingAccountSnapshot[];
  documents?: InvoiceDocumentSnapshot[];
}): StaffBillingLedgerStorage & {
  accounts: BillingAccountSnapshot[];
  documents: Map<string, InvoiceDocumentSnapshot>;
  paymentReminders: Map<string, string>;
  reminderCalls: RecordInvoiceReminderInput[];
} {
  const accounts = [...(seed?.accounts ?? [])];
  const documents = new Map<string, InvoiceDocumentSnapshot>(
    (seed?.documents ?? []).map((d) => [d.id, d]),
  );
  const paymentReminders = new Map<string, string>();
  const paymentReminderCounts = new Map<string, number>();
  const reminderCalls: RecordInvoiceReminderInput[] = [];

  return {
    accounts,
    documents,
    paymentReminders,
    reminderCalls,

    async listBillingAccounts() {
      return [...accounts];
    },

    async listInvoiceDocuments(opts) {
      const list = [...documents.values()];
      if (opts?.orgId) {
        return list.filter((d) => d.org_id === opts.orgId);
      }
      return list;
    },

    async getInvoiceDocument(invoiceId) {
      return documents.get(invoiceId) ?? null;
    },

    async listPaymentReminders(paymentIds) {
      const out = new Map<string, string>();
      for (const id of paymentIds) {
        const ts = paymentReminders.get(id);
        if (ts) out.set(id, ts);
      }
      return out;
    },

    async listPaymentReminderCounts(paymentIds) {
      const out = new Map<string, number>();
      for (const id of paymentIds) {
        const count = paymentReminderCounts.get(id);
        if (count) out.set(id, count);
      }
      return out;
    },

    async recordInvoiceReminder(input) {
      reminderCalls.push(input);
      const iso = input.now.toISOString();
      if (input.source === "invoice_document") {
        const existing = documents.get(input.invoiceId);
        if (existing) {
          documents.set(input.invoiceId, {
            ...existing,
            reminded_at: iso,
            reminder_count: (existing.reminder_count ?? (existing.reminded_at ? 1 : 0)) + 1,
          });
        }
      } else {
        paymentReminders.set(input.invoiceId, iso);
        paymentReminderCounts.set(
          input.invoiceId,
          (paymentReminderCounts.get(input.invoiceId) ?? 0) + 1,
        );
      }
    },
  };
}

function makeHarness(opts?: {
  accounts?: BillingAccountSnapshot[];
  documents?: InvoiceDocumentSnapshot[];
  mollie?: Mollie;
  now?: Date;
  rollup?: (now: Date) => Promise<BillingUsageRollupSnapshot> | BillingUsageRollupSnapshot;
}) {
  const storage = createMemoryBillingLedgerStorage({
    accounts: opts?.accounts ?? [],
    documents: opts?.documents ?? [],
  });
  const staffAudit = new MemoryStaffAudit();
  const mollie = opts?.mollie ?? new FakeMollie();
  const currentNow = opts?.now ?? new Date("2026-12-08T12:00:00.000Z");
  const clock = () => currentNow;
  const remindedEvents: InvoiceReminderEvent[] = [];

  const app = new Hono<Env>();
  app.use(async (c, next) => {
    const asWho = c.req.header("x-as");
    c.set("requestId", "req-billing-ledger-1");
    c.set(
      "principal",
      asWho === "staff" ? STAFF_USER : asWho === "customer" ? CUSTOMER_USER : null,
    );
    await next();
  });
  app.route(
    "/",
    createStaffBillingLedgerRoutes({
      staffAudit,
      storage,
      mollie,
      clock,
      rollup: opts?.rollup,
      onInvoiceReminded: (ev) => {
        remindedEvents.push(ev);
      },
    }),
  );
  app.onError((err, c) =>
    err instanceof PlatformError
      ? c.json({ code: err.code, detail: err.details ?? err.message }, err.status as 400)
      : c.json({ detail: String(err) }, 500),
  );

  const call = (asWho: string, method: string, path: string, payload?: unknown) =>
    app.request(path, {
      method,
      headers: {
        ...(asWho && { "x-as": asWho }),
        ...(payload !== undefined && { "content-type": "application/json" }),
      },
      ...(payload !== undefined && { body: JSON.stringify(payload) }),
    });

  return { app, storage, staffAudit, mollie, remindedEvents, call };
}

describe("date and window helpers", () => {
  test("recentMonthsWindow walks cleanly across year boundaries", () => {
    expect(recentMonthsWindow(new Date("2026-03-15T10:00:00Z"), 6)).toEqual([
      "2025-10",
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
      "2026-03",
    ]);
  });

  test("normalizeIsoDate and computeOverdueDays handle YYYY-MM-DD and ISO strings", () => {
    expect(normalizeIsoDate("2026-11-15")).toBe("2026-11-15T00:00:00.000Z");
    expect(normalizeIsoDate(null)).toBeNull();
    const now = new Date("2026-12-08T15:30:00.000Z");
    expect(computeOverdueDays("2026-12-01T00:00:00.000Z", now)).toBe(7);
    expect(computeOverdueDays("2026-12-08T00:00:00.000Z", now)).toBe(0);
    expect(computeOverdueDays("2026-12-20T00:00:00.000Z", now)).toBe(0);
  });
});

describe("staff:billing auth and auditing", () => {
  test("rejects unauthenticated (401) and non-staff (403) callers across all billing routes", async () => {
    const { call, staffAudit } = makeHarness();

    expect((await call("", "GET", "/api/v2/admin/billing/metrics")).status).toBe(401);
    expect((await call("customer", "GET", "/api/v2/admin/billing/metrics")).status).toBe(403);

    expect((await call("", "GET", "/api/v2/admin/billing/invoices")).status).toBe(401);
    expect((await call("customer", "GET", "/api/v2/admin/billing/invoices")).status).toBe(403);

    expect(
      (await call("", "POST", `/api/v2/admin/billing/invoices/${DOC_PEPPOL_OVERDUE}/remind`))
        .status,
    ).toBe(401);
    expect(
      (
        await call(
          "customer",
          "POST",
          `/api/v2/admin/billing/invoices/${DOC_PEPPOL_OVERDUE}/remind`,
        )
      ).status,
    ).toBe(403);

    expect(staffAudit.entries).toHaveLength(0);

    const ok = await call("staff", "GET", "/api/v2/admin/billing/metrics");
    expect(ok.status).toBe(200);
    expect(staffAudit.entries).toHaveLength(1);
    expect(staffAudit.entries[0]).toMatchObject({
      staffUserId: STAFF_USER.directusUserId,
      permission: "staff:billing",
      action: "admin.billing.metrics.read",
    });
  });
});

describe("GET /api/v2/admin/billing/metrics", () => {
  test("computes commercial summary, tier_mix, and 6-month revenue series across channels", async () => {
    const mollie = new FakeMollie();
    const cust = await mollie.createCustomer({ name: "SaaS Co", email: "billing@saas.example" });
    const custId = String(cust.id);

    // Paid recurring payment in Nov 2026 (€300.00) and failed charge in Dec 2026 (€300.00)
    mollie.payments.set("tr_nov_paid", {
      id: "tr_nov_paid",
      customerId: custId,
      status: "paid",
      amount: { value: "300.00", currency: "EUR" },
      createdAt: "2026-11-15T10:00:00.000Z",
      paidAt: "2026-11-15T10:01:00.000Z",
    });
    mollie.payments.set("tr_dec_failed", {
      id: "tr_dec_failed",
      customerId: custId,
      status: "failed",
      amount: { value: "300.00", currency: "EUR" },
      createdAt: "2026-12-03T10:00:00.000Z",
    });

    const accounts: BillingAccountSnapshot[] = [
      // 1. Managed municipality on guardian (2 seats, annual, 0% discount -> €200 * 2 = €400 MRR)
      makeAccount({
        id: "b001",
        org_id: ORG_MUNICIPALITY,
        org_name: "Gemeente Utrecht",
        tier: "guardian",
        payment_mode: "offline",
        billing_period: "annual",
        peppol_id: "0106:12345678",
        invoice_delivery: "peppol",
        workspace_count: 3,
        billable_seats: 2,
      }),
      // 2. Online SaaS customer on changemaker (4 seats, annual -> €75 * 4 = €300 MRR)
      makeAccount({
        id: "b002",
        org_id: ORG_SAAS,
        org_name: "SaaS Co",
        tier: "changemaker",
        payment_mode: "mollie",
        billing_period: "annual",
        mollie_customer_id: custId,
        workspace_count: 2,
        billable_seats: 4,
      }),
      // 3. Managed enterprise pilot (paid account, but one-off pilot does not add to MRR)
      makeAccount({
        id: "b003",
        org_id: ORG_ENTERPRISE,
        org_name: "Enterprise Pilot",
        tier: "pilot",
        payment_mode: "offline",
        workspace_count: 1,
        billable_seats: 5,
      }),
      // 4. Trial account on changemaker (comped + trial -> €0 MRR)
      makeAccount({
        id: "b004",
        org_id: ORG_TRIAL,
        org_name: "Trial Org",
        tier: "changemaker",
        payment_mode: "none",
        type_discount: "trial",
        tier_expires_at: "2026-12-31T00:00:00Z",
        workspace_count: 1,
        billable_seats: 3,
      }),
      // 5. Free account
      makeAccount({
        id: "b005",
        tier: "free",
        payment_mode: "none",
        workspace_count: 1,
        billable_seats: 1,
      }),
    ];

    const documents: InvoiceDocumentSnapshot[] = [
      // Overdue Peppol invoice issued Oct 2026 (€2,420.00, due Nov 15 -> 23 days overdue on Dec 8)
      makeDoc({
        id: DOC_PEPPOL_OVERDUE,
        org_id: ORG_MUNICIPALITY,
        org_name: "Gemeente Utrecht",
        reference: "INV-2026-101",
        status: "sent",
        invoice_status: "open",
        total_cents: 242_000,
        issued_on: "2026-10-15",
        due_on: "2026-11-15",
        peppol_id: "0106:12345678",
        invoice_delivery: "peppol",
      }),
      // Paid manual invoice issued Sep 2026, paid Oct 2026 (€1,500.00)
      makeDoc({
        id: DOC_MANUAL_PAID,
        org_id: ORG_ENTERPRISE,
        org_name: "Enterprise Pilot",
        reference: "INV-2026-090",
        status: "sent",
        invoice_status: "paid",
        total_cents: 150_000,
        issued_on: "2026-09-20",
        due_on: "2026-10-20",
        paid_at: "2026-10-05T14:00:00.000Z",
      }),
      // Open (not yet due) invoice issued Dec 2026 (€605.00, due Dec 28)
      makeDoc({
        id: DOC_MANUAL_OPEN,
        org_id: ORG_ENTERPRISE,
        org_name: "Enterprise Pilot",
        reference: "INV-2026-120",
        status: "sent",
        invoice_status: "open",
        total_cents: 60_500,
        issued_on: "2026-12-01",
        due_on: "2026-12-28",
      }),
      // Draft & void invoices must NOT inflate open/overdue or monthly revenue
      makeDoc({
        id: DOC_DRAFT,
        org_id: ORG_ENTERPRISE,
        reference: null,
        status: "draft",
        invoice_status: null,
        total_cents: 999_900,
        issued_on: "2026-12-02",
        due_on: "2026-12-30",
      }),
      makeDoc({
        id: DOC_VOID,
        org_id: ORG_ENTERPRISE,
        reference: "INV-2026-VOID",
        status: "void",
        invoice_status: "void",
        total_cents: 888_800,
        issued_on: "2026-11-10",
        due_on: "2026-11-25",
        voided_at: "2026-11-12T00:00:00.000Z",
      }),
    ];

    const { call } = makeHarness({
      accounts,
      documents,
      mollie,
      now: new Date("2026-12-08T12:00:00.000Z"),
    });

    const res = await call("staff", "GET", "/api/v2/admin/billing/metrics");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      summary: BillingMetricsSummary;
      tier_mix: BillingTierMixRow[];
      monthly_revenue: BillingMonthlyRevenuePoint[];
    };

    // MRR: €300 (guardian 2 seats @ €150) + €300 (changemaker 4 seats @ €75) = €600; ARR = €7,200
    // Open balance = €605 (open) + €2,420 (overdue doc) + €300 (failed Mollie) = €3,325
    // Overdue = €2,420 + €300 = €2,720 across 2 overdue items
    expect(body.summary).toEqual({
      mrr_eur: 600,
      arr_eur: 7200,
      forecast_overage_eur: 0,
      at_or_near_cap_count: 0,
      paid_accounts: 3,
      trial_accounts: 1,
      managed_accounts: 2,
      comped_accounts: 1,
      open_invoices_eur: 3325,
      overdue_invoices_eur: 2720,
      overdue_invoices_count: 2,
    });

    expect(body.tier_mix).toEqual([
      { tier: "changemaker", accounts: 2, workspaces: 3 },
      { tier: "guardian", accounts: 1, workspaces: 3 },
      { tier: "free", accounts: 1, workspaces: 1 },
      { tier: "pilot", accounts: 1, workspaces: 1 },
    ]);

    expect(body.monthly_revenue).toEqual([
      { month: "2026-07", invoiced_eur: 0, collected_eur: 0 },
      { month: "2026-08", invoiced_eur: 0, collected_eur: 0 },
      { month: "2026-09", invoiced_eur: 1500, collected_eur: 0 },
      { month: "2026-10", invoiced_eur: 2420, collected_eur: 1500 },
      { month: "2026-11", invoiced_eur: 300, collected_eur: 300 },
      { month: "2026-12", invoiced_eur: 905, collected_eur: 0 },
    ]);
  });

  test("includes forecast_overage_eur and at_or_near_cap_count from rollup helper or account snapshots", async () => {
    const accounts: BillingAccountSnapshot[] = [
      makeAccount({
        id: "b-cap-1",
        org_id: ORG_MUNICIPALITY,
        tier: "guardian",
        payment_mode: "offline",
        billable_seats: 2,
        at_or_near_cap: true,
        forecast_overage_eur: 185.5,
      }),
      makeAccount({
        id: "b-cap-2",
        org_id: ORG_SAAS,
        tier: "changemaker",
        payment_mode: "mollie",
        billable_seats: 3,
        at_or_near_cap: true,
        forecast_overage_eur: 42.25,
      }),
    ];

    const fallbackHarness = makeHarness({ accounts });
    const fallbackRes = await fallbackHarness.call("staff", "GET", "/api/v2/admin/billing/metrics");
    expect(fallbackRes.status).toBe(200);
    const fallbackBody = (await fallbackRes.json()) as {
      summary: BillingMetricsSummary;
      forecast_overage_eur: number;
      at_or_near_cap_count: number;
    };
    expect(fallbackBody.summary.forecast_overage_eur).toBe(227.75);
    expect(fallbackBody.summary.at_or_near_cap_count).toBe(2);
    expect(fallbackBody.forecast_overage_eur).toBe(227.75);
    expect(fallbackBody.at_or_near_cap_count).toBe(2);

    const rollupHarness = makeHarness({
      accounts,
      rollup: () => ({ forecast_overage_eur: 310.4, at_or_near_cap_count: 3 }),
    });
    const rollupRes = await rollupHarness.call("staff", "GET", "/api/v2/admin/billing/metrics");
    expect(rollupRes.status).toBe(200);
    const rollupBody = (await rollupRes.json()) as {
      summary: BillingMetricsSummary;
      forecast_overage_eur: number;
      at_or_near_cap_count: number;
    };
    expect(rollupBody.summary.forecast_overage_eur).toBe(310.4);
    expect(rollupBody.summary.at_or_near_cap_count).toBe(3);
    expect(rollupBody.forecast_overage_eur).toBe(310.4);
    expect(rollupBody.at_or_near_cap_count).toBe(3);
  });
});

describe("GET /api/v2/admin/billing/invoices", () => {
  test("unifies invoice documents and Mollie payments, deduplicates linked refs, and filters by status/channel/org_id", async () => {
    const mollie = new FakeMollie();
    const custGood = await mollie.createCustomer({ name: "SaaS Co", email: "a@saas.example" });
    const custBad = await mollie.createCustomer({ name: "Broken", email: "b@broken.example" });
    const custGoodId = String(custGood.id);
    const custBadId = String(custBad.id);

    class StubCustomerPaymentsMollie extends FakeMollie {
      override async listCustomerPayments(customerId: string): Promise<MollieObject[]> {
        if (customerId === custBadId) {
          throw new MollieError("Upstream customer gone", 404);
        }
        return [
          {
            id: "tr_sub_paid",
            customerId,
            status: "paid",
            amount: { value: "90.00", currency: "EUR" },
            createdAt: "2026-12-05T08:00:00.000Z",
            paidAt: "2026-12-05T08:00:05.000Z",
          },
          {
            id: "tr_already_on_doc",
            customerId,
            status: "open",
            amount: { value: "500.00", currency: "EUR" },
            createdAt: "2026-12-04T08:00:00.000Z",
          },
          {
            id: "tr_sub_canceled",
            customerId,
            status: "canceled",
            amount: { value: "90.00", currency: "EUR" },
            createdAt: "2026-11-20T08:00:00.000Z",
          },
        ];
      }
    }
    const customMollie = new StubCustomerPaymentsMollie();

    const accounts: BillingAccountSnapshot[] = [
      makeAccount({
        id: "acc-peppol",
        org_id: ORG_MUNICIPALITY,
        org_name: "Gemeente Utrecht",
        tier: "guardian",
        payment_mode: "offline",
        peppol_id: "0106:12345678",
        invoice_delivery: "peppol",
      }),
      makeAccount({
        id: "acc-saas",
        org_id: ORG_SAAS,
        org_name: "SaaS Co",
        tier: "pioneer",
        payment_mode: "mollie",
        mollie_customer_id: custGoodId,
      }),
      makeAccount({
        id: "acc-broken",
        org_id: ORG_TRIAL,
        org_name: "Broken Mollie Org",
        tier: "pioneer",
        payment_mode: "mollie",
        mollie_customer_id: custBadId,
      }),
    ];

    const documents: InvoiceDocumentSnapshot[] = [
      makeDoc({
        id: DOC_PEPPOL_OVERDUE,
        org_id: ORG_MUNICIPALITY,
        org_name: "Gemeente Utrecht",
        deal_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        reference: "INV-2026-201",
        status: "sent",
        invoice_status: "open",
        total_cents: 363_000,
        issued_on: "2026-11-01",
        due_on: "2026-11-28",
        peppol_id: "0106:12345678",
        invoice_delivery: "peppol",
      }),
      makeDoc({
        id: DOC_MANUAL_OPEN,
        org_id: ORG_ENTERPRISE,
        org_name: "Enterprise Pilot",
        reference: "INV-2026-202",
        status: "sent",
        invoice_status: "open",
        total_cents: 120_000,
        issued_on: "2026-12-06",
        due_on: "2026-12-25",
      }),
      makeDoc({
        id: DOC_LINKED_MOLLIE,
        org_id: ORG_SAAS,
        org_name: "SaaS Co",
        reference: "INV-2026-203",
        status: "sent",
        invoice_status: "open",
        total_cents: 50_000,
        issued_on: "2026-12-04",
        due_on: "2026-12-20",
        payment_url: "https://www.mollie.com/payscreen/select-method/abc",
        payment_reference: "tr_already_on_doc",
      }),
    ];

    const { call } = makeHarness({
      accounts,
      documents,
      mollie: customMollie,
      now: new Date("2026-12-08T12:00:00.000Z"),
    });

    // Full unified ledger: 3 docs + 2 unreferenced Mollie payments (`tr_already_on_doc` deduplicated)
    const allRes = await call("staff", "GET", "/api/v2/admin/billing/invoices");
    expect(allRes.status).toBe(200);
    const allJson = (await allRes.json()) as { invoices: BillingLedgerRow[]; total: number };
    expect(allJson.total).toBe(5);
    expect(allJson.invoices.map((r) => r.id)).toEqual([
      DOC_MANUAL_OPEN,
      "tr_sub_paid",
      DOC_LINKED_MOLLIE,
      "tr_sub_canceled",
      DOC_PEPPOL_OVERDUE,
    ]);

    // Verify exact normalized fields on Peppol overdue row & Mollie subscription payment row
    const peppolRow = allJson.invoices.find((r) => r.id === DOC_PEPPOL_OVERDUE)!;
    expect(peppolRow).toMatchObject({
      id: DOC_PEPPOL_OVERDUE,
      source: "invoice_document",
      document_id: DOC_PEPPOL_OVERDUE,
      invoice_number: "INV-2026-201",
      org_id: ORG_MUNICIPALITY,
      org_name: "Gemeente Utrecht",
      deal_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      channel: "peppol",
      status: "overdue",
      amount_eur: 3630,
      currency: "EUR",
      issued_at: "2026-11-01T00:00:00.000Z",
      due_at: "2026-11-28T00:00:00.000Z",
      paid_at: null,
      days_overdue: 10,
      payment_url: null,
      reminder_count: 0,
    });

    const linkedMollieRow = allJson.invoices.find((r) => r.id === DOC_LINKED_MOLLIE)!;
    expect(linkedMollieRow).toMatchObject({
      id: DOC_LINKED_MOLLIE,
      document_id: DOC_LINKED_MOLLIE,
      payment_url: "https://www.mollie.com/payscreen/select-method/abc",
      reminder_count: 0,
    });

    const subPaidRow = allJson.invoices.find((r) => r.id === "tr_sub_paid")!;
    expect(subPaidRow).toMatchObject({
      id: "tr_sub_paid",
      source: "subscription_payment",
      document_id: null,
      invoice_number: null,
      org_id: ORG_SAAS,
      org_name: "SaaS Co",
      deal_id: null,
      channel: "mollie",
      status: "paid",
      amount_eur: 90,
      currency: "EUR",
      issued_at: "2026-12-05T08:00:00.000Z",
      due_at: null,
      paid_at: "2026-12-05T08:00:05.000Z",
      days_overdue: 0,
      payment_url: null,
      reminder_count: 0,
    });

    // Filter by status=overdue
    const overdueJson = (await (
      await call("staff", "GET", "/api/v2/admin/billing/invoices?status=overdue")
    ).json()) as { invoices: BillingLedgerRow[] };
    expect(overdueJson.invoices.map((r) => r.id)).toEqual([DOC_PEPPOL_OVERDUE]);

    // Filter by channel=managed (maps cleanly to manual)
    const managedJson = (await (
      await call("staff", "GET", "/api/v2/admin/billing/invoices?channel=managed")
    ).json()) as { invoices: BillingLedgerRow[] };
    expect(managedJson.invoices.map((r) => r.id)).toEqual([DOC_MANUAL_OPEN]);

    // Filter by channel=mollie & org_id
    const mollieOrgJson = (await (
      await call("staff", "GET", `/api/v2/admin/billing/invoices?channel=mollie&org_id=${ORG_SAAS}`)
    ).json()) as { invoices: BillingLedgerRow[] };
    expect(mollieOrgJson.invoices.map((r) => r.id)).toEqual([
      "tr_sub_paid",
      DOC_LINKED_MOLLIE,
      "tr_sub_canceled",
    ]);

    // Invalid filter values return 422 ValidationError
    expect(
      (await call("staff", "GET", "/api/v2/admin/billing/invoices?org_id=not-a-uuid")).status,
    ).toBe(422);
    expect((await call("staff", "GET", "/api/v2/admin/billing/invoices?status=bogus")).status).toBe(
      422,
    );
    expect(
      (await call("staff", "GET", "/api/v2/admin/billing/invoices?channel=bogus")).status,
    ).toBe(422);
  });
});

describe("POST /api/v2/admin/billing/invoices/:invoice_id/remind", () => {
  test("records audit entry, updates reminder timestamp, emits hook, and guards non-remindable states", async () => {
    const mollie = new FakeMollie();
    const cust = await mollie.createCustomer({ name: "SaaS Co", email: "billing@saas.example" });
    const custId = String(cust.id);
    mollie.payments.set("tr_failed_1", {
      id: "tr_failed_1",
      customerId: custId,
      status: "failed",
      amount: { value: "180.00", currency: "EUR" },
      createdAt: "2026-12-01T10:00:00.000Z",
    });

    const { call, storage, staffAudit, remindedEvents } = makeHarness({
      accounts: [
        makeAccount({
          id: "acc-saas",
          org_id: ORG_SAAS,
          org_name: "SaaS Co",
          tier: "changemaker",
          payment_mode: "mollie",
          mollie_customer_id: custId,
        }),
      ],
      documents: [
        makeDoc({
          id: DOC_PEPPOL_OVERDUE,
          org_id: ORG_MUNICIPALITY,
          org_name: "Gemeente Utrecht",
          reference: "INV-2026-301",
          status: "sent",
          invoice_status: "overdue",
          total_cents: 242_000,
          due_on: "2026-11-20",
          peppol_id: "0106:12345678",
          invoice_delivery: "peppol",
        }),
        makeDoc({
          id: DOC_MANUAL_PAID,
          org_id: ORG_ENTERPRISE,
          org_name: "Enterprise Pilot",
          reference: "INV-2026-302",
          status: "sent",
          invoice_status: "paid",
          paid_at: "2026-12-01T00:00:00.000Z",
        }),
        makeDoc({
          id: DOC_DRAFT,
          org_id: ORG_ENTERPRISE,
          status: "draft",
          invoice_status: null,
        }),
      ],
      mollie,
      now: new Date("2026-12-08T14:30:00.000Z"),
    });

    // 1. Remind overdue invoice document (with note)
    const r1 = await call(
      "staff",
      "POST",
      `/api/v2/admin/billing/invoices/${DOC_PEPPOL_OVERDUE}/remind`,
      { note: "Friendly follow-up sent to finance AP" },
    );
    expect(r1.status).toBe(200);
    expect(await r1.json()).toEqual({
      ok: true,
      invoice_id: DOC_PEPPOL_OVERDUE,
      reminded_at: "2026-12-08T14:30:00.000Z",
      reminder_count: 1,
    });

    expect(storage.reminderCalls).toHaveLength(1);
    expect(storage.reminderCalls[0]).toMatchObject({
      invoiceId: DOC_PEPPOL_OVERDUE,
      orgId: ORG_MUNICIPALITY,
      source: "invoice_document",
      invoiceNumber: "INV-2026-301",
      note: "Friendly follow-up sent to finance AP",
      staffUserId: STAFF_USER.directusUserId,
    });
    expect(remindedEvents).toHaveLength(1);
    expect(remindedEvents[0]).toMatchObject({
      invoice_id: DOC_PEPPOL_OVERDUE,
      channel: "peppol",
      amount_eur: 2420,
      reminded_at: "2026-12-08T14:30:00.000Z",
    });
    expect(staffAudit.entries.at(-1)).toMatchObject({
      permission: "staff:billing",
      action: "admin.billing.invoice.remind",
      targetType: "invoice",
      targetId: DOC_PEPPOL_OVERDUE,
    });

    // 2. Remind failed Mollie subscription payment (with empty body)
    const r2 = await call("staff", "POST", "/api/v2/admin/billing/invoices/tr_failed_1/remind");
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual({
      ok: true,
      invoice_id: "tr_failed_1",
      reminded_at: "2026-12-08T14:30:00.000Z",
      reminder_count: 1,
    });
    expect(storage.reminderCalls).toHaveLength(2);

    // 2b. Second reminder on overdue invoice document increments reminder_count to 2
    const r1Repeat = await call(
      "staff",
      "POST",
      `/api/v2/admin/billing/invoices/${DOC_PEPPOL_OVERDUE}/remind`,
    );
    expect(r1Repeat.status).toBe(200);
    expect(await r1Repeat.json()).toEqual({
      ok: true,
      invoice_id: DOC_PEPPOL_OVERDUE,
      reminded_at: "2026-12-08T14:30:00.000Z",
      reminder_count: 2,
    });

    // 3. Subsequent GET /invoices surfaces updated reminded_at timestamps and reminder_count
    const listJson = (await (
      await call("staff", "GET", "/api/v2/admin/billing/invoices?status=overdue")
    ).json()) as { invoices: BillingLedgerRow[] };
    expect(listJson.invoices.every((r) => r.reminded_at === "2026-12-08T14:30:00.000Z")).toBe(true);
    expect(listJson.invoices.find((r) => r.id === DOC_PEPPOL_OVERDUE)?.reminder_count).toBe(2);
    expect(listJson.invoices.find((r) => r.id === "tr_failed_1")?.reminder_count).toBe(1);

    // 4. Paid & draft invoices return 409 Conflict; unknown ID returns 404
    expect(
      (await call("staff", "POST", `/api/v2/admin/billing/invoices/${DOC_MANUAL_PAID}/remind`))
        .status,
    ).toBe(409);
    expect(
      (await call("staff", "POST", `/api/v2/admin/billing/invoices/${DOC_DRAFT}/remind`)).status,
    ).toBe(409);
    expect(
      (
        await call(
          "staff",
          "POST",
          "/api/v2/admin/billing/invoices/99999999-9999-4999-8999-999999999999/remind",
        )
      ).status,
    ).toBe(404);
  });
});
