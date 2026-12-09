import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { newId, PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Notifier } from "@dembrane/notifications";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { MemoryJobSink, tenancyRoutes } from "@dembrane/tenancy";
import { Hono } from "hono";
import { type AccountApiDeps, accountRoutes } from "../src/routes";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `account_onboarding_share_gate_${process.pid}`;

run("onboarding share gate arming for default vs explicit organisation names", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: ReturnType<typeof connect>;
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
    const deps = {
      db: database.db,
      access: new Access(accessStore),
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
    app.route("/", accountRoutes(deps));
    app.route(
      "/",
      tenancyRoutes({
        db: database.db,
        accessStore,
        jobs: new MemoryJobSink(),
        dashboardUrl: "http://dashboard.test",
        inviteSecret: "h".repeat(32),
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

  async function seedNewUser(email: string, firstName: string | null = null) {
    const directusId = newId();
    await sql`insert into directus_users (id, email, first_name) values (${directusId}, ${email}, ${firstName})`;
    await sql`insert into auth_user (id, email, email_verified, name) values (${directusId}, ${email}, true, ${email})`;
    return directusId;
  }

  test("posting prefilled 'Jane's Organisation' through onboarding leaves name_confirmed_at null and never holds the first project", async () => {
    const directusId = await seedNewUser("jane@example.org", "Jane");

    const onboardRes = await app.request("/api/v2/onboarding/complete", {
      method: "POST",
      headers: { "x-directus": directusId, "content-type": "application/json" },
      body: JSON.stringify({ org_name: "Jane's Organisation" }),
    });
    expect(onboardRes.status).toBe(200);
    const onboarded = (await onboardRes.json()) as {
      org_id: string;
      workspace_id: string;
    };

    const [orgRow] =
      await sql`select name, name_confirmed_at from org where id = ${onboarded.org_id}`;
    expect(orgRow?.name).toBe("Jane's Organisation");
    expect(orgRow?.name_confirmed_at).toBeNull();

    const [appUser] =
      await sql`select id from app_user where directus_user_id = ${directusId} limit 1`;
    expect(appUser?.id).toBeTruthy();

    const createRes = await app.request(`/api/v2/workspaces/${onboarded.workspace_id}/projects`, {
      method: "POST",
      headers: {
        "x-directus": directusId,
        "x-app": String(appUser?.id),
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "First project", language: "en" }),
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { id: string };
    // The default basis shows a notice that names no host, so nothing waits for the name.
    const [projRow] = await sql`select is_share_gate_pending from project where id = ${created.id}`;
    expect(projRow?.is_share_gate_pending).toBe(false);

    // Consent names the host, which would hold the link while SHARE_GATE_ON in @dembrane/projects
    // is true. It is off, so the project shares at once; this expects true when it is back on.
    const consentRes = await app.request(`/api/v2/workspaces/${onboarded.workspace_id}/settings`, {
      method: "PATCH",
      headers: {
        "x-directus": directusId,
        "x-app": String(appUser?.id),
        "content-type": "application/json",
      },
      body: JSON.stringify({
        legal_basis: "consent",
        privacy_policy_url: "https://example.org/privacy",
      }),
    });
    expect(consentRes.status).toBe(200);
    const [heldRow] = await sql`select is_share_gate_pending from project where id = ${created.id}`;
    expect(heldRow?.is_share_gate_pending).toBe(false);
  });

  test("posting a custom organisation name through onboarding stamps name_confirmed_at and leaves first project unlocked", async () => {
    const directusId = await seedNewUser("utrecht@example.org");

    const onboardRes = await app.request("/api/v2/onboarding/complete", {
      method: "POST",
      headers: { "x-directus": directusId, "content-type": "application/json" },
      body: JSON.stringify({ org_name: "City of Utrecht" }),
    });
    expect(onboardRes.status).toBe(200);
    const onboarded = (await onboardRes.json()) as {
      org_id: string;
      workspace_id: string;
    };

    const [orgRow] =
      await sql`select name, name_confirmed_at from org where id = ${onboarded.org_id}`;
    expect(orgRow?.name).toBe("City of Utrecht");
    expect(orgRow?.name_confirmed_at).not.toBeNull();

    const [appUser] =
      await sql`select id from app_user where directus_user_id = ${directusId} limit 1`;
    // Consent is the basis that names the host, so it is the one a confirmed name must open.
    await sql`update workspace set legal_basis = 'consent', privacy_policy_url = 'https://example.org/privacy'
      where id = ${onboarded.workspace_id}`;
    const createRes = await app.request(`/api/v2/workspaces/${onboarded.workspace_id}/projects`, {
      method: "POST",
      headers: {
        "x-directus": directusId,
        "x-app": String(appUser?.id),
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "Unlocked project", language: "en" }),
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { id: string };
    const [projRow] = await sql`select is_share_gate_pending from project where id = ${created.id}`;
    expect(projRow?.is_share_gate_pending).toBe(false);
  });

  test("a typed name that only looks like a default ('Women's Organisation') still confirms the org", async () => {
    const directusId = await seedNewUser("kim@example.org", "Kim");
    const onboardRes = await app.request("/api/v2/onboarding/complete", {
      method: "POST",
      headers: { "x-directus": directusId, "content-type": "application/json" },
      body: JSON.stringify({ org_name: "Women's Organisation" }),
    });
    expect(onboardRes.status).toBe(200);
    const { org_id } = (await onboardRes.json()) as { org_id: string };
    const [orgRow] = await sql`select name, name_confirmed_at from org where id = ${org_id}`;
    expect(orgRow?.name).toBe("Women's Organisation");
    expect(orgRow?.name_confirmed_at).not.toBeNull();
  });

  test("a code sign-in with no name gets the email default, unconfirmed", async () => {
    const directusId = await seedNewUser("sam@example.org");
    const onboardRes = await app.request("/api/v2/onboarding/complete", {
      method: "POST",
      headers: { "x-directus": directusId, "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(onboardRes.status).toBe(200);
    const { org_id } = (await onboardRes.json()) as { org_id: string };
    const [orgRow] = await sql`select name, name_confirmed_at from org where id = ${org_id}`;
    expect(orgRow?.name).toBe("sam's Organisation");
    expect(orgRow?.name_confirmed_at).toBeNull();
  });
});
