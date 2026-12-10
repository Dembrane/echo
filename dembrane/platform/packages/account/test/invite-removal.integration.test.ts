import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Notifier } from "@dembrane/notifications";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { tenancyRoutes } from "@dembrane/tenancy";
import { Hono } from "hono";
import { type AccountApiDeps, accountRoutes } from "../src/routes";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `account_invite_removal_${process.pid}`;

const n = (prefix: string, k: number) =>
  `${prefix}000000-0000-4000-8000-${String(k).padStart(12, "0")}`;
const BA = n("ba", 1);
const ORG_A = n("0a", 1);
const ORG_B = n("0b", 1);
const WS = n("c1", 1);
const WS_OTHER = n("c1", 2);
const WS_B = n("c1", 3);

type Person = { directus: string; app: string; email: string };
const person = (k: number, name: string): Person => ({
  directus: n("d1", k),
  app: n("a1", k),
  email: `${name}@example.com`,
});
const P = { alice: person(1, "alice"), bea: person(2, "bea"), gus: person(3, "gus") };

run("removing a member ends their open invites", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: ReturnType<typeof connect>;
  let app: Hono<Env>;
  let k = 0;

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 3 });
    sql = connect(url, { max: 2, onnotice: () => {} });

    await sql`insert into billing_account (id) values (${BA})`;
    await sql`insert into org (id, name) values (${ORG_A}, 'Org A'), (${ORG_B}, 'Org B')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id) values
      (${WS}, 'Main', ${ORG_A}, ${BA}), (${WS_OTHER}, 'Other', ${ORG_A}, ${BA}),
      (${WS_B}, 'B main', ${ORG_B}, ${BA})`;
    for (const p of Object.values(P)) {
      await sql`insert into directus_users (id, email) values (${p.directus}, ${p.email})`;
      await sql`insert into auth_user (id, email, email_verified, name) values (${p.directus}, ${p.email}, true, ${p.email})`;
      await sql`insert into app_user (id, directus_user_id, email, display_name) values (${p.app}, ${p.directus}, ${p.email}, ${p.email})`;
    }
    await sql`insert into org_membership (id, org_id, user_id, role) values
      (${n("e1", 1)}, ${ORG_A}, ${P.alice.app}, 'owner'), (${n("e1", 2)}, ${ORG_A}, ${P.bea.app}, 'member')`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role) values
      (${n("f1", 1)}, ${WS}, ${P.alice.app}, 'admin'), (${n("f1", 2)}, ${WS}, ${P.bea.app}, 'member'),
      (${n("f1", 3)}, ${WS_OTHER}, ${P.gus.app}, 'external')`;

    const deps = {
      db: database.db,
      access: new Access(new DrizzleAccessStore(database.db)),
      auth: { api: {} },
      identity: {},
      notifier: new Notifier(database.db),
      limiter: new RateLimiter(new MemoryRateCounter()),
      jobs: { enqueue: async () => "job" },
      files: {},
      config: {
        account: { inviteHashSecret: "h".repeat(32), onboardingFollowupInbox: "" },
        http: { dashboardUrl: "http://dashboard.test" },
        files: { directusLocation: "local" },
      },
    } as unknown as AccountApiDeps;
    app = new Hono<Env>();
    app.use(async (c, next) => {
      const who = Object.values(P).find((p) => p.email === c.req.header("x-as"));
      if (who)
        c.set("principal", {
          appUserId: who.app,
          directusUserId: who.directus,
          isStaff: false,
        } satisfies Signed);
      await next();
    });
    app.route("/", accountRoutes(deps));
    app.route(
      "/",
      tenancyRoutes({
        db: database.db,
        accessStore: new DrizzleAccessStore(database.db),
        jobs: { enqueue: async () => "job" } as never,
        dashboardUrl: "http://dashboard.test",
        inviteSecret: "h".repeat(32),
      }),
    );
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

  const call = (as: Person, method: string, path: string) =>
    app.request(path, { method, headers: { "x-as": as.email } });

  const wsInvite = async (p: Person, ws: string, expires = "7 days") => {
    const id = n("e9", ++k);
    await sql`insert into workspace_invite (id, workspace_id, email, role, expires_at)
      values (${id}, ${ws}, ${p.email}, 'admin', now() + ${expires}::interval)`;
    return id;
  };
  const orgInvite = async (p: Person, org: string) => {
    const id = n("e9", ++k);
    await sql`insert into org_invite (id, org_id, email, role, expires_at)
      values (${id}, ${org}, ${p.email}, 'admin', now() + interval '7 days')`;
    return id;
  };
  const open = async (id: string) =>
    (
      await sql`select 1 from workspace_invite where id = ${id} and deleted_at is null
        union all select 1 from org_invite where id = ${id} and deleted_at is null`
    ).length > 0;

  test("leaving a workspace ends the invites to it, and only those", async () => {
    const here = await wsInvite(P.bea, WS);
    const lapsed = await wsInvite(P.bea, WS, "-1 day");
    const sibling = await wsInvite(P.bea, WS_OTHER);
    const org = await orgInvite(P.bea, ORG_A);
    const someoneElse = await wsInvite(P.gus, WS);
    await sql`insert into notification (id, audience_user_id, event_code, title, ref_workspace_id)
      values (gen_random_uuid(), ${P.bea.app}, 'INVITE_RECEIVED', 'You are invited', ${WS})`;

    const res = await call(P.alice, "DELETE", `/api/v2/workspaces/${WS}/members/${n("f1", 2)}`);
    expect(res.status).toBe(200);

    expect(await open(here)).toBe(false);
    expect(await open(lapsed)).toBe(false);
    expect(await open(sibling)).toBe(true);
    expect(await open(org)).toBe(true);
    expect(await open(someoneElse)).toBe(true);
    expect((await call(P.bea, "POST", `/api/v2/me/invites/${here}/accept`)).status).toBe(404);
    expect(
      await sql`select 1 from notification where audience_user_id = ${P.bea.app}
        and event_code = 'INVITE_RECEIVED' and read_at is null`,
    ).toHaveLength(0);
  });

  test("removal from the organisation ends the invites to it and to its workspaces", async () => {
    const sibling = await wsInvite(P.bea, WS_OTHER);
    const org = await orgInvite(P.bea, ORG_A);
    const elsewhere = await wsInvite(P.bea, WS_B);
    const otherOrg = await orgInvite(P.bea, ORG_B);

    const res = await call(P.alice, "DELETE", `/api/v2/orgs/${ORG_A}/members/${P.bea.app}`);
    expect(res.status).toBe(200);

    expect(await open(sibling)).toBe(false);
    expect(await open(org)).toBe(false);
    expect(await open(elsewhere)).toBe(true);
    expect(await open(otherOrg)).toBe(true);
    for (const id of [sibling, org])
      expect((await call(P.bea, "POST", `/api/v2/me/invites/${id}/accept`)).status).toBe(404);
    expect(
      await sql`select 1 from org_membership where org_id = ${ORG_A} and user_id = ${P.bea.app}
        and deleted_at is null`,
    ).toHaveLength(0);
  });

  test("removing a guest ends their invites in that organisation", async () => {
    const here = await wsInvite(P.gus, WS);
    const elsewhere = await wsInvite(P.gus, WS_B);

    const res = await call(P.alice, "DELETE", `/api/v2/orgs/${ORG_A}/members/${P.gus.app}`);
    expect(res.status).toBe(200);

    expect(await open(here)).toBe(false);
    expect(await open(elsewhere)).toBe(true);
  });
});
