import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore, MemoryStaffAudit } from "@dembrane/access";
import { mintStaffKey } from "@dembrane/accounts";
import { auditTrail } from "@dembrane/audit";
import {
  createAuth,
  DEVICE_ID_HEADER,
  followSessionPolicyChanges,
  forgetSessionPolicies,
  policyFor,
} from "@dembrane/auth";
import type { Billing } from "@dembrane/billing";
import { loadConfig, publicValues } from "@dembrane/config";
import { newId } from "@dembrane/core";
import { createDb, migrate, schema } from "@dembrane/db";
import { type FakeModelOptions, fakeModels } from "@dembrane/llm";
import { MemoryMailer } from "@dembrane/mail";
import { createLogger, initTracing } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { Hub } from "@dembrane/realtime";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { buildApp } from "../src/app";
import type { Deps } from "../src/deps";
import { principalLookup } from "../src/principals";

// A scratch database per run: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `session_timeout_${process.pid}`;
const PASSWORD = "a-long-enough-password";

const loaded = loadConfig({
  APP_ENV: "test",
  DATABASE_URL: "postgres://u@h/d",
  AUTH_SECRET: "s".repeat(48),
  INVITE_HASH_SECRET: "i".repeat(32),
});
const DASHBOARD = new URL(loaded.values.http.dashboardUrl).origin;
const PORTAL = new URL(loaded.values.http.portalUrl).origin;
const API = "http://localhost:8080";
const RECHECK_MS = 50;

interface SessionState {
  idle_minutes: number | null;
  absolute_minutes: number | null;
  idle_expires_at: string | null;
  absolute_expires_at: string | null;
  strictest_org_name: string | null;
  server_time: string;
}

interface Refusal {
  code: string;
  params: { reason?: string };
}

