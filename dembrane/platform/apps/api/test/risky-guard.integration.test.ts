import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { Access, DrizzleAccessStore, DrizzleStaffAudit } from "@dembrane/access";
import { accountRoutes } from "@dembrane/account";
import { auditTrail } from "@dembrane/audit";
import { type CredentialCheck, createAuth, signInSetup } from "@dembrane/auth";
import { newId } from "@dembrane/core";
import { createDb, migrate, schema } from "@dembrane/db";
import { destructionRoutes } from "@dembrane/destruction";
import { createLogger } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { MemoryJobSink, tellOwnersOf, tenancyRoutes } from "@dembrane/tenancy";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import postgres from "postgres";
import type { Deps, Env } from "../src/deps";
import { auditMiddleware } from "../src/middleware/audit";
import { onError } from "../src/middleware/errors";
import { session } from "../src/middleware/session";
import { principalLookup } from "../src/principals";

// Every action that lowers security for everyone or destroys data for good, through real
// sign-in: refused for an old sign-in, a wrong typed name and a bearer token, taken otherwise.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `risky_guard_${process.pid}`;

type Json = ReturnType<typeof JSON.parse>;

const DASHBOARD = "http://localhost:5173";
const API = "http://localhost:8080";
const PASSWORD = "a-long-enough-password";
const DOMAIN = "voorbeeldstad.example";

/** What the stand-in for Microsoft was asked, and what it answers. */
const asked: string[] = [];
let microsoft: CredentialCheck = "ok";

