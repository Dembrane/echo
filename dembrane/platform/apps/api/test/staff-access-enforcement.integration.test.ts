import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore, DrizzleStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { ensureUser } from "@dembrane/accounts";
import { LocalMedia } from "@dembrane/audio";
import { createBilling, FakeMollie } from "@dembrane/billing";
import { loadConfig, publicValues } from "@dembrane/config";
import { newId } from "@dembrane/core";
import { createDb, migrate, schema } from "@dembrane/db";
import { carryOverStaffGrants } from "@dembrane/db/testing";
import { fakeModels } from "@dembrane/llm";
import { MemoryMailer } from "@dembrane/mail";
import { Notifier } from "@dembrane/notifications";
import { createLogger, initTracing } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { snapshotSha256 } from "@dembrane/staff";
import { FilesystemStorage } from "@dembrane/storage";
import { FakeTranscriber } from "@dembrane/transcription";
import postgres from "postgres";
import { buildApp } from "../src/app";
import type { Deps } from "../src/deps";
import { staffLimitWarning } from "../src/middleware/staff-guard";
import { principalLookup } from "../src/principals";
import { sessionIds } from "./staff-key-fixture";

// Which staff member may do what, through the whole app as main.ts wires it: the real session
// middleware, the real principal lookup and every route in buildApp. Better Auth's session
// read is the one thing replaced: it names the signed-in person from a test header, and the
// session's stored user agent from another. A `dmb_sk_` key is presented as a bearer token.
const HISTORICAL = STAFF_POLICIES.filter(
  (p) => p !== "staff:gtm_signals" && p !== "staff:gtm_match",
);
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const DB = `staff_access_enforcement_${process.pid}`;

const X = "/api/v2/admin/access";
const K = "/api/v2/admin/governance/staff-keys";
// One route per policy, each open to that policy alone.
const BILLING = "/api/v2/admin/billing-rollup";
const SET_TIER = "/api/v2/admin/free-limits";
const AUDIT = "/api/v2/admin/governance/audit-events";
const REASON = "Quarterly review, approved by the CISO";

