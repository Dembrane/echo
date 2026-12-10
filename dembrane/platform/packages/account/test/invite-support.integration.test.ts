import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Notifier } from "@dembrane/notifications";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import { type AccountApiDeps, accountRoutes } from "../src/routes";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `account_invite_support_${process.pid}`;

const n = (prefix: string, k: number) =>
  `${prefix}000000-0000-4000-8000-${String(k).padStart(12, "0")}`;
const BA = n("ba", 1);
const ORG_A = n("0a", 1);
const WS = n("c1", 1);
const WS_APPROVED = n("c1", 2);

type Person = { directus: string; app: string; email: string };
const person = (k: number, name: string): Person => ({
  directus: n("d1", k),
  app: n("a1", k),
  email: `${name}@example.com`,
});
// sol visits from support: no organisation role. mo is a member of the organisation on a support visit.
const P = { alice: person(1, "alice"), sol: person(2, "sol"), mo: person(3, "mo") };

run("a support visit does not manage invites", () => {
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
    await sql`insert into org (id, name) values (${ORG_A}, 'Org A')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id) values
      (${WS}, 'Main', ${ORG_A}, ${BA}), (${WS_APPROVED}, 'Approved', ${ORG_A}, ${BA})`;
    for (const p of Object.values(P)) {
      await sql`insert into directus_users (id, email) values (${p.directus}, ${p.email})`;
      await sql`insert into auth_user (id, email, email_verified, name) values (${p.directus}, ${p.email}, true, ${p.email})`;
      await sql`insert into app_user (id, directus_user_id, email, display_name) values (${p.app}, ${p.directus}, ${p.email}, ${p.email})`;
    }
    await sql`insert into org_membership (id, org_id, user_id, role) values
      (${n("e1", 1)}, ${ORG_A}, ${P.alice.app}, 'owner'), (${n("e1", 2)}, ${ORG_A}, ${P.mo.app}, 'member')`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role) values
      (${n("f1", 1)}, ${WS}, ${P.alice.app}, 'admin')`;
    // Read-only on one workspace, approved to make changes on the other.
    let m = 1;
    for (const p of [P.sol, P.mo])
      for (const ws of [WS, WS_APPROVED])
        await sql`insert into workspace_membership (id, workspace_id, user_id, role, source, expires_at)
          values (${n("f1", ++m)}, ${ws}, ${p.app}, 'admin', 'staff_support', now() + interval '1 day')`;
    await sql`insert into support_access_request
        (id, workspace_id, membership_id, requested_by, status, created_at, resolved_at)
      select gen_random_uuid(), workspace_id, id, user_id, 'approved', now(), now()
      from workspace_membership where workspace_id = ${WS_APPROVED} and source = 'staff_support'`;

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

  const call = async (as: Person, method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", "x-as": as.email },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: res.status, code: ((await res.json()) as { code?: string }).code };
  };
  const pending = async (ws: string, invitedBy: Person) => {
    const id = n("e9", ++k);
    await sql`insert into workspace_invite (id, workspace_id, email, role, invited_by, expires_at)
      values (${id}, ${ws}, ${`guest${k}@example.com`}, 'member', ${invitedBy.app}, now() + interval '1 day')`;
    return id;
  };
  const row = async (id: string) =>
    (await sql`select deleted_at, expires_at from workspace_invite where id = ${id}`)[0];

  const limited = { status: 403, code: "access.support_session_limited" };

  for (const [visit, ws] of [
    ["a read-only", WS],
    ["an approved", WS_APPROVED],
  ] as const) {
    test(`${visit} visit cannot invite`, async () => {
      const invite = { email: `invitee${++k}@example.com`, role: "admin" };
      expect(await call(P.sol, "POST", `/api/v2/workspaces/${ws}/invite`, invite)).toEqual(limited);
      expect(await sql`select 1 from workspace_invite where email = ${invite.email}`).toHaveLength(
        0,
      );
    });

    test(`${visit} visit cannot revoke the customer's invite`, async () => {
      const id = await pending(ws, P.alice);
      expect(await call(P.sol, "DELETE", `/api/v2/invites/${id}`)).toEqual(limited);
      expect((await row(id))?.deleted_at).toBeNull();
    });

    test(`${visit} visit cannot extend an invite on its workspace role`, async () => {
      const id = await pending(ws, P.mo);
      const before = (await row(id))?.expires_at;
      expect((await call(P.mo, "POST", `/api/v2/invites/${id}/resend`)).status).toBe(403);
      expect((await row(id))?.expires_at).toEqual(before);
    });
  }

  test("the workspace's own admin still invites, extends and revokes", async () => {
    const invite = { email: "own@example.com", role: "member" };
    expect((await call(P.alice, "POST", `/api/v2/workspaces/${WS}/invite`, invite)).status).toBe(
      200,
    );
    const id = await pending(WS, P.alice);
    expect((await call(P.alice, "POST", `/api/v2/invites/${id}/resend`)).status).toBe(200);
    expect((await call(P.alice, "DELETE", `/api/v2/invites/${id}`)).status).toBe(200);
  });
});
