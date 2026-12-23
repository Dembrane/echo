import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHmac } from "node:crypto";
import { Access, DrizzleAccessStore, MemoryStaffAudit } from "@dembrane/access";
import { mintStaffKey } from "@dembrane/accounts";
import { auditTrail, noteOrgSignIn } from "@dembrane/audit";
import {
  CLOSED_SIGN_IN_ROUTES,
  createAuth,
  GOOGLE_SIGN_IN_ROUTES,
  identityAccount,
  SIGN_IN_ROUTES,
  skipDay,
} from "@dembrane/auth";
import type { Billing } from "@dembrane/billing";
import { loadConfig, publicValues } from "@dembrane/config";
import { newId } from "@dembrane/core";
import { createDb, migrate, schema } from "@dembrane/db";
import { fakeModels } from "@dembrane/llm";
import { MemoryMailer } from "@dembrane/mail";
import { createLogger, initTracing } from "@dembrane/observability";
import postgres from "postgres";
import { contextForGrant } from "../../../packages/agent-access/src/context";
import { agentStorage } from "../../../packages/agent-access/src/storage";
import { buildApp } from "../src/app";
import type { Deps } from "../src/deps";
import { principalLookup } from "../src/principals";
import { fakeEntra, type Grant } from "./support/fake-entra";

// A scratch database per run: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const PASSWORD = "a-long-enough-password";

const loaded = loadConfig({
  APP_ENV: "test",
  DATABASE_URL: "postgres://u@h/d",
  AUTH_SECRET: "s".repeat(48),
  INVITE_HASH_SECRET: "i".repeat(32),
});
const DASHBOARD = new URL(loaded.values.http.dashboardUrl).origin;
const LOGIN = `${DASHBOARD}/login`;
const API = "http://localhost:8080";
const TENANT = "11111111-1111-4111-8111-111111111111";
const OTHER_TENANT = "22222222-2222-4222-8222-222222222222";
const CLIENT = "33333333-3333-4333-8333-333333333333";
const SECRET = "fake-secret-value-for-tests-0001";

/** A response body as it arrives: the assertions are its type check. */
type Json = ReturnType<typeof JSON.parse>;

const RECHECK_MS = 50;

// The sign-in library is the auth package's dependency, not the API's.
const { symmetricEncrypt } = (await import(
  Bun.resolveSync("better-auth/crypto", `${import.meta.dir}/../../../packages/auth`)
)) as { symmetricEncrypt: (o: { key: unknown; data: string }) => Promise<string> };

