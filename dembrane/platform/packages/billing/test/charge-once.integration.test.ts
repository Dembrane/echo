import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { connect, createDb, migrate } from "@dembrane/db";
import { MemoryMailer } from "@dembrane/mail";
import { createBilling, FakeMollie, HttpMollie, type Mollie } from "../src";
import { logger } from "./helpers";

// Seat reconcile and the other charges against Postgres. Needs a scratch Postgres
// (TEST_DATABASE_ADMIN_URL).
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `billing_charges_${process.pid}`;

type Recurring = Parameters<Mollie["createRecurringPayment"]>[0];

/** Lets a test stop a charge at Mollie, or lose its answer after Mollie has made it. */
class ScriptedMollie extends FakeMollie {
  readonly reached = Promise.withResolvers<void>();
  readonly release = Promise.withResolvers<void>();
  pauseFirst = false;
  loseAnswer = false;
  override async createRecurringPayment(p: Recurring) {
    if (this.pauseFirst) {
      this.pauseFirst = false;
      this.reached.resolve();
      await this.release.promise;
    }
    const made = await super.createRecurringPayment(p);
    if (this.loseAnswer) {
      this.loseAnswer = false;
      throw new Error("connection reset");
    }
    return made;
  }
}

run("seat charges", () => {
  setDefaultTimeout(60_000);
  let url: string;

  const dropDb = async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    return a;
  };

  beforeAll(async () => {
    const a = await dropDb();
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
  });

  afterAll(async () => {
    await (await dropDb()).end();
  });

  /** An active subscription paid for two seats, with four people in its workspace. */
  async function grown(poolMax = 2, mollie = new ScriptedMollie()) {
    const handle = createDb({ url, poolMax });
    const billing = createBilling({
      db: handle.db,
      mollie,
      mailer: new MemoryMailer(),
      logger,
      billingConfig: {
        webhookUrl: "https://api.test/api/v2/billing/mollie/webhook",
        forceReconcileFailure: false,
        dashboardUrl: "https://dash.test/",
      },
    });
    const org = randomUUID();
    const acc = randomUUID();
    const ws = randomUUID();
    const customer = `cst_${acc}`;
    const sql = handle.client;
    await sql`insert into org (id, name) values (${org}, 'Acme')`;
    const sub = await mollie.createSubscription({
      idempotencyKey: randomUUID(),
      customerId: customer,
      amountEur: 1,
      interval: "12 months",
      description: "Changemaker",
      startDate: new Date(Date.now() + 100 * 86_400_000).toISOString().slice(0, 10),
    });
    await sql`insert into billing_account
      (id, org_id, tier, status, payment_mode, billing_period, mollie_customer_id,
       mollie_subscription_id, provisioned_seats)
      values (${acc}, ${org}, 'changemaker', 'active', 'mollie', 'annual', ${customer},
       ${String(sub.id)}, 2)`;
    await sql`insert into workspace (id, name, org_id, billing_account_id)
      values (${ws}, 'Main', ${org}, ${acc})`;
    for (let i = 0; i < 4; i++) {
      const user = randomUUID();
      await sql`insert into app_user (id, directus_user_id, email, display_name)
        values (${user}, ${randomUUID()}, ${`p${i}-${user}@acme.test`}, 'P')`;
      await sql`insert into workspace_membership (id, workspace_id, user_id, role)
        values (${randomUUID()}, ${ws}, ${user}, 'member')`;
    }
    mollie.addMandate(customer);
    const account = async () => {
      const row = await billing.store.account(acc);
      if (!row) throw new Error("account gone");
      return row;
    };
    const charges = () => [...mollie.payments.values()].filter((p) => p.customerId === customer);
    return { handle, billing, mollie, acc, customer, account, charges };
  }

  test("two reconciles at once charge the added seats once", async () => {
    const w = await grown();
    const other = connect(url, { max: 1, onnotice: () => {} });
    try {
      w.mollie.pauseFirst = true;
      const first = w.billing.service.reconcileAccountSeats(w.acc);
      await w.mollie.reached.promise;
      await w.billing.service.reconcileAccountSeats(w.acc);
      // The account row is not locked while Mollie is being called.
      await other.begin(async (tx) => {
        await tx`set local lock_timeout = '1s'`;
        await tx`update billing_account set label = 'edited' where id = ${w.acc}`;
      });
      w.mollie.release.resolve();
      await first;
      expect(w.mollie.callsOf("createRecurringPayment")).toHaveLength(1);
      expect(w.charges()).toHaveLength(1);
      expect((await w.account()).provisioned_seats).toBe(4);
    } finally {
      w.mollie.release.resolve();
      await other.end();
      await w.handle.close();
    }
  });

  test("a reconcile works on a single connection", async () => {
    const w = await grown(1);
    try {
      await w.billing.service.reconcileAccountSeats(w.acc);
      expect((await w.account()).provisioned_seats).toBe(4);
    } finally {
      await w.handle.close();
    }
  });

  test("a charge whose answer was lost is recorded, not made again", async () => {
    const w = await grown();
    try {
      w.mollie.loseAnswer = true;
      await expect(w.billing.service.reconcileAccountSeats(w.acc)).rejects.toThrow(
        "connection reset",
      );
      expect((await w.account()).provisioned_seats).toBe(2);
      await w.billing.service.reconcileAccountSeats(w.acc);
      expect(w.charges()).toHaveLength(1);
      expect((await w.account()).provisioned_seats).toBe(4);
    } finally {
      await w.handle.close();
    }
  });

  test("the same charge asked twice keeps its key, so Mollie makes it once", async () => {
    const mollie = new ScriptedMollie();
    // Mollie's payment list can trail the payment it just made.
    mollie.listCustomerPayments = async () => [];
    const w = await grown(2, mollie);
    try {
      mollie.loseAnswer = true;
      await w.billing.service.reconcileAccountSeats(w.acc).catch(() => {});
      await w.billing.service.reconcileAccountSeats(w.acc);
      const [a, b] = mollie.callsOf("createRecurringPayment") as Recurring[];
      expect(a?.idempotencyKey).toBeString();
      expect(b?.idempotencyKey).toBe(a?.idempotencyKey as string);
      expect(w.charges()).toHaveLength(1);
    } finally {
      await w.handle.close();
    }
  });

  test("resuming after another cancel is a new subscription, not the canceled one", async () => {
    const w = await grown();
    try {
      const live = async () =>
        w.mollie.subscriptions.get(String((await w.account()).mollie_subscription_id));
      await w.billing.service.cancelSubscription(w.acc, null, null);
      await w.billing.service.resumeSubscription(w.acc);
      const first = (await live())?.id;
      await w.billing.service.cancelSubscription(w.acc, null, null);
      await w.billing.service.resumeSubscription(w.acc);
      expect((await live())?.id).not.toBe(first as string);
      expect((await live())?.status).toBe("active");
    } finally {
      await w.handle.close();
    }
  });

  test("a refused debit waits for a new payment method before it is tried again", async () => {
    const w = await grown();
    try {
      w.mollie.recurringStatus = "pending";
      await w.billing.service.reconcileAccountSeats(w.acc);
      const [charge] = w.charges();
      w.mollie.settle(String(charge?.id), "failed");
      await w.billing.service.handleWebhook(String(charge?.id));
      expect((await w.account()).provisioned_seats).toBe(2);

      await w.billing.service.reconcileAccountSeats(w.acc);
      await w.billing.service.reconcileAccountSeats(w.acc);
      expect(w.charges()).toHaveLength(1);
      expect((await w.account()).reconcile_failed_at).not.toBeNull();

      w.mollie.addMandate(w.customer);
      await w.billing.service.reconcileAccountSeats(w.acc);
      expect(w.charges()).toHaveLength(2);
      expect(await w.account()).toMatchObject({
        provisioned_seats: 4,
        reconcile_failed_at: null,
      });
    } finally {
      await w.handle.close();
    }
  });
});

test("every call that creates a charge or an invoice sends its idempotency key", async () => {
  const sent: (string | null)[] = [];
  const http = new HttpMollie("test_key", (async (_url: unknown, init?: RequestInit) => {
    sent.push(new Headers(init?.headers).get("idempotency-key"));
    return new Response("{}", { status: 201 });
  }) as typeof fetch);
  const base = { customerId: "cst_1", amountEur: 1, description: "d" };
  await http.createFirstPayment({ ...base, idempotencyKey: "a", redirectUrl: "https://d.test" });
  await http.createRecurringPayment({ ...base, idempotencyKey: "b" });
  await http.createSubscription({ ...base, idempotencyKey: "c", interval: "1 month" });
  await http.createPaymentLink({ idempotencyKey: "d", amountEur: 1, description: "d" });
  await http.createSalesInvoice({ idempotencyKey: "e", status: "issued" });
  expect(sent).toEqual(["a", "b", "c", "d", "e"]);
});