run("session time-outs", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let app: ReturnType<typeof buildApp>;
  let url: string;
  const modelCalls: NonNullable<FakeModelOptions["calls"]> = [];

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    const auth = createAuth({
      db: database.db,
      secret: "s".repeat(48),
      baseURL: API,
      trustedOrigins: [DASHBOARD],
      secureCookies: false,
      defaultDirectusRoleId: null,
      sendCode: async () => {},
    });
    app = buildApp({
      config: loaded.values,
      publicConfig: publicValues(loaded),
      logger: createLogger({ level: "silent", service: "t", release: "r", env: "test" }),
      tracer: initTracing({ service: "t", release: "r", env: "test", sampleRatio: 1 }).tracer,
      pingDb: async () => 1,
      workerFreshness: async () => ({ ageS: 4, jobAgeS: 30 }),
      auth,
      principalFor: principalLookup(database.db),
      access: new Access(new DrizzleAccessStore(database.db)),
      db: database.db,
      // Never answers, so a reply stays open until something ends it.
      models: fakeModels({ delayMs: Number.POSITIVE_INFINITY, calls: modelCalls }),
      queue: { enqueue: async () => null },
      deliverWebhook: async () => ({ status: 200, text: "" }),
      identity: {} as Deps["identity"],
      notifier: {} as Deps["notifier"],
      limiter: new RateLimiter(new MemoryRateCounter()),
      jobs: { enqueue: async () => null },
      files: {} as Deps["files"],
      staffAudit: new MemoryStaffAudit(),
      mailer: new MemoryMailer(),
      billing: { service: {}, store: {}, notifier: {}, mollie: {} } as unknown as Billing,
      siteToken: null,
      audio: {} as Deps["audio"],
      media: {} as Deps["media"],
      transcriber: {} as Deps["transcriber"],
      hub: null,
      audit: auditTrail(
        database.db,
        createLogger({ level: "silent", service: "t", release: "r", env: "test" }),
      ),
      streamRecheckMs: RECHECK_MS,
    });
  });

  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const request = (path: string, init: RequestInit = {}) => app.request(`${API}${path}`, init);

  /** A verified, onboarded account, optionally in an organisation with these limits. */
  const person = async (
    limits: { idle?: number; absolute?: number } | null = null,
    role = "member",
  ) => {
    const email = `${newId()}@example.com`;
    const created = await request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: DASHBOARD },
      body: JSON.stringify({ email, password: PASSWORD, name: "A B" }),
    });
    expect(created.status).toBe(200);
    const [user] = await database.db
      .update(schema.auth_user)
      .set({ emailVerified: true })
      .where(eq(schema.auth_user.email, email))
      .returning({ id: schema.auth_user.id });
    const userId = user?.id as string;
    await database.db
      .update(schema.directus_users)
      .set({ status: "active" })
      .where(eq(schema.directus_users.id, userId));
    const appUserId = newId();
    await database.db.insert(schema.app_user).values({ id: appUserId, directus_user_id: userId });
    const orgId = newId();
    await database.db.insert(schema.org).values({ id: orgId, name: "Example org" });
    await database.db
      .insert(schema.org_membership)
      .values({ id: newId(), org_id: orgId, user_id: appUserId, role });
    if (limits)
      await database.db.insert(schema.org_session_policy).values({
        org_id: orgId,
        idle_minutes: limits.idle ?? null,
        absolute_minutes: limits.absolute ?? null,
      });
    return { email, userId, appUserId, orgId };
  };

  const signIn = async (email: string, extra: Record<string, string> = {}) => {
    const res = await request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: DASHBOARD, ...extra },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    expect(res.status).toBe(200);
    const cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const { token } = (await res.json()) as { token: string };
    return { token, headers: { ...extra, cookie, origin: DASHBOARD } };
  };

  const sessionRow = async (token: string) =>
    (
      await database.db
        .select()
        .from(schema.auth_session)
        .where(eq(schema.auth_session.token, token))
    )[0];

  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

  const ping = (headers: Record<string, string>, inputAgeMs = 0) =>
    request("/api/v2/me/activity", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ input_age_ms: inputAgeMs }),
    });

  /** How long ago the session was last active, in whole seconds. */
  const idleSeconds = async (token: string) =>
    Math.round((Date.now() - ((await sessionRow(token))?.lastActiveAt?.getTime() ?? 0)) / 1000);

  const age = (token: string, set: { createdAt?: Date; lastActiveAt?: Date | null }) =>
    database.db.update(schema.auth_session).set(set).where(eq(schema.auth_session.token, token));

  const timedOut = async (res: Response, reason: "idle" | "absolute") => {
    expect(res.status).toBe(401);
    const body = (await res.json()) as Refusal;
    expect(body.code).toBe("session.timed_out");
    expect(body.params.reason).toBe(reason);
    const cleared = res.headers.getSetCookie().find((c) => c.startsWith("dembrane.session_token="));
    expect(cleared?.toLowerCase()).toContain("max-age=0");
  };

  test("a new session starts as active now", async () => {
    const who = await person();
    const { token } = await signIn(who.email);
    const row = await sessionRow(token);
    expect(Date.now() - (row?.lastActiveAt?.getTime() ?? 0)).toBeLessThan(60_000);
  });

  test("without a policy nothing times out", async () => {
    const who = await person();
    const { token, headers } = await signIn(who.email);
    await age(token, { createdAt: ago(60 * 24 * 6), lastActiveAt: ago(60 * 24 * 6) });
    expect((await request("/api/v2/me", { headers })).status).toBe(200);
    const asked = await request("/api/auth/get-session", { headers });
    expect(await asked.json()).toMatchObject({ user: { id: who.userId } });
    const state = (await (await request("/api/v2/me/session", { headers })).json()) as SessionState;
    expect(state).toMatchObject({
      idle_minutes: null,
      absolute_minutes: null,
      idle_expires_at: null,
      absolute_expires_at: null,
      strictest_org_name: null,
    });
  });

  test("an idle session is ended, its cookie cleared, and stays ended", async () => {
    const who = await person({ idle: 15 });
    const { token, headers } = await signIn(who.email);
    await age(token, { lastActiveAt: ago(16) });
    await timedOut(await request("/api/v2/me", { headers }), "idle");
    expect(await sessionRow(token)).toBeUndefined();
    const again = await request("/api/v2/me", { headers });
    expect(again.status).toBe(401);
    expect(((await again.json()) as Refusal).code).toBe("auth.session_expired");
  });

  const trailOf = async (userId: string) =>
    (
      await database.db
        .select()
        .from(schema.audit_event)
        .where(eq(schema.audit_event.actorAccountId, userId))
    ).filter((e) => !e.action.startsWith("auth.sign_"));

  test("a time-out is on the organisation's trail once, however many requests meet it", async () => {
    const who = await person({ idle: 15 });
    const { token, headers } = await signIn(who.email);
    await age(token, { lastActiveAt: ago(16) });
    await Promise.all([1, 2, 3].map(() => request("/api/v2/me", { headers })));
    expect(await trailOf(who.userId)).toMatchObject([
      {
        action: "auth.session_timeout",
        orgId: who.orgId,
        actorUserId: who.appUserId,
        actorEmail: who.email,
        actorKind: "user",
        result: "ok",
      },
    ]);
  });

  test("changing the time-outs is on the trail, and the activity ping is not", async () => {
    const who = await person(null, "owner");
    const { headers } = await signIn(who.email);
    expect((await ping(headers)).status).toBe(200);
    const saved = await request(`/api/v2/orgs/${who.orgId}/session-policy`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ idle_minutes: 30, absolute_minutes: null }),
    });
    expect(saved.status).toBe(200);
    expect(await trailOf(who.userId)).toMatchObject([
      {
        action: "session_policy.update",
        orgId: who.orgId,
        objectType: "session_policy",
        objectId: who.orgId,
        result: "ok",
      },
    ]);
  });

  test("a session past its maximum length is ended however active", async () => {
    const who = await person({ absolute: 480 });
    const { token, headers } = await signIn(who.email);
    await age(token, { createdAt: ago(481), lastActiveAt: new Date() });
    await timedOut(await request("/api/v2/me", { headers }), "absolute");
    expect(await sessionRow(token)).toBeUndefined();
  });

  test("asking sign-in who is signed in is held to the time-outs too", async () => {
    const who = await person({ idle: 15 });
    const { token, headers } = await signIn(who.email);
    await age(token, { lastActiveAt: ago(16) });
    await timedOut(await request("/api/auth/get-session", { headers }), "idle");
    expect(await sessionRow(token)).toBeUndefined();
  });

  test("a session with no recorded activity counts from its sign-in", async () => {
    const who = await person({ idle: 15 });
    const { token, headers } = await signIn(who.email);
    await age(token, { createdAt: ago(10), lastActiveAt: null });
    expect((await request("/api/v2/me", { headers })).status).toBe(200);
    await age(token, { createdAt: ago(16), lastActiveAt: null });
    await timedOut(await request("/api/v2/me", { headers }), "idle");
  });

  test("background requests are not activity", async () => {
    const who = await person({ idle: 15 });
    const { token, headers } = await signIn(who.email);
    const last = ago(14);
    await age(token, { lastActiveAt: last });
    for (const path of [
      "/api/v2/me",
      "/api/v2/me/session",
      "/api/v2/me/invites",
      "/api/auth/get-session",
      "/api/v2/orgs",
    ])
      expect((await request(path, { headers })).status).toBe(200);
    expect((await sessionRow(token))?.lastActiveAt).toEqual(last);
    await age(token, { lastActiveAt: ago(15) });
    await timedOut(await request("/api/v2/me/session", { headers }), "idle");
  });

  test("the activity ping keeps a session going and returns its new deadlines", async () => {
    const who = await person({ idle: 15, absolute: 480 });
    const { token, headers } = await signIn(who.email);
    await age(token, { createdAt: ago(100), lastActiveAt: ago(14) });
    const res = await ping(headers);
    expect(res.status).toBe(200);
    const state = (await res.json()) as SessionState;
    expect(state).toMatchObject({
      idle_minutes: 15,
      absolute_minutes: 480,
      strictest_org_name: "Example org",
    });
    const server = Date.parse(state.server_time);
    expect(Date.parse(state.idle_expires_at as string) - server).toBeGreaterThan(14 * 60_000);
    expect(Date.parse(state.absolute_expires_at as string) - server).toBeLessThan(381 * 60_000);
    expect(Date.now() - ((await sessionRow(token))?.lastActiveAt?.getTime() ?? 0)).toBeLessThan(
      60_000,
    );
  });

  test("a ping counts from the person's last input, at most a minute back", async () => {
    const who = await person({ idle: 60 });
    const { token, headers } = await signIn(who.email);
    await age(token, { lastActiveAt: ago(30) });
    const res = await ping(headers, 45_000);
    expect(await idleSeconds(token)).toBeWithin(45, 48);
    const state = (await res.json()) as SessionState;
    expect(
      Date.parse(state.idle_expires_at as string) - Date.parse(state.server_time),
    ).toBeLessThanOrEqual(60 * 60_000 - 45_000);
    await age(token, { lastActiveAt: ago(30) });
    expect((await ping(headers, 3_600_000)).status).toBe(200);
    expect(await idleSeconds(token)).toBeWithin(60, 63);
  });

  test("a ping about older input than another tab's takes nothing back", async () => {
    const who = await person({ idle: 15 });
    const { token, headers } = await signIn(who.email);
    const last = ago(0.1);
    await age(token, { lastActiveAt: last });
    const state = (await (await ping(headers, 50_000)).json()) as SessionState;
    expect((await sessionRow(token))?.lastActiveAt).toEqual(last);
    expect(Date.parse(state.idle_expires_at as string)).toBe(last.getTime() + 15 * 60_000);
  });

  test("a ping has to say how old the input is", async () => {
    const who = await person({ idle: 15 });
    const { headers } = await signIn(who.email);
    expect((await request("/api/v2/me/activity", { method: "POST", headers })).status).toBe(422);
    expect((await ping(headers, -1)).status).toBe(422);
  });

  test("a ping that comes too late does not bring the session back", async () => {
    const who = await person({ idle: 15 });
    const { token, headers } = await signIn(who.email);
    await age(token, { lastActiveAt: ago(16) });
    await timedOut(await ping(headers), "idle");
    expect(await sessionRow(token)).toBeUndefined();
  });

  test("a bearer client's requests count as activity, and it times out when idle", async () => {
    const who = await person({ idle: 15 });
    const { token } = await signIn(who.email);
    const headers = { authorization: `Bearer ${token}` };
    await age(token, { lastActiveAt: ago(14) });
    expect((await request("/api/v2/me", { headers })).status).toBe(200);
    expect(Date.now() - ((await sessionRow(token))?.lastActiveAt?.getTime() ?? 0)).toBeLessThan(
      60_000,
    );
    await age(token, { lastActiveAt: ago(16) });
    const res = await request("/api/v2/me", { headers });
    expect(res.status).toBe(401);
    expect(((await res.json()) as Refusal).code).toBe("session.timed_out");
    expect(await sessionRow(token)).toBeUndefined();
  });

  test("a browser's requests are not activity, whatever token header they carry", async () => {
    const who = await person({ idle: 15 });
    const { token, headers } = await signIn(who.email);
    const last = ago(14);
    await age(token, { lastActiveAt: last });
    for (const authorization of [`Bearer ${token}`, "Bearer not.a-signature"]) {
      const res = await request("/api/v2/me", { headers: { ...headers, authorization } });
      expect(res.status).toBe(200);
    }
    expect((await sessionRow(token))?.lastActiveAt).toEqual(last);
    // A cookie that signs nobody in, under another name, leaves a bearer client one.
    const other = { authorization: `Bearer ${token}`, cookie: "theme=dark" };
    expect((await request("/api/v2/me", { headers: other })).status).toBe(200);
    expect(await idleSeconds(token)).toBeLessThan(5);
  });

  test("a staff API key has no time-out", async () => {
    const who = await person({ idle: 5, absolute: 60 });
    const [role] = await database.db
      .insert(schema.directus_roles)
      .values({ id: newId(), name: "Administrator" })
      .returning({ id: schema.directus_roles.id });
    await database.db
      .update(schema.directus_users)
      .set({ role: role?.id })
      .where(eq(schema.directus_users.id, who.userId));
    const { key } = await mintStaffKey(database.db, who.email, "sam", {
      now: new Date(Date.now() - 86_400_000),
    });
    const headers = { authorization: `Bearer ${key}` };
    expect((await request("/api/v2/me", { headers })).status).toBe(200);
    const state = (await (await request("/api/v2/me/session", { headers })).json()) as SessionState;
    expect(state.idle_minutes).toBeNull();
    expect(await sessionRow(key)).toBeDefined();
  });

  const heldSignIn = async (limits: { idle?: number; absolute?: number }) => {
    const who = await person(limits);
    const device = (n: number) => ({ [DEVICE_ID_HEADER]: `browser-number-000${n}` });
    await signIn(who.email, device(1));
    await signIn(who.email, device(2));
    const third = await signIn(who.email, device(3));
    expect((await sessionRow(third.token))?.held).toBe(true);
    return third;
  };

  const choose = async (headers: Record<string, string>) => {
    const choices = await request("/api/auth/other-sessions", { headers });
    expect(choices.status).toBe(200);
    const { devices } = (await choices.json()) as { devices: { id: string }[] };
    return request("/api/auth/other-sessions/replace-device", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ sessionId: devices[0]?.id }),
    });
  };

  test("a held sign-in can choose within its limits and is active from then", async () => {
    const third = await heldSignIn({ idle: 15, absolute: 480 });
    await age(third.token, { createdAt: ago(14), lastActiveAt: ago(14) });
    expect((await choose(third.headers)).status).toBe(200);
    expect(await idleSeconds(third.token)).toBeLessThan(5);
    expect((await request("/api/v2/me", { headers: third.headers })).status).toBe(200);
  });

  test("a held sign-in is idle from the moment it signed in", async () => {
    for (const path of ["/api/auth/other-sessions", "/api/auth/get-session", "/api/v2/me"]) {
      const third = await heldSignIn({ idle: 5 });
      await age(third.token, { createdAt: ago(6), lastActiveAt: ago(6) });
      await timedOut(await request(path, { headers: third.headers }), "idle");
      expect(await sessionRow(third.token)).toBeUndefined();
    }
  });

  test("a held sign-in cannot choose past its longest time signed in", async () => {
    const third = await heldSignIn({ absolute: 60 });
    await age(third.token, { createdAt: ago(61) });
    const res = await request("/api/auth/other-sessions/replace-device", {
      method: "POST",
      headers: { ...third.headers, "content-type": "application/json" },
      body: "{}",
    });
    await timedOut(res, "absolute");
    expect(await sessionRow(third.token)).toBeUndefined();
  });

  test("a held sign-in's token requests do not keep it going", async () => {
    const third = await heldSignIn({ idle: 15 });
    const last = ago(14);
    await age(third.token, { lastActiveAt: last });
    await request("/api/v2/me", { headers: { authorization: `Bearer ${third.token}` } });
    expect((await sessionRow(third.token))?.lastActiveAt).toEqual(last);
  });

  test("signing in again with an old session's cookie works and keeps the new cookie", async () => {
    const who = await person({ idle: 15 });
    const old = await signIn(who.email);
    await age(old.token, { lastActiveAt: ago(16) });
    const fresh = await signIn(who.email, { cookie: old.headers.cookie });
    expect(await sessionRow(old.token)).toBeUndefined();
    expect((await request("/api/v2/me", { headers: fresh.headers })).status).toBe(200);
  });

  test("signing out an old session succeeds", async () => {
    const who = await person({ idle: 15 });
    const { token, headers } = await signIn(who.email);
    await age(token, { lastActiveAt: ago(16) });
    const res = await request("/api/auth/sign-out", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(200);
    expect(await sessionRow(token)).toBeUndefined();
  });

  test("the participant portal goes on as nobody when an old session comes with it", async () => {
    for (const [path, origin] of [
      [`/api/participant/projects/${newId()}`, DASHBOARD],
      ["/api/v2/me", PORTAL],
    ] as const) {
      const who = await person({ idle: 15 });
      const { token, headers } = await signIn(who.email);
      await age(token, { lastActiveAt: ago(16) });
      const res = await request(path, { headers: { ...headers, origin } });
      expect(((await res.json()) as Refusal).code).not.toBe("session.timed_out");
      expect(await sessionRow(token)).toBeUndefined();
    }
  });

  test("a host upload into a held project after a time-out says to sign in again", async () => {
    const who = await person({ idle: 15 });
    const workspaceId = newId();
    const projectId = newId();
    const billingId = newId();
    await database.db
      .insert(schema.billing_account)
      .values({ id: billingId, org_id: who.orgId, tier: "free" });
    await database.db.insert(schema.workspace).values({
      id: workspaceId,
      name: "Default",
      org_id: who.orgId,
      billing_account_id: billingId,
    });
    await database.db.insert(schema.project).values({
      id: projectId,
      name: "Held",
      workspace_id: workspaceId,
      is_conversation_allowed: true,
      is_share_gate_pending: true,
    });
    const { token, headers } = await signIn(who.email);
    await age(token, { lastActiveAt: ago(16) });
    const upload = () =>
      request(`/api/participant/projects/${projectId}/conversations/initiate`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ name: "evening.mp3", pin: "", source: "DASHBOARD_UPLOAD" }),
      });
    // The request that meets the ended session, and the one after it.
    for (const res of [await upload(), await upload()]) {
      expect(res.status).toBe(401);
      expect(((await res.json()) as Refusal).code).toBe("auth.session_expired");
    }
    expect(await sessionRow(token)).toBeUndefined();
  });

  test("an admin sets the limits and they apply on the next request", async () => {
    const who = await person(null, "admin");
    const { token, headers } = await signIn(who.email);
    await age(token, { createdAt: ago(120) });
    const path = `/api/v2/orgs/${who.orgId}/session-policy`;
    expect(await (await request(path, { headers })).json()).toEqual({
      idle_minutes: null,
      absolute_minutes: null,
      confirm_word: "Example org",
    });
    const put = (body: unknown) =>
      request(path, {
        method: "PUT",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    for (const bad of [
      { idle_minutes: 4, absolute_minutes: null },
      { idle_minutes: 1441, absolute_minutes: null },
      { idle_minutes: null, absolute_minutes: 59 },
      { idle_minutes: null, absolute_minutes: 10081 },
      { idle_minutes: 30 },
    ])
      expect((await put(bad)).status).toBe(422);
    const saved = await put({ idle_minutes: 30, absolute_minutes: 480 });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ idle_minutes: 30, absolute_minutes: 480 });
    const [row] = await database.db
      .select()
      .from(schema.org_session_policy)
      .where(eq(schema.org_session_policy.org_id, who.orgId));
    expect(row?.updated_by).toBe(who.appUserId);
    // The cached "no policy" is gone: this session is now held to the new limits.
    const state = (await (await request("/api/v2/me/session", { headers })).json()) as SessionState;
    expect(state.idle_minutes).toBe(30);
    // Tightened below the session's age: the next request ends it.
    expect((await put({ idle_minutes: 30, absolute_minutes: 60 })).status).toBe(200);
    await timedOut(await request("/api/v2/me", { headers }), "absolute");
  });

  test("a limit loosened elsewhere is read again before a session is ended", async () => {
    const who = await person({ idle: 15 });
    const { token, headers } = await signIn(who.email);
    expect((await request("/api/v2/me", { headers })).status).toBe(200);
    await database.db
      .update(schema.org_session_policy)
      .set({ idle_minutes: 60 })
      .where(eq(schema.org_session_policy.org_id, who.orgId));
    await age(token, { lastActiveAt: ago(20) });
    expect((await request("/api/v2/me", { headers })).status).toBe(200);
    forgetSessionPolicies(database.db);
  });

  /** A person with a project of their own, and a chat and an assistant run in it. */
  const hostWithProject = async (limits: { idle?: number; absolute?: number }) => {
    const who = await person(limits, "owner");
    const [account, workspaceId, projectId, chatId, runId] = [1, 2, 3, 4, 5].map(() => newId());
    const db = database.db;
    await db.insert(schema.billing_account).values({ id: account as string });
    await db.insert(schema.workspace).values({
      id: workspaceId as string,
      org_id: who.orgId,
      name: "A workspace",
      billing_account_id: account as string,
    });
    await db.insert(schema.workspace_membership).values({
      id: newId(),
      workspace_id: workspaceId as string,
      user_id: who.appUserId,
      role: "owner",
    });
    await db.insert(schema.project).values({
      id: projectId as string,
      name: "A project",
      language: "en",
      workspace_id: workspaceId as string,
      directus_user_id: who.userId,
      is_conversation_allowed: true,
    });
    await db.insert(schema.project_chat).values({
      id: chatId as string,
      project_id: projectId as string,
      name: "A chat",
      chat_mode: "deep_dive",
      user_created: who.userId,
    });
    await db.insert(schema.project_agentic_run).values({
      id: runId as string,
      project_id: projectId as string,
      project_chat_id: chatId as string,
      directus_user_id: who.userId,
      status: "queued",
    });
    return { ...who, projectId, chatId, runId };
  };

  type Host = Awaited<ReturnType<typeof hostWithProject>>;

  /** Every kind of stream a signed-in person holds open, by what opens it. */
  const STREAMS: Record<
    string,
    (h: Host, headers: Record<string, string>) => Response | Promise<Response>
  > = {
    "live monitoring": (h, headers) =>
      request(`/api/v2/bff/conversations/monitor/stream?project_id=${h.projectId}`, { headers }),
    "a chat reply": (h, headers) =>
      request(`/api/chats/${h.chatId}`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
      }),
    "an assistant reply": (h, headers) =>
      request(`/api/agentic/runs/${h.runId}/stream`, { method: "POST", headers }),
    "an assistant run's events": (h, headers) =>
      request(`/api/agentic/runs/${h.runId}/events`, {
        headers: { ...headers, accept: "text/event-stream" },
      }),
  };

  /** Reads a stream to its end in the background; `ended` says whether it got there. */
  const follow = (res: Response) => {
    const state = { ended: false };
    const done = (async () => {
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      while (!(await reader.read()).done);
      state.ended = true;
    })();
    return {
      state,
      endsWithin: (ms: number) =>
        Promise.race([done.then(() => true), Bun.sleep(ms).then(() => false)]),
    };
  };

  for (const [name, open] of Object.entries(STREAMS)) {
    const ENDINGS: Record<string, (token: string, headers: Record<string, string>) => unknown> = {
      "goes idle past its limit": (token) => age(token, { lastActiveAt: ago(16) }),
      "passes its longest time": (token) => age(token, { createdAt: ago(481) }),
      "signs out": (_, headers) =>
        request("/api/auth/sign-out", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: "{}",
        }),
    };
    for (const [ending, end] of Object.entries(ENDINGS)) {
      test(`${name} stops when the person ${ending}`, async () => {
        const host = await hostWithProject({ idle: 15, absolute: 480 });
        const { token, headers } = await signIn(host.email);
        const res = await open(host, headers);
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toStartWith("text/event-stream");
        const stream = follow(res);
        // Several checks pass while the sign-in stands.
        expect(await stream.endsWithin(RECHECK_MS * 6)).toBe(false);
        await end(token, headers);
        expect(await stream.endsWithin(RECHECK_MS * 20)).toBe(true);
      });
    }
  }

  test("a chat reply cut off by a time-out stops the model call", async () => {
    const host = await hostWithProject({ idle: 15 });
    const { token, headers } = await signIn(host.email);
    modelCalls.length = 0;
    const stream = follow(
      await (STREAMS["a chat reply"] as (typeof STREAMS)[string])(host, headers),
    );
    await Bun.sleep(RECHECK_MS * 2);
    await age(token, { lastActiveAt: ago(16) });
    expect(await stream.endsWithin(RECHECK_MS * 20)).toBe(true);
    expect(modelCalls.at(-1)?.abortSignal?.aborted).toBe(true);
  });

  test("a stream that needs no sign-in goes on when one that came with it ends", async () => {
    const who = await person({ idle: 15 });
    const { token, headers } = await signIn(who.email);
    const res = await request(`/api/conversations/health/stream?conversation_ids=${newId()}`, {
      headers,
    });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    await age(token, { lastActiveAt: ago(16) });
    const next = (async () => {
      while (!(await reader.read()).done);
      return "ended";
    })();
    expect(await Promise.race([next, Bun.sleep(RECHECK_MS * 6).then(() => "open")])).toBe("open");
    await reader.cancel();
  });

  test("a tightened limit reaches every API process at once", async () => {
    const who = await person({ idle: 120 }, "admin");
    const { headers } = await signIn(who.email);
    // Another process: its own cache, listening on its own connection.
    const other = createDb({ url, poolMax: 2 });
    const listener = postgres(url, { max: 1, onnotice: () => {} });
    const hub = new Hub(
      listener,
      createLogger({ level: "silent", service: "t", release: "r", env: "test" }),
    );
    try {
      followSessionPolicyChanges(other.db, hub);
      await hub.start();
      expect((await policyFor(other.db, who.userId)).idleMinutes).toBe(120);
      const saved = await request(`/api/v2/orgs/${who.orgId}/session-policy`, {
        method: "PUT",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ idle_minutes: 60, absolute_minutes: null }),
      });
      expect(saved.status).toBe(200);
      // Well inside the cache's own life, so only the notification can explain it.
      let seen = 120;
      for (let i = 0; i < 40 && seen !== 60; i++) {
        await Bun.sleep(25);
        seen = (await policyFor(other.db, who.userId)).idleMinutes as number;
      }
      expect(seen).toBe(60);
    } finally {
      await hub.stop();
      await listener.end();
      await other.close();
    }
  });

  test("only owners and admins read or set an organisation's limits", async () => {
    const owner = await person(null, "owner");
    const outsider = await person(null, "owner");
    for (const role of ["member", "billing"]) {
      const who = await person(null, role);
      const { headers } = await signIn(who.email);
      const res = await request(`/api/v2/orgs/${who.orgId}/session-policy`, { headers });
      expect(res.status).toBe(403);
    }
    const { headers } = await signIn(outsider.email);
    const put = await request(`/api/v2/orgs/${owner.orgId}/session-policy`, {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ idle_minutes: 5, absolute_minutes: null }),
    });
    expect(put.status).toBe(403);
    const anonymous = await request(`/api/v2/orgs/${owner.orgId}/session-policy`);
    expect(anonymous.status).toBe(401);
  });
});
