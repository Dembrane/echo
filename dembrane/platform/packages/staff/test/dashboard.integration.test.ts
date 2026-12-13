import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import {
  createStaffBillingLedgerRoutes,
  createStaffGovernanceRoutes,
  createStaffOverviewTriageRoutes,
  createStaffPartnersRoutes,
  createStaffViewsRoutes,
} from "../src";

// Overview, triage, billing ledger, partners and governance against a freshly migrated
// database, through the routes the dashboard calls:
// TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `staff_dashboard_${process.pid}`;

const STAFF: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000001",
  directusUserId: "d0000000-0000-4000-8000-000000000001",
  isStaff: true,
  staffConfirmed: true,
  staffPolicies: STAFF_POLICIES,
};
const PARTNER = "0b000000-0000-4000-8000-000000000001";
const ROOM_ORG = "0b000000-0000-4000-8000-000000000002";
const ROOM_PERSON = "0c000000-0000-4000-8000-000000000001";

run("staff dashboard routes against Postgres", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let app: Hono<Env>;

  async function call(method: string, path: string, body?: unknown) {
    const res = await app.request(`/api/v2/admin${path}`, {
      method,
      ...(body !== undefined && {
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      }),
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  }

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    const sql = connect(url, { max: 1, onnotice: () => {} });
    await sql`insert into org (id, name, is_partner) values (${PARTNER}, 'Civic Partners BV', true)`;
    await sql`insert into org (id, name) values (${ROOM_ORG}, 'Gemeente Roomstad')`;
    await sql`insert into account_room_person (id, org_id, email, name)
      values (${ROOM_PERSON}, ${ROOM_ORG}, 'wethouder@roomstad.nl', 'Wethouder Roomstad')`;
    await sql.end();

    const deps = { db: database.db, staffAudit: new MemoryStaffAudit() };
    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("requestId", "req-dashboard-int");
      c.set("principal", STAFF);
      await next();
    });
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json({ code: err.code }, err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
    app.route("/", createStaffViewsRoutes(deps));
    app.route("/", createStaffOverviewTriageRoutes(deps));
    app.route("/", createStaffBillingLedgerRoutes(deps));
    app.route("/", createStaffPartnersRoutes(deps));
    // No support visit ends in this file: what follows one is support-access's own test.
    const support = { maybeAutoDisable: async () => false, notice: async () => {} };
    app.route("/", createStaffGovernanceRoutes({ ...deps, support }));
  });

  afterAll(async () => {
    await database?.close?.();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("overview returns the keys the dashboard reads", async () => {
    const { status, json } = await call("GET", "/overview");
    expect(status).toBe(200);
    expect(json.kpis.open_triage_count).toBeNumber();
    expect(json.kpis.active_practitioners).toBeNumber();
    expect(json.kpis.active_orgs).toBeGreaterThanOrEqual(2);
    for (const key of ["tickets_monthly", "signups_monthly", "deal_stages", "tier_breakdown"]) {
      expect(Array.isArray(json[key])).toBe(true);
    }
  });

  test("a proposal is listed in triage, approved, and snoozed items list apart", async () => {
    const created = await call("POST", "/proposals", { kind: "follow_up", title: "Call Roomstad" });
    expect(created.status).toBeLessThan(300);
    const id = created.json.id ?? created.json.proposal?.id;
    expect(id).toBeString();

    const open = await call("GET", "/triage");
    expect(open.status).toBe(200);
    expect(open.json.counts.total_open).toBeGreaterThanOrEqual(1);
    expect(open.json.items.some((i: { item_id: string }) => i.item_id === id)).toBe(true);

    const snooze = await call("POST", `/triage/proposal/${id}/act`, {
      action: "snooze",
      snoozed_until: "2099-01-01T00:00:00.000Z",
    });
    expect(snooze.status).toBeLessThan(300);
    const snoozed = await call("GET", "/triage?state=snoozed");
    expect(snoozed.json.items.map((i: { item_id: string }) => i.item_id)).toContain(id);

    // The dashboard sends "approved" / "dismissed".
    expect((await call("POST", `/proposals/${id}/decide`, { decision: "approved" })).status).toBe(
      200,
    );
    expect((await call("POST", `/proposals/${id}/decide`, { decision: "approve" })).status).toBe(
      422,
    );
  });

  test("billing metrics and invoices answer on an empty ledger", async () => {
    const metrics = await call("GET", "/billing/metrics?months=6");
    expect(metrics.status).toBe(200);
    const invoices = await call("GET", "/billing/invoices?status=all&channel=all");
    expect(invoices.status).toBe(200);
  });

  test("partner profile, referral, commission and bulk payout use the dashboard's fields", async () => {
    const dir = await call("GET", "/partners-prm/directory");
    expect(dir.status).toBe(200);

    const put = await call("PUT", `/partners-prm/${PARTNER}`, {
      status: "prospect",
      tier: "certified",
    });
    expect(put.status).toBe(200);
    expect((await call("PUT", `/partners-prm/${PARTNER}`, { status: "onboarding" })).status).toBe(
      422,
    );

    const referral = await call("POST", "/partners-prm/referrals", {
      partner_org_id: PARTNER,
      client_org_name: "Gemeente Roomstad",
      kind: "referral",
      status: "accepted",
    });
    expect(referral.status).toBe(201);

    const commission = await call("POST", "/partners-prm/commissions", {
      partner_org_id: PARTNER,
      description: "Pilot 2026",
      gross_cents: 1_000_00,
      status: "approved",
    });
    expect(commission.status).toBeLessThan(300);
    const entryId =
      commission.json.id ?? commission.json.entry?.id ?? commission.json.commission?.id;
    expect(entryId).toBeString();

    const payout = await call("POST", "/partners-prm/commissions/bulk-payout", {
      entry_ids: [entryId],
      payout_reference: "SEPA-2026-1208",
    });
    expect(payout.status).toBe(200);

    for (const path of [
      "/partners-prm/referrals",
      "/partners-prm/commissions",
      "/partners-prm/managed-workspaces",
      `/partners-prm/${PARTNER}`,
    ]) {
      expect((await call("GET", path)).status).toBe(200);
    }
  });

  test("governance roster and audit events answer", async () => {
    expect((await call("GET", "/governance/staff-roster")).status).toBe(200);
    const events = await call("GET", "/governance/audit-events?limit=20");
    expect(events.status).toBe(200);
  });

  test("search finds partner orgs and data room contacts", async () => {
    const partner = await call("GET", "/search?q=Civic");
    expect(partner.json.items).toContainEqual(
      expect.objectContaining({ href: `/staff/partners/${PARTNER}` }),
    );
    const room = await call("GET", "/search?q=wethouder");
    expect(room.json.items).toContainEqual(
      expect.objectContaining({ href: `/staff/people/room%3A${ROOM_PERSON}` }),
    );
  });
});
