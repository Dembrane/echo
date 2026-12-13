import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHmac } from "node:crypto";
import { createDb, createTestDatabase } from "@dembrane/db";
import postgres from "postgres";
import { createAuth, identityAccount } from "../src";

// A scratch database per run: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `auth_second_factor_${process.pid}`;
const PASSWORD = "a-long-test-password-1";

/** RFC 6238 code for a base32 secret, as an authenticator app computes it. */
function totp(base32: string, at = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of base32.replace(/=+$/, "").toUpperCase())
    bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)?.map((b) => Number.parseInt(b, 2)) ?? []);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const offset = (h[h.length - 1] as number) & 0xf;
  return String((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** The cookies a response set, as the next request sends them. */
const cookiesOf = (headers: Headers) =>
  headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

run("staff standing needs a session made by the authenticator code", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let auth: ReturnType<typeof createAuth>;
  const resets: { email: string; token: string }[] = [];

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, dbName);
    database = createDb({ url, poolMax: 2 });
    auth = createAuth({
      db: database.db,
      secret: "x".repeat(48),
      baseURL: "http://localhost:8080",
      trustedOrigins: ["http://localhost:5173"],
      secureCookies: false,
      defaultDirectusRoleId: null,
      sendCode: async () => {},
      sendResetPassword: async (email, _url, token) => {
        resets.push({ email, token });
      },
    });
  });

  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const session = async (cookie: string) =>
    (await auth.api.getSession({ headers: new Headers({ cookie }) }))?.session as
      | { secondFactor?: boolean }
      | undefined;

  test("a password alone is not the second factor; the authenticator code is", async () => {
    const email = "second-factor@example.test";
    await auth.api.signUpEmail({ body: { email, password: "set-before-proving", name: "Second" } });
    // The reset link proves the address and sets the password, as the dashboard does.
    await auth.api.requestPasswordReset({ body: { email, redirectTo: "http://localhost:5173" } });
    await auth.api.resetPassword({
      body: {
        newPassword: PASSWORD,
        token: resets.findLast((r) => r.email === email)?.token as string,
      },
    });

    // Password without two-factor: no second factor.
    const byPassword = await auth.api.signInEmail({
      body: { email, password: PASSWORD },
      returnHeaders: true,
    });
    let cookie = cookiesOf(byPassword.headers);
    expect((await session(cookie))?.secondFactor).toBe(false);

    // Turning two-factor on, through the settings endpoints, with the person's password.
    const enabled = await auth.api.enableTwoFactor({
      body: { password: PASSWORD },
      headers: new Headers({ cookie }),
      returnHeaders: true,
    });
    cookie = cookiesOf(enabled.headers) || cookie;
    if (enabled.response.method !== "totp") throw new Error("two-factor is by authenticator app");
    const secret = new URL(enabled.response.totpURI).searchParams.get("secret") as string;
    const confirmed = await auth.api.verifyTOTP({
      body: { code: totp(secret) },
      headers: new Headers({ cookie }),
      returnHeaders: true,
    });
    cookie = cookiesOf(confirmed.headers) || cookie;

    // Password alone now stops at the code step and makes no session.
    const first = await auth.api.signInEmail({
      body: { email, password: PASSWORD },
      returnHeaders: true,
    });
    expect((first.response as { twoFactorRedirect?: boolean }).twoFactorRedirect).toBe(true);
    const pending = cookiesOf(first.headers);
    expect(await session(pending)).toBeUndefined();

    // The code step makes the session, marked as having passed the second factor.
    const second = await auth.api.verifyTOTP({
      body: { code: totp(secret) },
      headers: new Headers({ cookie: pending }),
      returnHeaders: true,
    });
    const headers = new Headers({ cookie: cookiesOf(second.headers) });
    const read = () => auth.api.getSession({ headers });
    const current = await read();
    if (!current) throw new Error("Missing session");
    expect(current.session.secondFactor).toBe(true);
    expect(current.user.twoFactorEnabled).toBe(true);
    const id = current.session.id;
    const user = current.user.id;
    const identity = identityAccount(auth, database.db);
    const at = new Date();
    expect(await identity.confirmStaffSession(user, id, "bad", at)).toBe(false);
    expect(await identity.confirmStaffSession(user, crypto.randomUUID(), totp(secret), at)).toBe(
      false,
    );
    expect((await read())?.session.staffConfirmedAt).toBeFalsy();
    const code = totp(secret);
    const attempts = await Promise.all(
      [0, 1].map(() => identity.confirmStaffSession(user, id, code, at)),
    );
    expect(attempts.sort()).toEqual([false, true]);
    expect((await read())?.session.staffConfirmedAt).toEqual(at);
    expect((await read())?.session.createdAt).toEqual(current.session.createdAt);
    expect((await read())?.session.staffActiveAt).toEqual(at);
    const used = new Date(at.getTime() + 9 * 60_000);
    expect(await identity.recordStaffActivity(user, crypto.randomUUID(), used)).toBeNull();
    expect(await identity.recordStaffActivity(crypto.randomUUID(), id, used)).toBeNull();
    expect(await identity.recordStaffActivity(user, id, used)).toBe(used.getTime() + 600_000);
    expect((await read())?.session.staffActiveAt).toEqual(used);
    expect((await read())?.session.staffConfirmedAt).toEqual(at);
    expect(
      await identity.recordStaffActivity(user, id, new Date(used.getTime() + 600_000)),
    ).toBeNull();
    expect((await read())?.session.staffActiveAt).toEqual(used);
    expect(await identity.disableTotp(user, totp(secret))).toBe("ok");
    expect((await read())?.session.secondFactor).toBe(false);
    expect((await read())?.session.staffActiveAt).toBeFalsy();
    expect(await identity.recordStaffActivity(user, id, at)).toBeNull();
    expect((await read())?.session.staffConfirmedAt).toBeFalsy();
    expect(await identity.confirmStaffSession(user, id, totp(secret), at)).toBe(false);
  });
});
