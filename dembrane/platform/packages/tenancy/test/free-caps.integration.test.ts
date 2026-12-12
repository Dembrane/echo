import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { DrizzleAccessStore, STAFF_POLICIES } from "@dembrane/access";
import { invalidateFreeLimits } from "@dembrane/allowance";
import { newId, PlatformError } from "@dembrane/core";
import { connect, createDb, createTestDatabase } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import type postgres from "postgres";
import { MemoryJobSink } from "../src/jobs";
import { tenancyRoutes } from "../src/routes";

// The free tier's one-project cap on project creation and one-free-org cap on org creation.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `tenancy_free_caps_${process.pid}`;
const NOW = new Date("2026-10-25T00:00:00Z");

type Person = { app: string; directus: string; email: string };
type Detail = { error?: string; limit?: string; used?: number; cap?: number };

run("free caps", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  let app: Hono<Env>;
  let seq = 0;

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, dbName);
    database = createDb({ url, poolMax: 6 });
    sql = connect(url, { max: 2, onnotice: () => {} });

    app = new Hono<Env>();
    app.use(async (c, next) => {
      const app_ = c.req.header("x-app");
      if (app_)
        c.set("principal", {
          appUserId: app_,
          directusUserId: c.req.header("x-directus") ?? null,
          isStaff: !!c.req.header("x-staff"),
          staffConfirmed: c.req.header("x-confirmed") === "1",
          staffPolicies: c.req.header("x-staff") === "1" ? STAFF_POLICIES : [],
          staffReadOnly: c.req.header("x-staff") === "gtm" ? ["staff:gtm_signals"] : [],
        } as Signed);
      await next();
    });
    app.route(
      "/",
      tenancyRoutes({
        db: database.db,
        accessStore: new DrizzleAccessStore(database.db),
        jobs: new MemoryJobSink(),
        dashboardUrl: "http://dashboard.test",
        inviteSecret: "h".repeat(32),
        now: () => NOW,
      }),
    );
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json({ code: err.code, detail: err.details ?? err.message }, err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
  });

  beforeEach(() => invalidateFreeLimits());

  afterAll(async () => {
    invalidateFreeLimits();
    await sql?.end();
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  async function person(): Promise<Person> {
    const p = { app: newId(), directus: newId(), email: `user${++seq}@example.com` };
    await sql`insert into directus_users (id, email) values (${p.directus}, ${p.email})`;
    await sql`insert into auth_user (id, email, email_verified, name) values (${p.directus}, ${p.email}, true, ${p.email})`;
    await sql`insert into app_user (id, directus_user_id, email, display_name) values (${p.app}, ${p.directus}, ${p.email}, ${p.email})`;
    return p;
  }

  async function org(): Promise<string> {
    const id = newId();
    await sql`insert into org (id, name) values (${id}, 'Org')`;
    return id;
  }

  async function account(tier: string, orgId: string | null): Promise<string> {
    const id = newId();
    await sql`insert into billing_account (id, tier, org_id) values (${id}, ${tier}, ${orgId})`;
    return id;
  }

  async function workspace(orgId: string, accountId: string, owner?: Person): Promise<string> {
    const id = newId();
    await sql`insert into workspace (id, name, org_id, billing_account_id) values (${id}, 'W', ${orgId}, ${accountId})`;
    if (owner)
      await sql`insert into workspace_membership (id, workspace_id, user_id, role) values (${newId()}, ${id}, ${owner.app}, 'owner')`;
    return id;
  }

  async function project(workspaceId: string, isSample = false): Promise<string> {
    const id = newId();
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed, is_sample) values (${id}, 'P', ${workspaceId}, true, ${isSample})`;
    return id;
  }

  async function orgMember(orgId: string, p: Person, role: string, deleted = false) {
    await sql`insert into org_membership (id, org_id, user_id, role, deleted_at) values (${newId()}, ${orgId}, ${p.app}, ${role}, ${deleted ? NOW.toISOString() : null})`;
  }

  // An org with its free pooled account and one workspace the person owns.
  async function freeWorkspace(tier = "free") {
    const owner = await person();
    const o = await org();
    const ba = await account(tier, o);
    const ws = await workspace(o, ba, owner);
    return { owner, org: o, account: ba, ws };
  }

  const headers = (p: Person, staff = false) => ({
    "content-type": "application/json",
    "x-app": p.app,
    "x-directus": p.directus,
    ...(staff ? { "x-staff": "1" } : {}),
  });

  const createProject = (p: Person, ws: string, staff = false) =>
    app.request(`/api/v2/workspaces/${ws}/projects`, {
      method: "POST",
      headers: headers(p, staff),
      body: JSON.stringify({ name: "New", language: "en" }),
    });

  const createOrg = (p: Person, staff = false) =>
    app.request("/api/v2/orgs", {
      method: "POST",
      headers: headers(p, staff),
      body: JSON.stringify({ name: "Mine" }),
    });

  const projectCount = async (ws: string) => {
    const [r] = await sql<{ n: number }[]>`
      select count(*)::int as n from project where workspace_id = ${ws} and deleted_at is null`;
    return r?.n ?? 0;
  };

  async function expectRefused(res: Response, limit: string): Promise<Detail> {
    expect(res.status).toBe(402);
    const body = (await res.json()) as { code: string; detail: Detail };
    expect(body.code).toBe("billing.tier_limit");
    expect(body.detail.error).toBe("FREE_TIER_LIMIT");
    expect(body.detail.limit).toBe(limit);
    return body.detail;
  }

  describe("customer workspace ownership", () => {
    const create = (
      user: Person,
      orgId: string,
      staff = false,
      confirmed = false,
      extra: object = {},
    ) =>
      app.request("/api/v2/workspaces", {
        method: "POST",
        headers: { ...headers(user, staff), ...(confirmed && { "x-confirmed": "1" }) },
        body: JSON.stringify({ name: "New workspace", org_id: orgId, ...extra }),
      });

    test("staff need confirmation and never acquire membership by creating a workspace", async () => {
      const actor = await person();
      const customer = await person();
      const orgId = await org();
      await account("changemaker", orgId);
      await orgMember(orgId, customer, "owner");
      const stale = await create(actor, orgId, true);
      expect(stale.status).toBe(403);
      expect(((await stale.json()) as { code: string }).code).toBe("staff.confirmation_required");
      expect(
        (
          await create(actor, orgId, true, true, {
            data_owner_email: actor.email,
            data_owner_org_name: "External",
            partner_agreement_accepted: true,
          })
        ).status,
      ).toBe(403);
      const created = await create(actor, orgId, true, true, { visibility: "private" });
      expect(created.status).toBe(200);
      const { id } = (await created.json()) as { id: string };
      const memberships =
        await sql`select user_id, role from workspace_membership where workspace_id = ${id} and deleted_at is null`;
      expect([...memberships]).toEqual([{ user_id: customer.app, role: "owner" }]);
      const rows = await sql`select created_by from workspace where org_id=${orgId}`;
      expect([...rows]).toEqual([{ created_by: actor.app }]);
      const log =
        await sql`select 1 from staff_audit_event where staff_user_id=${actor.directus} and target_id=${orgId} and action='workspace.create' and detail->>'workspace_id'=${id}`;
      expect(log).toHaveLength(1);
      expect((await createProject(actor, id, true)).status).toBe(403);
      expect((await createProject(actor, id)).status).toBe(403);
      expect((await createProject(customer, id)).status).toBe(200);
    });

    test("absent, deleted, staff and suspended owners cannot receive customer workspaces", async () => {
      const actor = await person();
      const customer = await person();
      const colleague = await person();
      const orgId = await org();
      await account("changemaker", orgId);
      const role = newId();
      await sql`insert into directus_roles (id,name) values (${role},'Administrator')`;
      await sql`update directus_users set role=${role} where id=${colleague.directus}`;
      await orgMember(orgId, colleague, "owner");
      await orgMember(orgId, customer, "owner", true);
      expect((await create(actor, orgId, true, true)).status).toBe(403);
      await sql`update org_membership set deleted_at=null where user_id=${customer.app}`;
      await sql`update directus_users set status='suspended' where id=${customer.directus}`;
      expect((await create(actor, orgId, true, true)).status).toBe(403);
      await sql`update directus_users set status='active' where id=${customer.directus}`;
      await sql`update org set deleted_at=now() where id=${orgId}`;
      expect((await create(actor, orgId, true, true)).status).toBe(403);
      expect(await sql`select 1 from workspace where org_id=${orgId}`).toHaveLength(0);
    });

    test("an organisation admin creating their own workspace still owns it", async () => {
      const manager = await person();
      const orgId = await org();
      await account("changemaker", orgId);
      await orgMember(orgId, manager, "admin");
      const created = await create(manager, orgId);
      expect(created.status).toBe(200);
      const { id } = (await created.json()) as { id: string };
      expect([
        ...(await sql`select user_id, role from workspace_membership where workspace_id = ${id}`),
      ]).toEqual([{ user_id: manager.app, role: "owner" }]);
    });
  });

  describe("projects", () => {
    test("the first project of a free account is created", async () => {
      const f = await freeWorkspace();
      const res = await createProject(f.owner, f.ws);
      expect(res.status).toBe(200);
      expect(await projectCount(f.ws)).toBe(1);
    });

    test("a second project is refused with the upgrade error", async () => {
      const f = await freeWorkspace();
      expect((await createProject(f.owner, f.ws)).status).toBe(200);
      const detail = await expectRefused(await createProject(f.owner, f.ws), "projects");
      expect(detail.used).toBe(1);
      expect(detail.cap).toBe(1);
      expect(await projectCount(f.ws)).toBe(1);
    });

    test("the cap counts across the pooled workspaces", async () => {
      const f = await freeWorkspace();
      const clientAccount = await account("free", null);
      const client = await workspace(f.org, clientAccount);
      await project(client);
      await expectRefused(await createProject(f.owner, f.ws), "projects");
      expect(await projectCount(f.ws)).toBe(0);
    });

    test("sample projects do not count", async () => {
      const f = await freeWorkspace();
      await project(f.ws, true);
      expect((await createProject(f.owner, f.ws)).status).toBe(200);
    });

    test("deleting the project frees the slot", async () => {
      const f = await freeWorkspace();
      const pid = await project(f.ws);
      await expectRefused(await createProject(f.owner, f.ws), "projects");
      await sql`update project set deleted_at = now() where id = ${pid}`;
      expect((await createProject(f.owner, f.ws)).status).toBe(200);
    });

    test("existing accounts with several projects keep them but cannot add", async () => {
      const f = await freeWorkspace();
      for (let i = 0; i < 3; i++) await project(f.ws);
      const detail = await expectRefused(await createProject(f.owner, f.ws), "projects");
      expect(detail.used).toBe(3);
      expect(await projectCount(f.ws)).toBe(3);
    });

    test("paid, pioneer and unknown tiers are untouched", async () => {
      for (const tier of ["changemaker", "pioneer", "mystery"]) {
        const f = await freeWorkspace(tier);
        for (let i = 0; i < 3; i++) expect((await createProject(f.owner, f.ws)).status).toBe(200);
        expect(await projectCount(f.ws)).toBe(3);
      }
    });

    test("a GTM reader cannot exceed project, workspace or organisation limits", async () => {
      const f = await freeWorkspace();
      await orgMember(f.org, f.owner, "owner");
      await project(f.ws);
      const send = (path: string, body: object) =>
        app.request(path, {
          method: "POST",
          headers: { ...headers(f.owner), "x-staff": "gtm" },
          body: JSON.stringify(body),
        });
      await expectRefused(
        await send(`/api/v2/workspaces/${f.ws}/projects`, { name: "New", language: "en" }),
        "projects",
      );
      await expectRefused(await send("/api/v2/orgs", { name: "Mine" }), "organisations");
      await expectRefused(
        await send("/api/v2/workspaces", { org_id: f.org, name: "New room" }),
        "workspaces",
      );
    });
    test("workspace operators are exempt", async () => {
      const f = await freeWorkspace();
      await project(f.ws);
      expect((await createProject(f.owner, f.ws, true)).status).toBe(200);
      expect(await projectCount(f.ws)).toBe(2);
    });

    test("concurrent creates on an empty free account: exactly one succeeds", async () => {
      const f = await freeWorkspace();
      const statuses = (
        await Promise.all(Array.from({ length: 5 }, () => createProject(f.owner, f.ws)))
      ).map((r) => r.status);
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(statuses.filter((s) => s === 402)).toHaveLength(4);
      expect(await projectCount(f.ws)).toBe(1);
    });
  });

  describe("organisations", () => {
    async function memberOf(tier: string | null, role: string) {
      const p = await person();
      const o = await org();
      if (tier) await account(tier, o);
      await orgMember(o, p, role);
      return { p, o };
    }

    test("an owner of a free org cannot create another", async () => {
      const { p } = await memberOf("free", "owner");
      await expectRefused(await createOrg(p), "organisations");
      const [r] = await sql<{ n: number }[]>`
        select count(*)::int as n from org_membership where user_id = ${p.app}`;
      expect(r?.n).toBe(1);
    });

    test("so can't an admin", async () => {
      const { p } = await memberOf("free", "admin");
      await expectRefused(await createOrg(p), "organisations");
    });

    test("a member of a free org can", async () => {
      const { p } = await memberOf("free", "member");
      expect((await createOrg(p)).status).toBe(200);
    });

    test("an owner of only paid or pioneer orgs can", async () => {
      const { p } = await memberOf("changemaker", "owner");
      const pioneer = await org();
      await account("pioneer", pioneer);
      await orgMember(pioneer, p, "owner");
      expect((await createOrg(p)).status).toBe(200);
    });

    test("the org's pooled account is its oldest live one", async () => {
      const p = await person();
      const o = await org();
      await sql`insert into billing_account (id, tier, org_id, created_at) values
        (${newId()}, 'changemaker', ${o}, '2026-01-01'),
        (${newId()}, 'free', ${o}, '2026-02-01')`;
      await orgMember(o, p, "owner");
      expect((await createOrg(p)).status).toBe(200);
    });

    test("a deleted org or a removed membership does not count", async () => {
      const { p, o } = await memberOf("free", "owner");
      await sql`update org set deleted_at = now() where id = ${o}`;
      const removed = await org();
      await account("free", removed);
      await orgMember(removed, p, "owner", true);
      expect((await createOrg(p)).status).toBe(200);
    });

    test("an org with no billing account does not count", async () => {
      const { p } = await memberOf(null, "owner");
      expect((await createOrg(p)).status).toBe(200);
    });

    test("the refusal names the blocking free org and its default workspace", async () => {
      const p = await person();
      const paid = await org();
      await workspace(paid, await account("changemaker", paid), p);
      await orgMember(paid, p, "owner");
      const f = await freeWorkspace();
      await sql`update workspace set is_default = true where id = ${f.ws}`;
      await workspace(f.org, f.account);
      await orgMember(f.org, p, "admin");
      const detail = (await expectRefused(await createOrg(p), "organisations")) as Detail & {
        org_id?: string;
        workspace_id?: string;
      };
      expect(detail.org_id).toBe(f.org);
      expect(detail.workspace_id).toBe(f.ws);
    });

    test("parallel creates by a new user: exactly one succeeds", async () => {
      const p = await person();
      const statuses = (await Promise.all(Array.from({ length: 5 }, () => createOrg(p)))).map(
        (r) => r.status,
      );
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(statuses.filter((s) => s === 402)).toHaveLength(4);
      const [r] = await sql<{ n: number }[]>`
        select count(*)::int as n from org_membership where user_id = ${p.app}`;
      expect(r?.n).toBe(1);
    });

    test("a user with no org can", async () => {
      expect((await createOrg(await person())).status).toBe(200);
    });

    test("workspace operators can create additional organisations", async () => {
      const { p } = await memberOf("free", "owner");
      expect((await createOrg(p, true)).status).toBe(200);
    });
  });
});
