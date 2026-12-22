import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { LockUnavailableError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import { MemoryMailer } from "@dembrane/mail";
import { createBilling, FakeMollie, type Mollie } from "../src";
import { logger } from "./helpers";

// Resuming a canceled plan against Postgres. Needs a scratch Postgres
// (TEST_DATABASE_ADMIN_URL).
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `billing_resume_${process.pid}`;

/** Stops the first subscription call at Mollie until the test lets it go. */
class PausedMollie extends FakeMollie {
  readonly reached = Promise.withResolvers<void>();
  readonly release = Promise.withResolvers<void>();
  private paused = false;
  override async createSubscription(p: Parameters<Mollie["createSubscription"]>[0]) {
    if (!this.paused) {
      this.paused = true;
      this.reached.resolve();
      await this.release.promise;
    }
    return super.createSubscription(p);
  }
}

run("resuming a canceled plan", () => {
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

  const DAY = 86_400_000;

  async function canceled(poolMax: number, mollie: FakeMollie = new FakeMollie()) {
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
    const customer = `cst_${acc}`;
    const periodEnd = new Date(Date.now() + 10 * DAY);
    await handle.client`insert into org (id, name) values (${org}, 'Acme')`;
    await handle.client`insert into billing_account
      (id, org_id, tier, status, payment_mode, billing_period, mollie_customer_id,
       tier_expires_at, pre_warning_sent)
      values (${acc}, ${org}, 'changemaker', 'canceled', 'none', 'annual', ${customer},
       ${periodEnd.toISOString()}, true)`;
    mollie.addMandate(customer);
    return { handle, billing, mollie, acc, periodEnd };
  }

  test("a resumed plan is not expired or warned at the old period end", async () => {
    const w = await canceled(1);
    try {
      expect(await w.billing.service.resumeSubscription(w.acc)).toEqual({
        resumed: true,
        status: "active",
      });
      expect(await w.billing.store.account(w.acc)).toMatchObject({
        tier: "changemaker",
        status: "active",
        tier_expires_at: null,
        pre_warning_sent: false,
      });
      const later = new Date(w.periodEnd.getTime() + DAY);
      const expired = await w.billing.store.expiredTierAccounts(later);
      expect(expired.map((a) => a.id)).not.toContain(w.acc);
      const warned = await w.billing.store.prewarnAccounts(
        new Date(w.periodEnd.getTime() - 2 * DAY),
        later,
      );
      expect(warned.map((a) => a.id)).not.toContain(w.acc);
    } finally {
      await w.handle.close();
    }
  });

  test("while one resume is at Mollie, a second one is told to try again", async () => {
    const mollie = new PausedMollie();
    const w = await canceled(2, mollie);
    const other = connect(url, { max: 1, onnotice: () => {} });
    try {
      const first = w.billing.service.resumeSubscription(w.acc);
      await mollie.reached.promise;

      const second = await w.billing.service.resumeSubscription(w.acc).catch((e: unknown) => e);
      expect(second).toBeInstanceOf(LockUnavailableError);

      // The account row is not locked while Mollie is being called.
      await other.begin(async (tx) => {
        await tx`set local lock_timeout = '1s'`;
        await tx`update billing_account set label = 'edited' where id = ${w.acc}`;
      });

      mollie.release.resolve();
      expect(await first).toEqual({ resumed: true, status: "active" });
      expect(await w.billing.service.resumeSubscription(w.acc)).toEqual({
        resumed: false,
        status: "active",
      });
      expect(mollie.callsOf("createSubscription")).toHaveLength(1);
    } finally {
      mollie.release.resolve();
      await other.end();
      await w.handle.close();
    }
  });
});
