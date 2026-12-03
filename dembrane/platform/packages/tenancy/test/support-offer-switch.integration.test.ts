import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { DrizzleAccessStore } from "@dembrane/access";
import { newId, PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import type postgres from "postgres";
import { MemoryJobSink } from "../src/jobs";
import { tenancyRoutes } from "../src/routes";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `tenancy_support_offer_${process.pid}`;

run("the members may offer support switch", () => {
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
    database = createDb({ url, poolMax: 4 });
    sql = connect(url, { max: 2, onnotice: () => {} });
    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("principal", {
        appUserId: c.req.header("x-app") ?? null,
        directusUserId: c.req.header("x-directus") ?? null,
        isStaff: false,
      } as Signed);
      await next();
    });
    app.onError((err, c) => {
      if (err instanceof PlatformError)
        return c.json({ code: err.code }, err.status as 400 | 403 | 404);
      throw err;
    });
    app.route(
      "/",
      tenancyRoutes({
        db: database.db,
        accessStore: new DrizzleAccessStore(database.db),
        jobs: new MemoryJobSink(),
        dashboardUrl: "http://dashboard.test",
        inviteSecret: "h".repeat(32),
        now: () => new Date("2026-12-03T12:00:00Z"),
      }),
    );
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  async function seed() {
    const [orgId, wsId, billingId] = [newId(), newId(), newId()];
    const people = {
      admin: { app: newId(), dir: newId() },
      member: { app: newId(), dir: newId() },
    };
    for (const p of Object.values(people)) {
      await sql`insert into directus_users (id, email) values (${p.dir}, ${`${p.app}@example.org`})`;
      await sql`insert into app_user (id, email, directus_user_id) values (${p.app}, ${`${p.app}@example.org`}, ${p.dir})`;
    }
    await sql`insert into org (id, name, name_confirmed_at) values (${orgId}, 'Acme', now())`;
    await sql`insert into billing_account (id, org_id, tier) values (${billingId}, ${orgId}, 'pro')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id) values (${wsId}, 'Main', ${orgId}, ${billingId})`;
    await sql`insert into org_membership (id, org_id, user_id, role)
      values (${newId()}, ${orgId}, ${people.admin.app}, 'owner'), (${newId()}, ${orgId}, ${people.member.app}, 'member')`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role)
      values (${newId()}, ${wsId}, ${people.admin.app}, 'admin'), (${newId()}, ${wsId}, ${people.member.app}, 'member')`;
    const as = (p: { app: string; dir: string }) => ({ "x-app": p.app, "x-directus": p.dir });
    return { wsId, admin: as(people.admin), member: as(people.member) };
  }

  const req = async (
    headers: Record<string, string>,
    method: string,
    path: string,
    body?: unknown,
  ) => {
    const res = await app.request(path, {
      method,
      headers: { ...headers, ...(body !== undefined && { "content-type": "application/json" }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };

  test("members_can_offer_support defaults on, reads on settings and the workspace list, and only an admin changes it", async () => {
    const { wsId, admin, member } = await seed();
    const settings = `/api/v2/workspaces/${wsId}/settings`;
    expect((await req(admin, "GET", settings)).data.members_can_offer_support).toBe(true);
    const listed = async (who: Record<string, string>) =>
      (
        (await req(who, "GET", "/api/v2/workspaces")).data.workspaces as Record<string, unknown>[]
      ).find((w) => w.id === wsId)?.members_can_offer_support;
    expect(await listed(member)).toBe(true);
    const refused = await req(member, "PATCH", settings, { members_can_offer_support: false });
    expect(refused.status).toBe(403);
    expect((await req(admin, "GET", settings)).data.members_can_offer_support).toBe(true);
    const changed = await req(admin, "PATCH", settings, { members_can_offer_support: false });
    expect(changed.status).toBe(200);
    expect((await req(admin, "GET", settings)).data.members_can_offer_support).toBe(false);
    expect(await listed(member)).toBe(false);
    const [row] = await sql`select allow_support_access from workspace where id = ${wsId}`;
    expect(row?.allow_support_access).toBe(false);
  });
});
