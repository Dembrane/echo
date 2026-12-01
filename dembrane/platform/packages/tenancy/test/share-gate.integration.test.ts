import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { newId, PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { projectRoutes } from "@dembrane/projects";
import { Hono } from "hono";
import type postgres from "postgres";
import { MemoryJobSink } from "../src/jobs";
import { tenancyRoutes } from "../src/routes";
import { confirmOrgName } from "../src/service/orgs";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `tenancy_share_gate_${process.pid}`;

run("share gate across project creation, cloning, org rename, and unlock endpoint", () => {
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

    const accessStore = new DrizzleAccessStore(database.db);
    const access = new Access(accessStore);
    const jobs = new MemoryJobSink();
    const now = () => new Date("2026-11-30T12:00:00Z");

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
      if (err instanceof PlatformError) {
        return c.json(
          { code: err.code, detail: err.message, params: err.params },
          err.status as 400 | 403 | 404,
        );
      }
      throw err;
    });
    app.route(
      "/",
      tenancyRoutes({
        db: database.db,
        accessStore,
        jobs,
        dashboardUrl: "http://dashboard.test",
        inviteSecret: "h".repeat(32),
        now,
      }),
    );
    app.route(
      "/",
      projectRoutes({
        db: database.db,
        access,
        queue: { enqueue: async () => "job-1" },
        now,
        renameOrg: confirmOrgName,
      }),
    );
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
  });

  async function seedOrgWorkspace(opts: { name: string; confirmed: boolean }) {
    const orgId = newId();
    const wsId = newId();
    const billingId = newId();
    const ownerApp = newId();
    const ownerDirectus = newId();
    const editorApp = newId();
    const editorDirectus = newId();

    await sql`insert into directus_users (id, email) values
      (${ownerDirectus}, ${`owner-${ownerApp}@example.org`}),
      (${editorDirectus}, ${`editor-${editorApp}@example.org`})`;
    await sql`insert into app_user (id, email, directus_user_id) values
      (${ownerApp}, ${`owner-${ownerApp}@example.org`}, ${ownerDirectus}),
      (${editorApp}, ${`editor-${editorApp}@example.org`}, ${editorDirectus})`;
    await sql`insert into org (id, name, name_confirmed_at, created_at, updated_at)
      values (${orgId}, ${opts.name}, ${opts.confirmed ? "2026-11-01T00:00:00Z" : null}, now(), now())`;
    await sql`insert into billing_account (id, org_id, tier) values (${billingId}, ${orgId}, 'pro')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id) values (${wsId}, 'Main', ${orgId}, ${billingId})`;
    await sql`insert into org_membership (id, org_id, user_id, role, created_at, updated_at)
      values (${newId()}, ${orgId}, ${ownerApp}, 'owner', now(), now()),
             (${newId()}, ${orgId}, ${editorApp}, 'member', now(), now())`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, created_at, updated_at)
      values (${newId()}, ${wsId}, ${ownerApp}, 'admin', now(), now()),
             (${newId()}, ${wsId}, ${editorApp}, 'member', now(), now())`;

    return {
      orgId,
      wsId,
      ownerHeaders: {
        "x-app": ownerApp,
        "x-directus": ownerDirectus,
        "content-type": "application/json",
      },
      editorHeaders: {
        "x-app": editorApp,
        "x-directus": editorDirectus,
        "content-type": "application/json",
      },
    };
  }

  test("project creation and cloning set is_share_gate_pending according to org.name_confirmed_at", async () => {
    const unconfirmed = await seedOrgWorkspace({ name: "Alex's Organisation", confirmed: false });
    const confirmed = await seedOrgWorkspace({ name: "City of Utrecht", confirmed: true });

    // 1. Create under unconfirmed org -> locked
    const r1 = await app.request(`/api/v2/workspaces/${unconfirmed.wsId}/projects`, {
      method: "POST",
      headers: unconfirmed.ownerHeaders,
      body: JSON.stringify({ name: "Draft 1", language: "en" }),
    });
    expect(r1.status).toBe(200);
    const p1 = (await r1.json()) as { id: string };
    const [row1] = await sql`select is_share_gate_pending from project where id = ${p1.id}`;
    expect(row1?.is_share_gate_pending).toBe(true);

    // 2. Clone under unconfirmed org -> also locked (even if source were unlocked)
    await sql`update project set is_share_gate_pending = false where id = ${p1.id}`;
    const rClone1 = await app.request(`/api/projects/${p1.id}/clone`, {
      method: "POST",
      headers: unconfirmed.ownerHeaders,
      body: JSON.stringify({ name: "Clone 1" }),
    });
    expect(rClone1.status).toBe(200);
    const clone1Id = (await rClone1.json()) as string;
    const [cloneRow1] = await sql`select is_share_gate_pending from project where id = ${clone1Id}`;
    expect(cloneRow1?.is_share_gate_pending).toBe(true);

    // 3. Create and clone under confirmed org -> unlocked
    const r2 = await app.request(`/api/v2/workspaces/${confirmed.wsId}/projects`, {
      method: "POST",
      headers: confirmed.ownerHeaders,
      body: JSON.stringify({ name: "Open 1", language: "en" }),
    });
    expect(r2.status).toBe(200);
    const p2 = (await r2.json()) as { id: string };
    const [row2] = await sql`select is_share_gate_pending from project where id = ${p2.id}`;
    expect(row2?.is_share_gate_pending).toBe(false);

    const rClone2 = await app.request(`/api/projects/${p2.id}/clone`, {
      method: "POST",
      headers: confirmed.ownerHeaders,
      body: JSON.stringify({ name: "Clone 2" }),
    });
    expect(rClone2.status).toBe(200);
    const clone2Id = (await rClone2.json()) as string;
    const [cloneRow2] = await sql`select is_share_gate_pending from project where id = ${clone2Id}`;
    expect(cloneRow2?.is_share_gate_pending).toBe(false);
  });

  test("renaming an organisation in Org General settings stamps name_confirmed_at", async () => {
    const { orgId, wsId, ownerHeaders } = await seedOrgWorkspace({
      name: "My Organisation",
      confirmed: false,
    });

    const renameRes = await app.request(`/api/v2/orgs/${orgId}`, {
      method: "PATCH",
      headers: ownerHeaders,
      body: JSON.stringify({ name: "Civic Lab" }),
    });
    expect(renameRes.status).toBe(200);

    const [orgRow] = await sql`select name, name_confirmed_at from org where id = ${orgId}`;
    expect(orgRow?.name).toBe("Civic Lab");
    expect(orgRow?.name_confirmed_at).not.toBeNull();

    // New projects in that org now start unlocked.
    const createRes = await app.request(`/api/v2/workspaces/${wsId}/projects`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ name: "After Rename", language: "en" }),
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { id: string };
    const [projRow] = await sql`select is_share_gate_pending from project where id = ${created.id}`;
    expect(projRow?.is_share_gate_pending).toBe(false);
  });

  test("POST /api/v2/projects/:project_id/share-gate enforces org admin, validates legalWrite, and unlocks", async () => {
    const { orgId, wsId, ownerHeaders, editorHeaders } = await seedOrgWorkspace({
      name: "Sam's Organisation",
      confirmed: false,
    });

    const createRes = await app.request(`/api/v2/workspaces/${wsId}/projects`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ name: "Town Hall", language: "en" }),
    });
    expect(createRes.status).toBe(200);
    const { id: projectId } = (await createRes.json()) as { id: string };

    // Cannot bypass via PATCH /api/v2/bff/projects/:id
    const patchRes = await app.request(`/api/v2/bff/projects/${projectId}`, {
      method: "PATCH",
      headers: ownerHeaders,
      body: JSON.stringify({ is_share_gate_pending: false, name: "Town Hall Renamed" }),
    });
    expect(patchRes.status).toBe(200);
    const [stillLocked] =
      await sql`select is_share_gate_pending from project where id = ${projectId}`;
    expect(stillLocked?.is_share_gate_pending).toBe(true);

    // Non-admin workspace editor gets 403 share_gate.needs_org_admin
    const editorRes = await app.request(`/api/v2/projects/${projectId}/share-gate`, {
      method: "POST",
      headers: editorHeaders,
      body: JSON.stringify({ host_name: "Utrecht Housing" }),
    });
    expect(editorRes.status).toBe(403);
    expect((await editorRes.json()) as { code: string }).toMatchObject({
      code: "share_gate.needs_org_admin",
    });

    // Invalid legal basis (consent without privacy_policy_url) is rejected by legalWrite
    const badLegalRes = await app.request(`/api/v2/projects/${projectId}/share-gate`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ host_name: "Utrecht Housing", legal_basis: "consent" }),
    });
    expect(badLegalRes.status).toBe(400);

    // Org owner confirms host_name + valid consent privacy_policy_url -> unlocks
    const unlockRes = await app.request(`/api/v2/projects/${projectId}/share-gate`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({
        host_name: "Utrecht Housing",
        legal_basis: "consent",
        privacy_policy_url: "https://utrecht.example.org/privacy",
      }),
    });
    expect(unlockRes.status).toBe(200);
    const unlocked = (await unlockRes.json()) as {
      is_share_gate_pending: boolean;
      legal_basis: string;
      privacy_policy_url: string;
      _legal: { organiser_name: string | null };
    };
    expect(unlocked.is_share_gate_pending).toBe(false);
    expect(unlocked.legal_basis).toBe("consent");
    expect(unlocked.privacy_policy_url).toBe("https://utrecht.example.org/privacy");
    expect(unlocked._legal.organiser_name).toBe("Utrecht Housing");

    const [orgRow] = await sql`select name, name_confirmed_at from org where id = ${orgId}`;
    expect(orgRow?.name).toBe("Utrecht Housing");
    expect(orgRow?.name_confirmed_at).not.toBeNull();
  });
});