/** What an authenticator app shows now for a base32 secret (RFC 6238). */
function totp(secret: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(step).digest();
  const at = (mac.at(-1) as number) & 0x0f;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** How a signed-in client sends its session: as the cookie, or as a bearer token. */
type Way = "cookie" | "bearer";
const SESSION_COOKIE = "dembrane.session_token";

/** A browser: keeps the cookies it is given and sends them back. */
class Browser {
  private cookies = new Map<string, string>();
  constructor(private readonly way: Way) {}
  take(res: Response) {
    for (const line of res.headers.getSetCookie()) {
      const [pair = "", ...attributes] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      if (attributes.some((a) => /^\s*max-age=0$/i.test(a))) this.cookies.delete(name);
      else this.cookies.set(name, pair.slice(at + 1));
    }
    return res;
  }
  set(name: string, value: string) {
    this.cookies.set(name, value);
  }
  /** Whether this is the session with that token. */
  holds(token: string) {
    return Boolean(this.cookies.get(SESSION_COOKIE)?.startsWith(token));
  }
  /** `as: "cookie"` is for what only a browser may do, whatever the client under test. */
  send(as: Way = this.way): Record<string, string> {
    const token = as === "bearer" ? this.cookies.get(SESSION_COOKIE) : undefined;
    return {
      origin: DASHBOARD,
      cookie: [...this.cookies]
        .filter(([name]) => !(token && name === SESSION_COOKIE))
        .map(([k, v]) => `${k}=${v}`)
        .join("; "),
      ...(token && { authorization: `Bearer ${token}` }),
    };
  }
}

interface Person {
  id: string;
  appUserId: string;
  email: string;
  /** Set once two-step is on. */
  secret?: string;
  backupCodes?: string[];
}

const suite = (way: Way) => () => {
  setDefaultTimeout(60_000);
  const dbName = `two_step_${way}_${process.pid}`;
  let database: ReturnType<typeof createDb>;
  let sql: ReturnType<typeof postgres>;
  let auth: ReturnType<typeof createAuth>;
  let app: ReturnType<typeof buildApp>;
  let entra: Awaited<ReturnType<typeof fakeEntra>>;
  const codes = new Map<string, string>();
  const sent: { name: string; data: Json }[] = [];
  /** STAFF_TWO_STEP_RESET_ACCOUNTS, filled by the tests that need someone named. */
  const named: string[] = [];

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    sql = postgres(url, { max: 2, onnotice: () => {} });
    entra = await fakeEntra([TENANT, OTHER_TENANT]);
    entra.register(CLIENT, SECRET);
    auth = createAuth({
      db: database.db,
      secret: "s".repeat(48),
      baseURL: API,
      trustedOrigins: [DASHBOARD],
      secureCookies: false,
      defaultDirectusRoleId: null,
      google: { clientId: "google-test-client", clientSecret: "google-test-secret" },
      codeSignInAllowed: async () => true,
      sendCode: async (email, code) => {
        codes.set(email, code);
      },
      orgSignIn: {
        authority: entra.url,
        loginURL: LOGIN,
        onEvent: async (event) => {
          if (event.type !== "secret_expired") await noteOrgSignIn(event);
        },
      },
    });
    const logger = createLogger({ level: "silent", service: "t", release: "r", env: "test" });
    const queue = {
      enqueue: async (job: { name: string }, data: Json) => {
        sent.push({ name: job.name, data });
        return null;
      },
    };
    app = buildApp({
      config: {
        ...loaded.values,
        support: { ...loaded.values.support, twoStepResetAccounts: named },
      },
      publicConfig: publicValues(loaded),
      logger,
      tracer: initTracing({ service: "t", release: "r", env: "test", sampleRatio: 1 }).tracer,
      pingDb: async () => 1,
      workerFreshness: async () => ({ ageS: 4, jobAgeS: 30 }),
      auth,
      principalFor: principalLookup(database.db),
      access: new Access(new DrizzleAccessStore(database.db)),
      db: database.db,
      models: fakeModels({}),
      queue: queue as unknown as Deps["queue"],
      deliverWebhook: async () => ({ status: 200, text: "" }),
      identity: identityAccount(auth, database.db),
      notifier: {} as Deps["notifier"],
      // The tests sign one address in more often than the limits allow.
      limiter: {
        check: async () => {},
        checkUser: async () => {},
        allow: async () => true,
      } as unknown as Deps["limiter"],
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
      audit: auditTrail(database.db, logger),
      streamRecheckMs: RECHECK_MS,
    });
  });

  afterAll(async () => {
    entra?.stop();
    await sql?.end();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  // ---- people and organisations ----

  const person = async (email: string): Promise<Person> => {
    const res = await auth.api.signUpEmail({ body: { email, password: PASSWORD, name: "A B" } });
    await sql`update auth_user set email_verified = true where id = ${res.user.id}`;
    await sql`update directus_users set status = 'active' where id = ${res.user.id}`;
    const appUserId = newId();
    await sql`insert into app_user (id, directus_user_id, email, display_name)
      values (${appUserId}, ${res.user.id}, ${email}, ${email.split("@")[0] as string})`;
    return { id: res.user.id, appUserId, email };
  };

  interface Org {
    id: string;
    name: string;
    workspace: string;
    project: string;
    conversation: string;
  }

  let slugs = 0;
  const org = async (members: readonly (readonly [Person, string])[]): Promise<Org> => {
    const o = {
      id: newId(),
      name: `Org ${++slugs}`,
      workspace: newId(),
      project: newId(),
      conversation: newId(),
    };
    const account = newId();
    await sql`insert into org (id, name) values (${o.id}, ${o.name})`;
    await sql`insert into billing_account (id, org_id, tier, status)
      values (${account}, ${o.id}, 'changemaker', 'active')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id, visibility)
      values (${o.workspace}, 'Participation', ${o.id}, ${account}, 'open_to_organisation')`;
    await sql`insert into project (id, name, language, workspace_id, visibility, is_conversation_allowed)
      values (${o.project}, ${`Project of ${o.name}`}, 'en', ${o.workspace}, 'workspace', true)`;
    await sql`insert into conversation (id, project_id, participant_name, created_at)
      values (${o.conversation}, ${o.project}, 'Resident', now())`;
    for (const [who, role] of members) await join(o, who, role);
    return o;
  };

  const join = async (o: Org, who: Person, role: string) => {
    await sql`insert into org_membership (id, org_id, user_id, role)
      values (${newId()}, ${o.id}, ${who.appUserId}, ${role})`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${newId()}, ${o.workspace}, ${who.appUserId}, ${role}, 'direct')`;
  };

  /** Gives the organisation a Microsoft connection for `domain`, as its setup leaves it. */
  const connect = async (o: Org, domain: string) => {
    const context = await auth.$context;
    await database.db.insert(schema.org_sso_connection).values({
      orgId: o.id,
      tenantId: TENANT,
      clientId: CLIENT,
      clientSecretEnc: await symmetricEncrypt({ key: context.secretConfig, data: SECRET }),
      secretLast4: "0001",
      status: "ok",
      // As the product writes it: a test matches the row by this moment, to the millisecond.
      updatedAt: new Date(),
    });
    await database.db.insert(schema.org_sso_domain).values({
      id: newId(),
      orgId: o.id,
      domain,
      token: "t",
      verifiedAt: new Date(),
    });
  };

  // ---- requests ----

  const call = async (
    browser: Browser,
    method: string,
    path: string,
    body?: unknown,
    as?: Way,
  ): Promise<{ status: number; body: Json; location: string | null }> => {
    const res = browser.take(
      await app.request(`${API}${path}`, {
        method,
        headers: { "content-type": "application/json", ...browser.send(as) },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      }),
    );
    const location = res.headers.get("location");
    return { status: res.status, body: await res.json().catch(() => null), location };
  };
  const post = (browser: Browser, path: string, body: unknown = {}) =>
    call(browser, "POST", `/api/auth${path}`, body);

  const signedInAs = async (browser: Browser) =>
    (await call(browser, "GET", "/api/auth/get-session")).body?.user?.email ?? null;

  const byPassword = async (who: Person) => {
    const browser = new Browser(way);
    const res = await post(browser, "/sign-in/email", { email: who.email, password: PASSWORD });
    expect(res.status).toBe(200);
    return { browser, ...res };
  };

  const byCode = async (who: Person) => {
    const browser = new Browser(way);
    await post(browser, "/email-otp/send-verification-otp", { email: who.email, type: "sign-in" });
    const res = await post(browser, "/sign-in/email-otp", {
      email: who.email,
      otp: codes.get(who.email),
    });
    expect(res.status).toBe(200);
    return { browser, ...res };
  };

  /** Google's answer to the code, in place of the network. */
  const byGoogle = async (who: Person) => {
    const browser = new Browser(way);
    const res = await post(browser, "/sign-in/social", {
      provider: "google",
      callbackURL: `${DASHBOARD}/home`,
      errorCallbackURL: LOGIN,
    });
    const state = new URL(res.body.url).searchParams.get("state") as string;
    const real = globalThis.fetch;
    const part = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const idToken = `${part({ alg: "none" })}.${part({ sub: `g-${who.email}`, email: who.email, email_verified: true, name: "G" })}.x`;
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      String(input instanceof Request ? input.url : input).includes("googleapis.com/token")
        ? Response.json({ access_token: "a", id_token: idToken, token_type: "Bearer" })
        : real(input, init)) as typeof fetch;
    try {
      const back = browser.take(
        await app.request(`${API}/api/auth/callback/google?code=c&state=${state}`, {
          headers: browser.send(),
        }),
      );
      return { browser, to: new URL(back.headers.get("location") as string) };
    } finally {
      globalThis.fetch = real;
    }
  };

  const byMicrosoft = async (who: Person, grant: Grant = {}) => {
    const browser = new Browser(way);
    const started = await post(browser, "/org-sign-in/start", {
      email: who.email,
      callbackURL: `${DASHBOARD}/home`,
      errorCallbackURL: LOGIN,
    });
    expect(started.status).toBe(200);
    const at = entra.authorize(started.body.url, {
      ...grant,
      claims: { oid: `oid-${who.email}`, email: who.email, ...grant.claims },
    });
    const res = browser.take(
      await app.request(
        `${API}/api/auth/org-sign-in/callback?${new URLSearchParams(at as Record<string, string>)}`,
        { headers: browser.send() },
      ),
    );
    return { browser, to: new URL(res.headers.get("location") as string) };
  };

  const code = (who: Person) => totp(who.secret as string);
  const enterCode = (browser: Browser, who: Person) =>
    post(browser, "/two-factor/verify-totp", { code: code(who) });

  /** Sets two-step up through sign-in itself, the way the setup step does. */
  const setUp = async (who: Person, browser?: Browser) => {
    const at = browser ?? (await byPassword(who)).browser;
    const enabled = await post(at, "/two-factor/enable", { password: PASSWORD });
    expect(enabled.status).toBe(200);
    who.secret = new URL(enabled.body.totpURI).searchParams.get("secret") as string;
    who.backupCodes = enabled.body.backupCodes;
    expect((await enterCode(at, who)).status).toBe(200);
    return at;
  };

  /** A password sign-in finished with a code. */
  const withCode = async (who: Person) => {
    const { browser, body } = await byPassword(who);
    expect(body.twoFactorRedirect).toBe(true);
    expect((await enterCode(browser, who)).status).toBe(200);
    return browser;
  };

  const twoStep = (o: Org) => `/api/v2/orgs/${o.id}/two-step`;
  const require = async (o: Org, by: Browser, skips_allowed = 0, confirm: string = o.name) =>
    call(by, "PUT", twoStep(o), { required: true, skips_allowed, confirm }, "cookie");

  /** Each way into an organisation's data the tests ask about. */
  const paths = (o: Org) => [
    `/api/v2/orgs/${o.id}`,
    `/api/v2/workspaces/${o.workspace}/usage`,
    `/api/v2/projects/${o.project}/bff`,
  ];
  const opens = async (browser: Browser, o: Org) => {
    const seen = [];
    for (const path of paths(o)) seen.push((await call(browser, "GET", path)).status);
    return seen;
  };
  const heldOut = async (browser: Browser, o: Org) => {
    for (const path of paths(o)) {
      const res = await call(browser, "GET", path);
      expect([path, res.status, res.body?.code]).toEqual([path, 403, "two_step.required"]);
    }
  };
  const open = async (browser: Browser, o: Org) =>
    expect(await opens(browser, o)).toEqual([200, 200, 200]);

  const mine = async (browser: Browser) => (await call(browser, "GET", "/api/v2/me/two-step")).body;
  const skip = (browser: Browser, o: Org) =>
    call(browser, "POST", "/api/v2/me/two-step/skip", { org_id: o.id });
  /** Today's skips become yesterday's, as at the next midnight. */
  const nextDay = (who: Person) =>
    sql`update org_two_step_skip set day = day - 1 where user_id = ${who.id}`;

  const actions = async (o: Org) =>
    (await sql`select action, result from audit_event where org_id = ${o.id} order by seq`).map(
      (r) => `${r.action}:${r.result}`,
    );

  /** An organisation with an owner who has two-step on, a member without, and another org. */
  const setting = async (slug: string) => {
    const owner = await person(`owner@${slug}.example`);
    const member = await person(`member@${slug}.example`);
    const a = await org([
      [owner, "owner"],
      [member, "member"],
    ]);
    const b = await org([[member, "member"]]);
    const boss = await setUp(owner);
    return { a, b, owner, member, boss };
  };

  // ---- the setting ----

  test("off by default, and nothing is asked of anyone", async () => {
    const s = await setting("default");
    const { browser } = await byPassword(s.member);
    await open(browser, s.a);
    expect((await mine(browser)).orgs).toEqual([]);
    const seen = await call(s.boss, "GET", twoStep(s.a));
    expect(seen.body).toMatchObject({ required: false, skips_allowed: 2, lacking: 1 });
  });

  test("whoever turns it on has two-step on themselves", async () => {
    const s = await setting("yours");
    await sql`update org_membership set role = 'admin'
      where org_id = ${s.a.id} and user_id = ${s.member.appUserId}`;
    const { browser } = await byPassword(s.member);
    const refused = await require(s.a, browser);
    expect([refused.status, refused.body.code]).toEqual([400, "two_step.yours_first"]);
    expect((await require(s.a, s.boss)).status).toBe(200);
  });

  test("a session open at the moment it is turned on is held, for that organisation only", async () => {
    const s = await setting("open");
    const { browser } = await byPassword(s.member);
    await open(browser, s.a);
    expect((await require(s.a, s.boss)).status).toBe(200);
    await heldOut(browser, s.a);
    await open(browser, s.b);
    // Still signed in, with their account, their organisations and help.
    expect(await signedInAs(browser)).toBe(s.member.email);
    expect((await call(browser, "GET", "/api/v2/me")).status).toBe(200);
    expect((await mine(browser)).orgs).toMatchObject([
      { org_id: s.a.id, state: "setup", skips_left: 0 },
    ]);
    // A request that only names the organisation in its body is held too.
    const named = await call(browser, "POST", "/api/v2/bff/tags", {
      project_id: s.a.project,
      text: "x",
    });
    expect([named.status, named.body?.code]).toEqual([403, "two_step.required"]);
    expect((await actions(s.a)).filter((a) => a.startsWith("two_step"))).toEqual([
      "two_step.change:ok",
    ]);
  });

  test("setting two-step up opens the organisation at once", async () => {
    const s = await setting("setup");
    await require(s.a, s.boss);
    const { browser } = await byPassword(s.member);
    await heldOut(browser, s.a);
    await setUp(s.member, browser);
    await open(browser, s.a);
    // And it cannot be taken off while the organisation requires it, by either route.
    expect((await post(browser, "/two-factor/disable", { password: PASSWORD })).status).toBe(404);
    const legacy = await call(browser, "POST", "/api/user-settings/tfa/disable", {
      otp: code(s.member),
    });
    expect([legacy.status, legacy.body.code]).toEqual([403, "two_step.required_by_org"]);
    await open(browser, s.a);
  });

  test("without a requirement, two-step can be turned off and the sign-in forgets it", async () => {
    const s = await setting("off");
    const browser = await setUp(s.member);
    const off = await call(browser, "POST", "/api/user-settings/tfa/disable", {
      otp: code(s.member),
    });
    expect(off.status).toBe(200);
    const rows = await sql`select second_step_at from auth_session where user_id = ${s.member.id}`;
    expect(rows.map((r) => r.second_step_at)).toEqual(rows.map(() => null));
    await require(s.a, s.boss);
    await heldOut(browser, s.a);
  });

  // ---- every way in ----

  test("password: the code is asked, and meets the requirement", async () => {
    const s = await setting("password");
    await setUp(s.member);
    await require(s.a, s.boss);
    const browser = await withCode(s.member);
    await open(browser, s.a);
  });

  test("a recovery code finishes the sign-in too", async () => {
    const s = await setting("recovery");
    await setUp(s.member);
    await require(s.a, s.boss);
    const { browser } = await byPassword(s.member);
    const used = await post(browser, "/two-factor/verify-backup-code", {
      code: s.member.backupCodes?.[0],
    });
    expect(used.status).toBe(200);
    await open(browser, s.a);
  });

  test("emailed code: with two-step on, the second step is asked", async () => {
    const s = await setting("emailed");
    await setUp(s.member);
    const { browser, body } = await byCode(s.member);
    expect(body.twoFactorRedirect).toBe(true);
    expect(await signedInAs(browser)).toBeNull();
    expect((await enterCode(browser, s.member)).status).toBe(200);
    expect(await signedInAs(browser)).toBe(s.member.email);
    await require(s.a, s.boss);
    await open(browser, s.a);
    expect(await actions(s.a)).not.toContain("auth.sign_in:failed");
  });

  test("emailed code: without two-step the person is signed in and held", async () => {
    const s = await setting("emailed-off");
    await require(s.a, s.boss);
    const { browser } = await byCode(s.member);
    expect(await signedInAs(browser)).toBe(s.member.email);
    await heldOut(browser, s.a);
  });

  test("Google: with two-step on, the second step is asked", async () => {
    const s = await setting("google");
    await setUp(s.member);
    await require(s.a, s.boss);
    const { browser, to } = await byGoogle(s.member);
    expect(`${to.origin}${to.pathname}`).toBe(LOGIN);
    expect(to.searchParams.get("two_step")).toBe("code");
    expect(to.searchParams.get("next")).toBe(`${DASHBOARD}/home`);
    expect(await signedInAs(browser)).toBeNull();
    expect((await enterCode(browser, s.member)).status).toBe(200);
    await open(browser, s.a);
    // Google's proof of the person stays as old as Google left it.
    const [row] = await sql`select authenticated_at from auth_session
      where user_id = ${s.member.id} and second_step_at is not null order by created_at desc`;
    expect(new Date(row?.authenticated_at).getTime()).toBe(0);
  });

  test("Google: without two-step the person is signed in and held", async () => {
    const s = await setting("google-off");
    await require(s.a, s.boss);
    const { browser, to } = await byGoogle(s.member);
    expect(to.href).toBe(`${DASHBOARD}/home`);
    await heldOut(browser, s.a);
  });

  test("Microsoft counts when its token says a second factor was used", async () => {
    const s = await setting("ms-claim");
    await connect(s.a, "ms-claim.example");
    await require(s.a, s.boss);
    const { browser, to } = await byMicrosoft(s.member, { claims: { amr: ["pwd", "mfa"] } });
    expect(to.href).toBe(`${DASHBOARD}/home`);
    await open(browser, s.a);
  });

  test("Microsoft without grounds does not count", async () => {
    const s = await setting("ms-none");
    await connect(s.a, "ms-none.example");
    await require(s.a, s.boss);
    const plain = await byMicrosoft(s.member, { claims: { amr: ["pwd"] } });
    await heldOut(plain.browser, s.a);
    // With two-step on, Microsoft still signs the person in; this organisation asks the code.
    await setUp(s.member, plain.browser);
    const again = await byMicrosoft(s.member);
    expect(again.to.href).toBe(`${DASHBOARD}/home`);
    expect(await signedInAs(again.browser)).toBe(s.member.email);
    await heldOut(again.browser, s.a);
    expect((await enterCode(again.browser, s.member)).status).toBe(200);
    await open(again.browser, s.a);
    const [row] = await sql`select sso_tenant_id from auth_session
      where user_id = ${s.member.id} and second_step_at is not null order by created_at desc`;
    expect(row?.sso_tenant_id).toBe(TENANT);
  });

  test("Microsoft counts once an admin confirms the tenant asks for a second step", async () => {
    const s = await setting("ms-confirm");
    await connect(s.a, "ms-confirm.example");
    await require(s.a, s.boss);
    const provider = `${twoStep(s.a)}/providers/microsoft`;
    const typed = await call(s.boss, "PUT", provider, { confirmed: true }, "cookie");
    expect(typed.status).toBe(400);
    const confirmed = await call(
      s.boss,
      "PUT",
      provider,
      { confirmed: true, confirm: s.a.name },
      "cookie",
    );
    expect(confirmed.body.providers[0].confirmed).toMatchObject({ by_name: "owner" });
    const { browser } = await byMicrosoft(s.member);
    await open(browser, s.a);
    // The confirmation says nothing about a password sign-in.
    await heldOut((await byPassword(s.member)).browser, s.a);
    expect((await call(s.boss, "PUT", provider, { confirmed: false }, "cookie")).status).toBe(200);
    await heldOut(browser, s.a);
    expect((await actions(s.a)).filter((a) => a.startsWith("two_step"))).toEqual(
      expect.arrayContaining(["two_step.provider_confirm:ok", "two_step.provider_unconfirm:ok"]),
    );
  });

  // ---- skipping ----

  test("a skip lasts the rest of the day on every device, as often as allowed", async () => {
    const s = await setting("skips");
    await require(s.a, s.boss, 2);
    const { browser } = await byPassword(s.member);
    await heldOut(browser, s.a);
    expect((await mine(browser)).orgs[0]).toMatchObject({ state: "setup", skips_left: 2 });

    expect((await skip(browser, s.a)).body.orgs[0]).toMatchObject({
      state: "skipped",
      skips_left: 1,
    });
    await open(browser, s.a);
    const phone = (await byPassword(s.member)).browser;
    await open(phone, s.a);
    expect((await skip(phone, s.a)).body.orgs[0].skips_left).toBe(1);

    await nextDay(s.member);
    await heldOut(browser, s.a);
    expect((await skip(browser, s.a)).body.orgs[0]).toMatchObject({ skips_left: 0 });
    await open(browser, s.a);

    await nextDay(s.member);
    await heldOut(browser, s.a);
    const none = await skip(browser, s.a);
    expect([none.status, none.body.code]).toEqual([403, "two_step.no_skips_left"]);
    expect(await actions(s.a)).toContain("two_step.skip:ok");
  });

  test("no skips means setup now; turning the requirement off and on starts the count again", async () => {
    const s = await setting("none-left");
    await require(s.a, s.boss, 0);
    const { browser } = await byPassword(s.member);
    await heldOut(browser, s.a);
    expect((await skip(browser, s.a)).status).toBe(403);

    // More skips, and no requirement at all, protect less: both are typed out.
    expect((await require(s.a, s.boss, 1, "")).status).toBe(400);
    expect((await require(s.a, s.boss, 1)).status).toBe(200);
    expect((await skip(browser, s.a)).status).toBe(200);
    await nextDay(s.member);
    await heldOut(browser, s.a);
    const unconfirmed = { required: false, skips_allowed: 1 };
    const off = await call(s.boss, "PUT", twoStep(s.a), unconfirmed, "cookie");
    expect(off.status).toBe(400);
    expect(
      (
        await call(
          s.boss,
          "PUT",
          twoStep(s.a),
          {
            required: false,
            skips_allowed: 1,
            confirm: s.a.name,
          },
          "cookie",
        )
      ).status,
    ).toBe(200);
    await open(browser, s.a);
    expect((await require(s.a, s.boss, 1)).status).toBe(200);
    expect((await mine(browser)).orgs[0]).toMatchObject({ skips_left: 1 });
    expect(await actions(s.a)).toContain("two_step.require_stop:ok");
    const told = await sql`select event_code from notification where ref_org_id = ${s.a.id}`;
    expect(told.map((n) => n.event_code).sort()).toEqual([
      "TWO_STEP_REQUIREMENT_OFF",
      "TWO_STEP_SKIPS_RAISED",
    ]);
  });

  test("the admin sees who is set up, who can still skip and who is not set up", async () => {
    const s = await setting("list");
    await require(s.a, s.boss, 1);
    const seen = (await call(s.boss, "GET", twoStep(s.a))).body;
    expect(seen.lacking).toBe(1);
    expect(seen.members.map((m: Json) => [m.name, m.status, m.skips_left])).toEqual([
      ["member", "skipping", 1],
      ["owner", "app", null],
    ]);
    const { browser } = await byPassword(s.member);
    await skip(browser, s.a);
    const after = (await call(s.boss, "GET", twoStep(s.a))).body;
    expect(after.members[0]).toMatchObject({ status: "not_set_up" });
  });

  // ---- no password ----

  test("someone without a password sets two-step up after a recent sign-in", async () => {
    const s = await setting("passwordless");
    await sql`delete from auth_account where user_id = ${s.member.id} and provider_id = 'credential'`;
    await require(s.a, s.boss);
    const { browser } = await byCode(s.member);
    await heldOut(browser, s.a);
    await sql`update auth_session set created_at = now() - interval '11 minutes'
      where user_id = ${s.member.id}`;
    const late = await post(browser, "/two-factor/enable", {});
    expect([late.status, late.body.code]).toEqual([403, "TWO_STEP_SIGN_IN_AGAIN"]);
    const fresh = (await byCode(s.member)).browser;
    expect((await mine(fresh)).has_password).toBe(false);
    const enabled = await post(fresh, "/two-factor/enable", {});
    expect(enabled.status).toBe(200);
    s.member.secret = new URL(enabled.body.totpURI).searchParams.get("secret") as string;
    expect((await enterCode(fresh, s.member)).status).toBe(200);
    await open(fresh, s.a);
  });

  // ---- a lost authenticator ----

  test("an owner resets a member's two-step, typed out and on record", async () => {
    const s = await setting("reset");
    await require(s.a, s.boss);
    const browser = await setUp(s.member);
    await open(browser, s.a);
    const path = (who: Person) => `/api/v2/orgs/${s.a.id}/members/${who.appUserId}/two-step/reset`;
    // A member cannot, an owner cannot do their own, and the name is typed.
    expect(
      (await call(browser, "POST", path(s.owner), { confirm: "owner" }, "cookie")).status,
    ).toBe(403);
    expect(
      (await call(s.boss, "POST", path(s.owner), { confirm: "owner" }, "cookie")).body.code,
    ).toBe("two_step.reset_self");
    // The member also belongs to another organisation, so this owner may not reset them:
    // as a member of it, and still as a member of only one of its workspaces.
    const resettable = async () =>
      (await call(s.boss, "GET", twoStep(s.a))).body.members.find(
        (m: Json) => m.user_id === s.member.appUserId,
      ).resettable;
    for (const table of ["org_membership", "workspace_membership"] as const) {
      expect(await resettable()).toBe(false);
      const refused = await call(s.boss, "POST", path(s.member), { confirm: "member" }, "cookie");
      expect([refused.status, refused.body.code]).toEqual([403, "two_step.reset_elsewhere"]);
      expect(JSON.stringify(refused.body)).not.toContain(s.b.name);
      expect(await signedInAs(browser)).toBe(s.member.email);
      await sql`update ${sql(table)} set deleted_at = now()
        where user_id = ${s.member.appUserId}
          and ${
            table === "org_membership"
              ? sql`org_id = ${s.b.id}`
              : sql`workspace_id = ${s.b.workspace}`
          }`;
    }
    expect(await resettable()).toBe(true);
    expect(
      (await call(s.boss, "POST", path(s.member), { confirm: "nobody" }, "cookie")).status,
    ).toBe(400);
    sent.length = 0;
    expect(
      (await call(s.boss, "POST", path(s.member), { confirm: "member" }, "cookie")).status,
    ).toBe(200);
    expect(await signedInAs(browser)).toBeNull();
    const [account] = await sql`select two_factor_enabled from auth_user where id = ${s.member.id}`;
    expect(account?.two_factor_enabled).toBe(false);
    expect(sent.map((j) => j.data.to).sort()).toEqual([s.member.email, s.owner.email].sort());
    expect(await actions(s.a)).toContain("two_step.reset:ok");
    const back = await byPassword(s.member);
    expect(back.body.twoFactorRedirect).toBeUndefined();
    await heldOut(back.browser, s.a);
    await setUp(s.member, back.browser);
    await open(back.browser, s.a);
  });

  const resetPath = (o: Org, who: Person) =>
    `/api/v2/orgs/${o.id}/members/${who.appUserId}/two-step/reset`;
  const resetMember = (s: Awaited<ReturnType<typeof setting>>) =>
    call(s.boss, "POST", resetPath(s.a, s.member), { confirm: "member" }, "cookie");

  test("an organisation that was deleted and can be brought back still counts for a reset", async () => {
    const s = await setting("reset-deleted");
    await setUp(s.member);
    await sql`update org set deleted_at = now() where id = ${s.b.id}`;
    const res = await resetMember(s);
    expect([res.status, res.body.code]).toEqual([403, "two_step.reset_elsewhere"]);
  });

  test.each([
    [
      "added to",
      async (tx: postgres.TransactionSql, o: Org, who: Person) => {
        await tx`insert into org_membership (id, org_id, user_id, role)
          values (${newId()}, ${o.id}, ${who.appUserId}, 'member')`;
      },
    ],
    [
      "brought back into",
      async (tx: postgres.TransactionSql, o: Org, who: Person) => {
        await tx`update org_membership set deleted_at = null
          where org_id = ${o.id} and user_id = ${who.appUserId}`;
      },
    ],
  ] as const)("a reset waits for a person being %s another organisation", async (kind, change) => {
    const s = await setting(`reset-${kind.split(" ")[0]}`);
    await setUp(s.member);
    // The person is in `a` alone; the change to another organisation is not committed yet.
    await sql`update workspace_membership set deleted_at = now()
      where workspace_id = ${s.b.workspace} and user_id = ${s.member.appUserId}`;
    await sql`update org_membership set deleted_at = now()
      where org_id = ${s.b.id} and user_id = ${s.member.appUserId}`;
    const c = await org([]);
    const into = kind === "added to" ? c : s.b;
    const waiting: { reset?: ReturnType<typeof resetMember> } = {};
    await sql.begin(async (tx) => {
      await change(tx, into, s.member);
      waiting.reset = resetMember(s);
      await Bun.sleep(300);
    });
    const res = await (waiting.reset as ReturnType<typeof resetMember>);
    expect([res.status, res.body.code]).toEqual([403, "two_step.reset_elsewhere"]);
  });

  test("dembrane support resets someone no organisation's owner may", async () => {
    const s = await setting("support-reset");
    const browser = await setUp(s.member);
    const path = "/api/v2/admin/people/two-step/reset";
    const body = { email: s.member.email, confirm: s.member.email };
    // An owner is not staff, and learns nothing about an address.
    const owner = await call(
      s.boss,
      "POST",
      path,
      { ...body, email: "nobody@example.org" },
      "cookie",
    );
    expect([owner.status, owner.body.code]).toEqual([403, "access.staff_only"]);
    const staff = await person("helper@support-reset-staff.example");
    const role = newId();
    await sql`insert into directus_roles (id, name) values (${role}, 'Administrator')`;
    await sql`update directus_users set role = ${role} where id = ${staff.id}`;
    named.push(staff.id);
    // Staff who were not asked for a code in this sign-in are refused.
    const unasked = (await byPassword(staff)).browser;
    const refused = await call(unasked, "POST", path, body);
    expect([refused.status, refused.body.code]).toEqual([403, "two_step.code_needed"]);
    expect(await signedInAs(browser)).toBe(s.member.email);
    const support = await setUp(staff);
    // A setup of the last week cannot reset anyone: it may not be the colleague's own.
    const early = await call(support, "POST", path, body, "cookie");
    expect([early.status, early.body.code]).toEqual([403, "two_step.set_up_recently"]);
    expect(await signedInAs(browser)).toBe(s.member.email);
    await sql`update auth_two_factor set set_up_at = now() - interval '6 days'
      where user_id = ${staff.id}`;
    expect((await call(support, "POST", path, body, "cookie")).body.code).toBe(
      "two_step.set_up_recently",
    );
    await sql`update auth_two_factor set set_up_at = now() - interval '8 days'
      where user_id = ${staff.id}`;
    const own = await call(
      support,
      "POST",
      path,
      { email: staff.email, confirm: staff.email },
      "cookie",
    );
    expect([own.status, own.body.code]).toEqual([403, "two_step.reset_self"]);
    const unknown = await call(
      support,
      "POST",
      path,
      { ...body, email: "nobody@example.org" },
      "cookie",
    );
    expect(unknown.status).toBe(404);
    expect((await call(support, "POST", path, { ...body, confirm: "x" }, "cookie")).status).toBe(
      400,
    );
    expect(await signedInAs(browser)).toBe(s.member.email);
    sent.length = 0;
    expect((await call(support, "POST", path, body, "cookie")).status).toBe(200);
    expect(await signedInAs(browser)).toBeNull();
    const [account] = await sql`select two_factor_enabled from auth_user where id = ${s.member.id}`;
    expect(account?.two_factor_enabled).toBe(false);
    expect(sent.map((j) => j.data.to).sort()).toEqual([s.member.email, s.owner.email].sort());
    // A sign-in that has aged is asked to log in again first.
    await sql`update auth_session set created_at = now() - interval '11 minutes'
      where user_id = ${staff.id}`;
    const late = await call(support, "POST", path, body, "cookie");
    expect([late.status, late.body.code]).toEqual([403, "auth.sign_in_again"]);
  });

  test("the other staff hear when a staff account's two-step is reset", async () => {
    const role = newId();
    await sql`insert into directus_roles (id, name) values (${role}, 'Administrator')`;
    const staff = [];
    for (const name of ["actor", "target", "third"]) {
      const who = await person(`${name}@reset-colleague.example`);
      await sql`update directus_users set role = ${role} where id = ${who.id}`;
      staff.push(who);
    }
    const [actor, target, third] = staff as [Person, Person, Person];
    named.push(actor.id);
    const browser = await setUp(actor);
    // A setup from before dates were kept is an old one.
    await sql`update auth_two_factor set set_up_at = null where user_id = ${actor.id}`;
    await setUp(target);
    sent.length = 0;
    const body = { email: target.email, confirm: target.email };
    const res = await call(browser, "POST", "/api/v2/admin/people/two-step/reset", body, "cookie");
    expect(res.status).toBe(200);
    const told = sent.map((j) => j.data.to).filter((to) => to.endsWith("@reset-colleague.example"));
    expect(told).toContain(third.email);
    expect(told.sort()).toEqual([target.email, third.email].sort());
  });

  // ---- recovery codes ----

  const shownAt = async (who: Person) =>
    (await sql`select codes_shown_at from auth_two_factor where user_id = ${who.id}`)[0]
      ?.codes_shown_at ?? null;

  test("someone never shown recovery codes is asked once, after a login with a code", async () => {
    const s = await setting("codes-due");
    const setup = await setUp(s.member);
    // Setting up showed them.
    expect(await shownAt(s.member)).not.toBeNull();
    expect((await mine(setup)).codes_due).toBe(false);
    // As for someone who turned two-step on before codes were shown.
    await sql`update auth_two_factor set codes_shown_at = null where user_id = ${s.member.id}`;
    const browser = await withCode(s.member);
    expect((await mine(browser)).codes_due).toBe(true);
    const seen = await call(browser, "POST", "/api/v2/me/two-step/codes-seen");
    expect([seen.status, seen.body.codes_due]).toEqual([200, false]);
    expect((await mine(await withCode(s.member))).codes_due).toBe(false);
  });

  test("new recovery codes take the old ones out of use", async () => {
    const s = await setting("codes-new");
    const browser = await setUp(s.member);
    const old = s.member.backupCodes as string[];
    await sql`update auth_two_factor set codes_shown_at = null where user_id = ${s.member.id}`;
    // With a password, the password is asked.
    expect((await post(browser, "/two-factor/generate-backup-codes", {})).status).toBe(400);
    const made = await post(browser, "/two-factor/generate-backup-codes", { password: PASSWORD });
    expect(made.status).toBe(200);
    expect(made.body.backupCodes).toHaveLength(10);
    expect(await shownAt(s.member)).not.toBeNull();
    const recover = async (backup: string) => {
      const next = await byPassword(s.member);
      return (await post(next.browser, "/two-factor/verify-backup-code", { code: backup })).status;
    };
    expect(await recover(old[0] as string)).toBe(401);
    expect(await recover(made.body.backupCodes[0])).toBe(200);
  });

  test("without a password, new recovery codes need a recent login", async () => {
    const s = await setting("codes-fresh");
    await setUp(s.member);
    const browser = await withCode(s.member);
    await sql`delete from auth_account where user_id = ${s.member.id} and provider_id = 'credential'`;
    await sql`update auth_session set created_at = now() - interval '11 minutes'
      where user_id = ${s.member.id}`;
    const late = await post(browser, "/two-factor/generate-backup-codes", {});
    expect([late.status, late.body.code]).toEqual([403, "TWO_STEP_SIGN_IN_AGAIN"]);
    await sql`update auth_session set created_at = now() where user_id = ${s.member.id}`;
    expect((await post(browser, "/two-factor/generate-backup-codes", {})).status).toBe(200);
  });

  test("turning two-step on in account settings answers with the recovery codes", async () => {
    const s = await setting("codes-settings");
    const { browser } = await byPassword(s.member);
    const made = await call(browser, "POST", "/api/user-settings/tfa/generate", {
      password: PASSWORD,
    });
    s.member.secret = made.body.secret;
    await leftOpen(s.member);
    const on = await call(browser, "POST", "/api/user-settings/tfa/enable", {
      otp: code(s.member),
      secret: made.body.secret,
    });
    expect(on.status).toBe(200);
    expect(on.body.backup_codes).toHaveLength(10);
    expect(await setUpToday(s.member)).toBe(true);
    expect((await mine(browser)).codes_due).toBe(false);
    const next = await byPassword(s.member);
    const used = await post(next.browser, "/two-factor/verify-backup-code", {
      code: on.body.backup_codes[0],
    });
    expect(used.status).toBe(200);
  });

  /** As if the setup had been started a month ago and not finished. */
  const leftOpen = (who: Person) =>
    sql`update auth_two_factor set set_up_at = now() - interval '30 days' where user_id = ${who.id}`;
  const setUpToday = async (who: Person) =>
    (
      await sql`select set_up_at > now() - interval '1 day' as recent from auth_two_factor
        where user_id = ${who.id}`
    )[0]?.recent === true;

  test("finishing a setup dates it, however long it was left open", async () => {
    const s = await setting("set-up-dated");
    const { browser } = await byPassword(s.member);
    const enabled = await post(browser, "/two-factor/enable", { password: PASSWORD });
    s.member.secret = new URL(enabled.body.totpURI).searchParams.get("secret") as string;
    await leftOpen(s.member);
    expect((await enterCode(browser, s.member)).status).toBe(200);
    expect(await setUpToday(s.member)).toBe(true);
  });

  // ---- Microsoft only ----

  const enforce = (o: Org, by: Browser) =>
    call(by, "PUT", `/api/v2/orgs/${o.id}/sign-in/enforce`, { enforced: true });
  /** The admin's own passing test of the connection as it stands, without a second step. */
  const tested = (o: Org, by: Person) =>
    sql`update org_sso_connection set last_tested_at = now(), last_tested_by = ${by.appUserId}
      where org_id = ${o.id}`;

  test.each([
    [["pwd", "mfa"], true],
    [["pwd"], false],
  ])("a test login keeps whether its token said %p", async (amr, said) => {
    const s = await setting(`tested-${said}`);
    await connect(s.a, `tested-${said}.example`);
    const started = await post(s.boss, "/org-sign-in/start", {
      orgId: s.a.id,
      test: true,
      callbackURL: `${DASHBOARD}/home`,
      errorCallbackURL: LOGIN,
    });
    const at = entra.authorize(started.body.url, {
      claims: { oid: `oid-${s.owner.email}`, email: s.owner.email, amr },
    });
    const back = s.boss.take(
      await app.request(
        `${API}/api/auth/org-sign-in/callback?${new URLSearchParams(at as Record<string, string>)}`,
        { headers: s.boss.send() },
      ),
    );
    expect(back.headers.get("location")).toContain("sso_test=ok");
    const view = (await call(s.boss, "GET", twoStep(s.a))).body;
    expect(view.providers[0]).toMatchObject({ only: false, token_says: said });
  });

  test.each(["the admin's confirmation", "the test login's token"])(
    "Microsoft only takes %s, and reaches only the verified domains",
    async (grounds) => {
      const slug = grounds.includes("token") ? "only-token" : "only-word";
      const s = await setting(slug);
      await connect(s.a, `${slug}.example`);
      const guest = await person(`guest@advisers-${slug}.example`);
      await join(s.a, guest, "member");
      await require(s.a, s.boss);
      await tested(s.a, s.owner);
      // Microsoft alone is not two-step: without grounds it cannot be made the only way.
      const bare = await enforce(s.a, s.boss);
      expect([bare.status, bare.body.code]).toEqual([400, "sso.enforce_needs_second_step"]);
      if (grounds.includes("token"))
        await sql`update org_sso_connection set tested_second_step = true where org_id = ${s.a.id}`;
      else
        await call(
          s.boss,
          "PUT",
          `${twoStep(s.a)}/providers/microsoft`,
          {
            confirmed: true,
            confirm: s.a.name,
          },
          "cookie",
        );
      expect((await enforce(s.a, s.boss)).status).toBe(200);
      const view = (await call(s.boss, "GET", twoStep(s.a))).body;
      expect(view.providers[0].only).toBe(true);

      // On the domain: no password any more.
      const refused = await post(new Browser(way), "/sign-in/email", {
        email: s.member.email,
        password: PASSWORD,
      });
      expect(refused.status).toBeGreaterThanOrEqual(400);
      // Outside it: the password stays, and the organisation asks for an authenticator app.
      const outside = await byPassword(guest);
      await heldOut(outside.browser, s.a);
      await setUp(guest, outside.browser);
      await open(outside.browser, s.a);

      // Lifting the two-step requirement leaves who can log in how as it was.
      const off = await call(
        s.boss,
        "PUT",
        twoStep(s.a),
        {
          required: false,
          skips_allowed: 0,
          confirm: s.a.name,
        },
        "cookie",
      );
      expect(off.body).toMatchObject({ required: false });
      expect(off.body.providers[0].only).toBe(true);
    },
  );

  test("without required two-step, requiring Microsoft asks for no second step", async () => {
    const s = await setting("only-plain");
    await connect(s.a, "only-plain.example");
    await tested(s.a, s.owner);
    expect((await enforce(s.a, s.boss)).status).toBe(200);
    const view = (await call(s.boss, "GET", twoStep(s.a))).body;
    expect(view).toMatchObject({ required: false });
    expect(view.providers[0]).toMatchObject({ only: true, token_says: false, confirmed: null });
  });

  test("an agent follows its person: held once they have no skip left", async () => {
    const s = await setting("agent");
    await sql`update org set agent_access_enabled = true where id in ${sql([s.a.id, s.b.id])}`;
    const grant = newId();
    await database.db.insert(schema.agent_grant).values({
      id: grant,
      app_user_id: s.member.appUserId,
      directus_user_id: s.member.id,
      client_id: newId(),
      org_ids: [s.a.id, s.b.id],
      consent_accepted_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const agent = () =>
      contextForGrant(
        { db: database.db, store: agentStorage(database.db), now: () => new Date() } as never,
        grant,
      );
    await require(s.a, s.boss, 1);
    // A skip still in hand: an agent is not cut off before its person is asked.
    expect(await (await agent()).requireOrg(s.a.id)).toBe(s.a.id);
    await require(s.a, s.boss, 0);
    const held = await agent();
    expect(held.orgIds).toEqual([s.b.id]);
    await expect(held.requireOrg(s.a.id)).rejects.toMatchObject({ code: "two_step.required" });
    expect(await held.requireOrg(s.b.id)).toBe(s.b.id);
    await setUp(s.member);
    expect(await (await agent()).requireOrg(s.a.id)).toBe(s.a.id);
  });

  test("for an agent, each day of the requirement uses up one skip", async () => {
    const s = await setting("agent-days");
    await sql`update org set agent_access_enabled = true where id in ${sql([s.a.id, s.b.id])}`;
    const grant = newId();
    await database.db.insert(schema.agent_grant).values({
      id: grant,
      app_user_id: s.member.appUserId,
      directus_user_id: s.member.id,
      client_id: newId(),
      org_ids: [s.a.id, s.b.id],
      consent_accepted_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const today = new Date();
    const inDays = async (days: number) =>
      (
        await contextForGrant(
          {
            db: database.db,
            store: agentStorage(database.db),
            now: () => new Date(today.getTime() + days * 86_400_000),
          } as never,
          grant,
        )
      ).orgIds;
    await require(s.a, s.boss, 2);
    // The person never opens the dashboard: the two days they may wait pass all the same.
    expect(await inDays(0)).toEqual([s.a.id, s.b.id]);
    await sql`update agent_grant set expires_at = now() + interval '30 days' where id = ${grant}`;
    expect(await inDays(1)).toEqual([s.a.id, s.b.id]);
    expect(await inDays(2)).toEqual([s.b.id]);
    // Someone who joins later counts from the day they joined.
    await sql`update org_two_step_policy set required_since = required_since - interval '30 days'
      where org_id = ${s.a.id}`;
    expect(await inDays(0)).toEqual([s.a.id, s.b.id]);
    await sql`update org_membership set created_at = now() - interval '5 days'
      where org_id = ${s.a.id} and user_id = ${s.member.appUserId}`;
    await sql`update workspace_membership set created_at = now() - interval '5 days'
      where user_id = ${s.member.appUserId}`;
    expect(await inDays(0)).toEqual([s.b.id]);
    // The dashboard still asks the person first, with every skip they have not used.
    const { browser } = await byPassword(s.member);
    expect((await mine(browser)).orgs[0]).toMatchObject({ state: "setup", skips_left: 2 });
  });

  test("a held sign-in cannot let an agent into that organisation", async () => {
    const s = await setting("consent");
    await sql`update org set agent_access_enabled = true where id in ${sql([s.a.id, s.b.id])}`;
    await require(s.a, s.boss, 0);
    const { browser } = await byPassword(s.member);
    const requestId = newId();
    await agentStorage(database.db).park(
      "authz",
      requestId,
      { client_id: newId(), scopes: ["read"], redirect_uri: "https://agent.example/back" },
      600,
      new Date(),
    );
    const approve = (org_ids: string[]) =>
      call(browser, "POST", `/api/v2/agent-access/authorize-requests/${requestId}/approve`, {
        org_ids,
        consent_accepted: true,
      });
    const granted = async () => [
      ...(await sql`select org_ids from agent_grant where app_user_id = ${s.member.appUserId}`),
    ];
    const refused = await approve([s.a.id, s.b.id]);
    expect([refused.status, refused.body?.code]).toEqual([403, "two_step.required"]);
    expect(await granted()).toEqual([]);
    // The request is still open for the organisations the person can open.
    expect((await approve([s.b.id])).status).toBe(200);
    expect(await granted()).toEqual([{ org_ids: [s.b.id] }]);
  });

  /** A held admin of `a`, who also has `b`, however the request is written. */
  const heldAdmin = async (slug: string) => {
    const s = await setting(slug);
    await sql`update org_membership set role = 'admin'
      where org_id = ${s.a.id} and user_id = ${s.member.appUserId}`;
    await require(s.a, s.boss, 0);
    const { browser } = await byPassword(s.member);
    return { ...s, browser };
  };
  const workspacesOf = async (o: Org) =>
    (await sql`select count(*)::int as n from workspace where org_id = ${o.id}`)[0]?.n;

  /** More than the gate reads of a body, so what names the organisation is left to the route. */
  const UNREAD = "x".repeat(1_100_000);

  test.each([
    ["no organisation named", "application/json", () => ({ name: "New" })],
    ["a plain text body", "text/plain", (org: string) => ({ name: "New", org_id: org })],
    [
      "a plain text body the gate does not read",
      "text/plain",
      (org: string) => ({ padding: UNREAD, name: "New", org_id: org }),
    ],
    [
      "a body the gate does not read",
      "application/json",
      (org: string) => ({ padding: UNREAD, name: "New", org_id: org }),
    ],
    [
      "the id written without hyphens",
      "application/json",
      (org: string) => ({ name: "New", org_id: org.replaceAll("-", "") }),
    ],
  ] as const)("a held admin creates no workspace with %s", async (kind, type, body) => {
    const s = await heldAdmin(`ws-${kind.replaceAll(/[^a-z]/g, "")}`);
    const res = await app.request(`${API}/api/v2/workspaces`, {
      method: "POST",
      headers: { "content-type": type, ...s.browser.send() },
      body: JSON.stringify(body(s.a.id)),
    });
    expect([res.status, ((await res.json()) as Json).code]).toEqual([403, "two_step.required"]);
    expect(await workspacesOf(s.a)).toBe(1);
  });

  test("a held organisation's workspaces and settings stay closed however its id is written", async () => {
    const s = await heldAdmin("ids");
    for (const id of [s.a.id.replaceAll("-", ""), s.a.id.toUpperCase(), `{${s.a.id}}`])
      for (const path of ["workspaces", "two-step", "roles", "sign-in"]) {
        const res = await call(s.browser, "GET", `/api/v2/orgs/${encodeURIComponent(id)}/${path}`);
        const shown = res.status === 200 ? res.body : undefined;
        expect([id, path, shown]).toEqual([id, path, undefined]);
      }
    // Enough for the screen to know whose page it is on, and nothing by name.
    expect((await mine(s.browser)).orgs[0].workspace_ids).toEqual([s.a.workspace]);
    const all = await call(s.browser, "GET", "/api/v2/workspaces");
    expect(all.status).toBe(200);
    const text = JSON.stringify(all.body);
    expect(text).toContain(s.b.workspace);
    expect(text).not.toContain(s.a.workspace);
  });

  /** The app's own calls to Microsoft, answered by the stand-in. */
  const withFakeMicrosoft = async <T>(run: () => Promise<T>): Promise<T> => {
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      return real(url.replace("https://login.microsoftonline.com", entra.url), init);
    }) as typeof fetch;
    try {
      return await run();
    } finally {
      globalThis.fetch = real;
    }
  };

  test.each([
    "removing the connection",
    "naming another tenant",
    "a connection changed by any other road",
  ])("the confirmation about a tenant lapses with %s", async (how) => {
    const slug = how.replaceAll(/[^a-z]/g, "").slice(0, 12);
    const s = await setting(slug);
    await connect(s.a, `${slug}.example`);
    await require(s.a, s.boss, 0);
    const confirmed = async () =>
      (await call(s.boss, "GET", twoStep(s.a))).body.providers[0].confirmed;
    const said = await call(
      s.boss,
      "PUT",
      `${twoStep(s.a)}/providers/microsoft`,
      {
        confirmed: true,
        confirm: s.a.name,
      },
      "cookie",
    );
    expect([said.status, (await confirmed()) !== null]).toEqual([200, true]);
    const sso = `/api/v2/orgs/${s.a.id}/sign-in`;
    if (how === "removing the connection") {
      expect((await call(s.boss, "DELETE", sso, undefined, "cookie")).status).toBe(200);
      await sql`delete from org_sso_domain where org_id = ${s.a.id}`;
      await connect(s.a, `${slug}.example`);
    } else if (how === "naming another tenant") {
      const moved = await withFakeMicrosoft(() =>
        call(
          s.boss,
          "PUT",
          sso,
          {
            tenant_id: OTHER_TENANT,
            client_id: CLIENT,
            client_secret: SECRET,
          },
          "cookie",
        ),
      );
      expect([moved.status, moved.body?.code]).toEqual([200, undefined]);
    } else
      await sql`update org_sso_connection set tenant_id = ${OTHER_TENANT} where org_id = ${s.a.id}`;
    expect(await confirmed()).toBeNull();
  });

  test("onboarding makes nothing in an organisation its owner cannot open yet", async () => {
    const boss = await person("boss@held-onboarding.example");
    const second = await person("second@held-onboarding.example");
    const o = await org([
      [boss, "owner"],
      [second, "owner"],
    ]);
    await setUp(boss);
    await require(o, await withCode(boss));
    const loose = newId();
    await sql`insert into project (id, name, language, directus_user_id, is_conversation_allowed)
      values (${loose}, 'From before', 'en', ${second.id}, true)`;
    const { browser } = await byPassword(second);
    const res = await call(browser, "POST", "/api/v2/onboarding/complete", {});
    expect([res.status, res.body?.code]).toEqual([403, "two_step.required"]);
    const [left] = await sql`select workspace_id from project where id = ${loose}`;
    expect(left?.workspace_id).toBeNull();
    const made = await sql`select id from workspace where org_id = ${o.id}`;
    expect(made.map((w) => w.id)).toEqual([o.workspace]);
  });

  test("support stays open to a held admin, with only the tickets they raised", async () => {
    const s = await setting("support-held");
    await sql`update org_membership set role = 'admin'
      where org_id = ${s.a.id} and user_id = ${s.member.appUserId}`;
    await sql`update workspace_membership set role = 'admin'
      where workspace_id = ${s.a.workspace} and user_id = ${s.member.appUserId}`;
    const TICKETS = "/api/v2/support/tickets";
    const raise = (by: Browser, extra: Record<string, unknown> = {}) =>
      call(by, "POST", TICKETS, {
        id: newId(),
        workspace_id: s.a.workspace,
        kind: "request",
        subject: "A question",
        body: "Please help",
        ...extra,
      });
    const listed = async (by: Browser) =>
      (await call(by, "GET", TICKETS)).body.tickets.map((t: Json) => t.id).sort();
    const theirs = (await raise(s.boss)).body.id;
    const { browser } = await byPassword(s.member);
    const own = (await raise(browser)).body.id;
    expect(await listed(browser)).toEqual([own, theirs].sort());

    await require(s.a, s.boss, 0);
    expect(await listed(browser)).toEqual([own]);
    for (const [method, path, body] of [
      ["GET", `${TICKETS}/${theirs}`, undefined],
      ["POST", `${TICKETS}/${theirs}/messages`, { id: newId(), body: "from a held admin" }],
      ["POST", `${TICKETS}/${theirs}/resolve`, {}],
    ] as const)
      expect([path, (await call(browser, method, path, body)).status]).toEqual([path, 404]);
    expect((await call(browser, "GET", `${TICKETS}/${own}`)).status).toBe(200);
    // Asking for help stays possible, without letting anyone into the workspace.
    expect((await raise(browser)).status).toBe(201);
    expect((await raise(browser, { offer_access: true })).status).toBe(403);
    await setUp(s.member, browser);
    expect(await listed(browser)).toContain(theirs);
  });

  test("a person's own log names nothing of an organisation they are held out of", async () => {
    const s = await setting("own-log");
    const { browser } = await byPassword(s.member);
    for (const o of [s.a, s.b]) {
      const res = await call(browser, "PATCH", `/api/v2/bff/projects/${o.project}`, {
        context: "Notes",
      });
      expect(res.status).toBe(200);
    }
    const log = async () => {
      const [entries, options] = await Promise.all([
        call(browser, "GET", "/api/user-settings/audit-logs?page_size=500"),
        call(browser, "GET", "/api/user-settings/audit-logs/options"),
      ]);
      expect([entries.status, options.status]).toEqual([200, 200]);
      return JSON.stringify([entries.body, options.body]);
    };
    expect(await log()).toContain(`Project of ${s.a.name}`);
    await require(s.a, s.boss);
    expect(await log()).not.toContain(`Project of ${s.a.name}`);
    expect(await log()).toContain(`Project of ${s.b.name}`);
  });

  test("notifications about a held organisation wait with it", async () => {
    const s = await setting("notices");
    for (const [title, ref] of [
      ["from a", { ref_org_id: s.a.id }],
      ["from a project of a", { ref_project_id: s.a.project }],
      ["from b", { ref_org_id: s.b.id }],
    ] as const)
      await database.db.insert(schema.notification).values({
        id: newId(),
        audience_user_id: s.member.appUserId,
        event_code: "TEST",
        title,
        created_at: new Date().toISOString(),
        ...ref,
      });
    const { browser } = await byPassword(s.member);
    const titles = async () =>
      (await call(browser, "GET", "/api/v2/me/notifications")).body
        .map((n: Json) => n.title)
        .sort();
    expect(await titles()).toEqual(["from a", "from a project of a", "from b"]);
    await require(s.a, s.boss);
    expect(await titles()).toEqual(["from b"]);
    const unread = await call(browser, "GET", "/api/v2/me/notifications/unread-count");
    expect(unread.body.unread).toBe(1);
  });

  test("lists leave out what the person cannot open yet", async () => {
    const s = await setting("lists");
    const { browser } = await byPassword(s.member);
    const projects = async () =>
      JSON.stringify((await call(browser, "GET", "/api/v2/bff/projects")).body);
    expect(await projects()).toContain(s.a.project);
    await require(s.a, s.boss);
    expect(await projects()).not.toContain(s.a.project);
    expect(await projects()).toContain(s.b.project);
  });

  test("staff meet the requirement of an organisation they visit", async () => {
    const s = await setting("visit");
    const staff = await person("helper@visit-staff.example");
    const role = newId();
    await sql`insert into directus_roles (id, name) values (${role}, 'Administrator')`;
    await sql`update directus_users set role = ${role} where id = ${staff.id}`;
    const code = async (browser: Browser) =>
      (await call(browser, "GET", `/api/v2/orgs/${s.a.id}`)).body?.code;
    const { browser } = await byPassword(staff);
    expect(await code(browser)).not.toBe("two_step.required");
    await require(s.a, s.boss);
    expect(await code(browser)).toBe("two_step.required");
    await setUp(staff, browser);
    expect(await code(browser)).not.toBe("two_step.required");
  });

  test("the participant portal stays open to a member who is held", async () => {
    const s = await setting("portal");
    const { browser } = await byPassword(s.member);
    await require(s.a, s.boss);
    await heldOut(browser, s.a);
    const res = await call(browser, "GET", `/api/participant/projects/${s.a.project}`);
    expect(res.status).toBe(200);
  });

  test("a held member reads no conversation through the portal, only their own recording", async () => {
    const s = await setting("portal-chunks");
    const { browser } = await byPassword(s.member);
    await require(s.a, s.boss);
    const chunksOf = (conversation: string) =>
      `/api/participant/projects/${s.a.project}/conversations/${conversation}/chunks`;
    const refused = await call(browser, "GET", chunksOf(s.a.conversation));
    expect([refused.status, refused.body?.code]).toEqual([403, "two_step.required"]);
    // A participant has no account.
    expect((await call(new Browser(way), "GET", chunksOf(s.a.conversation))).status).toBe(200);
    // Their own recording, with the token the portal was given for it.
    const started = await app.request(
      `${API}/api/participant/projects/${s.a.project}/conversations/initiate`,
      {
        method: "POST",
        headers: { "content-type": "application/json", ...browser.send() },
        body: JSON.stringify({ name: "Member in the room", pin: "", source: "PORTAL_AUDIO" }),
      },
    );
    expect(started.status).toBe(200);
    const own = ((await started.json()) as { id: string }).id;
    const token = started.headers.get("x-participant-token") as string;
    const read = (conversation: string) =>
      app.request(`${API}${chunksOf(conversation)}`, {
        headers: { ...browser.send(), "x-participant-token": token },
      });
    expect((await read(own)).status).toBe(200);
    const other = await read(s.a.conversation);
    expect([other.status, ((await other.json()) as Json).code]).toEqual([
      403,
      "participant.token_invalid",
    ]);
  });

  /** The live monitoring of a project, with a way to ask whether it has ended. */
  const watch = async (browser: Browser, o: Org) => {
    const res = await app.request(
      `${API}/api/v2/bff/conversations/monitor/stream?project_id=${o.project}`,
      { headers: browser.send() },
    );
    expect(res.status).toBe(200);
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const done = (async () => {
      while (!(await reader.read()).done);
      return true;
    })();
    return {
      endsWithin: (ms: number) => Promise.race([done, Bun.sleep(ms).then(() => false)]),
      close: () => reader.cancel(),
    };
  };

  test("a live stream ends once the person is held out of an organisation", async () => {
    const s = await setting("stream-on");
    const { browser } = await byPassword(s.member);
    const stream = await watch(browser, s.a);
    expect(await stream.endsWithin(RECHECK_MS * 6)).toBe(false);
    await require(s.a, s.boss);
    expect(await stream.endsWithin(RECHECK_MS * 20)).toBe(true);
    // One opened afterwards, on an organisation that asks nothing, stays.
    const other = await watch(browser, s.b);
    expect(await other.endsWithin(RECHECK_MS * 6)).toBe(false);
    await other.close();
  });

  test("a live stream ends when a skip runs out", async () => {
    const s = await setting("stream-skip");
    await require(s.a, s.boss, 1);
    const { browser } = await byPassword(s.member);
    await skip(browser, s.a);
    const stream = await watch(browser, s.a);
    expect(await stream.endsWithin(RECHECK_MS * 6)).toBe(false);
    await nextDay(s.member);
    expect(await stream.endsWithin(RECHECK_MS * 20)).toBe(true);
  });

  test("a live stream of a sign-in that gave the code stays", async () => {
    const s = await setting("stream-code");
    await setUp(s.member);
    const browser = await withCode(s.member);
    const stream = await watch(browser, s.a);
    await require(s.a, s.boss);
    expect(await stream.endsWithin(RECHECK_MS * 6)).toBe(false);
    await stream.close();
  });

  // ---- what a sign-in that was never asked for the code may do ----

  const settingsCalls = ["/two-factor/generate-backup-codes", "/two-factor/enable"];

  test.each(["from before the code was asked", "through Microsoft without a claim"])(
    "a session %s asks the code before two-step can be read or changed",
    async (kind) => {
      const slug = kind.startsWith("from") ? "tools-old" : "tools-ms";
      const s = await setting(slug);
      await setUp(s.member);
      let browser: Browser;
      if (kind.startsWith("from")) {
        browser = await withCode(s.member);
        await sql`update auth_session set second_step_at = null where user_id = ${s.member.id}`;
      } else {
        await connect(s.a, `${slug}.example`);
        browser = (await byMicrosoft(s.member)).browser;
      }
      expect(await signedInAs(browser)).toBe(s.member.email);
      const before = await sql`select secret, backup_codes from auth_two_factor
        where user_id = ${s.member.id}`;
      for (const path of settingsCalls) {
        const res = await post(browser, path, { password: PASSWORD });
        expect([path, res.status, res.body?.code]).toEqual([path, 403, "TWO_STEP_CODE_REQUIRED"]);
      }
      // Nothing moved.
      const after = await sql`select secret, backup_codes from auth_two_factor
        where user_id = ${s.member.id}`;
      expect([...after]).toEqual([...before]);
      const [user] = await sql`select two_factor_enabled from auth_user where id = ${s.member.id}`;
      expect(user?.two_factor_enabled).toBe(true);
      // The code, typed in this session, opens them.
      expect((await enterCode(browser, s.member)).status).toBe(200);
      const codes = await post(browser, "/two-factor/generate-backup-codes", {
        password: PASSWORD,
      });
      expect(codes.status).toBe(200);
      // An existing setup is never written over.
      const again = await post(browser, "/two-factor/enable", { password: PASSWORD });
      expect([again.status, again.body?.code]).toEqual([400, "TOTP_ALREADY_ENABLED"]);
    },
  );

  test("wrong codes from a signed-in session lock the code check", async () => {
    const s = await setting("guesses");
    await setUp(s.member);
    const browser = await withCode(s.member);
    await sql`update auth_session set second_step_at = null where user_id = ${s.member.id}`;
    const wrong = () => post(browser, "/two-factor/verify-totp", { code: "000000" });
    for (let i = 0; i < 10; i++) expect((await wrong()).status).toBe(401);
    const locked = await enterCode(browser, s.member);
    expect([locked.status, locked.body?.code]).toEqual([429, "ACCOUNT_TEMPORARILY_LOCKED"]);
  });

  test("a device is never trusted, so the code is asked at every login", async () => {
    const s = await setting("devices");
    await setUp(s.member);
    for (const [path, value] of [
      ["/two-factor/verify-totp", () => code(s.member)],
      ["/two-factor/verify-backup-code", () => s.member.backupCodes?.[0] as string],
    ] as const) {
      const { browser } = await byPassword(s.member);
      expect((await post(browser, path, { code: value(), trustDevice: true })).status).toBe(200);
      await post(browser, "/sign-out");
      const next = await post(browser, "/sign-in/email", {
        email: s.member.email,
        password: PASSWORD,
      });
      expect([path, next.body.twoFactorRedirect]).toEqual([path, true]);
    }
    // A device trusted before now is asked too.
    const context = await auth.$context;
    const identifier = "trust-device-from-before";
    const hmac = (value: string) => createHmac("sha256", context.secret).update(value);
    await context.internalAdapter.createVerificationValue({
      identifier,
      value: s.member.id,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const value = `${hmac(`${s.member.id}!${identifier}`).digest("base64url")}!${identifier}`;
    const browser = new Browser(way);
    browser.set(
      "dembrane.trust_device",
      encodeURIComponent(`${value}.${hmac(value).digest("base64")}`),
    );
    const res = await post(browser, "/sign-in/email", {
      email: s.member.email,
      password: PASSWORD,
    });
    expect(res.body.twoFactorRedirect).toBe(true);
  });

  test("the day turns at midnight in Amsterdam", () => {
    expect(skipDay(new Date("2026-12-22T22:59:59Z"))).toBe("2026-12-22");
    expect(skipDay(new Date("2026-12-22T23:00:00Z"))).toBe("2026-12-23");
    expect(skipDay(new Date("2027-06-30T22:00:00Z"))).toBe("2027-07-01");
  });

  // ---- the routes of sign-in ----

  type Sent = (as?: Way) => Promise<{ status: number; body: Json; location: string | null }>;

  /** A request to every route sign-in answers, as someone who has given no code sends it. */
  const everyRoute = (browser: Browser, who: Person): Record<string, Sent> => {
    const get = (path: string) => (as?: Way) =>
      call(browser, "GET", `/api/auth${path}`, undefined, as);
    const send =
      (path: string, body: () => unknown = () => ({})) =>
      (as?: Way) =>
        call(browser, "POST", `/api/auth${path}`, body(), as);
    /** The codes of the last setup started here, whether or not it was finished. */
    let started: string[] = who.backupCodes?.map(() => "spent-code") ?? [];
    const enable = send("/two-factor/enable", () => ({ password: PASSWORD }));
    return {
      "GET /get-session": get("/get-session"),
      "POST /sign-in/email": send("/sign-in/email", () => ({
        email: who.email,
        password: "not-the-password",
      })),
      "POST /sign-in/email-otp": send("/sign-in/email-otp", () => ({
        email: who.email,
        otp: "000000",
      })),
      "POST /email-otp/send-verification-otp": send("/email-otp/send-verification-otp", () => ({
        email: who.email,
        type: "sign-in",
      })),
      "POST /org-sign-in/discover": send("/org-sign-in/discover", () => ({ email: who.email })),
      "POST /org-sign-in/start": send("/org-sign-in/start", () => ({
        email: who.email,
        callbackURL: `${DASHBOARD}/home`,
      })),
      "GET /org-sign-in/callback": get("/org-sign-in/callback?code=x&state=x"),
      "POST /sign-in/social": send("/sign-in/social", () => ({
        provider: "google",
        callbackURL: `${DASHBOARD}/home`,
      })),
      "GET /callback/:id": get("/callback/google?code=x&state=x"),
      "POST /request-password-reset": send("/request-password-reset", () => ({ email: who.email })),
      "GET /reset-password/:token": get(`/reset-password/nothing?callbackURL=${DASHBOARD}`),
      "POST /reset-password": send("/reset-password", () => ({
        token: "nothing",
        newPassword: "another-long-password",
      })),
      "POST /send-verification-email": send("/send-verification-email", () => ({
        email: who.email,
      })),
      "GET /verify-email": get("/verify-email?token=nothing"),
      "GET /error": get("/error"),
      "GET /other-sessions": get("/other-sessions"),
      "POST /other-sessions/replace-device": send("/other-sessions/replace-device"),
      "POST /two-factor/enable": async (as) => {
        const res = await enable(as);
        if (res.body?.backupCodes) started = res.body.backupCodes;
        return res;
      },
      "POST /two-factor/verify-totp": send("/two-factor/verify-totp", () => ({ code: "000000" })),
      "POST /two-factor/verify-backup-code": send("/two-factor/verify-backup-code", () => ({
        code: started[0] ?? "no-such-code",
      })),
      "POST /two-factor/generate-backup-codes": send("/two-factor/generate-backup-codes", () => ({
        password: PASSWORD,
      })),
      // Last: it ends the session that walked the others.
      "POST /sign-out": send("/sign-out"),
    };
  };

  const tokensOf = async (who: Person) =>
    (await sql`select token from auth_session where user_id = ${who.id}`).map(
      (r) => r.token as string,
    );

  /** Walks every route and checks after each that the organisation has stayed closed. */
  const walk = async (browser: Browser, who: Person, o: Org, others: readonly string[]) => {
    const routes = everyRoute(browser, who);
    expect(Object.keys(routes).sort()).toEqual(
      Object.keys({ ...SIGN_IN_ROUTES, ...GOOGLE_SIGN_IN_ROUTES }).sort(),
    );
    for (const [route, send] of Object.entries(routes)) {
      const res = await send();
      // Nobody is handed the token of another session, or its password.
      const answer = JSON.stringify([res.body, res.location]);
      for (const token of others) expect([route, answer.includes(token)]).toEqual([route, false]);
      for (const path of paths(o)) {
        const seen = await call(browser, "GET", path);
        expect([route, path, seen.status === 200]).toEqual([route, path, false]);
      }
    }
  };

  const agentOf = async (who: Person, o: Org) => {
    await sql`update org set agent_access_enabled = true where id = ${o.id}`;
    const grant = newId();
    await database.db.insert(schema.agent_grant).values({
      id: grant,
      app_user_id: who.appUserId,
      directus_user_id: who.id,
      client_id: newId(),
      org_ids: [o.id],
      consent_accepted_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });
    return async () =>
      (
        await contextForGrant(
          { db: database.db, store: agentStorage(database.db), now: () => new Date() } as never,
          grant,
        )
      ).orgIds;
  };

  test.each(["password", "emailed code", "Google"])(
    "no route of sign-in opens an organisation to someone who owes the code: %s",
    async (method) => {
      const slug = `walk-${method.replace(" ", "-").toLowerCase()}`;
      const s = await setting(slug);
      await require(s.a, s.boss);
      const agent = await agentOf(s.member, s.a);
      const earlier = await byPassword(s.member);
      const signIn = { password: byPassword, "emailed code": byCode, Google: byGoogle }[method];
      const { browser } = await (signIn as typeof byPassword)(s.member);
      await heldOut(browser, s.a);
      const others = (await tokensOf(s.member)).filter((t) => !browser.holds(t));
      expect(others.length).toBeGreaterThan(0);
      expect(earlier.browser.holds(others[0] as string)).toBe(true);
      await walk(browser, s.member, s.a, others);
      expect(await agent()).toEqual([]);
      // The real code is the way in: the setup, finished.
      const again = (await byPassword(s.member)).browser;
      await setUp(s.member, again);
      await open(again, s.a);
      expect(await agent()).toEqual([s.a.id]);
    },
  );

  test("no route of sign-in opens an organisation to someone who owes the code: Microsoft without proof", async () => {
    const s = await setting("walk-microsoft");
    await setUp(s.member);
    await connect(s.a, "walk-microsoft.example");
    await require(s.a, s.boss);
    await withCode(s.member);
    const { browser } = await byMicrosoft(s.member);
    await heldOut(browser, s.a);
    const others = (await tokensOf(s.member)).filter((t) => !browser.holds(t));
    expect(others.length).toBeGreaterThan(0);
    // Each route answers the same however the session is sent.
    const routes = everyRoute(browser, s.member);
    for (const [route, send] of Object.entries(routes)) {
      if (route === "POST /sign-out") continue;
      const asCookie = await send("cookie");
      const asBearer = await send("bearer");
      expect([route, asBearer.status, asBearer.body?.code]).toEqual([
        route,
        asCookie.status,
        asCookie.body?.code,
      ]);
    }
    // Devices and two-step are not this sign-in's to change.
    for (const path of ["/other-sessions/replace-device", "/two-factor/generate-backup-codes"]) {
      const res = await post(browser, path, { password: PASSWORD });
      expect([path, res.status, res.body?.code]).toEqual([path, 403, "TWO_STEP_CODE_REQUIRED"]);
    }
    await sql`update auth_two_factor set failed_verification_count = 0, locked_until = null
      where user_id = ${s.member.id}`;
    await walk((await byMicrosoft(s.member)).browser, s.member, s.a, others);
    const again = (await byMicrosoft(s.member)).browser;
    expect((await enterCode(again, s.member)).status).toBe(200);
    await open(again, s.a);
    expect((await post(again, "/other-sessions/replace-device", {})).status).toBe(200);
  });

  test("no route of sign-in opens an organisation to someone who owes the code: recovery code", async () => {
    const s = await setting("walk-recovery");
    await setUp(s.member);
    await require(s.a, s.boss);
    const [spent, fresh] = s.member.backupCodes as [string, string];
    const use = async (code: string) => {
      const { browser } = await byPassword(s.member);
      return {
        browser,
        res: await post(browser, "/two-factor/verify-backup-code", { code }),
      };
    };
    expect((await use(spent)).res.status).toBe(200);
    const second = await use(spent);
    expect(second.res.status).not.toBe(200);
    for (const path of paths(s.a))
      expect((await call(second.browser, "GET", path)).status).toBe(401);
    // A recovery code that is still good is a real code.
    await open((await use(fresh)).browser, s.a);
  });

  test("no route of sign-in opens an organisation to someone who owes the code: API key", async () => {
    const s = await setting("walk-key");
    await require(s.a, s.boss);
    const role = newId();
    await sql`insert into directus_roles (id, name) values (${role}, 'Administrator')`;
    await sql`update directus_users set role = ${role} where id = ${s.member.id}`;
    const { key } = await mintStaffKey(database.db, s.member.email, "walk");
    const client = new Browser("bearer");
    client.set(SESSION_COOKIE, key);
    await heldOut(client, s.a);
    await walk(client, s.member, s.a, []);
    await heldOut(client, s.a);
    // The owner's own setup is the real code.
    await setUp(s.member);
    await open(client, s.a);
  });

  test("routes of sign-in that dembrane does not use answer nothing", async () => {
    const s = await setting("closed");
    const { browser } = await byPassword(s.member);
    const { browser: other } = await byPassword(s.member);
    for (const route of CLOSED_SIGN_IN_ROUTES) {
      const [method, path] = route.split(" ") as [string, string];
      const res = await call(
        browser,
        method,
        `/api/auth${path.replace(":id", "google")}`,
        method === "GET" ? undefined : { password: PASSWORD, email: s.member.email },
      );
      expect([route, res.status]).toEqual([route, 404]);
    }
    expect(await signedInAs(browser)).toBe(s.member.email);
    expect(await signedInAs(other)).toBe(s.member.email);
  });

  test("a held admin cannot test the organisation's Microsoft connection", async () => {
    const s = await setting("test-held");
    await connect(s.a, "test-held.example");
    await sql`update org_membership set role = 'admin'
      where org_id = ${s.a.id} and user_id = ${s.member.appUserId}`;
    const { browser } = await byPassword(s.member);
    await require(s.a, s.boss);
    const res = await post(browser, "/org-sign-in/start", {
      orgId: s.a.id,
      test: true,
      callbackURL: `${DASHBOARD}/home`,
    });
    expect([res.status, res.body?.code]).toEqual([403, "TWO_STEP_CODE_REQUIRED"]);
  });

  // ---- what passing the code means ----

  test("a session counts while two-step is on, for a code given after that setup", async () => {
    const s = await setting("counts");
    await require(s.a, s.boss);
    const { browser } = await byPassword(s.member);
    const mark = (at: string) =>
      sql`update auth_session set second_step_at = now() - ${at}::interval
        where user_id = ${s.member.id}`;
    // Marked, with two-step off.
    await mark("0 seconds");
    await heldOut(browser, s.a);
    await setUp(s.member);
    // Marked before this setup was finished.
    await mark("1 day");
    await heldOut(browser, s.a);
    const changed = await post(browser, "/two-factor/generate-backup-codes", {
      password: PASSWORD,
    });
    expect([changed.status, changed.body?.code]).toEqual([403, "TWO_STEP_CODE_REQUIRED"]);
    expect((await mine(browser)).orgs).toMatchObject([{ org_id: s.a.id, state: "code" }]);
    expect((await enterCode(browser, s.member)).status).toBe(200);
    await open(browser, s.a);
  });

  test("a recovery code of a setup never finished marks nothing", async () => {
    const s = await setting("unfinished");
    await require(s.a, s.boss);
    const { browser } = await byPassword(s.member);
    const begun = await post(browser, "/two-factor/enable", { password: PASSWORD });
    const res = await post(browser, "/two-factor/verify-backup-code", {
      code: begun.body.backupCodes[0],
    });
    expect([res.status, res.body?.code]).toEqual([403, "TWO_STEP_NOT_SET_UP"]);
    const rows = await sql`select second_step_at from auth_session where user_id = ${s.member.id}`;
    expect(rows.map((r) => r.second_step_at)).toEqual(rows.map(() => null));
    await heldOut(browser, s.a);
  });

  test("staff reset nothing with a mark from before their setup, or from no setup", async () => {
    const s = await setting("staff-mark");
    const role = newId();
    await sql`insert into directus_roles (id, name) values (${role}, 'Administrator')`;
    const staff = await person("support@staff-mark.example");
    await sql`update directus_users set role = ${role} where id = ${staff.id}`;
    named.push(staff.id);
    const { browser } = await byPassword(staff);
    const reset = () =>
      call(
        browser,
        "POST",
        "/api/v2/admin/people/two-step/reset",
        { email: s.member.email, confirm: s.member.email },
        "cookie",
      );
    // A setup begun long ago and left: its row is old, two-step is off.
    await post(browser, "/two-factor/enable", { password: PASSWORD });
    await sql`update auth_two_factor set set_up_at = now() - interval '30 days'
      where user_id = ${staff.id}`;
    await sql`update auth_session set second_step_at = now() where user_id = ${staff.id}`;
    expect((await reset()).body.code).toBe("two_step.code_needed");
    await setUp(staff);
    await sql`update auth_two_factor set set_up_at = now() - interval '8 days'
      where user_id = ${staff.id}`;
    await sql`update auth_session set second_step_at = now() - interval '9 days'
      where user_id = ${staff.id}`;
    expect((await reset()).body.code).toBe("two_step.code_needed");
  });

  /** A staff administrator, not yet named for resets. */
  const administrator = async (email: string) => {
    const role = newId();
    await sql`insert into directus_roles (id, name) values (${role}, 'Administrator')`;
    const who = await person(email);
    await sql`update directus_users set role = ${role} where id = ${who.id}`;
    return who;
  };
  const resetBySupport = (browser: Browser, email: string) =>
    call(
      browser,
      "POST",
      "/api/v2/admin/people/two-step/reset",
      { email, confirm: email },
      "cookie",
    );

  test("only staff named for it reset someone's two-step", async () => {
    const s = await setting("named-reset");
    await setUp(s.member);
    const colleague = await administrator("colleague@named-reset-staff.example");
    const other = await administrator("other@named-reset-staff.example");
    const [first, second] = [await setUp(colleague), await setUp(other)];
    await sql`update auth_two_factor set set_up_at = now() - interval '8 days'
      where user_id in ${sql([colleague.id, other.id])}`;
    const refused = async (browser: Browser) => {
      // The answer is the same whether or not the address has an account.
      for (const email of [s.member.email, "nobody@example.org"]) {
        const res = await resetBySupport(browser, email);
        expect([res.status, res.body.code]).toEqual([403, "two_step.reset_not_named"]);
      }
    };
    // Nobody is named where the setting is unset.
    named.length = 0;
    await refused(first);
    await refused(second);
    named.push(colleague.id);
    await refused(second);
    const [account] = await sql`select two_factor_enabled from auth_user where id = ${s.member.id}`;
    expect(account?.two_factor_enabled).toBe(true);
    expect((await resetBySupport(first, s.member.email)).status).toBe(200);
  });

  test("a setup begun long ago counts as new from the moment two-step switches on", async () => {
    const s = await setting("switching-on");
    await setUp(s.member);
    const staff = await administrator("support@switching-on-staff.example");
    named.push(staff.id);
    // Two sessions from before two-step, and a setup begun on one of them a month ago.
    const [finishing, waiting] = [
      (await byPassword(staff)).browser,
      (await byPassword(staff)).browser,
    ];
    const enabled = await post(finishing, "/two-factor/enable", { password: PASSWORD });
    staff.secret = new URL(enabled.body.totpURI).searchParams.get("secret") as string;
    await leftOpen(staff);

    // The next write of a setup date with two-step on waits for this lock: that is the write
    // after the code is accepted, so the request stops with two-step on and nothing after it.
    const held = 7_204_511;
    await sql.unsafe(`
      create function hold_setup_date() returns trigger language plpgsql as $$
      begin
        if (select two_factor_enabled from auth_user where id = '${staff.id}') then
          perform pg_advisory_xact_lock(${held});
        end if;
        return null;
      end $$;
      create trigger hold_setup_date before update of set_up_at on auth_two_factor
        for each statement execute function hold_setup_date();
    `);
    const lock = await sql.reserve();
    let switchingOn: ReturnType<typeof enterCode> | undefined;
    try {
      await lock`select pg_advisory_lock(${held})`;
      switchingOn = enterCode(finishing, staff);
      const stopped = async () =>
        (await sql`select 1 from pg_locks where locktype = 'advisory' and not granted`).length > 0;
      for (let i = 0; !(await stopped()); i++) {
        expect(i).toBeLessThan(500);
        await Bun.sleep(10);
      }
      const [account] = await sql`select two_factor_enabled from auth_user where id = ${staff.id}`;
      expect(account?.two_factor_enabled).toBe(true);
      expect((await enterCode(waiting, staff)).status).toBe(200);
      const res = await resetBySupport(waiting, s.member.email);
      expect([res.status, res.body.code]).toEqual([403, "two_step.set_up_recently"]);
    } finally {
      await lock`select pg_advisory_unlock(${held})`;
      lock.release();
      await switchingOn;
      await sql`drop trigger hold_setup_date on auth_two_factor`;
      await sql`drop function hold_setup_date`;
    }
    expect((await switchingOn)?.status).toBe(200);
  });

  test("turning two-step off in account settings counts wrong codes like the other route", async () => {
    const s = await setting("off-locked");
    const browser = await setUp(s.member);
    const off = (otp: string) => call(browser, "POST", "/api/user-settings/tfa/disable", { otp });
    const wrong = code(s.member) === "000000" ? "111111" : "000000";
    for (let i = 0; i < 10; i++) expect((await off(wrong)).status).toBe(400);
    const locked = await off(code(s.member));
    expect([locked.status, locked.body.code]).toEqual([429, "rate_limit.exceeded"]);
    await sql`update auth_two_factor set locked_until = now() - interval '1 second'
      where user_id = ${s.member.id}`;
    expect((await off(code(s.member))).status).toBe(200);
  });

  test("a held member reads and deletes nothing of another's recording through the portal", async () => {
    const s = await setting("portal-all");
    const { browser } = await byPassword(s.member);
    await require(s.a, s.boss);
    const chunk = newId();
    await sql`insert into conversation_chunk (id, conversation_id, "timestamp", transcript)
      values (${chunk}, ${s.a.conversation}, now(), 'said')`;
    const at = (conversation: string) =>
      `/api/participant/projects/${s.a.project}/conversations/${conversation}`;
    const routes = (conversation: string) =>
      [
        ["GET", at(conversation)],
        ["GET", `${at(conversation)}/chunks`],
        ["GET", `${at(conversation)}/replies`],
        ["DELETE", `${at(conversation)}/chunks/${chunk}`],
      ] as const;
    for (const [method, path] of routes(s.a.conversation)) {
      const res = await call(browser, method, path);
      expect([method, path, res.status, res.body?.code]).toEqual([
        method,
        path,
        403,
        "two_step.required",
      ]);
    }
    const left = await sql`select id from conversation_chunk where id = ${chunk}`;
    expect(left).toHaveLength(1);
    // A participant has no account.
    for (const [method, path] of routes(s.a.conversation).slice(0, 3))
      expect([path, (await call(new Browser(way), method, path)).status]).toEqual([path, 200]);
    // Their own recording, with the token the portal was given for it.
    const started = await app.request(
      `${API}/api/participant/projects/${s.a.project}/conversations/initiate`,
      {
        method: "POST",
        headers: { "content-type": "application/json", ...browser.send() },
        body: JSON.stringify({ name: "Member in the room", pin: "", source: "PORTAL_AUDIO" }),
      },
    );
    const own = ((await started.json()) as { id: string }).id;
    const token = started.headers.get("x-participant-token") as string;
    const mineChunk = newId();
    await sql`insert into conversation_chunk (id, conversation_id, "timestamp", transcript)
      values (${mineChunk}, ${own}, now(), 'mine')`;
    const withToken = (method: string, path: string) =>
      app.request(`${API}${path}`, {
        method,
        headers: { ...browser.send(), "x-participant-token": token },
      });
    for (const path of [at(own), `${at(own)}/chunks`, `${at(own)}/replies`])
      expect([path, (await withToken("GET", path)).status]).toEqual([path, 200]);
    expect((await withToken("DELETE", `${at(own)}/chunks/${mineChunk}`)).status).toBe(200);
  });
};

for (const way of ["cookie", "bearer"] as const)
  run(`organisations that require two-step sign-in, signed in by ${way}`, suite(way));