run("staff policies are enforced per person through buildApp", () => {
  setDefaultTimeout(60_000);
  let app: ReturnType<typeof buildApp>;
  let sql: postgres.Sql;
  let close: () => Promise<void>;
  type Name = "ciso" | "noor" | "tess" | "kai" | "pat";
  /** Each person's auth user id (their Directus user id) and their app user id. */
  const users = {} as Record<Name, { id: string; app: string }>;
  let role: string;
  const warnings: Record<string, unknown>[] = [];
  const confirmed = new Map<string, Date>();
  const interactions = new Map<string, Date>();

  type Who = {
    as?: Name;
    bearer?: string;
    agent?: string;
    /** The session was not made with the authenticator code. */
    noSecondFactor?: boolean;
    signedInAt?: Date;
    activeAt?: Date;
    factorOff?: boolean;
  };
  const call = async (method: string, path: string, who: Who = {}, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: {
        ...(who.as && { "x-test-user": users[who.as].id }),
        ...(who.agent && { "x-test-agent": who.agent }),
        ...(who.factorOff && { "x-test-factor-off": "1" }),
        ...(who.noSecondFactor && { "x-test-second-factor": "0" }),
        ...(who.activeAt && { "x-test-active-at": who.activeAt.toISOString() }),
        ...(who.signedInAt && { "x-test-signed-in-at": who.signedInAt.toISOString() }),
        ...(who.bearer && { authorization: `Bearer ${who.bearer}` }),
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {}
    return {
      status: res.status,
      data: data as Record<string, unknown>,
      text,
      headers: res.headers,
    };
  };
  const status = async (path: string, who: Who) => (await call("GET", path, who)).status;
  const grant = (as: Who, who: Name, policy: string, extra: object = {}) =>
    call("POST", `${X}/grants`, as, {
      app_user_id: users[who].app,
      policy,
      reason: REASON,
      ...extra,
    });
  const revoke = (as: Who, who: Name, policy: string) =>
    call("POST", `${X}/grants/revoke`, as, { app_user_id: users[who].app, policy, reason: REASON });
  const me = async (who: Who) =>
    (await call("GET", "/api/v2/me", who)).data as { is_staff: boolean; staff_policies: string[] };
  const mintFor = async (who: Name, scopes: string[]) => {
    const res = await call(
      "POST",
      K,
      { as: "ciso" },
      {
        label: `Key for ${who}`,
        scopes,
        principal_app_user_id: users[who].id,
      },
    );
    expect(res.status).toBe(201);
    return res.data.raw_token as string;
  };

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.unsafe(`create database ${DB}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${DB}`;
    await migrate(url, { appEnv: "test" });
    const database = createDb({ url, poolMax: 5 });
    const db = database.db;
    sql = postgres(url, { max: 2, onnotice: () => {} });
    const logger = createLogger(
      { service: "t", release: "r", env: "test", level: "warn" },
      new Writable({
        write: (chunk, _e, cb) => {
          const row = JSON.parse(chunk.toString());
          if (row.signal?.startsWith("staff.")) warnings.push(row);
          cb();
        },
      }),
    );
    const nowIso = new Date().toISOString();
    role = newId();
    await db.insert(schema.directus_roles).values({ id: role, name: "Administrator" });
    const person = async (name: Name, directusRoleId?: string) => {
      const u = await db.transaction((tx) =>
        ensureUser(tx, {
          email: `${name}@example.test`,
          name,
          passwordHash: null,
          nowIso,
          ...(directusRoleId && { directusRoleId }),
        }),
      );
      users[name] = { id: u.userId, app: u.appUserId };
    };
    for (const name of ["ciso", "noor", "tess", "kai"] as const) await person(name, role);
    await person("pat");
    // Staff who existed before named grants, as migration 0084 wrote them down.
    await carryOverStaffGrants(db);
    const sessionId = sessionIds(db);

    const loaded = loadConfig({
      APP_ENV: "test",
      DATABASE_URL: url,
      AUTH_SECRET: "s".repeat(48),
      INVITE_HASH_SECRET: "i".repeat(32),
    });
    const root = mkdtempSync(join(tmpdir(), "echo-staff-access-"));
    const auth = {
      handler: async () => new Response("auth"),
      api: {
        getSession: async ({ headers }: { headers: Headers }) => {
          const id = headers.get("x-test-user");
          if (!id) return null;
          return {
            user: { id, twoFactorEnabled: !headers.has("x-test-factor-off") },
            session: {
              id: await sessionId(id, headers.get("x-test-agent")),
              held: false,
              staffConfirmedAt: confirmed.get(id),
              staffActiveAt: headers.has("x-test-active-at")
                ? new Date(headers.get("x-test-active-at")!)
                : interactions.get(id),
              userAgent: headers.get("x-test-agent"),
              // A staff sign-in that passed the authenticator code, unless a test says otherwise.
              secondFactor: headers.get("x-test-second-factor") !== "0",
              createdAt: new Date(headers.get("x-test-signed-in-at") ?? Date.now()),
            },
          };
        },
      },
    } as unknown as Deps["auth"];
    const queue = { enqueue: async () => null } as unknown as Deps["queue"];
    const mailer = new MemoryMailer();
    const deps: Deps = {
      config: loaded.values,
      publicConfig: publicValues(loaded),
      logger,
      tracer: initTracing({ service: "t", release: "r", env: "test", sampleRatio: 0 }).tracer,
      pingDb: database.ping,
      workerFreshness: async () => ({ ageS: 1, jobAgeS: 1 }),
      auth,
      principalFor: principalLookup(db),
      access: new Access(new DrizzleAccessStore(db)),
      db,
      models: fakeModels({
        text: () => {
          throw new Error("no model calls in this test");
        },
      }),
      queue,
      deliverWebhook: async () => ({ status: 200, text: "" }),
      identity: {
        recordStaffActivity: async (user: string, id: string, now: Date) => {
          if (id !== `s-${user}`) return null;
          interactions.set(user, now);
          return now.getTime() + 10 * 60_000;
        },
        confirmStaffSession: async (user: string, id: string, code: string, now: Date) => {
          if (code !== "240187" || id !== `s-${user}`) return false;
          confirmed.set(user, now);
          return true;
        },
      } as Deps["identity"],
      notifier: new Notifier(db, logger),
      limiter: new RateLimiter(
        new MemoryRateCounter(),
        undefined,
        undefined,
        staffLimitWarning(logger),
      ),
      jobs: queue as unknown as Deps["jobs"],
      files: new FilesystemStorage(join(root, "files"), loaded.values.http.publicUrl),
      staffAudit: new DrizzleStaffAudit(db),
      mailer,
      billing: createBilling({
        db,
        mollie: new FakeMollie(),
        mailer,
        logger,
        billingConfig: {
          webhookUrl: null,
          forceReconcileFailure: false,
          dashboardUrl: "http://dashboard.test",
        },
      }),
      siteToken: null,
      audio: new FilesystemStorage(join(root, "audio"), loaded.values.http.publicUrl),
      media: new LocalMedia(),
      transcriber: new FakeTranscriber(),
      hub: null,
      fetchText: async () => "",
    };
    app = buildApp(deps);
    close = async () => {
      await sql.end();
      await database.close();
      const b = postgres(admin as string, { max: 1, onnotice: () => {} });
      await b.unsafe(`drop database if exists ${DB} with (force)`);
      await b.end();
    };
  });

  afterAll(async () => {
    await close?.();
  });

  test("a signed-in laptop can read its own grants but cannot change them, export or mint until confirmed", async () => {
    const laptop = {
      as: "ciso" as const,
      signedInAt: new Date(Date.now() - 11 * 60_000),
      activeAt: new Date(),
    };
    const open = await call("GET", `${X}/matrix`, laptop);
    expect(open.status).toBe(200);
    expect(open.headers.get("cache-control")).toContain("no-store");
    expect((await call("GET", "/api/v2/me", laptop)).headers.get("cache-control")).toContain(
      "no-store",
    );
    expect(
      (await call("GET", "/api/v2/me/notifications", laptop)).headers.get("cache-control"),
    ).toContain("no-store");
    const exportPath = `${X}/matrix/export?format=csv`;
    for (const blocked of [
      await revoke(laptop, "noor", "staff:billing"),
      await call("POST", K, laptop, { label: "One more", scopes: ["staff:audit"] }),
      await call("POST", "/api/v2/admin/people/export", laptop, { email: "unknown@example.test" }),
      await call("GET", exportPath, laptop),
      await call("PATCH", `/api/v2/workspaces/${newId()}/tier`, laptop, {
        tier: "free",
        reason: "Annual review",
      }),
      await call("POST", "/api/v2/admin/announcements", laptop, {
        level: "info",
        expires_at: "2099-01-01T00:00:00Z",
        translations: [{ language: "en-US", title: "Test", message: "New notice" }],
      }),
      await call("POST", "/api/v2/admin/automations/test/run", laptop, {}),
      await call("POST", `/api/v2/admin/accounts/${newId()}/enable`, laptop, {}),
      await call("PUT", `/api/v2/admin/accounts/${newId()}/invoices/MIRROR`, laptop, {}),
      await call("PATCH", `/api/v2/admin/accounts/${newId()}`, laptop, {
        invoice_delivery: "email",
      }),
      await call(
        "POST",
        `/api/v2/admin/accounts/${newId()}/documents/${newId()}/accepted-outside`,
        laptop,
        {},
      ),
      await call(
        "POST",
        `/api/v2/admin/accounts/${newId()}/documents/${newId()}/countersign`,
        laptop,
        {},
      ),
      await call("GET", `/api/v2/admin/accounts/${newId()}/documents/${newId()}/evidence`, laptop),
    ]) {
      expect([blocked.status, blocked.data.code]).toEqual([403, "staff.confirmation_required"]);
    }
    expect(await status(BILLING, { as: "noor" })).toBe(200);
    const confirm = (who: Who, code: string) => call("POST", `${X}/confirm`, who, { code });
    const rejected = await confirm(laptop, "012345");
    expect(rejected.status).toBe(403);
    expect(rejected.text).not.toContain("012345");
    expect((await confirm({ ...laptop, noSecondFactor: true }, "240187")).status).toBe(403);
    expect((await confirm({ ...laptop, factorOff: true }, "240187")).status).toBe(403);
    expect(
      (await confirm({ ...laptop, agent: "staff-api-key:cli|scope=staff:audit" }, "240187")).status,
    ).toBe(403);
    expect((await confirm(laptop, "240187")).status).toBe(200);
    expect(await status(exportPath, laptop)).toBe(200);
    expect(await status(exportPath, { ...laptop, as: "noor" })).toBe(403);
    confirmed.clear();
    for (let i = 0; i < 5; i++)
      expect((await confirm({ ...laptop, as: "noor" }, "000000")).status).toBe(403);
    expect((await confirm({ ...laptop, as: "noor" }, "240187")).status).toBe(429);
    expect(warnings.filter((row) => row.signal === "staff.access_changed")).toHaveLength(0);
    const warning = warnings.find((row) => row.limit === "staff.confirm");
    expect(warning).toMatchObject({
      signal: "staff.limit",
      actor_id: users.noor.id,
      window_seconds: 300,
    });
    expect(warning).not.toHaveProperty("code");
    expect(warning).not.toHaveProperty("body");
  });

  test("document details share a limit and evidence uses the export allowance", async () => {
    const path = `/api/v2/admin/accounts/${newId()}/documents/${newId()}`;
    const viewer = { as: "noor" as const };
    for (let i = 0; i < 60; i++) expect(await status(path, viewer)).toBe(404);
    for (const suffix of ["file", "signed.pdf"]) {
      expect(await status(`${path}/${suffix}`, viewer)).toBe(429);
    }
    for (let i = 0; i < 3; i++) expect(await status(`${path}/evidence`, viewer)).toBe(404);
    expect(await status(`${X}/matrix/export?format=csv`, viewer)).toBe(429);
    expect(await status(`${path}/evidence`, viewer)).toBe(429);
    expect(await status(path, { as: "ciso" })).toBe(404);
  });

  test("the account limit covers alternate ticket views and different requests", async () => {
    const random = newId();
    const path = `/api/v2/admin/support/tickets/${random}`;
    for (let i = 0; i < 120; i++) {
      const current = await call("GET", path, { as: "ciso" });
      expect(current.status).toBe(404);
    }
    expect(await status(`${path}/messages/${newId()}/attachments/0`, { as: "ciso" })).toBe(429);
    expect(await status(path, { as: "noor" })).toBe(404);
    // Customer profiles can also include support subjects.
    expect(await status(`/api/v2/admin/crm/people/${random}`, { as: "ciso" })).toBe(429);
    expect(await status(`/api/v2/admin/accounts/${random}/tickets/${random}`, { as: "ciso" })).toBe(
      429,
    );
    const ticketLimits = warnings.filter((row) => row.limit === "staff.ticket");
    expect(ticketLimits).toHaveLength(1);
    expect(ticketLimits[0]).toMatchObject({
      signal: "staff.limit",
      actor_id: users.ciso.id,
      window_seconds: 900,
    });
    expect(JSON.stringify(ticketLimits)).not.toContain(random);
  });

  test("the migrated staff grants match the policies reported by /me", async () => {
    const noor = await me({ as: "noor" });
    expect(noor.is_staff).toBe(true);
    expect(noor.staff_policies).toEqual([...HISTORICAL].sort());
    for (const path of [BILLING, SET_TIER, AUDIT, `${X}/matrix`])
      expect([path, await status(path, { as: "noor" })]).toEqual([path, 200]);
    // A customer is nobody's staff.
    expect(await me({ as: "pat" })).toMatchObject({ is_staff: false, staff_policies: [] });
    for (const path of [BILLING, AUDIT, `${X}/matrix`, `${X}/systems`])
      expect([path, await status(path, { as: "pat" })]).toEqual([path, 403]);
    expect(await status(`${X}/matrix`, {})).toBe(401);
  });

  test("a revoked policy is refused from the next request, and only that one", async () => {
    expect((await revoke({ as: "ciso" }, "noor", "staff:billing")).status).toBe(200);
    expect(await status(BILLING, { as: "noor" })).toBe(403);
    expect(await status(SET_TIER, { as: "noor" })).toBe(200);
    expect(await status(AUDIT, { as: "noor" })).toBe(200);
    // The other 19 stay, and the one taken stays on the trail.
    const rows = await sql`select policy, revoked_at from staff_policy_grant
      where app_user_id = ${users.noor.app}`;
    expect(rows).toHaveLength(20);
    expect(rows.filter((r) => r.revoked_at === null)).toHaveLength(19);
    const after = await me({ as: "noor" });
    expect(after.is_staff).toBe(true);
    expect(after.staff_policies).toEqual(HISTORICAL.filter((p) => p !== "staff:billing").sort());
    // Her colleagues are as they were.
    expect(await status(BILLING, { as: "ciso" })).toBe(200);
    expect((await me({ as: "kai" })).staff_policies).toHaveLength(HISTORICAL.length);

    // The roster and the staff directory say the same as the matrix: what she really holds.
    const held = (list: { email: string | null; policies: string[] }[]) =>
      Object.fromEntries(
        list
          .filter((p) => p.email?.endsWith("@example.test"))
          .map((p) => [p.email?.split("@")[0], p.policies.length]),
      );
    const all = HISTORICAL.length;
    const roster = (await call("GET", "/api/v2/admin/governance/staff-roster", { as: "ciso" }))
      .data as { staff_principals: { email: string | null; policies: string[] }[] };
    expect(held(roster.staff_principals)).toEqual({
      ciso: all,
      kai: all,
      noor: all - 1,
      tess: all,
    });
    const directory = (await call("GET", "/api/v2/admin/staff-members", { as: "ciso" })).data as {
      staff_members: { email: string; policies: string[] }[];
    };
    expect(held(directory.staff_members)).toEqual({
      ciso: all,
      kai: all,
      noor: all - 1,
      tess: all,
    });
    expect(
      directory.staff_members.find((m) => m.email === "noor@example.test")?.policies,
    ).not.toContain("staff:billing");
  });

  test("a granted policy opens exactly its routes, until it expires", async () => {
    const soon = new Date(Date.now() + 1500).toISOString();
    expect(
      (await grant({ as: "ciso" }, "noor", "staff:billing", { expires_at: soon })).status,
    ).toBe(201);
    expect(await status(BILLING, { as: "noor" })).toBe(200);
    await Bun.sleep(1600);
    expect(await status(BILLING, { as: "noor" })).toBe(403);
    expect((await me({ as: "noor" })).staff_policies).not.toContain("staff:billing");
    expect((await grant({ as: "ciso" }, "noor", "staff:billing")).status).toBe(201);
    expect(await status(BILLING, { as: "noor" })).toBe(200);
  });

  test("a staff sign-in without the authenticator code has no staff standing until it has one", async () => {
    const skipped = { as: "ciso" as const, noSecondFactor: true };
    expect(await me(skipped)).toMatchObject({
      is_staff: false,
      staff_policies: [],
      staff_needs_second_factor: true,
    });
    for (const path of [BILLING, AUDIT, `${X}/matrix`])
      expect([path, await status(path, skipped)]).toEqual([path, 403]);
    expect((await grant(skipped, "noor", "staff:audit")).status).toBe(403);
    expect(await me({ as: "ciso" })).toMatchObject({
      is_staff: true,
      staff_needs_second_factor: false,
    });
  });

  test("polling and late activity cannot unlock the dashboard, but a fresh code on the same session can", async () => {
    const idle = { as: "tess" as const, signedInAt: new Date(Date.now() - 12 * 60_000) };
    const activity = (who: Who, body: unknown = {}) => call("POST", `${X}/activity`, who, body);
    for (let i = 0; i < 2; i++) {
      expect(await me(idle)).toMatchObject({
        is_staff: false,
        staff_locked: true,
        staff_policies: [],
        staff_read_only: [],
        staff_needs_second_factor: false,
      });
      expect(await status(BILLING, idle)).toBe(403);
      expect((await activity(idle)).status).toBe(403);
    }
    expect(interactions.has(users.tess.id)).toBe(false);
    expect((await activity({ as: "pat" })).status).toBe(403);
    expect((await activity({ ...idle, noSecondFactor: true })).status).toBe(403);
    expect(
      (await call("POST", `${X}/confirm`, { ...idle, noSecondFactor: true }, { code: "240187" }))
        .status,
    ).toBe(403);
    expect((await call("POST", `${X}/confirm`, idle, { code: "240187" })).status).toBe(200);
    expect(await status(BILLING, idle)).toBe(200);
    expect((await activity(idle, { at: "2099-01-01" })).status).toBe(400);
    expect(interactions.has(users.tess.id)).toBe(false);
    const active = await activity(idle);
    expect(active.status).toBe(200);
    expect(active.data.staff_idle_ms).toBeGreaterThan(590_000);
    expect(interactions.has(users.tess.id)).toBe(true);
    confirmed.clear();
    expect(await status(BILLING, idle)).toBe(200);
    expect(await status(`${X}/matrix/export?format=csv`, idle)).toBe(403);
    interactions.clear();
  });

  test("a staff sign-in lasts one day, however recently it was used", async () => {
    const day = 24 * 3600_000;
    expect(
      await status(BILLING, {
        as: "ciso",
        signedInAt: new Date(Date.now() - day + 60_000),
        activeAt: new Date(),
      }),
    ).toBe(200);
    const stale = { as: "ciso" as const, signedInAt: new Date(Date.now() - day - 60_000) };
    expect(await status(BILLING, stale)).toBe(401);
    expect((await call("GET", "/api/v2/me", stale)).status).toBe(401);
    // A customer's sign-in is not held to a day.
    expect(
      (await call("GET", "/api/v2/me", { as: "pat", signedInAt: new Date(Date.now() - 6 * day) }))
        .status,
    ).toBe(200);
  });

  test("a read-only grant opens a policy's reads and refuses its changes", async () => {
    expect((await revoke({ as: "ciso" }, "kai", "staff:billing")).status).toBe(200);
    expect((await grant({ as: "ciso" }, "kai", "staff:billing", { access: "read" })).status).toBe(
      201,
    );
    expect(await status(BILLING, { as: "kai" })).toBe(200);
    expect(await me({ as: "kai" })).toMatchObject({ staff_read_only: ["staff:billing"] });
    // A change under staff:billing: refused for read level, while a writer gets past the
    // policy check to the missing invoice.
    const remind = `/api/v2/admin/billing/invoices/${newId()}/remind`;
    expect((await call("POST", remind, { as: "kai" }, {})).status).toBe(403);
    expect((await call("POST", remind, { as: "ciso" }, {})).status).toBe(404);
  });

  test("with every grant revoked a staff member reaches no staff route", async () => {
    for (const policy of STAFF_POLICIES)
      expect([policy, (await revoke({ as: "ciso" }, "tess", policy)).status]).toEqual([
        policy,
        200,
      ]);
    // No grant left: no staff standing at all, not even the general staff exceptions.
    expect(await me({ as: "tess" })).toMatchObject({ is_staff: false, staff_policies: [] });
    for (const path of [BILLING, SET_TIER, AUDIT, `${X}/matrix`, "/api/v2/admin/automations"])
      expect([path, await status(path, { as: "tess" })]).toEqual([path, 403]);
  });

  test("a policy taken from a staff member is taken from their API key with the same request", async () => {
    const offset = warnings.length;
    const key = { bearer: await mintFor("noor", ["staff:billing", "staff:audit"]) };
    const legacy = {
      as: "noor" as const,
      agent: "staff-api-key:grant-history|scope=staff:billing,staff:audit",
    };
    expect(await status(BILLING, legacy)).toBe(200);
    expect(await status(BILLING, key)).toBe(200);
    expect(await status(AUDIT, key)).toBe(200);
    expect(await me(key)).toEqual(
      expect.objectContaining({
        is_staff: false,
        staff_policies: ["staff:audit", "staff:billing"],
      }),
    );

    expect((await revoke({ as: "ciso" }, "noor", "staff:billing")).status).toBe(200);
    const invalid = await call(
      "POST",
      K,
      { as: "ciso" },
      {
        label: "unheld grant",
        scopes: ["staff:billing", "staff:audit"],
        principal_app_user_id: users.noor.app,
      },
    );
    expect(invalid.status).toBe(403);
    expect(
      (await sql`select count(*)::int as n from staff_api_key where label='unheld grant'`)[0]?.n,
    ).toBe(0);
    // The key itself is neither revoked nor expired; what it may use is what she holds.
    expect(await status(BILLING, key)).toBe(403);
    expect(await status(AUDIT, key)).toBe(200);
    expect((await me(key)).staff_policies).toEqual(["staff:audit"]);
    expect(await status(BILLING, { as: "noor" })).toBe(403);

    expect((await grant({ as: "ciso" }, "noor", "staff:billing")).status).toBe(201);
    // The person gets a fresh grant. Neither old key gets its scope back.
    expect(await status(BILLING, { as: "noor" })).toBe(200);
    for (const previous of [key, legacy]) {
      expect(await status(BILLING, previous)).toBe(403);
      expect(await status(AUDIT, previous)).toBe(200);
    }
    const keys = (await call("GET", K, { as: "ciso" })).data.keys as {
      label: string;
      scopes: string[];
      effective_scopes: string[];
    }[];
    for (const label of ["Key for noor", "grant-history"]) {
      expect(keys.find((k) => k.label === label)).toMatchObject({
        scopes: ["staff:billing", "staff:audit"],
        effective_scopes: ["staff:audit"],
      });
    }
    expect(await status(BILLING, { bearer: await mintFor("noor", ["staff:billing"]) })).toBe(200);
    // A key never reaches past its own scopes, whatever its staff member holds.
    expect(await status(SET_TIER, key)).toBe(403);
    const changes = () =>
      warnings.slice(offset).filter((row) => row.signal === "staff.access_changed");
    expect(changes().map((row) => row.action)).toEqual([
      "governance.staff_key.mint",
      "access.policy.revoke",
      "access.policy.grant",
      "governance.staff_key.mint",
    ]);
    const issued = changes()[0];
    expect(issued).toMatchObject({ actor_id: users.ciso.id, principal_id: users.noor.id });
    expect(changes()[1]).toMatchObject({ app_user_id: users.noor.app, policy: "staff:billing" });
    const revokeKey = () => call("POST", `${K}/${issued?.key_id}/revoke`, { as: "ciso" }, {});
    expect((await revokeKey()).status).toBe(200);
    expect((await revokeKey()).status).toBe(200);
    expect(changes().filter((row) => row.action === "governance.staff_key.revoke")).toHaveLength(1);
    for (const secret of [key.bearer, REASON, "unheld grant", "Key for noor", "@example.test"])
      expect(JSON.stringify(changes())).not.toContain(secret);
  });

  test("both kinds of key see only their own scopes and cannot act as the holder", async () => {
    const hashed = { bearer: await mintFor("noor", ["staff:accounts"]) };
    const legacy = {
      as: "noor" as const,
      agent: "staff-api-key:cli|scope=staff:accounts,staff:privacy,staff:communications_send",
    };
    for (const key of [hashed, legacy]) {
      expect((await call("GET", "/api/v2/me", key)).data).toEqual({
        is_staff: false,
        staff_policies: ["staff:accounts"],
        staff_read_only: [],
      });
      expect((await call("PATCH", "/api/v2/me", key, { display_name: "Updated" })).status).toBe(
        401,
      );
      expect(await status("/api/v2/me/invites", key)).toBe(401);
    }
    expect(
      await status(AUDIT, { as: "noor", agent: "staff-api-key:cli|scope=staff:privacy" }),
    ).toBe(401);
  });

  test("a staff member with named grants is still a person; their key is still a key", async () => {
    // Naming a signer emails them: the route refuses a key before it reads the body.
    const path = `/api/v2/admin/accounts/${newId()}/documents/${newId()}/signer`;
    const key = { bearer: await mintFor("noor", ["staff:accounts"]) };
    const asKey = await call("POST", path, key, {});
    expect([asKey.status, asKey.data.code]).toEqual([403, "staff.key_cannot_email"]);
    // Noor holds named grants, staff:accounts among them, and is signed in: she gets as far
    // as her (empty) request being read.
    expect((await me({ as: "noor" })).staff_policies).toContain("staff:accounts");
    const asNoor = await call("POST", path, { as: "noor" }, {});
    expect(asNoor.status).toBe(422);
    // Without the policy she is refused as anyone without it is, not as a key.
    const asTess = await call("POST", path, { as: "tess" }, {});
    expect([asTess.status, asTess.data.code]).toEqual([403, "access.staff_only"]);
  });

  test("a session with a key's user agent is a key only for staff, within their own policies", async () => {
    const agent = (scope: string, until?: number) =>
      `staff-api-key:cli${until ? `|until=${until}` : ""}|scope=${scope}`;
    // Someone who is not staff: the session is nobody, whatever its user agent claims.
    const claimed = agent("staff:billing,staff:accounts,staff:privacy,staff:grant");
    for (const path of [BILLING, AUDIT, "/api/v2/me", `${X}/matrix`])
      expect([path, await status(path, { as: "pat", agent: claimed })]).toEqual([path, 401]);

    // Staff holding everything: the scopes named, never a policy reserved for people.
    const kai = {
      as: "kai" as const,
      agent: agent("staff:billing,staff:grant,staff:support_join"),
    };
    expect(await status(BILLING, kai)).toBe(200);
    expect(await status(AUDIT, kai)).toBe(403);
    expect(await me(kai)).toMatchObject({ is_staff: false, staff_policies: ["staff:billing"] });

    // Staff holding named grants: a scope they do not hold themselves opens nothing.
    expect((await revoke({ as: "ciso" }, "noor", "staff:set_tier")).status).toBe(200);
    const noor = { as: "noor" as const, agent: agent("staff:set_tier,staff:audit") };
    expect(await status(SET_TIER, noor)).toBe(403);
    expect(await status(AUDIT, noor)).toBe(200);
    expect((await me(noor)).staff_policies).toEqual(["staff:audit"]);

    // Past its hard end it is nobody; so is the key of someone no longer staff.
    const past = Math.floor(Date.now() / 1000) - 60;
    expect(await status(BILLING, { as: "kai", agent: agent("staff:billing", past) })).toBe(401);
    await sql`update directus_users set role = null where id = ${users.kai.id}`;
    expect(await status(BILLING, kai)).toBe(401);
    await sql`update directus_users set role = ${role} where id = ${users.kai.id}`;
    expect(await status(BILLING, kai)).toBe(200);
  });

  test("no key grants, revokes or signs a review off", async () => {
    const before = (await sql`select count(*)::int as n from staff_policy_grant`)[0]?.n;
    const hashed = { bearer: await mintFor("ciso", ["staff:audit", "staff:accounts"]) };
    const cli = { as: "ciso" as const, agent: "staff-api-key:cli|scope=staff:grant,staff:audit" };
    for (const key of [hashed, cli]) {
      for (const res of [
        await grant(key, "kai", "staff:privacy"),
        await revoke(key, "kai", "staff:privacy"),
        await call("POST", `${X}/reviews`, key, { quarter_label: "2026-Q4" }),
      ]) {
        expect(res.status).toBe(403);
        expect(String(res.data.detail)).toContain("never with a key");
      }
      // What its scopes allow, it reads.
      expect(await status(`${X}/matrix`, key)).toBe(200);
    }
    expect((await grant({ as: "pat" }, "kai", "staff:privacy")).status).toBe(403);
    expect((await grant({}, "kai", "staff:privacy")).status).toBe(401);
    expect((await sql`select count(*)::int as n from staff_policy_grant`)[0]?.n).toBe(before);
  });

  test("staff:grant cannot be taken from the last person who holds it for good", async () => {
    for (const who of ["noor", "kai"] as const)
      expect((await revoke({ as: "ciso" }, who, "staff:grant")).status).toBe(200);
    expect((await grant({ as: "noor" }, "kai", "staff:audit")).status).toBe(403);
    const last = await revoke({ as: "ciso" }, "ciso", "staff:grant");
    expect(last.status).toBe(409);
    expect(String(last.data.detail)).toContain("staff:grant must stay");
    // Nothing was written for the CISO, who still grants.
    expect(
      (
        await sql`select count(*)::int as n from staff_policy_grant
        where app_user_id = ${users.ciso.app}`
      )[0]?.n,
    ).toBe(HISTORICAL.length);
    expect((await grant({ as: "ciso" }, "kai", "staff:grant")).status).toBe(201);
    expect((await revoke({ as: "ciso" }, "ciso", "staff:grant")).status).toBe(200);
    expect((await grant({ as: "ciso" }, "noor", "staff:grant")).status).toBe(403);
    expect((await revoke({ as: "kai" }, "kai", "staff:grant")).status).toBe(409);
  });

  test("a signed review cannot be changed, and the export is safe to open in a spreadsheet", async () => {
    const made = await call(
      "POST",
      `${X}/systems`,
      { as: "kai" },
      {
        name: "Slack",
        category: "communication",
        criticality: "high",
      },
    );
    expect(made.status).toBe(201);
    const system = (made.data.system as { id: string }).id;
    expect(
      (
        await call(
          "POST",
          `${X}/system-access`,
          { as: "kai" },
          {
            system_id: system,
            person_name: "=cmd|' /C calc'!A0",
            person_email: "bas@example.test",
            employment_status: "offboarded",
            access_level: "Owner",
            can_admin: true,
            needs_revocation: true,
          },
        )
      ).status,
    ).toBe(201);

    const signed = await call(
      "POST",
      `${X}/reviews`,
      { as: "kai" },
      {
        quarter_label: "2026-Q4",
        notes: "Slack ownership moves this week.",
      },
    );
    expect(signed.status).toBe(201);
    const review = signed.data.review as { id: string; snapshot_sha256: string };
    const [row] = await sql`select snapshot_json, reviewer_email from staff_access_review_cycle
      where id = ${review.id}`;
    expect(row?.reviewer_email).toBe("kai@example.test");
    expect(snapshotSha256(row?.snapshot_json)).toBe(review.snapshot_sha256);
    for (const change of [
      sql`update staff_access_review_cycle set notes = '' where id = ${review.id}`,
      sql`delete from staff_access_review_cycle where id = ${review.id}`,
    ])
      await expect(change.then(() => "changed")).rejects.toThrow(/insert-only/);

    const matrix = (await call("GET", `${X}/matrix`, { as: "kai" })).data as {
      last_review: { id: string } | null;
      summary: Record<string, number>;
    };
    expect(matrix.last_review?.id).toBe(review.id);
    expect(matrix.summary).toMatchObject({
      total_staff: 4,
      total_systems: 1,
      unowned_systems: 1,
      offboarding_alerts: 1,
    });

    const csv = await call("GET", `${X}/matrix/export?format=csv`, { as: "kai" });
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csv.headers.get("content-disposition")).toMatch(
      /^attachment; filename="dembrane-access-matrix-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(csv.text).toContain("system_access,Slack,'=cmd|' /C calc'!A0,bas@example.test");
    expect(csv.text).not.toMatch(/(^|,|\r\n)"?[=+\-@\t]/);
    const md = await call("GET", `${X}/matrix/export?format=md`, { as: "kai" });
    expect(md.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(md.text).toContain("# dembrane access rights review");
    // Not for someone without staff:grant or staff:audit, and not for a customer.
    expect(await status(`${X}/matrix/export?format=csv`, { as: "tess" })).toBe(403);
    expect(await status(`${X}/matrix/export?format=csv`, { as: "pat" })).toBe(403);
  });
  test("the network, a contact lookup and a domain decision have separate grants and limits", async () => {
    const admin = { as: "kai" as const };
    const reader = { as: "tess" as const };
    const path = "/api/v2/admin/gtm";
    const graph = path + "/network";
    const domains = path + "/domains";
    const contacts = path + "/orgs/" + newId() + "/signals";
    const decision = () =>
      call("POST", domains + "/" + newId() + "/decision", reader, { action: "ignore" });
    expect(await status(graph, admin)).toBe(403);
    expect((await grant(admin, "tess", "staff:gtm_signals", { access: "read" })).status).toBe(201);
    expect(await status(graph, reader)).toBe(200);
    expect(await status(domains, reader)).toBe(403);
    for (let i = 0; i < 30; i++) expect(await status(contacts, reader)).toBe(200);
    expect(await status(contacts, reader)).toBe(429);
    expect(await status(graph, reader)).toBe(200);
    expect((await revoke(admin, "tess", "staff:gtm_signals")).status).toBe(200);
    expect(await status(graph, reader)).toBe(403);
    expect((await grant(admin, "tess", "staff:gtm_match")).status).toBe(201);
    for (let i = 0; i < 20; i++) expect((await decision()).status).toBe(404);
    expect((await decision()).status).toBe(429);
    expect(await status(domains, reader)).toBe(200);
    expect((await revoke(admin, "tess", "staff:gtm_match")).status).toBe(200);
  });
});
