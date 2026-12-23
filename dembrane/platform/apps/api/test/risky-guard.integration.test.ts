import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Access, DrizzleAccessStore, DrizzleStaffAudit } from "@dembrane/access";
import { accountRoutes } from "@dembrane/account";
import { mintStaffKey } from "@dembrane/accounts";
import { auditTrail } from "@dembrane/audit";
import { type CredentialCheck, createAuth, signInSetup } from "@dembrane/auth";
import { newId } from "@dembrane/core";
import { createDb, migrate, schema } from "@dembrane/db";
import { destructionRoutes } from "@dembrane/destruction";
import { MemoryMailer } from "@dembrane/mail";
import { createLogger } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { privacyRoutes, staffRoutes } from "@dembrane/staff";
import { FilesystemStorage } from "@dembrane/storage";
import { MemoryJobSink, stopRequiringSignIn, tellOwnersOf, tenancyRoutes } from "@dembrane/tenancy";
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
  /** Set while the mail queue refuses everything. */
  let queueDown = false;
  /** What the notices about deleting and keeping data go through. */
  const sink: typeof jobs = Object.assign(Object.create(jobs), {
    enqueue: async (...args: Parameters<typeof jobs.enqueue>) => {
      if (queueDown) throw new Error("queue down");
      await jobs.enqueue(...args);
    },
  });
  const logger = createLogger({ level: "silent", service: "test", release: "test", env: "test" });

  const orgId = newId();
  const workspaceId = newId();
  const gone = newId();
  const owner = { id: newId(), appUserId: newId(), email: `owner@${DOMAIN}` };
  const second = { id: newId(), appUserId: newId(), email: `second@${DOMAIN}` };
  const manager = { id: newId(), appUserId: newId(), email: "admin@elsewhere.example" };
  /** Dembrane support, in no organisation here; their browser and an API key of theirs. */
  const support = { id: newId(), email: "support@dembrane.example" };
  let supportCookie = "";
  let supportKey = "";
  /** Sam's key, which opens tickets and has nothing to do with data subject requests. */
  let samKey = "";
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
        since: new Date(0),
        backupRetentionDays: 7,
        onWorkspaceRestored: async () => {},
        now: () => new Date(),
        dashboardUrl: DASHBOARD,
        onDestroyedByHand: (tx, org, name, by) =>
          tellOwnersOf(tx, sink, org, { what: "deleted", name }, by),
        onGraceShortened: (tx, org, days, by) =>
          tellOwnersOf(tx, sink, org, { what: "grace", days }, by),
      }),
    );
    app.route(
      "/",
      staffRoutes({
        db,
        staffAudit: new DrizzleStaffAudit(db),
        billing: {} as never,
        mailer: new MemoryMailer(),
        logger,
        config: { http: { dashboardUrl: DASHBOARD } },
        signIn: { stopRequiring: (org, now) => stopRequiringSignIn(db, jobs, org, now) },
      }),
    );
    const files = new FilesystemStorage(
      mkdtempSync(join(tmpdir(), "risky-guard-")),
      "http://files.test",
    );
    app.route(
      "/",
      privacyRoutes({
        db,
        staffAudit: new DrizzleStaffAudit(db),
        files,
        audio: files,
        audioKeyOf: (path) => path,
        logger,
        config: { http: { dashboardUrl: DASHBOARD } },
      }),
    );
    app.route(
      "/",
      accountRoutes({
        db,
        staffAudit: new DrizzleStaffAudit(db),
        onRetentionShortened: (tx: never, org: string, months: number, by: string) =>
          tellOwnersOf(tx, sink, org, { what: "retention", months }, by),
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
    const [role] = await db
      .insert(schema.directus_roles)
      .values({ id: newId(), name: "Administrator" })
      .returning();
    await db.insert(schema.directus_users).values({
      id: support.id,
      email: support.email,
      status: "active",
      provider: "default",
      role: role?.id,
    });
    await db.insert(schema.auth_user).values({
      id: support.id,
      email: support.email,
      name: support.email,
      emailVerified: true,
    });
    await db.insert(schema.auth_account).values({
      id: newId(),
      userId: support.id,
      accountId: support.id,
      providerId: "credential",
      password: hash,
    });
    const logIn = async (email: string) => {
      const res = await app.request(`${API}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: DASHBOARD },
        body: JSON.stringify({ email, password: PASSWORD }),
      });
      expect(res.status).toBe(200);
      const jar = res.headers
        .getSetCookie()
        .map((line) => line.split(";")[0])
        .join("; ");
      return { jar, token: res.headers.get("set-auth-token") as string };
    };
    ({ jar: cookie, token } = await logIn(manager.email));
    expect(token).toBeTruthy();
    supportCookie = (await logIn(support.email)).jar;
    supportKey = (await mintStaffKey(db, support.email, "guard-test")).key;
    samKey = (
      await mintStaffKey(db, support.email, "guard-test-sam", {
        scope: ["staff:accounts", "staff:support_open"],
      })
    ).key;
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
  });

  beforeEach(async () => {
    await age(0);
    jobs.jobs.length = 0;
    queueDown = false;
  });

  /** Moves the sign-in of every session back by this many minutes. */
  const age = (minutes: number) =>
    sql`update auth_session set created_at = now() - make_interval(mins => ${minutes}::int)
      where user_agent is null or user_agent not like 'staff-api-key:%'`;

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
    // Spaces around the word are forgiven; so is the case of a domain, and only of a domain.
    const wrong = [undefined, "", `${word}x`, "something else"];
    if (!/^[a-z0-9.-]+\.[a-z]+$/.test(word)) wrong.push(word.toUpperCase());
    for (const confirm of wrong)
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

  test("a second verified domain does not open a one-step way out of the first", async () => {
    // The review's two steps: verify a domain of one's own, then drop the one with people.
    const [first] = await connect({ enforced: true, domains: [DOMAIN, "own.example"] });
    await age(60);
    for (const [method, path] of [
      ["DELETE", `${base}/domains/${first}`],
      ["POST", `${base}/domains/${first}/remove`],
    ] as const)
      expect((await send(method, path)).status).toBeGreaterThanOrEqual(400);
    expect((await state()).domains).toHaveLength(2);
    // The organisation's name is for the whole connection; one domain is typed as itself.
    await age(0);
    const named = await send("POST", `${base}/domains/${first}/remove`, { confirm: ORG });
    expect(named.body.code).toBe("request.confirmation_mismatch");
    await guarded("POST", `${base}/domains/${first}/remove`, {}, DOMAIN, state);
    expect((await state()).connection[0]?.enforced).toBe(true);
    expect(emailed()).toEqual(bothOwners(`${DOMAIN} was removed from Microsoft sign-in`));
  });

  test("a domain that is not verified goes in one step while required", async () => {
    await connect({ enforced: true });
    const id = newId();
    await database.db.insert(schema.org_sso_domain).values({
      id,
      orgId,
      domain: "waiting.example",
      token: newId(),
      createdBy: manager.appUserId,
    });
    await age(60);
    expect((await send("DELETE", `${base}/domains/${id}`)).status).toBe(200);
    expect(emailed()).toEqual([]);
  });

  test("the typed domain is read without its case and surrounding spaces", async () => {
    await connect({ enforced: true });
    const confirm = `  ${DOMAIN.toUpperCase()} `;
    const res = await send("PUT", `${base}/enforce`, { enforced: false, confirm });
    expect(res.status).toBe(200);
  });

  test("a typed name is read without surrounding spaces, but with its case", async () => {
    await connect({ enforced: true, domains: [DOMAIN, "later.example"] });
    const put = (confirm: string) => send("PUT", `${base}/enforce`, { enforced: false, confirm });
    expect((await put(ORG.toLowerCase())).body.code).toBe("request.confirmation_mismatch");
    expect((await put(` ${ORG}  `)).status).toBe(200);
  });

  test.each([
    ["'s-Hertogenbosch “Zuid”", '’s-Hertogenbosch "Zuid"'],
    ["’s-Hertogenbosch ‘Zuid’", "'s-Hertogenbosch 'Zuid'"],
    ['Wijk "Noord"', "Wijk “Noord”"],
  ])("a name saved as %s is confirmed by typing %s", async (name, confirm) => {
    await connect({ enforced: true, domains: [DOMAIN, "later.example"] });
    await sql`update org set name = ${name} where id = ${orgId}`;
    const res = await send("PUT", `${base}/enforce`, { enforced: false, confirm });
    await sql`update org set name = ${ORG} where id = ${orgId}`;
    expect(res.status).toBe(200);
  });

  test("stop and another tenant are refused while Microsoft is required", async () => {
    await connect({ enforced: true });
    const before = await state();
    const stopped = await send("DELETE", `${base}/setup`);
    expect([stopped.status, stopped.body.code]).toEqual([409, "sso.requirement_on"]);
    const moved = await send("PUT", `${base}/setup`, { domain: DOMAIN, tenant_id: newId() });
    expect([moved.status, moved.body.code]).toEqual([409, "sso.requirement_on"]);
    // Even where a set-up row got beside the required connection.
    await sql`insert into org_sso_setup (org_id, tenant_id) values (${orgId}, ${newId()})`;
    expect((await send("DELETE", `${base}/setup`)).body.code).toBe("sso.requirement_on");
    const again = await send("PUT", `${base}/setup`, { domain: DOMAIN, tenant_id: newId() });
    expect(again.body.code).toBe("sso.requirement_on");
    expect(await state()).toEqual(before);
    await sql`delete from org_sso_setup where org_id = ${orgId}`;
  });

  test("the backup removed beside enforced: true is recorded as the backup's change", async () => {
    await connect({ enforced: true });
    await sql`alter table audit_event disable trigger audit_event_guard_rows`;
    await sql`delete from audit_event where org_id = ${orgId}`;
    await sql`alter table audit_event enable trigger audit_event_guard_rows`;
    const body = { enforced: true, owners_keep_password: false, confirm: DOMAIN };
    expect((await send("PUT", `${base}/enforce`, body)).status).toBe(200);
    const entries = await sql`select action from audit_event where org_id = ${orgId}`;
    expect(entries.map((e) => e.action)).toEqual(["sso.owner_backup_change"]);
  });

  // ---- support's way out of a lockout ----

  const asSupport = () => ({ cookie: supportCookie });

  test("support stops a requirement only at the dashboard, signed in anew, name typed", async () => {
    await connect({ enforced: true });
    const path = `/api/v2/admin/orgs/${orgId}/sign-in/stop-requiring`;
    const before = await state();
    // The review's bypass: a staff key with the dashboard's Origin set by hand.
    for (const headers of [
      { authorization: `Bearer ${supportKey}` },
      { authorization: `Bearer ${supportKey}`, ...asSupport() },
    ]) {
      const res = await send("POST", path, { confirm: ORG }, headers);
      expect([res.status, res.body.code]).toEqual([403, "auth.browser_only"]);
    }
    // And the key sent as a cookie is still a key.
    const [signed] =
      await sql`select token from auth_session where user_agent like 'staff-api-key:%'`;
    const asCookie = await send(
      "POST",
      path,
      { confirm: ORG },
      {
        cookie: `dembrane.session_token=${signed?.token}`,
      },
    );
    expect(asCookie.status).toBeGreaterThanOrEqual(401);
    await age(11);
    expect((await send("POST", path, { confirm: ORG }, asSupport())).body.code).toBe(
      "auth.sign_in_again",
    );
    await age(0);
    for (const body of [undefined, {}, { confirm: DOMAIN }])
      expect((await send("POST", path, body, asSupport())).body.code).toBe(
        "request.confirmation_mismatch",
      );
    expect(await state()).toEqual(before);
    expect(emailed()).toEqual([]);

    const done = await send("POST", path, { confirm: ORG }, asSupport());
    expect(done.body).toMatchObject({ enforced: false });
    expect(emailed()).toEqual(bothOwners(NOT_REQUIRED));
    const [audited] = await sql`select count(*)::int as n from staff_audit_event
      where action = 'org.sign_in.stop_requiring'`;
    expect(audited?.n).toBeGreaterThan(0);
  });

  test("support erases a person only at the dashboard, signed in anew, address typed", async () => {
    const person = { id: newId(), appUserId: newId(), email: "o'neil@leaver.example" };
    await database.db.insert(schema.directus_users).values({
      id: person.id,
      email: person.email,
      status: "active",
      provider: "default",
    });
    await database.db
      .insert(schema.auth_user)
      .values({ id: person.id, email: person.email, name: "O'Neil", emailVerified: true });
    await database.db
      .insert(schema.app_user)
      .values({ id: person.appUserId, directus_user_id: person.id, email: person.email });
    const path = "/api/v2/admin/people/erase";
    const there = async () =>
      (await sql`select 1 from auth_user where id = ${person.id}`).length === 1;
    const audited = async () =>
      (
        await sql`select count(*)::int as n from staff_audit_event
          where action = 'person.erase' and target_id = ${person.id}`
      )[0]?.n;
    const body = { email: person.email, dry_run: false, confirm_email: person.email };
    // A key still reads the plan, and carries none of it out.
    const bearer = { authorization: `Bearer ${supportKey}` };
    expect((await send("POST", path, { email: person.email }, bearer)).status).toBe(200);
    for (const headers of [bearer, { ...bearer, ...asSupport() }]) {
      const res = await send("POST", path, body, headers);
      expect([res.status, res.body.code]).toEqual([403, "auth.browser_only"]);
    }
    const sam = await send("POST", path, body, { authorization: `Bearer ${samKey}` });
    expect([sam.status, sam.body.code]).toEqual([403, "access.staff_only"]);
    const elsewhere = { ...asSupport(), origin: "https://elsewhere.example" };
    expect((await send("POST", path, body, elsewhere)).status).toBe(403);
    await age(11);
    expect((await send("POST", path, body, asSupport())).body.code).toBe("auth.sign_in_again");
    await age(9);
    for (const confirm_email of [undefined, "", `${person.email}x`, "oneil@leaver.example"])
      expect((await send("POST", path, { ...body, confirm_email }, asSupport())).body.code).toBe(
        "privacy.confirm_email_mismatch",
      );
    // The other guards' field is not the address typed here.
    const other = { email: person.email, dry_run: false, confirm: person.email };
    expect((await send("POST", path, other, asSupport())).body.code).toBe(
      "privacy.confirm_email_mismatch",
    );
    expect(await there()).toBe(true);
    expect(await audited()).toBe(0);

    // As a phone types it: spaces around, a capital, a curled apostrophe.
    const typed = { ...body, confirm_email: "  O\u2019Neil@leaver.example " };
    expect((await send("POST", path, typed, asSupport())).status).toBe(200);
    expect(await there()).toBe(false);
    expect(await audited()).toBe(1);
  });

  test("support ends an audit hold, or brings it closer, under the same guard", async () => {
    const path = `/api/v2/admin/orgs/${orgId}/audit-hold`;
    const hold = async () =>
      (await sql`select hold_until::text from audit_retention where org_id = ${orgId}`)[0]
        ?.hold_until ?? null;
    // Placing and extending a hold protects more: no guard, a key may do it.
    await age(60);
    for (const hold_until of ["2098-01-31", "2099-01-31"])
      expect((await send("PUT", path, { hold_until }, asSupport())).status).toBe(200);
    for (const hold_until of [null, "2020-01-01", "2098-06-30"]) {
      const body = { hold_until, confirm: ORG };
      const key = await send("PUT", path, body, { authorization: `Bearer ${supportKey}` });
      expect(key.status).toBe(403);
      await age(11);
      expect((await send("PUT", path, body, asSupport())).body.code).toBe("auth.sign_in_again");
      await age(0);
      const unnamed = await send("PUT", path, { hold_until }, asSupport());
      expect(unnamed.body.code).toBe("request.confirmation_mismatch");
    }
    expect(await hold()).toBe("2099-01-31");
    const ended = await send("PUT", path, { hold_until: null, confirm: ORG }, asSupport());
    expect(ended.status).toBe(200);
    expect(await hold()).toBeNull();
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

  test("the impact of removing one domain counts the accounts on it", async () => {
    const [first, second] = await connect({ enforced: true, domains: [DOMAIN, "own.example"] });
    const of = async (id?: string) =>
      (await send("GET", `${base}/impact${id ? `?domain_id=${id}` : ""}`)).body.accounts;
    expect([await of(), await of(first), await of(second)]).toEqual([2, 2, 0]);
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

  // ---- time to restore ----

  const settings = `/api/v2/orgs/${orgId}/deletion/settings`;
  const graceDays = async () =>
    (await sql`select grace_days from org_destruction_setting where org_id = ${orgId}`)[0]
      ?.grace_days ?? null;

  test("a shorter time to restore is guarded; a longer one stays one step", async () => {
    await sql`delete from org_destruction_setting where org_id = ${orgId}`;
    const ws = newId();
    await workspace(ws, "Restore window", null);
    const projectId = newId();
    await sql`insert into project (id, name, workspace_id, directus_user_id,
        is_conversation_allowed, language)
      values (${projectId}, 'Haven', ${ws}, ${manager.id}, true, 'nl')`;
    for (const days of [1, 10, 20])
      await sql`insert into conversation (id, project_id, deleted_at)
        values (${newId()}, ${projectId}, now() - make_interval(days => ${days}::int))`;
    const preview = async (days: number) =>
      (await send("GET", `${settings}/preview?grace_days=${days}`)).body;
    // Under the 7 days an organisation starts with, only the newest can still be restored.
    expect((await preview(5)).items).toBe(0);
    expect((await send("PATCH", settings, { grace_days: 30 })).status).toBe(200);
    expect(await preview(5)).toEqual({ items: 2, confirm_word: ORG });
    expect((await preview(15)).items).toBe(1);

    // The review's sequence: an old session, no name, straight to 0.
    await age(60);
    const stale = await send("PATCH", settings, { grace_days: 0 });
    expect(stale.body.code).toBe("auth.sign_in_again");
    const bearer = { authorization: `Bearer ${token}` };
    const keyed = await send("PATCH", settings, { grace_days: 0, confirm: ORG }, bearer);
    expect([keyed.status, keyed.body.code]).toEqual([403, "auth.browser_only"]);
    expect(await graceDays()).toBe(30);

    await age(0);
    await guarded("PATCH", settings, { grace_days: 5 }, ORG, graceDays);
    expect(emailed()).toEqual(bothOwners("Deleted items can now be restored for 5 days"));

    jobs.jobs.length = 0;
    await age(60);
    const longer = await send("PATCH", settings, { grace_days: 30 });
    expect([longer.status, longer.body.grace_days]).toEqual([200, 30]);
    expect(emailed()).toEqual([]);

    await age(0);
    await guarded("PATCH", settings, { grace_days: 0 }, ORG, graceDays);
    expect(emailed()).toEqual(bothOwners("Deleted items can no longer be restored"));
  });

  test("no change that destroys or forgets happens without the owners' email queued", async () => {
    queueDown = true;
    await sql`insert into org_destruction_setting (org_id, grace_days, updated_at)
      values (${orgId}, 20, now()) on conflict (org_id) do update set grace_days = 20`;
    const window = await send("PATCH", settings, { grace_days: 10, confirm: ORG });
    expect(window.status).toBe(500);
    expect(await graceDays()).toBe(20);

    await sql`insert into audit_retention (org_id, months) values (${orgId}, 24)
      on conflict (org_id) do update set months = 24`;
    const retention = await send("PUT", `/api/v2/orgs/${orgId}/audit-retention`, {
      months: 12,
      confirm: ORG,
    });
    expect(retention.status).toBe(500);
    const [kept] = await sql`select months from audit_retention where org_id = ${orgId}`;
    expect(kept?.months).toBe(24);

    const ws = newId();
    await workspace(ws, "Kept after all", new Date());
    const destroy = await send("POST", `/api/v2/orgs/${orgId}/deletion/workspaces/${ws}/destroy`, {
      confirm: "Kept after all",
    });
    expect(destroy.status).toBe(500);
    expect(await record("workspace", ws)).toBeNull();
    const [notices] = await sql`select count(*)::int as n from notification
      where title like '%Kept after all%' or event_code = 'DELETION_WINDOW_SHORTENED'
        and title like '%10 days%'`;
    expect(notices?.n).toBe(0);
    await sql`delete from audit_retention where org_id = ${orgId}`;
  });

  // ---- session timeout ----

  test("lengthening or turning off the session timeout is guarded; shortening is not", async () => {
    const path = `/api/v2/orgs/${orgId}/session-policy`;
    const limits = async () =>
      (
        await sql`select idle_minutes, absolute_minutes from org_session_policy
          where org_id = ${orgId}`
      )[0] ?? null;
    const set = (idle_minutes: number | null, absolute_minutes: number | null) => ({
      idle_minutes,
      absolute_minutes,
    });
    // The policy holds the test's own sessions too, so ages stay inside it.
    expect((await send("PUT", path, set(60, 600))).status).toBe(200);
    expect((await send("PUT", path, set(30, 300))).status).toBe(200);
    expect(emailed()).toEqual([]);
    expect((await send("GET", path)).body.confirm_word).toBe(ORG);

    for (const body of [set(60, 300), set(30, 600), set(null, 300)]) {
      const before = await limits();
      expect((await send("PUT", path, body)).body.code).toBe("request.confirmation_mismatch");
      expect(await limits()).toEqual(before);
    }
    await guarded("PUT", path, set(60, 300), ORG, limits);
    expect(emailed()).toEqual(bothOwners("The session timeout was lengthened"));
    jobs.jobs.length = 0;
    await guarded("PUT", path, set(null, null), ORG, limits);
    expect(emailed()).toEqual(bothOwners("The session timeout was turned off"));
    await sql`delete from org_session_policy where org_id = ${orgId}`;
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
