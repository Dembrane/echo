import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createAuth, identityAccount } from "@dembrane/auth";
import { newId } from "@dembrane/core";
import { connect, createDb, migrate, schema } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AccountDeps } from "../src/deps";
import { settingsRoutes } from "../src/settings";

// A scratch database per run: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `account_password_change_${process.pid}`;
const DASHBOARD = "http://localhost:5173";
const EMAIL = "changes@example.com";
const OLD = "a-long-enough-password";
const NEW = "A-longer-new-password-1!";

run("changing the password", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let auth: ReturnType<typeof createAuth>;
  let app: Hono<Env>;
  let userId: string;

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 2 });
    auth = createAuth({
      db: database.db,
      secret: "x".repeat(48),
      baseURL: "http://localhost:8080",
      trustedOrigins: [DASHBOARD],
      secureCookies: false,
      defaultDirectusRoleId: null,
      sendCode: async () => {},
    });
    userId = (await auth.api.signUpEmail({ body: { email: EMAIL, password: OLD, name: "A B" } }))
      .user.id;
    await database.db
      .update(schema.auth_user)
      .set({ emailVerified: true })
      .where(eq(schema.auth_user.id, userId));

    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("principal", {
        appUserId: userId,
        directusUserId: userId,
        isStaff: false,
      } satisfies Signed);
      await next();
    });
    app.route(
      "/",
      settingsRoutes({
        db: database.db,
        auth,
        identity: identityAccount(auth, database.db),
        limiter: new RateLimiter(new MemoryRateCounter()),
      } as unknown as AccountDeps),
    );
  });

  afterAll(async () => {
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const signIn = async (password: string) =>
    (await auth.api.signInEmail({ body: { email: EMAIL, password } })).token;
  const tokens = async () =>
    (
      await database.db
        .select({ token: schema.auth_session.token })
        .from(schema.auth_session)
        .where(eq(schema.auth_session.userId, userId))
    )
      .map((s) => s.token)
      .sort();

  test("keeps the session that made it and any API key, and ends the others", async () => {
    const here = await signIn(OLD);
    await signIn(OLD);
    await signIn(OLD);
    const key = `key-${newId()}`;
    await database.db.insert(schema.auth_session).values({
      id: newId(),
      userId,
      token: key,
      expiresAt: new Date(Date.now() + 86_400_000),
      userAgent: "staff-api-key:suite|until=4102444800|scope=staff:accounts",
    });

    const res = await app.request("/api/user-settings/password", {
      method: "PATCH",
      headers: { authorization: `Bearer ${here}`, "content-type": "application/json" },
      body: JSON.stringify({ current_password: OLD, new_password: NEW }),
    });
    expect(res.status).toBe(200);
    expect(await tokens()).toEqual([here, key].sort());
    expect(await signIn(NEW)).toBeTruthy();
  });

  test("goes through account settings only", async () => {
    const here = await signIn(NEW);
    const res = await auth.handler(
      new Request("http://localhost:8080/api/auth/change-password", {
        method: "POST",
        headers: {
          authorization: `Bearer ${here}`,
          origin: DASHBOARD,
          "content-type": "application/json",
        },
        body: JSON.stringify({ currentPassword: NEW, newPassword: `${NEW}-again` }),
      }),
    );
    expect(res.status).toBe(404);
  });
});
