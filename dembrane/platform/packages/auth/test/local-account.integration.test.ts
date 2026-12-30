import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb, createTestDatabase } from "@dembrane/db";
import postgres from "postgres";
import { LOCAL_EMAIL, localAccount } from "../scripts/local-account";
import { createAuth } from "../src";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `auth_local_account_${process.pid}`;
const env = { APP_ENV: "local", AUTH_SECRET: "x".repeat(48) };

run("local account", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  const file = join(mkdtempSync(join(tmpdir(), "local-account-")), "account.txt");

  beforeAll(async () => {
    database = createDb({ url: await createTestDatabase(admin as string, dbName), poolMax: 2 });
  });
  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("is refused outside a local environment", async () => {
    const prod = localAccount(database.db, { ...env, APP_ENV: "prod" }, file);
    await expect(prod).rejects.toThrow("APP_ENV=local");
  });

  test("can sign in at once, and a second start gives the same account", async () => {
    const made = await localAccount(database.db, env, file);
    const auth = createAuth({
      db: database.db,
      secret: env.AUTH_SECRET,
      baseURL: "http://localhost:8080",
      trustedOrigins: [],
      secureCookies: false,
      defaultDirectusRoleId: null,
      sendCode: async () => {},
    });
    const signedIn = await auth.api.signInEmail({
      body: { email: LOCAL_EMAIL, password: made.password as string },
    });
    expect(signedIn.user.email).toBe(LOCAL_EMAIL);
    expect(await localAccount(database.db, env, file)).toEqual(made);
    expect(readFileSync(file, "utf8").trim()).toBe(made.password as string);
    expect(statSync(file).mode & 0o077).toBe(0);
  });
});
