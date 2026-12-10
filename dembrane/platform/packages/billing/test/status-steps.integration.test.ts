import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { connect, createDb, migrate } from "@dembrane/db";
import { MemoryMailer } from "@dembrane/mail";
import { createBilling, FakeMollie } from "../src";
import { logger } from "./helpers";

// Payment updates that arrive after the account has moved on. Needs a scratch Postgres
// (TEST_DATABASE_ADMIN_URL).
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `billing_steps_${process.pid}`;

run("a payment update only moves the account from the state it belongs to", () => {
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

  async function world() {
    const handle = createDb({ url, poolMax: 2 });
    const mollie = new FakeMollie();
    const mailer = new MemoryMailer();
    const billing = createBilling({
      db: handle.db,
      mollie,
      mailer,
      logger,
      billingConfig: {
        webhookUrl: "https://api.test/api/v2/billing/mollie/webhook",
        forceReconcileFailure: false,
        dashboardUrl: "https://dash.test/",
      },
    });
    const sql = handle.client;
    const org = randomUUID();
    const acc = randomUUID();
    const owner = randomUUID();
    const customer = `cst_${acc}`;
    await sql`insert into org (id, name) values (${org}, 'Acme')`;
    await sql`insert into app_user (id, directus_user_id, email, display_name)
      values (${owner}, ${randomUUID()}, ${`${owner}@acme.test`}, 'Owner')`;
    await sql`insert into org_membership (id, org_id, user_id, role)
      values (${randomUUID()}, ${org}, ${owner}, 'owner')`;
    await sql`insert into billing_account (id, org_id, tier, status, mollie_customer_id)
      values (${acc}, ${org}, 'free', 'pending', ${customer})`;

    const consent = (status: string) =>
      mollie
        .createFirstPayment({
          idempotencyKey: randomUUID(),
          customerId: customer,
          amountEur: 3600,
          description: "Changemaker",
          redirectUrl: "https://dash.test/back",
          metadata: {
            billing_account_id: acc,
            intent: "activate",
            tier: "changemaker",
            billing_period: "annual",
            interval: "12 months",
            seats: 1,
            amount_eur: 3600,
          },
        })
        .then((p) => {
          if (status !== "open") mollie.settle(String(p.id), status);
          return String(p.id);
        });
    const account = async () => {
      const row = await billing.store.account(acc);
      if (!row) throw new Error("account gone");
      return row;
    };
    /** An account that paid, got its subscription and then canceled it. */
    const canceled = async () => {
      const paid = await consent("paid");
      await billing.service.handleWebhook(paid);
      const subscription = String((await account()).mollie_subscription_id);
      const renewal = (status: string) => String(mollie.renew(subscription, status).id);
      const late = { paid: renewal("paid"), failed: renewal("failed") };
      await billing.service.cancelSubscription(acc, null, null);
      return { consent: paid, late };
    };
    const retry = async (status: string) => {
      mollie.recurringStatus = status;
      const p = await mollie.createRecurringPayment({
        idempotencyKey: randomUUID(),
        customerId: customer,
        amountEur: 3600,
        description: "retry",
        metadata: { billing_account_id: acc, intent: "retry_charge" },
      });
      return String(p.id);
    };
    return { handle, billing, mollie, mailer, acc, account, consent, canceled, retry, customer };
  }

  /**
   * Runs `act` while another connection holds `change` uncommitted, and commits once act's
   * own write is waiting on that row: act read the old state and writes after the new one.
   */
  async function behind(change: string, act: () => Promise<unknown>): Promise<void> {
    const other = connect(url, { max: 1, onnotice: () => {} });
    const watch = connect(url, { max: 1, onnotice: () => {} });
    try {
      let acting: Promise<unknown> = Promise.resolve();
      await other.begin(async (tx) => {
        await tx.unsafe(change);
        let done = false;
        acting = act().finally(() => {
          done = true;
        });
        for (let i = 0; i < 1000 && !done; i++) {
          const [w] = await watch`select count(*)::int as n from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`;
          if (w?.n) return;
          await Bun.sleep(5);
        }
        if (!done) throw new Error("act neither finished nor waited");
      });
      await acting;
    } finally {
      await other.end();
      await watch.end();
    }
  }

  test("an expiring checkout does not undo an activation landing at the same time", async () => {
    const w = await world();
    try {
      const expired = await w.consent("expired");
      await behind(
        `update billing_account set status = 'active', tier = 'changemaker',
           payment_mode = 'mollie', mollie_subscription_id = 'sub_new' where id = '${w.acc}'`,
        () => w.billing.service.handleWebhook(expired),
      );
      expect(await w.account()).toMatchObject({
        status: "active",
        mollie_subscription_id: "sub_new",
      });
    } finally {
      await w.handle.close();
    }
  });

  test("a failed renewal does not undo a cancel landing at the same time", async () => {
    const w = await world();
    try {
      const paid = await w.consent("paid");
      await w.billing.service.handleWebhook(paid);
      const subscription = String((await w.account()).mollie_subscription_id);
      const failed = String(w.mollie.renew(subscription, "failed").id);
      await behind(
        `update billing_account set status = 'canceled', payment_mode = 'none',
           mollie_subscription_id = null where id = '${w.acc}'`,
        () => w.billing.service.handleWebhook(failed),
      );
      expect((await w.account()).status).toBe("canceled");
      expect(w.mailer.sent).toHaveLength(0);
    } finally {
      await w.handle.close();
    }
  });

  test("renewals of a canceled subscription leave the account canceled", async () => {
    const w = await world();
    try {
      const { late } = await w.canceled();
      await w.billing.service.handleWebhook(late.paid);
      expect((await w.account()).status).toBe("canceled");
      await w.billing.service.handleWebhook(late.failed);
      expect((await w.account()).status).toBe("canceled");
      expect(w.mailer.sent).toHaveLength(0);
    } finally {
      await w.handle.close();
    }
  });

  test("a retried charge settling after a cancel leaves the account canceled", async () => {
    const w = await world();
    try {
      await w.canceled();
      await w.billing.service.handleWebhook(await w.retry("paid"));
      expect((await w.account()).status).toBe("canceled");
      await w.billing.service.handleWebhook(await w.retry("failed"));
      expect((await w.account()).status).toBe("canceled");
    } finally {
      await w.handle.close();
    }
  });

  test("another update of an old checkout does not subscribe a canceled account again", async () => {
    const w = await world();
    try {
      const { consent } = await w.canceled();
      // Mollie calls the webhook again for a refund or a chargeback of the same payment.
      await w.billing.service.handleWebhook(consent);
      expect(await w.billing.service.syncAccount(w.acc)).toBe("canceled");
      expect((await w.account()).status).toBe("canceled");
      expect(w.mollie.callsOf("createSubscription")).toHaveLength(1);
    } finally {
      await w.handle.close();
    }
  });

  test("a new checkout left unpaid is not activated by the previous payment", async () => {
    const w = await world();
    try {
      await w.canceled();
      await w.billing.service.startSubscriptionCheckout(w.acc, {
        tier: "changemaker",
        billingPeriod: "annual",
        redirectUrl: "https://dash.test/back",
      });
      expect(await w.billing.service.syncAccount(w.acc)).toBe("pending");
      expect((await w.account()).status).toBe("pending");
      expect(w.mollie.callsOf("createSubscription")).toHaveLength(1);
    } finally {
      await w.handle.close();
    }
  });

  test("an older checkout expiring leaves a newer one pending", async () => {
    const w = await world();
    try {
      const old = await w.consent("expired");
      await w.consent("open");
      await w.billing.service.handleWebhook(old);
      expect((await w.account()).status).toBe("pending");
    } finally {
      await w.handle.close();
    }
  });

  test("a paid invoice link does not take over an account that now has a subscription", async () => {
    const w = await world();
    try {
      await w.billing.service.handleWebhook(await w.consent("paid"));
      const p = await w.mollie.createRecurringPayment({
        idempotencyKey: randomUUID(),
        customerId: w.customer,
        amountEur: 10,
        description: "link",
        metadata: { billing_account_id: w.acc, intent: "offline_invoice" },
      });
      await w.billing.service.handleWebhook(String(p.id));
      expect((await w.account()).payment_mode).toBe("mollie");
    } finally {
      await w.handle.close();
    }
  });

  test("the current subscription's renewals still move the account", async () => {
    const w = await world();
    try {
      await w.billing.service.handleWebhook(await w.consent("paid"));
      const subscription = String((await w.account()).mollie_subscription_id);
      await w.billing.service.handleWebhook(String(w.mollie.renew(subscription, "failed").id));
      expect((await w.account()).status).toBe("past_due");
      expect(w.mailer.sent.length).toBeGreaterThan(0);
      await w.billing.service.handleWebhook(String(w.mollie.renew(subscription, "paid").id));
      expect(await w.account()).toMatchObject({
        status: "active",
        payment_failed_notified: false,
      });
    } finally {
      await w.handle.close();
    }
  });
});