run("the guard on risky actions", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let app: Hono<Env>;
  let sql: postgres.Sql;
  const jobs = new MemoryJobSink();
  const logger = createLogger({ level: "silent", service: "test", release: "test", env: "test" });

  const orgId = newId();
  const workspaceId = newId();
  const gone = newId();
  const owner = { id: newId(), appUserId: newId(), email: `owner@${DOMAIN}` };
  const second = { id: newId(), appUserId: newId(), email: `second@${DOMAIN}` };
  const manager = { id: newId(), appUserId: newId(), email: "admin@elsewhere.example" };
  /** The signed-in dashboard's cookie, and the same session as a bearer token. */
  let cookie = "";
  let token = "";

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    sql = postgres(url, { max: 2, onnotice: () => {} });
    const db = database.db;
    const auth = createAuth({
      db,
      secret: "x".repeat(48),
      baseURL: API,
      trustedOrigins: [DASHBOARD],
      secureCookies: false,
      defaultDirectusRoleId: null,
      sendCode: async () => {},
    });
    const deps = {
      auth,
      db,
      logger,
      principalFor: principalLookup(db),
      audit: auditTrail(db, logger),
      limiter: new RateLimiter(new MemoryRateCounter()),
      config: { http: { publicUrl: API }, auth: {} },
    } as unknown as Deps;
    app = new Hono<Env>();
    app.onError(onError);
    app.use("/api/*", auditMiddleware(deps));
    app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
    app.use("/api/*", session(deps));
    const accessStore = new DrizzleAccessStore(db);
    app.route(
      "/",
      tenancyRoutes({
        db,
        accessStore,
        jobs,
        dashboardUrl: DASHBOARD,
        inviteSecret: "invite-secret-for-tests",
        // Microsoft is never asked: the tenant exists and takes whatever the test says.
        signIn: {
          ...signInSetup(auth, { txtRecords: async () => [] }),
          tenant: async () => "found" as const,
          credentials: async (app) => {
            asked.push(app.clientId);
            return microsoft;
          },
        },
      }),
    );
    app.route(
      "/",
      destructionRoutes({
        db,
        access: new Access(accessStore),
        accessStore,
        jobs: { enqueue: async () => newId() } as never,
        mode: "execute",
        backupRetentionDays: 7,
        onWorkspaceRestored: async () => {},
        now: () => new Date(),
        dashboardUrl: DASHBOARD,
        onDestroyedByHand: (org, name, by) =>
          tellOwnersOf(db, jobs, org, { what: "deleted", name }, by),
      }),
    );
    app.route(
      "/",
      accountRoutes({
        db,
        staffAudit: new DrizzleStaffAudit(db),
        onRetentionShortened: (org: string, months: number, by: string) =>
          tellOwnersOf(db, jobs, org, { what: "retention", months }, by),
        config: {
          http: { dashboardUrl: DASHBOARD },
          account: {},
          files: {},
        },
      } as never),
    );

    await sql`insert into org (id, name) values (${orgId}, 'Gemeente Voorbeeldstad')`;
    const hash = await Bun.password.hash(PASSWORD, { algorithm: "argon2id" });
    for (const [who, role] of [
      [owner, "owner"],
      [second, "owner"],
      [manager, "admin"],
    ] as const) {
      await db.insert(schema.directus_users).values({
        id: who.id,
        email: who.email,
        status: "active",
        provider: "default",
      });
      await db.insert(schema.auth_user).values({
        id: who.id,
        email: who.email,
        name: who.email,
        emailVerified: true,
      });
      await db.insert(schema.auth_account).values({
        id: newId(),
        userId: who.id,
        accountId: who.id,
        providerId: "credential",
        password: hash,
      });
      await db.insert(schema.app_user).values({
        id: who.appUserId,
        directus_user_id: who.id,
        email: who.email,
        display_name: who.email,
      });
      await db
        .insert(schema.org_membership)
        .values({ id: newId(), org_id: orgId, user_id: who.appUserId, role });
    }
    const signedIn = await app.request(`${API}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: DASHBOARD },
      body: JSON.stringify({ email: manager.email, password: PASSWORD }),
    });
    expect(signedIn.status).toBe(200);
    cookie = signedIn.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    token = signedIn.headers.get("set-auth-token") as string;
    expect(token).toBeTruthy();
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
  });

  beforeEach(async () => {
    await age(0);
    jobs.jobs.length = 0;
  });

  /** Moves the sign-in of every session back by this many minutes. */
  const age = (minutes: number) =>
    sql`update auth_session set created_at = now() - make_interval(mins => ${minutes}::int)`;

  const send = async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = { cookie },
  ): Promise<{ status: number; body: Json }> => {
    const res = await app.request(`${API}${path}`, {
      method,
      headers: { "content-type": "application/json", origin: DASHBOARD, ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  /**
   * The refusals every guarded endpoint shares, then the success. `unchanged` reads what the
   * request would change, so a refusal that still wrote something fails here.
   */
  const guarded = async (
    method: string,
    path: string,
    body: Record<string, unknown>,
    word: string,
    unchanged: () => Promise<unknown>,
  ) => {
    const before = await unchanged();
    const right = { ...body, confirm: word };
    await age(11);
    expect((await send(method, path, right)).body.code).toBe("auth.sign_in_again");
    await age(9);
    for (const confirm of [undefined, "", word.toUpperCase(), `${word} `, "something else"])
      expect((await send(method, path, { ...body, confirm })).body.code).toBe(
        "request.confirmation_mismatch",
      );
    await age(0);
    const bearer = { authorization: `Bearer ${token}` };
    // A bearer token is refused alone, and beside a cookie it would override.
    for (const headers of [bearer, { ...bearer, cookie }]) {
      const res = await send(method, path, right, headers);
      expect([res.status, res.body.code]).toEqual([403, "auth.browser_only"]);
    }
    const elsewhere = { cookie, origin: "https://elsewhere.example" };
    expect((await send(method, path, right, elsewhere)).status).toBe(403);
    expect(await unchanged()).toEqual(before);
    expect(jobs.jobs).toEqual([]);

    const done = await send(method, path, right);
    expect(done.status).toBeLessThan(300);
    expect(await unchanged()).not.toEqual(before);
    return done;
  };

  // ---- Microsoft sign-in ----

  const base = `/api/v2/orgs/${orgId}/sign-in`;

  /** A connection with these verified domains, required or not. */
  const connect = async (o: { domains?: string[]; enforced?: boolean; backup?: boolean } = {}) => {
    await sql`delete from org_sso_domain where org_id = ${orgId}`;
    await sql`delete from org_sso_connection where org_id = ${orgId}`;
    await database.db.insert(schema.org_sso_connection).values({
      orgId,
      tenantId: newId(),
      clientId: newId(),
      clientSecretEnc: "sealed",
      secretLast4: "0001",
      enforced: o.enforced ?? false,
      ownersKeepPassword: o.backup ?? true,
      createdBy: manager.appUserId,
      updatedBy: manager.appUserId,
    });
    const ids: string[] = [];
    for (const [i, domain] of (o.domains ?? [DOMAIN]).entries()) {
      const id = newId();
      ids.push(id);
      await database.db.insert(schema.org_sso_domain).values({
        id,
        orgId,
        domain,
        token: newId(),
        createdBy: manager.appUserId,
        createdAt: new Date(Date.now() - 1000 * (10 - i)),
        verifiedAt: new Date(),
      });
    }
    jobs.jobs.length = 0;
    return ids;
  };

  const state = async () => ({
    connection: await database.db
      .select({
        tenant: schema.org_sso_connection.tenantId,
        client: schema.org_sso_connection.clientId,
        enforced: schema.org_sso_connection.enforced,
        backup: schema.org_sso_connection.ownersKeepPassword,
      })
      .from(schema.org_sso_connection)
      .where(eq(schema.org_sso_connection.orgId, orgId)),
    domains: (
      await database.db
        .select()
        .from(schema.org_sso_domain)
        .where(eq(schema.org_sso_domain.orgId, orgId))
    ).map((d) => [d.domain, d.verifiedAt !== null]),
  });

  /** Who got an email, and its subject. */
  const emailed = () =>
    jobs.jobs
      .filter((j) => j.name === "tenancy.email")
      .map((j) => j.payload as { to: string; subject: string })
      .map((m) => [m.to, m.subject])
      .sort();
  const bothOwners = (subject: string) => [
    [owner.email, subject],
    [second.email, subject],
  ];
  const NOT_REQUIRED = "Microsoft sign-in is no longer required";

  const ORG = "Gemeente Voorbeeldstad";

  test("stopping the requirement, and every owner is emailed", async () => {
    await connect({ enforced: true });
    await guarded("PUT", `${base}/enforce`, { enforced: false }, DOMAIN, state);
    expect(emailed()).toEqual(bothOwners(NOT_REQUIRED));
  });

  test("with several verified domains the organisation's name is typed", async () => {
    await connect({ enforced: true, domains: [DOMAIN, "later.example"] });
    expect((await send("GET", base)).body.confirm_word).toBe(ORG);
    const oldest = await send("PUT", `${base}/enforce`, { enforced: false, confirm: DOMAIN });
    expect(oldest.body.code).toBe("request.confirmation_mismatch");
    await guarded("PUT", `${base}/enforce`, { enforced: false }, ORG, state);
  });

  test("removing the owners' backup, and every owner is emailed", async () => {
    await connect({ enforced: true });
    await guarded("PUT", `${base}/enforce`, { owners_keep_password: false }, DOMAIN, state);
    expect(emailed()).toEqual(bothOwners("The owners' backup for Microsoft sign-in was removed"));
  });

  test("the backup decides nothing while Microsoft is not required, so it is one step", async () => {
    await connect({ enforced: false });
    const res = await send("PUT", `${base}/enforce`, { owners_keep_password: false });
    expect(res.status).toBe(200);
    expect(res.body.connection.owners_keep_password).toBe(false);
  });

  // ---- the app registration's details ----

  const details = async (over: Record<string, string> = {}) => {
    const [c] = (await state()).connection;
    return {
      tenant_id: c?.tenant as string,
      client_id: c?.client as string,
      client_secret: "a-new-secret-value-0002",
      ...over,
    };
  };

  test.each(["client_id", "tenant_id"])(
    "a new %s while Microsoft is required, and every owner is emailed",
    async (field) => {
      await connect({ enforced: true });
      const body = await details({ [field]: newId() });
      await guarded("PUT", base, body, DOMAIN, state);
      expect((await state()).connection[0]?.enforced).toBe(false);
      expect(emailed()).toEqual(bothOwners("The Microsoft app details were changed"));
    },
  );

  test("a new secret alone keeps the requirement, so it is one step", async () => {
    await connect({ enforced: true });
    await age(60);
    const res = await send("PUT", base, await details());
    expect(res.status).toBe(200);
    expect(res.body.connection.enforced).toBe(true);
    expect(emailed()).toEqual([]);
  });

  test("the guard on new app details comes before Microsoft is asked", async () => {
    await connect({ enforced: true });
    const before = await state();
    const body = { ...(await details({ client_id: newId() })), confirm: DOMAIN };
    asked.length = 0;
    await age(11);
    expect((await send("PUT", base, body)).body.code).toBe("auth.sign_in_again");
    await age(0);
    expect((await send("PUT", base, { ...body, confirm: "else" })).body.code).toBe(
      "request.confirmation_mismatch",
    );
    expect(asked).toEqual([]);
    microsoft = "wrong_secret";
    expect((await send("PUT", base, body)).body.code).toBe("sso.secret_refused");
    microsoft = "ok";
    expect(asked).toEqual([body.client_id]);
    expect(await state()).toEqual(before);
    expect(emailed()).toEqual([]);
  });

  test("new app details while nothing is required are one step", async () => {
    await connect();
    await age(60);
    const res = await send("PUT", base, await details({ client_id: newId() }));
    expect(res.status).toBe(200);
    expect(emailed()).toEqual([]);
  });

  // ---- removing ----

  test("removing the last verified domain while required", async () => {
    const [id] = await connect({ enforced: true });
    // A DELETE carries no confirmation, so it cannot do this, whatever it sends.
    for (const body of [undefined, { confirm: DOMAIN }])
      expect((await send("DELETE", `${base}/domains/${id}`, body)).body.code).toBe(
        "request.confirmation_mismatch",
      );
    await guarded("POST", `${base}/domains/${id}/remove`, {}, DOMAIN, state);
    expect(emailed()).toEqual(bothOwners(`${DOMAIN} was removed from Microsoft sign-in`));
  });

  test("the last verified domain goes in one step while nothing is required", async () => {
    const [id] = await connect();
    await age(60);
    expect((await send("DELETE", `${base}/domains/${id}`)).status).toBe(200);
    expect(emailed()).toEqual([]);
  });

  test("with two verified domains, removing one stays one step", async () => {
    const [first] = await connect({ enforced: true, domains: [DOMAIN, "later.example"] });
    await age(60);
    const res = await send("DELETE", `${base}/domains/${first}`);
    expect(res.status).toBe(200);
    expect(res.body.confirm_word).toBe("later.example");
    expect(emailed()).toEqual([]);
  });

  test("removing the connection while required", async () => {
    await connect({ enforced: true, domains: [DOMAIN, "later.example"] });
    expect((await send("DELETE", base, { confirm: ORG })).body.code).toBe(
      "request.confirmation_mismatch",
    );
    await guarded("POST", `${base}/remove`, {}, ORG, state);
    expect(emailed()).toEqual(bothOwners("The Microsoft connection was removed"));
  });

  test("a connection goes in one step while nothing is required", async () => {
    await connect();
    await age(60);
    expect((await send("DELETE", base)).status).toBe(200);
    expect(emailed()).toEqual([]);
  });

  test("the impact counts the owners the backup lets in", async () => {
    await connect({ enforced: true });
    await sql`update auth_user set two_factor_enabled = true where id = ${owner.id}`;
    const res = await send("GET", `${base}/impact`);
    expect(res.body).toMatchObject({ accounts: 2, owners_with_backup: 1 });
  });

  // ---- permanent deletion ----

  const record = async (type: string, id: string) =>
    (
      await sql`select status from destruction_record
        where object_type = ${type} and object_id = ${id}`
    )[0]?.status ?? null;

  const workspace = async (id: string, name: string, deletedAt: Date | null) => {
    const billing = newId();
    await sql`insert into billing_account (id, tier) values (${billing}, 'changemaker')`;
    await sql`insert into workspace (id, org_id, name, billing_account_id, deleted_at)
      values (${id}, ${orgId}, ${name}, ${billing}, ${deletedAt})`;
  };

  test("deleting a workspace for good, its contents counted first", async () => {
    const projectId = newId();
    await workspace(gone, "Pilot 2025", new Date());
    await sql`insert into project (id, name, workspace_id, directus_user_id,
        is_conversation_allowed, language, deleted_at)
      values (${projectId}, 'Plein', ${gone}, ${manager.id}, true, 'nl', now())`;
    for (const _ of [1, 2])
      await sql`insert into conversation (id, project_id, deleted_at)
        values (${newId()}, ${projectId}, now())`;
    await sql`insert into project_report (project_id, kind, status)
      values (${projectId}, 'report', 'published')`;
    const org = `/api/v2/orgs/${orgId}/deletion`;
    const list = await send("GET", `${org}/workspaces`);
    expect(list.body.items[0].contents).toEqual({ projects: 1, conversations: 2, reports: 1 });
    await guarded("POST", `${org}/workspaces/${gone}/destroy`, {}, "Pilot 2025", () =>
      record("workspace", gone),
    );
    expect(emailed()).toEqual(bothOwners("Pilot 2025 was deleted permanently"));
  });

  test("deleting a project and a conversation for good, by their names", async () => {
    await workspace(workspaceId, "Team", null);
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${newId()}, ${workspaceId}, ${manager.appUserId}, 'admin', 'direct')`;
    const projectId = newId();
    const live = newId();
    const conversationId = newId();
    await sql`insert into project (id, name, workspace_id, directus_user_id,
        is_conversation_allowed, language, deleted_at)
      values (${projectId}, 'Kade', ${workspaceId}, ${manager.id}, true, 'nl', now()),
        (${live}, 'Markt', ${workspaceId}, ${manager.id}, true, 'nl', null)`;
    await sql`insert into conversation (id, project_id, participant_name, deleted_at)
      values (${conversationId}, ${live}, 'Piet Voorbeeld', now())`;
    const path = `/api/v2/workspaces/${workspaceId}/deletion/destroy`;
    await sql`insert into conversation (id, project_id, deleted_at)
      values (${newId()}, ${projectId}, now())`;
    const list = await send("GET", `/api/v2/workspaces/${workspaceId}/deletion/recently-deleted`);
    const items = list.body.items as { id: string; contents?: unknown }[];
    expect(items.find((i) => i.id === projectId)?.contents).toEqual({
      conversations: 1,
      reports: 0,
    });
    expect(items.find((i) => i.id === conversationId)?.contents).toBeUndefined();
    await guarded("POST", path, { type: "project", id: projectId }, "Kade", () =>
      record("project", projectId),
    );
    expect(emailed()).toEqual(bothOwners("Kade was deleted permanently"));
    jobs.jobs.length = 0;
    await guarded(
      "POST",
      path,
      { type: "conversation", id: conversationId },
      "Piet Voorbeeld",
      () => record("conversation", conversationId),
    );
    // A conversation's name is often a participant's, so owners are told of it without one.
    expect(emailed()).toEqual(bothOwners("A conversation was deleted permanently"));
    const notices = await sql`select title, message, params from notification
      where event_code = 'DATA_DESTROYED'`;
    expect(JSON.stringify([jobs.jobs, notices])).not.toContain("Piet");
  });

  // ---- audit log retention ----

  test("keeping the audit log shorter; keeping it longer stays one step", async () => {
    const path = `/api/v2/orgs/${orgId}/audit-retention`;
    await age(60);
    const longer = await send("PUT", path, { months: 18 });
    expect(longer.status).toBe(200);
    expect(longer.body.months).toBe(18);
    expect(emailed()).toEqual([]);
    // The database stamps recorded_at itself, so old entries need its guard off.
    await sql`alter table audit_event disable trigger audit_event_guard_rows`;
    for (const months of [2, 13, 17])
      await sql`insert into audit_event (id, event_id, occurred_at, recorded_at, org_id,
          actor_kind, action, status, result, host, application)
        values (${newId()}, ${newId()}, now(), now() - make_interval(months => ${months}::int),
          ${orgId}, 'system', 'org.update', 200, 'ok', 'api.test', 'api')`;
    await sql`alter table audit_event enable trigger audit_event_guard_rows`;
    const preview = await send("GET", `${path}/preview?months=12`);
    expect(preview.body).toMatchObject({ entries: 2, confirm_word: "Gemeente Voorbeeldstad" });
    const before = new Date(preview.body.before).getTime();
    expect(Math.abs(Date.now() - before - 365 * 86_400_000)).toBeLessThan(3 * 86_400_000);
    await guarded(
      "PUT",
      path,
      { months: 12 },
      "Gemeente Voorbeeldstad",
      async () => (await sql`select months from audit_retention where org_id = ${orgId}`)[0],
    );
    expect(emailed()).toEqual(bothOwners("Audit log entries are now kept for 12 months"));
  });
});
