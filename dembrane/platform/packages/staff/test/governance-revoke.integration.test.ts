import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Writable } from "node:stream";
import { DrizzleStaffAudit } from "@dembrane/access";
import { createBilling, FakeMollie } from "@dembrane/billing";
import { PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { MemoryMailer } from "@dembrane/mail";
import { createLogger } from "@dembrane/observability";
import { Hono } from "hono";
import type postgres from "postgres";
import { createStaffGovernanceRoutes, staffRoutes, supportAccessOf } from "../src";

// Ending a staff support visit from the Governance page, on a fresh database with the real
// support access service: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `staff_governance_revoke_${process.pid}`;

const n = (prefix: string, i: number) =>
  `${prefix}000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const person = (i: number, staffPolicies: Signed["staffPolicies"]): Signed => ({
  appUserId: n("a0", i),
  directusUserId: n("d0", i),
  isStaff: true,
  authKind: "session",
  staffConfirmed: true,
  ...(staffPolicies && { staffPolicies }),
});
const PEOPLE: Record<string, Signed> = {
  sam: person(1, ["staff:support_join"]),
  noor: person(2, ["staff:support_join", "staff:support"]),
  auditor: person(3, ["staff:audit"]),
};
const CUSTOMER_ADMIN = n("a0", 9);
const ORG = n("b0", 1);
const WORKSPACE = n("c0", 1);
const VISIT_SAM = n("e0", 1);
const VISIT_NOOR = n("e0", 2);

const logger = createLogger(
  { service: "t", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);

run("ending a support visit from governance", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  let app: Hono<Env>;

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 3 });
    sql = connect(url, { max: 2, onnotice: () => {} });

    for (const [name, who] of Object.entries(PEOPLE)) {
      await sql`insert into directus_users (id, email) values (${who.directusUserId}, ${`${name}@dembrane.com`})`;
      await sql`insert into app_user (id, directus_user_id, email, display_name)
        values (${who.appUserId}, ${who.directusUserId}, ${`${name}@dembrane.com`}, ${name})`;
    }
    await sql`insert into app_user (id, email, display_name)
      values (${CUSTOMER_ADMIN}, 'admin@utrecht.test', 'Marieke Vermeer')`;
    await sql`insert into org (id, name) values (${ORG}, 'Gemeente Utrecht')`;
    await sql`insert into billing_account (id, tier, org_id) values (${n("ba", 1)}, 'free', ${ORG})`;
    await sql`insert into workspace (id, name, org_id, billing_account_id, allow_support_access)
      values (${WORKSPACE}, 'Omgevingsvisie 2040', ${ORG}, ${n("ba", 1)}, true)`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${n("e0", 9)}, ${WORKSPACE}, ${CUSTOMER_ADMIN}, 'admin', 'direct')`;
    const until = new Date(Date.now() + 20 * 3_600_000).toISOString();
    for (const [id, who] of [
      [VISIT_SAM, PEOPLE.sam],
      [VISIT_NOOR, PEOPLE.noor],
    ] as const)
      await sql`insert into workspace_membership (id, workspace_id, user_id, role, source, expires_at)
        values (${id}, ${WORKSPACE}, ${who?.appUserId ?? null}, 'admin', 'staff_support', ${until})`;

    const mailer = new MemoryMailer();
    const deps = {
      db: database.db,
      staffAudit: new DrizzleStaffAudit(database.db),
      billing: createBilling({
        db: database.db,
        mollie: new FakeMollie(),
        mailer,
        logger,
        billingConfig: {
          webhookUrl: null,
          forceReconcileFailure: false,
          dashboardUrl: "https://dash.test",
        },
      }),
      mailer,
      logger,
      config: { http: { dashboardUrl: "https://dash.test" } },
    };
    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("requestId", "req-revoke");
      c.set("principal", PEOPLE[c.req.header("x-as") ?? ""] ?? null);
      await next();
    });
    // As the API mounts them: governance ends visits with the staff routes' own service.
    app.route("/", staffRoutes(deps));
    app.route("/", createStaffGovernanceRoutes({ ...deps, support: supportAccessOf(deps) }));
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json({ code: err.code }, err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const revoke = (as: string, visit: string) =>
    app.request(`/api/v2/admin/governance/support-sessions/${visit}/revoke`, {
      method: "POST",
      headers: { "x-as": as },
    });
  const live = async () =>
    (
      await sql`select id from workspace_membership
        where workspace_id = ${WORKSPACE} and source = 'staff_support' and deleted_at is null
        order by id`
    ).map((r) => r.id as string);
  const toggle = async () =>
    (await sql`select allow_support_access from workspace where id = ${WORKSPACE}`)[0]
      ?.allow_support_access as boolean;
  const events = async () =>
    (
      await sql`select event_code from support_access_event
        where workspace_id = ${WORKSPACE} order by created_at, event_code`
    ).map((r) => r.event_code as string);
  const notices = async () =>
    (
      await sql`select event_code from notification
        where audience_user_id = ${CUSTOMER_ADMIN} order by created_at, event_code`
    ).map((r) => r.event_code as string);

  test("a colleague with staff:support_join cannot end someone else's visit", async () => {
    expect((await revoke("noor", VISIT_SAM)).status).toBe(403);
    expect(await live()).toEqual([VISIT_SAM, VISIT_NOOR]);
    expect(await toggle()).toBe(true);
    expect(await events()).toEqual([]);
  });

  test("staff:audit ends a visit; while another is on, access stays and the admins are told", async () => {
    const res = await revoke("auditor", VISIT_SAM);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: VISIT_SAM, already_ended: false });
    expect(await live()).toEqual([VISIT_NOOR]);
    expect(await toggle()).toBe(true);
    expect(await events()).toEqual(["staff_auto_revoked"]);
    expect(await notices()).toEqual(["SUPPORT_STAFF_LEFT"]);
  });

  test("ending the last visit switches the workspace's support access off", async () => {
    // Her own visit, which staff:support_join is enough for.
    expect((await revoke("noor", VISIT_NOOR)).status).toBe(200);
    expect(await live()).toEqual([]);
    expect(await toggle()).toBe(false);
    expect((await events()).sort()).toEqual([
      "staff_auto_revoked",
      "staff_auto_revoked",
      "toggle_auto_disabled",
    ]);
    // The admins hear that access is off, not a second "staff left".
    expect((await notices()).sort()).toEqual(["SUPPORT_ACCESS_ENDED", "SUPPORT_STAFF_LEFT"]);

    // So nobody walks back in: joining again needs the customer to allow it again.
    const rejoin = await app.request(`/api/v2/admin/workspaces/${WORKSPACE}/join-support`, {
      method: "POST",
      headers: { "x-as": "sam" },
    });
    expect(rejoin.status).toBe(403);
    expect(((await rejoin.json()) as { code: string }).code).toBe("staff.support_access_disabled");
    expect(await live()).toEqual([]);
  });

  test("ending a visit twice changes nothing and tells nobody again", async () => {
    const before = { events: await events(), notices: await notices() };
    const ended = (
      await sql`select deleted_at from workspace_membership where id = ${VISIT_SAM}`
    )[0]?.deleted_at;
    const res = await revoke("auditor", VISIT_SAM);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { already_ended: boolean }).already_ended).toBe(true);
    expect(await events()).toEqual(before.events);
    expect(await notices()).toEqual(before.notices);
    expect(
      (await sql`select deleted_at from workspace_membership where id = ${VISIT_SAM}`)[0]
        ?.deleted_at,
    ).toEqual(ended);
  });
});
