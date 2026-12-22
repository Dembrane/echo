import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  spyOn,
  test,
} from "bun:test";
import { createHmac } from "node:crypto";
import { DrizzleAccessStore, DrizzleStaffAudit } from "@dembrane/access";
import { codeSignInGate, invitationGate } from "@dembrane/accounts";
import { auditTrail, noteOrgSignIn } from "@dembrane/audit";
import {
  createAuth,
  DEVICE_ID_HEADER,
  identityAccount,
  type OrgSignInEvent,
  signInSetup,
} from "@dembrane/auth";
import { newId } from "@dembrane/core";
import { createDb, migrate, schema } from "@dembrane/db";
import { createLogger } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { staffRoutes } from "@dembrane/staff";
import {
  MemoryJobSink,
  notifySecretExpired,
  stopRequiringSignIn,
  tenancyRoutes,
} from "@dembrane/tenancy";
import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import postgres from "postgres";
import { register } from "../../../packages/account/src/registration";
import { warnExpiringSecrets } from "../../../packages/tenancy/src/sign-in-secret";
import type { Deps, Env } from "../src/deps";
import { auditMiddleware } from "../src/middleware/audit";
import { onError } from "../src/middleware/errors";
import { session } from "../src/middleware/session";
import { principalLookup } from "../src/principals";
import { fakeEntra, type Grant } from "./support/fake-entra";

// A scratch database per run: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `org_sign_in_${process.pid}`;

/** A response body as it arrives: the assertions are its type check. */
type Json = ReturnType<typeof JSON.parse>;

const DASHBOARD = "http://localhost:5173";
const LOGIN = `${DASHBOARD}/login`;
const API = "http://localhost:8080";
const CALLBACK = `${API}/api/auth/org-sign-in/callback`;
const PASSWORD = "a-long-enough-password";

const TENANT = "11111111-1111-4111-8111-111111111111";
const OTHER_TENANT = "22222222-2222-4222-8222-222222222222";
const CLIENT = "33333333-3333-4333-8333-333333333333";
const SECRET = "fake-secret-value-for-tests-0001";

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

/** A browser: keeps the cookies it is given and sends them back. */
class Browser {
  private cookies = new Map<string, string>();
  constructor(readonly headers: Record<string, string> = {}) {}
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
  send(): Record<string, string> {
    return {
      origin: DASHBOARD,
      ...this.headers,
      cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
    };
  }
}

run("sign-in with an organisation's Microsoft Entra ID", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let auth: ReturnType<typeof createAuth>;
  let app: Hono<Env>;
  let entra: Awaited<ReturnType<typeof fakeEntra>>;
  const events: OrgSignInEvent[] = [];
  const codes = new Map<string, string>();
  const resets: string[] = [];
  const resetTokens = new Map<string, string>();
  const dns = new Map<string, string[]>();
  let dnsDown = false;
  /** What happens elsewhere while a DNS answer is on its way. */
  let duringLookup: (() => Promise<void>) | undefined;
  const jobs = new MemoryJobSink();
  const logger = createLogger({
    level: "silent",
    service: "test",
    release: "test",
    env: "test",
  });

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    entra = await fakeEntra([TENANT, OTHER_TENANT]);
    entra.register(CLIENT, SECRET);
    const gate = { db: database.db, now: () => new Date() };
    auth = createAuth({
      db: database.db,
      secret: "x".repeat(48),
      baseURL: API,
      trustedOrigins: [DASHBOARD],
      secureCookies: false,
      defaultDirectusRoleId: null,
      google: { clientId: "google-test-client", clientSecret: "google-test-secret" },
      codeSignInAllowed: codeSignInGate(gate),
      sendCode: async (email, code) => {
        codes.set(email, code);
      },
      sendResetPassword: async (email, _url, token) => {
        resets.push(email);
        resetTokens.set(email, token);
      },
      orgSignIn: {
        authority: entra.url,
        loginURL: LOGIN,
        mayJoin: invitationGate(gate),
        onEvent: async (event) => {
          events.push(event);
          if (event.type !== "secret_expired") return noteOrgSignIn(event);
          await notifySecretExpired(database.db, event.orgId);
        },
      },
    });
    const deps = {
      auth,
      db: database.db,
      logger,
      principalFor: principalLookup(database.db),
      audit: auditTrail(database.db, logger),
      limiter: new RateLimiter(new MemoryRateCounter()),
      config: { http: { publicUrl: API }, auth: {} },
    } as unknown as Deps;
    app = new Hono<Env>();
    app.onError(onError);
    app.use("/api/*", auditMiddleware(deps));
    app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
    app.use("/api/*", session(deps));
    app.route(
      "/",
      tenancyRoutes({
        db: database.db,
        accessStore: new DrizzleAccessStore(database.db),
        jobs,
        dashboardUrl: DASHBOARD,
        inviteSecret: "invite-secret-for-tests",
        signIn: signInSetup(auth, {
          authority: entra.url,
          txtRecords: async (name) => {
            if (dnsDown) throw new Error("dns timeout");
            const records = dns.get(name) ?? [];
            await duringLookup?.();
            return records;
          },
        }),
      }),
    );
    app.route(
      "/",
      staffRoutes({
        db: database.db,
        staffAudit: new DrizzleStaffAudit(database.db),
        billing: { service: {}, store: {}, notifier: {} } as never,
        mailer: {} as never,
        logger,
        config: { http: { dashboardUrl: DASHBOARD } },
        signIn: {
          stopRequiring: (id, now) => stopRequiringSignIn(database.db, jobs, id, now),
        },
      }),
    );
  });

  afterAll(async () => {
    entra?.stop();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  beforeEach(() => {
    events.length = 0;
    dnsDown = false;
    duringLookup = undefined;
  });

  // ---- people and organisations ----

  interface Person {
    id: string;
    appUserId: string;
    email: string;
  }

  /** An onboarded person with a verified password. */
  const person = async (email: string): Promise<Person> => {
    const res = await auth.api.signUpEmail({ body: { email, password: PASSWORD, name: "A B" } });
    await database.db
      .update(schema.auth_user)
      .set({ emailVerified: true })
      .where(eq(schema.auth_user.id, res.user.id));
    await database.db
      .update(schema.directus_users)
      .set({ status: "active" })
      .where(eq(schema.directus_users.id, res.user.id));
    const appUserId = newId();
    await database.db
      .insert(schema.app_user)
      .values({ id: appUserId, directus_user_id: res.user.id, email });
    return { id: res.user.id, appUserId, email };
  };

  const join = async (orgId: string, who: Person, role: string) => {
    await database.db
      .insert(schema.org_membership)
      .values({ id: newId(), org_id: orgId, user_id: who.appUserId, role });
  };

  const makeOrg = async (name: string) => {
    const id = newId();
    await database.db.insert(schema.org).values({ id, name });
    return id;
  };

  const twoStep = async (who: Person) => {
    await database.db
      .update(schema.auth_user)
      .set({ twoFactorEnabled: true })
      .where(eq(schema.auth_user.id, who.id));
    await database.db.insert(schema.auth_two_factor).values({
      id: newId(),
      userId: who.id,
      secret: "unused",
      backupCodes: "unused",
    });
  };

  const invite = async (orgId: string, email: string, by: Person) => {
    await database.db.insert(schema.org_invite).values({
      id: newId(),
      org_id: orgId,
      email,
      role: "member",
      invited_by: by.appUserId,
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });
  };

  // ---- requests ----

  const call = async (
    browser: Browser,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: Json }> => {
    const res = browser.take(
      await app.request(`${API}${path}`, {
        method,
        headers: { "content-type": "application/json", ...browser.send() },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      }),
    );
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const authPost = (browser: Browser, path: string, body: unknown) =>
    call(browser, "POST", `/api/auth${path}`, body);

  const signedInAs = async (browser: Browser) =>
    (await call(browser, "GET", "/api/auth/get-session")).body?.user?.email ?? null;

  const passwordSignIn = async (email: string, headers: Record<string, string> = {}) => {
    const browser = new Browser(headers);
    const res = await authPost(browser, "/sign-in/email", { email, password: PASSWORD });
    return { browser, ...res };
  };

  const base = (orgId: string) => `/api/v2/orgs/${orgId}/sign-in`;

  /** A second app registration Microsoft knows: Save asks it before keeping one. */
  const another = () => {
    const clientId = newId();
    entra.register(clientId, SECRET);
    return clientId;
  };

  /** Leaves for Microsoft: the dashboard's start call. */
  const start = async (browser: Browser, body: Record<string, unknown>) => {
    const res = await authPost(browser, "/org-sign-in/start", {
      callbackURL: `${DASHBOARD}/home`,
      errorCallbackURL: `${LOGIN}?next=%2Fhome`,
      ...body,
    });
    expect(res.status).toBe(200);
    return res.body.url as string;
  };

  /** Comes back from Microsoft. Returns where the API sends the browser. */
  const back = async (browser: Browser, query: Record<string, string>) => {
    const res = browser.take(
      await app.request(`${CALLBACK}?${new URLSearchParams(query)}`, { headers: browser.send() }),
    );
    expect(res.status).toBe(302);
    return new URL(res.headers.get("location") as string);
  };

  const microsoft = async (
    email: string,
    grant: Grant = {},
    browser = new Browser(),
  ): Promise<{ browser: Browser; to: URL; error: string | null }> => {
    const url = await start(browser, { email });
    const at = entra.authorize(url, {
      ...grant,
      claims: { oid: `oid-${email}`, email, name: "Ada Lovelace", ...grant.claims },
    });
    const to = await back(browser, at);
    return { browser, to, error: to.searchParams.get("sso_error") };
  };

  const testSignIn = async (browser: Browser, orgId: string, email: string, grant: Grant = {}) => {
    const url = await start(browser, { orgId, test: true });
    const at = entra.authorize(url, {
      ...grant,
      claims: { oid: `oid-${email}`, email, ...grant.claims },
    });
    return back(browser, at);
  };

  /** An organisation with an owner and an admin, a saved connection and a verified domain. */
  const configured = async (slug: string) => {
    const domain = `${slug}.example`;
    const orgId = await makeOrg(slug);
    const owner = await person(`owner@${domain}`);
    const manager = await person(`admin@${domain}`);
    const member = await person(`member@${domain}`);
    await join(orgId, owner, "owner");
    await join(orgId, manager, "admin");
    await join(orgId, member, "member");
    const adminBrowser = (await passwordSignIn(manager.email)).browser;
    const saved = await call(adminBrowser, "PUT", base(orgId), {
      tenant_id: TENANT,
      client_id: CLIENT,
      client_secret: SECRET,
    });
    expect(saved.status).toBe(200);
    const added = await call(adminBrowser, "POST", `${base(orgId)}/domains`, { domain });
    const d = added.body.domains[0];
    dns.set(d.record_name, [d.record_value]);
    const verified = await call(adminBrowser, "POST", `${base(orgId)}/domains/${d.id}/verify`);
    expect(verified.body.check.result).toBe("verified");
    return { orgId, domain, domainId: d.id as string, owner, manager, member, adminBrowser };
  };

  type Configured = Awaited<ReturnType<typeof configured>>;

  /** Switches the requirement on, leaving the sessions it ends as they fall. */
  const requireMicrosoft = async (o: Configured) => {
    const to = await testSignIn(o.adminBrowser, o.orgId, o.manager.email);
    expect(to.searchParams.get("sso_test")).toBe("ok");
    const res = await call(o.adminBrowser, "PUT", `${base(o.orgId)}/enforce`, { enforced: true });
    expect(res.status).toBe(200);
    expect(res.body.connection.enforced).toBe(true);
  };

  /** A sign-in the person just typed their password for at Microsoft, as the token says. */
  const freshMicrosoft = async (email: string) =>
    (await microsoft(email, { claims: { auth_time: Math.floor(Date.now() / 1000) } })).browser;

  /** Requires it; the admin, signed out of their password session, comes back through Microsoft. */
  const enforce = async (o: Configured) => {
    await requireMicrosoft(o);
    o.adminBrowser = await freshMicrosoft(o.manager.email);
  };

  const owners = (o: Configured, body: Record<string, unknown>) =>
    call(o.adminBrowser, "PUT", `${base(o.orgId)}/enforce`, { confirm: o.domain, ...body });

  /** An outside agent's grant with its two tokens, as the consent screen leaves them. */
  const grantAgent = async (who: Person) => {
    const id = newId();
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 86_400_000).toISOString();
    await database.db.insert(schema.agent_grant).values({
      id,
      app_user_id: who.appUserId,
      directus_user_id: who.id,
      client_id: newId(),
      consent_accepted_at: now,
      created_at: now,
      expires_at: later,
    });
    for (const kind of ["access", "refresh"])
      await database.db.insert(schema.agent_token).values({
        id: newId(),
        grant_id: id,
        kind,
        pair_id: id,
        token_hash: `${kind}-${id}`,
        created_at: now,
        expires_at: later,
      });
    return id;
  };

  /** True while the grant and both tokens are usable; false once all three are revoked. */
  const agentLive = async (grantId: string) => {
    const [grant] = await database.db
      .select()
      .from(schema.agent_grant)
      .where(eq(schema.agent_grant.id, grantId));
    const tokens = await database.db
      .select()
      .from(schema.agent_token)
      .where(eq(schema.agent_token.grant_id, grantId));
    const revoked = [grant?.revoked_at, ...tokens.map((t) => t.revoked_at)].map(Boolean);
    expect(new Set(revoked).size).toBe(1);
    return !revoked[0];
  };

  /** The inbox notices about switching something off, as each owner reads them. */
  const switchedOff = async (orgId: string) =>
    (
      await database.db
        .select()
        .from(schema.notification)
        .where(eq(schema.notification.ref_org_id, orgId))
    )
      .filter((n) =>
        [
          "SSO_REQUIREMENT_OFF",
          "SSO_BACKUP_REMOVED",
          "SSO_APP_CHANGED",
          "SSO_DOMAIN_REMOVED",
          "SSO_CONNECTION_REMOVED",
        ].includes(n.event_code ?? ""),
      )
      .map((n) => ({
        to: n.audience_user_id,
        event: n.event_code,
        title: n.title,
        message: n.message,
      }))
      .sort((a, b) => `${a.event}${a.to}`.localeCompare(`${b.event}${b.to}`));

  /** Two-step set up through sign-in itself, with the backup codes that finish a sign-in. */
  const twoStepWithCodes = async (who: Person) => {
    const { browser } = await passwordSignIn(who.email);
    const enabled = await authPost(browser, "/two-factor/enable", { password: PASSWORD });
    expect(enabled.status).toBe(200);
    await database.db
      .update(schema.auth_user)
      .set({ twoFactorEnabled: true })
      .where(eq(schema.auth_user.id, who.id));
    await database.db
      .update(schema.auth_two_factor)
      .set({ verified: true })
      .where(eq(schema.auth_two_factor.userId, who.id));
    return enabled.body.backupCodes as string[];
  };

  /** Their sessions count as having given the code, which changing two-step asks for. */
  const gaveCode = (userId: string) =>
    database.db
      .update(schema.auth_session)
      .set({ secondStepAt: new Date() })
      .where(eq(schema.auth_session.userId, userId));

  const connectionRow = async (orgId: string) =>
    (
      await database.db
        .select()
        .from(schema.org_sso_connection)
        .where(eq(schema.org_sso_connection.orgId, orgId))
    )[0];

  const accountsOf = (userId: string) =>
    database.db.select().from(schema.auth_account).where(eq(schema.auth_account.userId, userId));

  const userByEmail = async (email: string) =>
    (await database.db.select().from(schema.auth_user).where(eq(schema.auth_user.email, email)))[0];

  // ---- logging in again before a risky action ----

  describe("logging in again", () => {
    const seconds = () => Math.floor(Date.now() / 1000);

    /** One trip to Microsoft for the organisation's admin. */
    const trip = async (
      o: Configured,
      again: boolean,
      claims: Record<string, unknown> = {},
      headers: Record<string, string> = {},
      /** The address as Microsoft receives it, where that differs from what was sent. */
      arrives: (url: URL) => void = () => {},
    ) => {
      const browser = new Browser(headers);
      const url = new URL(
        await start(browser, { email: o.manager.email, ...(again && { again }) }),
      );
      arrives(url);
      const at = entra.authorize(url.toString(), {
        claims: { oid: `oid-${o.manager.email}`, email: o.manager.email, ...claims },
      });
      const to = await back(browser, at);
      return { browser, url, error: to.searchParams.get("sso_error") };
    };

    /** Whether this browser may do something that cannot be taken back. */
    const risky = async (o: Configured, browser: Browser) =>
      (
        await call(browser, "PUT", `${base(o.orgId)}/enforce`, {
          enforced: false,
          confirm: o.domain,
        })
      ).body.code ?? "done";

    test("asks Microsoft to ask the person, only then", async () => {
      const o = await configured("prompted");
      await requireMicrosoft(o);
      const plain = (await trip(o, false)).url;
      expect([plain.searchParams.get("prompt"), plain.searchParams.get("max_age")]).toEqual([
        null,
        null,
      ]);
      const forced = (await trip(o, true)).url;
      expect([forced.searchParams.get("prompt"), forced.searchParams.get("max_age")]).toEqual([
        "login",
        "0",
      ]);
    });

    test("a sign-in Microsoft answered by itself is not a recent one", async () => {
      const o = await configured("silent");
      await requireMicrosoft(o);
      // No auth_time on an ordinary sign-in, an old one, and one sent by the browser itself.
      for (const sign of [
        await trip(o, false),
        await trip(o, false, { auth_time: seconds() - 3600 }),
        // An auth_time that is there decides, whatever was asked.
        await trip(o, true, { auth_time: seconds() - 11 * 60 }),
        await trip(o, false, {}, { "x-sso-auth-time": String(seconds()) }),
      ]) {
        expect(sign.error).toBeNull();
        expect(await signedInAs(sign.browser)).toBe(o.manager.email);
        expect(await risky(o, sign.browser)).toBe("auth.sign_in_again");
      }
      expect((await connectionRow(o.orgId))?.enforced).toBe(true);
    });

    test.each([
      ["a log-in-again", true],
      ["an ordinary sign-in", false],
    ])("a recent auth_time counts on %s", async (_, again) => {
      const o = await configured(again ? "asked" : "typed");
      await requireMicrosoft(o);
      const sign = await trip(o, again, { auth_time: seconds() - 60 });
      expect(await risky(o, sign.browser)).toBe("done");
    });

    // Entra's default: the token carries no auth_time.
    test("without auth_time a log-in-again counts", async () => {
      const o = await configured("unsaid");
      await requireMicrosoft(o);
      const sign = await trip(o, true, { auth_time: undefined });
      expect(sign.error).toBeNull();
      expect(await risky(o, sign.browser)).toBe("done");
    });

    test("without auth_time a token made before the window does not", async () => {
      const o = await configured("aged");
      await requireMicrosoft(o);
      const sign = await trip(o, true, { auth_time: undefined, iat: seconds() - 11 * 60 });
      expect(sign.error).toBeNull();
      expect(await risky(o, sign.browser)).toBe("auth.sign_in_again");
    });

    const unprompted = (url: URL) => {
      url.searchParams.delete("prompt");
      url.searchParams.delete("max_age");
    };

    const authTimeSeen = async (orgId: string) => (await connectionRow(orgId))?.authTimeSeenAt;

    test("an admin's test that carries auth_time ends the fallback", async () => {
      const o = await configured("tested-with");
      const to = await testSignIn(o.adminBrowser, o.orgId, o.manager.email, {
        claims: { auth_time: seconds() - 3600 },
      });
      expect(to.searchParams.get("sso_test")).toBe("ok");
      expect(await authTimeSeen(o.orgId)).toBeInstanceOf(Date);
      const res = await call(o.adminBrowser, "PUT", `${base(o.orgId)}/enforce`, { enforced: true });
      expect(res.status).toBe(200);

      const sign = await trip(o, true, { auth_time: undefined });
      expect(sign.error).toBeNull();
      expect(await signedInAs(sign.browser)).toBe(o.manager.email);
      expect(await risky(o, sign.browser)).toBe("auth.sign_in_again");
    });

    test("a later sign-in that carries auth_time ends the fallback too", async () => {
      const o = await configured("seen-later");
      await requireMicrosoft(o);
      expect(await authTimeSeen(o.orgId)).toBeNull();
      await trip(o, false, { auth_time: seconds() - 3600 });
      const first = await authTimeSeen(o.orgId);
      expect(first).toBeInstanceOf(Date);
      const sign = await trip(o, true, { auth_time: undefined });
      expect(await risky(o, sign.browser)).toBe("auth.sign_in_again");
      // One token without it does not bring the fallback back.
      expect(await authTimeSeen(o.orgId)).toEqual(first);
    });

    test("where auth_time is sent, an unprompted answer is judged by it alone", async () => {
      const o = await configured("unprompted");
      await requireMicrosoft(o);
      await trip(o, false, { auth_time: seconds() - 3600 });
      // Microsoft answers from the session it already has, an hour old or not saying.
      for (const claims of [{ auth_time: seconds() - 3600 }, {}]) {
        const sign = await trip(o, true, claims, {}, unprompted);
        expect(sign.url.searchParams.has("prompt")).toBe(false);
        expect(sign.error).toBeNull();
        expect(await risky(o, sign.browser)).toBe("auth.sign_in_again");
      }
      expect((await connectionRow(o.orgId))?.enforced).toBe(true);
      expect(await risky(o, (await trip(o, true)).browser)).toBe("done");
    });

    test("another app registration starts over, a new secret does not", async () => {
      const o = await configured("re-registered");
      await trip(o, false, { auth_time: seconds() });
      expect(await authTimeSeen(o.orgId)).toBeInstanceOf(Date);
      const saved = await connectionRow(o.orgId);
      const save = (clientId: string) =>
        call(o.adminBrowser, "PUT", base(o.orgId), {
          tenant_id: saved?.tenantId,
          client_id: clientId,
          client_secret: SECRET,
          secret_expires_on: null,
        });

      expect((await save(saved?.clientId as string)).status).toBe(200);
      expect(await authTimeSeen(o.orgId)).toBeInstanceOf(Date);
      const another = newId();
      entra.register(another, SECRET);
      expect((await save(another)).status).toBe(200);
      expect(await authTimeSeen(o.orgId)).toBeNull();
    });

    test.each(["nonce", "state"])(
      "without auth_time a log-in-again whose %s differs signs nobody in",
      async (wrong) => {
        const o = await configured(`other-${wrong}`);
        await requireMicrosoft(o);
        const browser = new Browser();
        const url = await start(browser, { email: o.manager.email, again: true });
        const at = entra.authorize(url, {
          claims: {
            oid: `oid-${o.manager.email}`,
            email: o.manager.email,
            auth_time: undefined,
            ...(wrong === "nonce" && { nonce: "another" }),
          },
        });
        const to = await back(browser, wrong === "state" ? { ...at, state: "another" } : at);
        expect(to.searchParams.get("sso_error")).toBe("link_expired");
        expect(await signedInAs(browser)).toBeNull();
      },
    );

    test("the session of a forced sign-in is as long as any other", async () => {
      const o = await configured("lasting");
      await requireMicrosoft(o);
      // max_age=0: Entra's token is over as soon as it is made.
      const sign = await trip(o, true, { auth_time: undefined, exp: seconds() });
      expect(sign.error).toBeNull();
      const [row] = await database.db
        .select({ expiresAt: schema.auth_session.expiresAt })
        .from(schema.auth_session)
        .where(eq(schema.auth_session.userId, o.manager.id))
        .orderBy(desc(schema.auth_session.createdAt))
        .limit(1);
      const days = ((row?.expiresAt.getTime() ?? 0) - Date.now()) / 86_400_000;
      expect(Math.round(days)).toBe(7);
      expect(await signedInAs(sign.browser)).toBe(o.manager.email);
    });

    test("the short-lived token of a forced sign-in may arrive late", async () => {
      const o = await configured("late");
      await requireMicrosoft(o);
      // Entra ends it at the moment of signing in; the person read a prompt for two minutes.
      const claims = { auth_time: seconds() - 120, iat: seconds() - 420, exp: seconds() - 119 };
      expect((await trip(o, false, claims)).error).toBe("link_expired");
      const sign = await trip(o, true, claims);
      expect(sign.error).toBeNull();
      expect(await risky(o, sign.browser)).toBe("done");
    });

    test("a password sign-in in the same browser counts for itself", async () => {
      const o = await configured("switched");
      const { browser } = await microsoft(o.member.email);
      const res = await authPost(browser, "/sign-in/email", {
        email: o.manager.email,
        password: PASSWORD,
      });
      expect(res.status).toBe(200);
      const [row] = await database.db
        .select({ at: schema.auth_session.authenticatedAt })
        .from(schema.auth_session)
        .where(eq(schema.auth_session.userId, o.manager.id))
        .orderBy(desc(schema.auth_session.createdAt))
        .limit(1);
      expect(row?.at).toBeNull();
    });
  });

  // ---- managing the connection ----

  describe("the audit trail", () => {
    /** An organisation's entries after the first `from`, in the order they happened. */
    const trail = async (orgId: string, from = 0) =>
      (
        await database.db
          .select()
          .from(schema.audit_event)
          .where(eq(schema.audit_event.orgId, orgId))
          .orderBy(schema.audit_event.seq)
      ).slice(from);

    test("every change to the connection, its domains and the requirement is on it", async () => {
      const o = await configured("trail");
      expect((await trail(o.orgId)).filter((e) => e.action.startsWith("sso."))).toMatchObject([
        {
          action: "sso.connection_change",
          actorEmail: o.manager.email,
          objectType: "sso_connection",
          objectId: o.orgId,
          result: "ok",
        },
        {
          action: "sso.domain_add",
          objectType: "email_domain",
          objectId: o.domainId,
          objectName: o.domain,
        },
        { action: "sso.domain_verify", objectId: o.domainId, result: "ok" },
      ]);

      await enforce(o);
      let seen = (await trail(o.orgId)).length;
      const added = await call(o.adminBrowser, "POST", `${base(o.orgId)}/domains`, {
        domain: "unproven.trail.example",
      });
      const second = added.body.id as string;
      await call(o.adminBrowser, "POST", `${base(o.orgId)}/domains/${second}/verify`);
      await owners(o, { owners_keep_password: false });
      await owners(o, { enforced: false });
      await call(o.adminBrowser, "DELETE", `${base(o.orgId)}/domains/${second}`);
      await call(o.adminBrowser, "DELETE", base(o.orgId));
      expect(await trail(o.orgId, seen)).toMatchObject([
        { action: "sso.domain_add", objectName: "unproven.trail.example" },
        // Looked for and not found: the request was answered, the domain is not verified.
        { action: "sso.domain_verify", objectId: second, status: 200, result: "failed" },
        { action: "sso.owner_backup_change", objectType: "sso_connection" },
        { action: "sso.require_stop", objectType: "sso_connection" },
        { action: "sso.domain_remove", objectName: "unproven.trail.example" },
        { action: "sso.connection_remove", objectType: "sso_connection" },
      ]);
      seen = (await trail(o.orgId)).length;
      expect(seen).toBeGreaterThan(0);
    });

    test("a test, the requirement and Microsoft sign-ins are on it, as they ended", async () => {
      const o = await configured("signins");
      let seen = (await trail(o.orgId)).length;
      await authPost(new Browser(), "/org-sign-in/discover", { email: o.member.email });
      await requireMicrosoft(o);
      expect(await trail(o.orgId, seen)).toMatchObject([
        {
          action: "sso.test",
          actorEmail: o.manager.email,
          objectType: "sso_connection",
          result: "ok",
        },
        { action: "sso.require", objectType: "sso_connection", result: "ok" },
      ]);

      seen = (await trail(o.orgId)).length;
      expect((await microsoft(o.member.email)).error).toBeNull();
      expect((await microsoft(`stranger@${o.domain}`)).error).toBe("no_access");
      expect(await trail(o.orgId, seen)).toMatchObject([
        { action: "auth.sso_sign_in", actorEmail: o.member.email, result: "ok" },
        { action: "auth.sso_sign_in", actorEmail: null, result: "failed" },
      ]);
    });

    test("a failed test is on it as failed", async () => {
      const o = await configured("failing");
      const seen = (await trail(o.orgId)).length;
      const to = await testSignIn(o.adminBrowser, o.orgId, "someone@elsewhere.example");
      expect(to.searchParams.get("sso_test")).toBe("failed");
      expect(await trail(o.orgId, seen)).toMatchObject([
        { action: "sso.test", actorEmail: o.manager.email, result: "failed" },
      ]);
    });
  });

  describe("managing the connection", () => {
    test("only the organisation's owners and admins reach it", async () => {
      const o = await configured("roles");
      const member = (await passwordSignIn(o.member.email)).browser;
      const stranger = await person("stranger@elsewhere.example");
      const outside = (await passwordSignIn(stranger.email)).browser;
      for (const [browser, code] of [
        [member, "organisation.admin_only"],
        [outside, "organisation.no_access"],
      ] as const) {
        const got = await call(browser, "GET", base(o.orgId));
        expect(got.status).toBe(403);
        expect(got.body.code).toBe(code);
        expect((await call(browser, "DELETE", base(o.orgId))).status).toBe(403);
        expect((await call(browser, "GET", `${base(o.orgId)}/impact`)).status).toBe(403);
        const testStart = await authPost(browser, "/org-sign-in/start", {
          orgId: o.orgId,
          test: true,
          callbackURL: DASHBOARD,
        });
        expect(testStart.status).toBe(403);
      }
      expect((await call(new Browser(), "GET", base(o.orgId))).status).toBe(401);
    });

    test("saving checks the ids and the tenant, and never gives the secret back", async () => {
      const orgId = await makeOrg("saving");
      const owner = await person("owner@saving.example");
      await join(orgId, owner, "owner");
      const browser = (await passwordSignIn(owner.email)).browser;
      const put = (body: Record<string, unknown>) =>
        call(browser, "PUT", base(orgId), {
          tenant_id: TENANT,
          client_id: CLIENT,
          client_secret: SECRET,
          ...body,
        });
      expect((await put({ tenant_id: "contoso" })).body.code).toBe("sso.tenant_id_invalid");
      expect((await put({ client_id: "app" })).body.code).toBe("sso.client_id_invalid");
      expect((await put({ client_secret: null })).body.code).toBe("sso.secret_required");
      expect((await put({ tenant_id: newId() })).body.code).toBe("sso.tenant_not_found");
      expect((await put({ secret_expires_on: "2027-02-30" })).body.code).toBe("sso.expiry_invalid");
      const before = await call(browser, "GET", base(orgId));
      expect(before.body.connection).toBeNull();
      expect(before.body.redirect_uri).toBe(CALLBACK);
      const early = await call(browser, "POST", `${base(orgId)}/domains`, { domain: "a.example" });
      expect(early.body.code).toBe("sso.not_configured");

      const saved = await put({ secret_expires_on: "2031-01-01" });
      expect(saved.body.connection).toMatchObject({
        tenant_id: TENANT,
        client_id: CLIENT,
        secret_last4: "0001",
        secret_expires_on: "2031-01-01",
        secret_state: "ok",
        status: "untested",
        enforced: false,
        owners_keep_password: true,
      });
      expect(JSON.stringify(saved.body)).not.toContain(SECRET);
      expect((await connectionRow(orgId))?.clientSecretEnc).not.toContain(SECRET);
    });

    test("the tenant of personal Microsoft accounts is refused", async () => {
      const orgId = await makeOrg("personal");
      const owner = await person("owner@personal.example");
      await join(orgId, owner, "owner");
      const browser = (await passwordSignIn(owner.email)).browser;
      for (const tenant of [
        "9188040d-6c67-4c5b-b112-36a304b66dad",
        " 9188040D-6C67-4C5B-B112-36A304B66DAD ",
      ]) {
        const res = await call(browser, "PUT", base(orgId), {
          tenant_id: tenant,
          client_id: CLIENT,
          client_secret: SECRET,
        });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe("sso.tenant_id_personal");
      }
      expect(await connectionRow(orgId)).toBeUndefined();
    });

    // ---- a DNS answer that arrives late ----

    /** A second domain whose record is in place but not yet looked up. */
    const pending = async (o: Configured) => {
      const added = await call(o.adminBrowser, "POST", `${base(o.orgId)}/domains`, {
        domain: `late.${o.domain}`,
      });
      const d = added.body.domains[1];
      dns.set(d.record_name, [d.record_value]);
      return {
        record: d.record_value as string,
        verify: () => call(o.adminBrowser, "POST", `${base(o.orgId)}/domains/${d.id}/verify`),
      };
    };

    test.each(["a new tenant", "a removed connection"])(
      "a DNS check that ends after %s verifies nothing",
      async (change) => {
        const o = await configured(change === "a new tenant" ? "late-tenant" : "late-removed");
        const d = await pending(o);
        duringLookup = async () => {
          duringLookup = undefined;
          const res =
            change === "a new tenant"
              ? await call(o.adminBrowser, "PUT", base(o.orgId), {
                  tenant_id: OTHER_TENANT,
                  client_id: CLIENT,
                  client_secret: SECRET,
                })
              : await call(o.adminBrowser, "DELETE", base(o.orgId));
          expect(res.status).toBe(200);
        };
        const res = await d.verify();
        expect(res.body.check.result).toBe("record_not_found");
        expect(res.body.domains.map((x: Json) => x.verified)).toEqual([false, false]);
        expect(res.body.domains[1].record_value).not.toBe(d.record);
      },
    );

    test("a DNS check waits for a change to the connection that is under way", async () => {
      const o = await configured("late-locked");
      const d = await pending(o);
      let checked: Promise<{ body: Json }> | undefined;
      let done = false;
      await database.db.transaction(async (tx) => {
        await tx
          .select()
          .from(schema.org_sso_connection)
          .where(eq(schema.org_sso_connection.orgId, o.orgId))
          .for("update");
        checked = d.verify().finally(() => {
          done = true;
        });
        await Bun.sleep(500);
        expect(done).toBe(false);
        // What a tenant change does to every domain before it lets go.
        await tx
          .update(schema.org_sso_domain)
          .set({ verifiedAt: null, token: "a-new-token" })
          .where(eq(schema.org_sso_domain.orgId, o.orgId));
      });
      const res = await (checked as Promise<{ body: Json }>);
      expect(res.body.check.result).toBe("record_not_found");
      expect(res.body.domains.map((x: Json) => x.verified)).toEqual([false, false]);
    });

    // ---- requests from other pages ----

    test("a change to the sign-in is taken only from the dashboard's pages", async () => {
      const o = await configured("origins");
      const changes: [string, string, unknown][] = [
        ["PUT", base(o.orgId), { tenant_id: TENANT, client_id: CLIENT, client_secret: SECRET }],
        ["DELETE", base(o.orgId), undefined],
        ["POST", `${base(o.orgId)}/remove`, {}],
        ["POST", `${base(o.orgId)}/domains`, { domain: "more.origins.example" }],
        ["POST", `${base(o.orgId)}/domains/${o.domainId}/verify`, undefined],
        ["DELETE", `${base(o.orgId)}/domains/${o.domainId}`, undefined],
        ["POST", `${base(o.orgId)}/domains/${o.domainId}/remove`, {}],
        ["PUT", `${base(o.orgId)}/enforce`, { owners_keep_password: false }],
      ];
      const stored = async () => ({
        connection: await connectionRow(o.orgId),
        domains: await database.db
          .select()
          .from(schema.org_sso_domain)
          .where(eq(schema.org_sso_domain.orgId, o.orgId)),
      });
      const before = await stored();
      const { cookie } = o.adminBrowser.send();
      for (const origin of ["https://elsewhere.example", "http://localhost:5174", "null", null])
        for (const [method, path, body] of changes) {
          const res = await app.request(`${API}${path}`, {
            method,
            headers: {
              "content-type": "application/json",
              cookie: cookie as string,
              ...(origin !== null && { origin }),
            },
            ...(body !== undefined && { body: JSON.stringify(body) }),
          });
          expect(res.status).toBe(403);
          expect(((await res.json()) as Json).code).toBe("request.origin_refused");
        }
      expect(await stored()).toEqual(before);
      // Reading changes nothing, so it asks for no origin.
      const read = await app.request(`${API}${base(o.orgId)}`, {
        headers: { cookie: cookie as string },
      });
      expect(read.status).toBe(200);
    });

    test("saving says when Microsoft does not answer", async () => {
      const orgId = await makeOrg("offline");
      const owner = await person("owner@offline.example");
      await join(orgId, owner, "owner");
      const browser = (await passwordSignIn(owner.email)).browser;
      entra.down.add("token");
      const res = await call(browser, "PUT", base(orgId), {
        tenant_id: TENANT,
        client_id: CLIENT,
        client_secret: SECRET,
      });
      entra.down.clear();
      expect(res.status).toBe(503);
      expect(res.body.code).toBe("sso.microsoft_unreachable");
      expect(await connectionRow(orgId)).toBeUndefined();
    });

    test("a domain is verified by its DNS record, once, for one organisation", async () => {
      const o = await configured("domains");
      const add = (domain: string) =>
        call(o.adminBrowser, "POST", `${base(o.orgId)}/domains`, { domain });
      expect((await add("not a domain")).body.code).toBe("sso.domain_invalid");
      for (const domain of ["gmail.com", "Outlook.com", "hotmail.co.uk", "ziggo.nl"])
        expect((await add(domain)).body.code).toBe("sso.domain_public");

      const second = (await add("Second.Domains.EXAMPLE")).body.domains[1];
      expect(second).toMatchObject({
        domain: "second.domains.example",
        verified: false,
        record_name: "_dembrane.second.domains.example",
      });
      const verify = () =>
        call(o.adminBrowser, "POST", `${base(o.orgId)}/domains/${second.id}/verify`);
      expect((await verify()).body.check.result).toBe("record_not_found");
      dns.set(second.record_name, ["dembrane-verification=someone-elses"]);
      expect((await verify()).body.check.result).toBe("record_not_found");
      dnsDown = true;
      expect((await verify()).body.check.result).toBe("dns_unavailable");
      dnsDown = false;

      // Another organisation asks for the same unverified domain, then loses the race.
      const rival = await configured("rival");
      const theirs = await call(rival.adminBrowser, "POST", `${base(rival.orgId)}/domains`, {
        domain: "second.domains.example",
      });
      const their = theirs.body.domains[1];
      dns.set(second.record_name, [second.record_value, their.record_value]);
      expect((await verify()).body.check.result).toBe("verified");
      const lost = await call(
        rival.adminBrowser,
        "POST",
        `${base(rival.orgId)}/domains/${their.id}/verify`,
      );
      expect(lost.body.check.result).toBe("claimed");
      const claimed = await call(rival.adminBrowser, "POST", `${base(rival.orgId)}/domains`, {
        domain: o.domain,
      });
      expect(claimed.status).toBe(409);
      expect(claimed.body.code).toBe("sso.domain_claimed");
      // The database holds the rule too.
      await expect(
        database.db
          .update(schema.org_sso_domain)
          .set({ verifiedAt: new Date() })
          .where(eq(schema.org_sso_domain.id, their.id))
          .execute(),
      ).rejects.toThrow();
      // Another organisation's domain id is not found here.
      const foreign = await call(
        rival.adminBrowser,
        "DELETE",
        `${base(rival.orgId)}/domains/${second.id}`,
      );
      expect(foreign.body.code).toBe("sso.domain_not_found");

      // A deleted organisation lets go of its domains.
      await database.db
        .update(schema.org)
        .set({ deleted_at: new Date().toISOString() })
        .where(eq(schema.org.id, o.orgId));
      const taken = await call(
        rival.adminBrowser,
        "POST",
        `${base(rival.orgId)}/domains/${their.id}/verify`,
      );
      expect(taken.body.check.result).toBe("verified");
    });

    test("enforcement needs a verified domain and the caller's own passing test", async () => {
      const o = await configured("enforcing");
      const put = (browser: Browser, body: Record<string, unknown>) =>
        call(browser, "PUT", `${base(o.orgId)}/enforce`, { confirm: o.domain, ...body });
      expect((await put(o.adminBrowser, { enforced: true })).body.code).toBe(
        "sso.enforce_needs_test",
      );

      const failed = await testSignIn(o.adminBrowser, o.orgId, o.manager.email, {
        error: { error: "invalid_client", error_description: "AADSTS7000215: bad secret" },
      });
      expect(failed.searchParams.get("sso_error")).toBe("misconfigured");
      expect(failed.searchParams.get("sso_test")).toBe("failed");
      let state = await call(o.adminBrowser, "GET", base(o.orgId));
      expect(state.body.connection).toMatchObject({
        status: "failed",
        last_error: "misconfigured",
      });
      expect(events).toContainEqual({
        type: "test_failed",
        orgId: o.orgId,
        userId: o.manager.id,
        error: "misconfigured",
      });

      // A test signs nobody in or up, and changes no account.
      const to = await testSignIn(o.adminBrowser, o.orgId, `new.person@${o.domain}`);
      expect(to.searchParams.get("sso_test")).toBe("ok");
      expect(to.pathname).toBe("/home");
      expect(await userByEmail(`new.person@${o.domain}`)).toBeUndefined();
      expect(await signedInAs(o.adminBrowser)).toBe(o.manager.email);
      expect((await accountsOf(o.manager.id)).map((a) => a.providerId)).toEqual(["credential"]);
      state = await call(o.adminBrowser, "GET", base(o.orgId));
      expect(state.body.connection.status).toBe("ok");
      expect(state.body.enforce).toEqual({
        allowed: true,
        needs_domain: false,
        needs_test: false,
      });

      // Another manager has not tested it.
      const owner = (await passwordSignIn(o.owner.email)).browser;
      expect((await put(owner, { enforced: true })).body.code).toBe("sso.enforce_needs_test");

      // A new secret asks for a new test.
      await call(o.adminBrowser, "PUT", base(o.orgId), {
        tenant_id: TENANT,
        client_id: CLIENT,
        client_secret: SECRET,
      });
      expect((await put(o.adminBrowser, { enforced: true })).body.code).toBe(
        "sso.enforce_needs_test",
      );
      await enforce(o);

      // Rotating the secret or its date keeps enforcement.
      const rotated = await call(o.adminBrowser, "PUT", base(o.orgId), {
        tenant_id: TENANT,
        client_id: CLIENT,
        client_secret: SECRET,
      });
      expect(rotated.body.connection).toMatchObject({ enforced: true, status: "untested" });
      // Switching off never needs proof.
      expect((await put(o.adminBrowser, { enforced: false })).body.connection.enforced).toBe(false);

      const domainless = await makeOrg("domainless");
      await join(domainless, o.manager, "admin");
      await call(o.adminBrowser, "PUT", base(domainless), {
        tenant_id: TENANT,
        client_id: CLIENT,
        client_secret: SECRET,
      });
      const none = await call(o.adminBrowser, "PUT", `${base(domainless)}/enforce`, {
        enforced: true,
      });
      expect(none.body.code).toBe("sso.enforce_needs_domain");
    });

    test("a test is finished only by the admin who started it", async () => {
      const o = await configured("testers");
      const url = await start(o.adminBrowser, { orgId: o.orgId, test: true });
      const at = entra.authorize(url, { claims: { oid: "x", email: o.manager.email } });
      // The admin signed out on the way: the state cookie alone is not enough.
      await authPost(o.adminBrowser, "/sign-out", {});
      const to = await back(o.adminBrowser, at);
      expect(to.searchParams.get("sso_error")).toBe("link_expired");
      expect((await connectionRow(o.orgId))?.status).toBe("untested");
    });

    test("removing the connection, moving tenant or losing the last domain ends enforcement", async () => {
      const moved = await configured("moved");
      await enforce(moved);
      const otherClient = await call(moved.adminBrowser, "PUT", base(moved.orgId), {
        tenant_id: TENANT,
        client_id: another(),
        client_secret: SECRET,
        confirm: moved.domain,
      });
      expect(otherClient.body.connection.enforced).toBe(false);
      expect(otherClient.body.domains[0].verified).toBe(true);
      const noSecret = await call(moved.adminBrowser, "PUT", base(moved.orgId), {
        tenant_id: OTHER_TENANT,
        client_id: CLIENT,
      });
      expect(noSecret.body.code).toBe("sso.secret_required");
      const before = otherClient.body.domains[0];
      const otherTenant = await call(moved.adminBrowser, "PUT", base(moved.orgId), {
        tenant_id: OTHER_TENANT,
        client_id: CLIENT,
        client_secret: SECRET,
      });
      // The DNS owner has to vouch for the new directory.
      expect(otherTenant.body.domains[0].verified).toBe(false);
      expect(otherTenant.body.domains[0].record_value).not.toBe(before.record_value);

      const removed = await configured("removed");
      await enforce(removed);
      const gone = await call(removed.adminBrowser, "POST", `${base(removed.orgId)}/remove`, {
        confirm: removed.domain,
      });
      expect(gone.body.connection).toBeNull();
      expect(gone.body.domains[0].verified).toBe(false);
      expect((await passwordSignIn(removed.member.email)).status).toBe(200);

      const emptied = await configured("emptied");
      await enforce(emptied);
      const empty = await call(
        emptied.adminBrowser,
        "POST",
        `${base(emptied.orgId)}/domains/${emptied.domainId}/remove`,
        { confirm: emptied.domain },
      );
      expect(empty.body.connection.enforced).toBe(false);
    });

    test("impact counts the accounts on the verified domains, inside and outside", async () => {
      const o = await configured("impact");
      await person(`visitor@${o.domain}`);
      const gone = await person(`gone@${o.domain}`);
      await database.db
        .update(schema.directus_users)
        .set({ status: "suspended" })
        .where(eq(schema.directus_users.id, gone.id));
      const asAdmin = await call(o.adminBrowser, "GET", `${base(o.orgId)}/impact`);
      expect(asAdmin.body).toEqual({
        domains: [o.domain],
        accounts: 4,
        outside_organisation: 1,
        owners_with_backup: 0,
        you_keep_password: false,
      });
      const owner = (await passwordSignIn(o.owner.email)).browser;
      await twoStep(o.owner);
      const asOwner = await call(owner, "GET", `${base(o.orgId)}/impact`);
      expect(asOwner.body.you_keep_password).toBe(true);
    });

    test("staff can stop an organisation requiring Microsoft sign-in", async () => {
      const o = await configured("rescued");
      await enforce(o);
      const path = `/api/v2/admin/orgs/${o.orgId}/sign-in/stop-requiring`;
      expect((await call(o.adminBrowser, "POST", path)).status).toBe(403);
      const staff = await person("helper@staff.example");
      const [role] = await database.db
        .insert(schema.directus_roles)
        .values({ id: newId(), name: "Administrator" })
        .returning();
      await database.db
        .update(schema.directus_users)
        .set({ role: role?.id })
        .where(eq(schema.directus_users.id, staff.id));
      const browser = (await passwordSignIn(staff.email)).browser;
      for (const origin of ["https://elsewhere.example", ""]) {
        browser.headers.origin = origin;
        const foreign = await call(browser, "POST", path);
        expect(foreign.status).toBe(403);
        expect(foreign.body.code).toBe("request.origin_refused");
      }
      expect((await connectionRow(o.orgId))?.enforced).toBe(true);
      delete browser.headers.origin;
      const [named] = await database.db
        .select({ name: schema.org.name })
        .from(schema.org)
        .where(eq(schema.org.id, o.orgId));
      expect((await call(browser, "POST", path, { confirm: named?.name })).body.enforced).toBe(
        false,
      );
      expect((await passwordSignIn(o.member.email)).status).toBe(200);
      const recorded = await database.db
        .select()
        .from(schema.audit_event)
        .where(
          and(
            eq(schema.audit_event.orgId, o.orgId),
            eq(schema.audit_event.action, "sso.require_stop"),
            eq(schema.audit_event.result, "ok"),
          ),
        );
      expect(recorded).toMatchObject([
        { actorKind: "staff", objectType: "sso_connection", objectId: o.orgId },
      ]);
      const told = {
        to: o.owner.appUserId,
        event: "SSO_REQUIREMENT_OFF",
        title: "Microsoft sign-in is no longer required",
        message: "dembrane support changed this under Organisation settings, Security and privacy.",
      };
      expect(await switchedOff(o.orgId)).toEqual([told]);
      // Nothing was required any more, so nothing more is said.
      await call(browser, "POST", path);
      expect(await switchedOff(o.orgId)).toEqual([told]);
      const audit = await database.db
        .select()
        .from(schema.staff_audit_event)
        .where(eq(schema.staff_audit_event.action, "org.sign_in.stop_requiring"));
      expect(audit.length).toBeGreaterThan(0);
    });

    test("owners and admins hear once that the secret is running out, and once that it has", async () => {
      const o = await configured("secrets");
      const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
      const saved = await call(o.adminBrowser, "PUT", base(o.orgId), {
        tenant_id: TENANT,
        client_id: CLIENT,
        secret_expires_on: soon,
      });
      expect(saved.body.connection.secret_state).toBe("expiring");
      const notices = () =>
        database.db
          .select()
          .from(schema.notification)
          .where(eq(schema.notification.ref_org_id, o.orgId));
      await warnExpiringSecrets(database.db, new Date());
      await warnExpiringSecrets(database.db, new Date());
      expect((await notices()).map((n) => n.event_code)).toEqual([
        "SSO_SECRET_EXPIRING",
        "SSO_SECRET_EXPIRING",
      ]);
      const later = new Date(Date.now() + 20 * 86_400_000);
      await warnExpiringSecrets(database.db, later);
      await notifySecretExpired(database.db, o.orgId);
      expect((await notices()).filter((n) => n.event_code === "SSO_SECRET_EXPIRED")).toHaveLength(
        2,
      );
      const said = new Map((await notices()).map((n) => [n.event_code, n.message]));
      expect(said.get("SSO_SECRET_EXPIRING")).toBe(
        `It expires on ${soon}. Add a new one under Organisation settings, Security and privacy.`,
      );
      expect(said.get("SSO_SECRET_EXPIRED")).toBe(
        "Add a new one under Organisation settings, Security and privacy so people can log in again.",
      );
    });

    // ---- switching off ----

    test("every owner hears when the requirement or the backup is switched off", async () => {
      const o = await configured("told");
      const dutch = await person("baas@told.example");
      await join(o.orgId, dutch, "owner");
      await database.db
        .update(schema.directus_users)
        .set({ language: "nl-NL" })
        .where(eq(schema.directus_users.id, dutch.id));
      await database.db
        .update(schema.app_user)
        .set({ display_name: "Admin Person" })
        .where(eq(schema.app_user.id, o.manager.appUserId));
      const clear = () =>
        database.db.delete(schema.notification).where(eq(schema.notification.ref_org_id, o.orgId));
      const where = "Organisation settings, Security and privacy";
      const requirement = [
        {
          to: o.owner.appUserId,
          title: "Microsoft sign-in is no longer required",
          message: `Admin Person changed this under ${where}.`,
        },
        {
          to: dutch.appUserId,
          title: "Inloggen met Microsoft is niet meer verplicht",
          message:
            "Admin Person heeft dit gewijzigd bij Organisatie-instellingen, Beveiliging en privacy.",
        },
      ].map((n) => ({ ...n, event: "SSO_REQUIREMENT_OFF" }));
      const backup = [
        { ...requirement[0], title: "The owners' backup for Microsoft sign-in was removed" },
        {
          ...requirement[1],
          title: "Het vangnet voor eigenaren bij inloggen met Microsoft is verwijderd",
        },
      ].map((n) => ({ ...n, event: "SSO_BACKUP_REMOVED" }));
      const sorted = (list: Awaited<ReturnType<typeof switchedOff>>) =>
        [...list].sort((a, b) => `${a.event}${a.to}`.localeCompare(`${b.event}${b.to}`));
      const expectTold = async (...lists: unknown[][]) =>
        expect(await switchedOff(o.orgId)).toEqual(sorted(lists.flat() as never));

      // Switching things on says nothing, and neither does switching off what is off.
      await enforce(o);
      await owners(o, { owners_keep_password: true });
      await expectTold();

      await owners(o, { enforced: false });
      await expectTold(requirement);
      await owners(o, { enforced: false });
      await expectTold(requirement);

      // The backup counts whether or not the requirement is on.
      await clear();
      await owners(o, { owners_keep_password: false });
      await expectTold(backup);

      await clear();
      await owners(o, { owners_keep_password: true });
      await enforce(o);
      await owners(o, { enforced: false, owners_keep_password: false });
      await expectTold(requirement, backup);

      // A new application, a removed last domain and a removed connection end it too, and
      // each says which it was.
      const told = (event: string, en: string, nl: string) => [
        { ...requirement[0], event, title: en },
        { ...requirement[1], event, title: nl },
      ];
      await clear();
      await owners(o, { owners_keep_password: true });
      await enforce(o);
      await call(o.adminBrowser, "PUT", base(o.orgId), {
        tenant_id: TENANT,
        client_id: another(),
        client_secret: SECRET,
        confirm: o.domain,
      });
      await expectTold(
        told(
          "SSO_APP_CHANGED",
          "The Microsoft app details were changed",
          "De Microsoft-app-gegevens zijn gewijzigd",
        ),
      );

      await clear();
      await call(o.adminBrowser, "PUT", base(o.orgId), {
        tenant_id: TENANT,
        client_id: CLIENT,
        client_secret: SECRET,
      });
      await enforce(o);
      await call(o.adminBrowser, "POST", `${base(o.orgId)}/domains/${o.domainId}/remove`, {
        confirm: o.domain,
      });
      await expectTold(
        told(
          "SSO_DOMAIN_REMOVED",
          `${o.domain} was removed from Microsoft sign-in`,
          `${o.domain} is verwijderd uit inloggen met Microsoft`,
        ),
      );

      await clear();
      const added = await call(o.adminBrowser, "POST", `${base(o.orgId)}/domains`, {
        domain: o.domain,
      });
      const d = added.body.domains[0];
      dns.set(d.record_name, [d.record_value]);
      await call(o.adminBrowser, "POST", `${base(o.orgId)}/domains/${d.id}/verify`);
      await enforce(o);
      await call(o.adminBrowser, "POST", `${base(o.orgId)}/remove`, { confirm: o.domain });
      await expectTold(
        told(
          "SSO_CONNECTION_REMOVED",
          "The Microsoft connection was removed",
          "De Microsoft-koppeling is verwijderd",
        ),
      );
    });
  });

  // ---- signing in ----

  describe("signing in", () => {
    let o: Awaited<ReturnType<typeof configured>>;
    beforeAll(async () => {
      o = await configured("signin");
      await testSignIn(o.adminBrowser, o.orgId, o.manager.email);
    });

    test("discover answers about the domain, never the person", async () => {
      const ask = async (email: string) =>
        (await authPost(new Browser(), "/org-sign-in/discover", { email })).body;
      expect(await ask(o.member.email)).toEqual({ required: false, start: true });
      expect(await ask(`nobody@${o.domain.toUpperCase()}`)).toEqual({
        required: false,
        start: true,
      });
      expect(await ask("someone@unknown.example")).toEqual({ required: false, start: false });
      expect(await ask(`someone@sub.${o.domain}`)).toEqual({ required: false, start: false });
    });

    test("start asks Microsoft for the id token only, with state, nonce and PKCE", async () => {
      const url = new URL(await start(new Browser(), { email: o.member.email }));
      expect(url.origin).toBe(entra.url);
      expect(url.pathname).toBe(`/${TENANT}/oauth2/v2.0/authorize`);
      expect(url.searchParams.get("scope")).toBe("openid profile email");
      expect(url.searchParams.get("response_type")).toBe("code");
      expect(url.searchParams.get("redirect_uri")).toBe(CALLBACK);
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      for (const name of ["state", "nonce", "code_challenge"])
        expect(url.searchParams.get(name)).toBeTruthy();
    });

    test("a deployment whose dashboard forwards /api is called back there", async () => {
      const proxied = createAuth({
        db: database.db,
        secret: "x".repeat(48),
        baseURL: API,
        trustedOrigins: [DASHBOARD],
        secureCookies: false,
        defaultDirectusRoleId: null,
        sendCode: async () => {},
        orgSignIn: { authority: entra.url, loginURL: LOGIN, callbackOrigin: `${DASHBOARD}/` },
      });
      const res = await proxied.handler(
        new Request(`${API}/api/auth/org-sign-in/start`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: DASHBOARD },
          body: JSON.stringify({ email: o.member.email, callbackURL: DASHBOARD }),
        }),
      );
      const { url } = (await res.json()) as { url: string };
      const expected = `${DASHBOARD}/api/auth/org-sign-in/callback`;
      expect(new URL(url).searchParams.get("redirect_uri")).toBe(expected);
      const setup = signInSetup(proxied, { callbackOrigin: DASHBOARD });
      expect(await setup.redirectUri()).toBe(expected);
    });

    test("start refuses an unknown address and a return address elsewhere", async () => {
      const unknown = await authPost(new Browser(), "/org-sign-in/start", {
        email: "x@unknown.example",
        callbackURL: DASHBOARD,
      });
      expect(unknown.body.code).toBe("SSO_NOT_AVAILABLE");
      for (const urls of [
        { callbackURL: "https://elsewhere.example/" },
        { callbackURL: DASHBOARD, errorCallbackURL: "https://elsewhere.example/" },
      ]) {
        const res = await authPost(new Browser(), "/org-sign-in/start", {
          email: o.member.email,
          ...urls,
        });
        expect(res.status).toBe(403);
      }
    });

    test("an existing account is linked by tenant and object id, keeping no tokens", async () => {
      const first = await microsoft(o.member.email, { claims: { oid: "OID-Member" } });
      expect(first.error).toBeNull();
      expect(first.to.toString()).toBe(`${DASHBOARD}/home`);
      expect(await signedInAs(first.browser)).toBe(o.member.email);
      const accounts = await accountsOf(o.member.id);
      expect(accounts.map((a) => a.providerId).sort()).toEqual(["credential", "entra"]);
      const linked = accounts.find((a) => a.providerId === "entra");
      expect(linked?.accountId).toBe(`${TENANT}:oid-member`);
      expect([linked?.accessToken, linked?.refreshToken, linked?.idToken]).toEqual([
        null,
        null,
        null,
      ]);
      expect(events).toContainEqual({
        type: "signed_in",
        orgId: o.orgId,
        userId: o.member.id,
        accountCreated: false,
      });
      // The same person under a new address in the directory is still the same account.
      const renamed = await microsoft(o.member.email, {
        claims: { oid: "oid-member", email: `renamed@${o.domain}` },
      });
      expect(await signedInAs(renamed.browser)).toBe(o.member.email);
      expect(await accountsOf(o.member.id)).toHaveLength(2);
      // The password still works while nothing is enforced.
      expect((await passwordSignIn(o.member.email)).status).toBe(200);
    });

    test("an invited address gets an account; anyone else does not", async () => {
      const email = `invited@${o.domain}`;
      const refused = await microsoft(email);
      expect(refused.error).toBe("no_access");
      expect(refused.to.pathname).toBe("/login");
      expect(refused.to.searchParams.get("next")).toBe("/home");
      expect(await userByEmail(email)).toBeUndefined();
      expect(await signedInAs(refused.browser)).toBeNull();

      await invite(o.orgId, email, o.owner);
      const joined = await microsoft(email);
      expect(joined.error).toBeNull();
      const user = await userByEmail(email);
      expect(user).toMatchObject({ emailVerified: true, name: "Ada Lovelace" });
      const [directus] = await database.db
        .select()
        .from(schema.directus_users)
        .where(eq(schema.directus_users.id, user?.id as string));
      expect(directus?.status).toBe("active");
      expect((await accountsOf(user?.id as string)).map((a) => a.providerId)).toEqual(["entra"]);
      expect(await signedInAs(joined.browser)).toBe(email);
      // Invite-only: signing in joins no organisation by itself.
      const memberships = await database.db
        .select()
        .from(schema.app_user)
        .where(eq(schema.app_user.directus_user_id, user?.id as string));
      expect(memberships).toHaveLength(0);
      expect(events.at(-1)).toMatchObject({ type: "signed_in", accountCreated: true });
    });

    test("signing in reaches an account in another organisation and joins none", async () => {
      const elsewhere = await makeOrg("other-home");
      const who = await person(`visiting@${o.domain}`);
      await join(elsewhere, who, "member");
      const memberships = () =>
        database.db
          .select({ org: schema.org_membership.org_id })
          .from(schema.org_membership)
          .where(eq(schema.org_membership.user_id, who.appUserId));
      const res = await microsoft(who.email);
      expect(await signedInAs(res.browser)).toBe(who.email);
      expect(await memberships()).toEqual([{ org: elsewhere }]);
    });

    test("an account whose address was never proven loses the password made for it", async () => {
      const email = `unproven@${o.domain}`;
      const res = await auth.api.signUpEmail({ body: { email, password: PASSWORD, name: "X" } });
      const signed = await microsoft(email);
      expect(signed.error).toBeNull();
      expect((await accountsOf(res.user.id)).map((a) => a.providerId)).toEqual(["entra"]);
      expect((await userByEmail(email))?.emailVerified).toBe(true);
      expect((await passwordSignIn(email)).status).not.toBe(200);
    });

    test("preferred_username stands in only on a verified domain", async () => {
      const email = `upn@${o.domain}`;
      await person(email);
      const ok = await microsoft(email, {
        claims: { email: undefined, preferred_username: email.toUpperCase() },
      });
      expect(ok.error).toBeNull();
      const outside = await microsoft(email, {
        claims: { email: undefined, preferred_username: "upn@elsewhere.example" },
      });
      expect(outside.error).toBe("email_missing");
      const missing = await microsoft(email, { claims: { email: undefined } });
      expect(missing.error).toBe("email_missing");
      for (const claim of ["not-an-address", `a@b@${o.domain}`])
        expect((await microsoft(email, { claims: { email: claim } })).error).toBe("email_missing");
    });

    test.each<[string, Grant, string]>([
      ["another tenant", { claims: { tid: OTHER_TENANT } }, "tenant_mismatch"],
      ["another issuer", { claims: { iss: "https://login.example/x/v2.0" } }, "tenant_mismatch"],
      ["another audience", { claims: { aud: "someone-else" } }, "misconfigured"],
      ["another nonce", { claims: { nonce: "stale" } }, "link_expired"],
      ["an expired token", { expired: true }, "link_expired"],
      ["a signature nobody published", { forged: true }, "misconfigured"],
      ["no object id", { claims: { oid: undefined } }, "misconfigured"],
      [
        "a guest from another domain",
        { claims: { email: "g@guest.example" } },
        "domain_not_verified",
      ],
      ["a token endpoint that is down", { status: 503 }, "idp_unavailable"],
      [
        "a wrong secret",
        { error: { error: "invalid_client", error_description: "AADSTS7000215: x" } },
        "misconfigured",
      ],
      [
        "an unknown application",
        { error: { error: "unauthorized_client", error_description: "AADSTS700016: x" } },
        "misconfigured",
      ],
      [
        "a used code",
        { error: { error: "invalid_grant", error_description: "AADSTS54005: x" } },
        "link_expired",
      ],
    ])("refuses %s", async (_name, grant, error) => {
      const res = await microsoft(o.manager.email, grant);
      expect(res.error).toBe(error);
      expect(await signedInAs(res.browser)).toBeNull();
      expect(events).toContainEqual({
        type: "sign_in_failed",
        orgId: o.orgId,
        error: error as never,
      });
    });

    test.each<[string, string, string]>([
      ["access_denied", "AADSTS50105: The signed in user is not assigned", "not_assigned"],
      ["invalid_client", "AADSTS65001: The user has not consented", "consent_required"],
      ["consent_required", "", "consent_required"],
      ["access_denied", "", "cancelled"],
      ["access_denied", "AADSTS65004: User declined to consent", "cancelled"],
      ["invalid_request", "AADSTS50020: User account does not exist in tenant", "tenant_mismatch"],
      ["invalid_client", "AADSTS700016: Application not found", "misconfigured"],
      ["invalid_client", "AADSTS7000222: The secret keys are expired", "secret_expired"],
      ["temporarily_unavailable", "", "idp_unavailable"],
      ["something_new", "", "misconfigured"],
    ])("says why Microsoft sent back %s %s", async (error, error_description, expected) => {
      const browser = new Browser();
      const url = await start(browser, { email: o.manager.email });
      const state = new URL(url).searchParams.get("state") as string;
      const to = await back(browser, { state, error, error_description });
      expect(to.searchParams.get("sso_error")).toBe(expected);
      // Words in the address bar never mark the secret.
      expect((await connectionRow(o.orgId))?.status).toBe("ok");
    });

    test("a state works once, in its own browser, while it is fresh", async () => {
      const browser = new Browser();
      const url = await start(browser, { email: o.manager.email });
      const grant = { claims: { oid: "oid-admin", email: o.manager.email } };
      const at = entra.authorize(url, grant);
      expect((await back(new Browser(), at)).searchParams.get("sso_error")).toBe("link_expired");
      expect((await back(browser, at)).searchParams.get("sso_error")).toBeNull();
      const replay = await back(browser, entra.authorize(url, grant));
      expect(replay.toString()).toBe(`${LOGIN}?sso_error=link_expired`);

      const stale = new Browser();
      const staleUrl = await start(stale, { email: o.manager.email });
      const state = new URL(staleUrl).searchParams.get("state") as string;
      const [row] = await database.db
        .select()
        .from(schema.auth_verification)
        .where(eq(schema.auth_verification.identifier, state));
      await database.db
        .update(schema.auth_verification)
        .set({
          value: JSON.stringify({ ...JSON.parse(row?.value as string), expiresAt: Date.now() - 1 }),
        })
        .where(eq(schema.auth_verification.identifier, state));
      const late = await back(stale, entra.authorize(staleUrl, grant));
      expect(late.searchParams.get("sso_error")).toBe("link_expired");

      for (const query of [{ state: "made-up", code: "x" }, { code: "x" }] as Record<
        string,
        string
      >[])
        expect((await back(new Browser(), query)).searchParams.get("sso_error")).toBe(
          "link_expired",
        );
    });

    test("another provider's state cannot pose as this one's", async () => {
      const browser = new Browser();
      const res = await authPost(browser, "/sign-in/social", {
        provider: "google",
        callbackURL: DASHBOARD,
        additionalData: {
          serverContext: {
            orgSignIn: {
              orgId: o.orgId,
              tenantId: TENANT,
              clientId: CLIENT,
              errorURL: LOGIN,
              deviceId: null,
              testUserId: null,
            },
          },
        },
      });
      const state = new URL(res.body.url).searchParams.get("state") as string;
      const to = await back(browser, { state, code: "x" });
      expect(to.searchParams.get("sso_error")).toBe("link_expired");
    });

    test("Microsoft's token endpoint saying the secret expired marks it and tells admins once", async () => {
      const x = await configured("expired-secret");
      const grant = {
        error: { error: "invalid_client", error_description: "AADSTS7000222: expired" },
      };
      expect((await microsoft(x.member.email, grant)).error).toBe("secret_expired");
      expect((await microsoft(x.member.email, grant)).error).toBe("secret_expired");
      expect(events.filter((e) => e.type === "secret_expired")).toHaveLength(1);
      const state = await call(x.adminBrowser, "GET", base(x.orgId));
      expect(state.body.connection).toMatchObject({
        status: "secret_expired",
        secret_state: "expired",
      });
      const notices = await database.db
        .select()
        .from(schema.notification)
        .where(eq(schema.notification.ref_org_id, x.orgId));
      expect(notices.map((n) => n.event_code)).toEqual([
        "SSO_SECRET_EXPIRED",
        "SSO_SECRET_EXPIRED",
      ]);
    });

    test("signing keys that cannot be fetched count as Microsoft being unavailable", async () => {
      // A tenant whose keys no sign-in has fetched yet.
      const x = await configured("keys-down");
      await call(x.adminBrowser, "PUT", base(x.orgId), {
        tenant_id: OTHER_TENANT,
        client_id: CLIENT,
        client_secret: SECRET,
      });
      const browser = new Browser();
      const at = entra.authorize(await start(browser, { orgId: x.orgId }), {
        claims: { oid: "k", email: x.member.email },
      });
      entra.down.add("keys");
      const to = await back(browser, at);
      entra.down.clear();
      expect(to.searchParams.get("sso_error")).toBe("idp_unavailable");
    });

    test("an account that is not active is refused", async () => {
      for (const status of ["suspended", "archived", "draft"]) {
        const who = await person(`${status}@${o.domain}`);
        await database.db
          .update(schema.directus_users)
          .set({ status })
          .where(eq(schema.directus_users.id, who.id));
        const res = await microsoft(who.email);
        expect(res.error).toBe("account_inactive");
        expect((await accountsOf(who.id)).map((a) => a.providerId)).toEqual(["credential"]);
      }
    });

    test("a linked account whose own address left the domain is refused", async () => {
      const who = await person(`leaver@${o.domain}`);
      expect((await microsoft(who.email)).error).toBeNull();
      await database.db
        .update(schema.auth_user)
        .set({ email: "leaver@elsewhere.example" })
        .where(eq(schema.auth_user.id, who.id));
      const res = await microsoft(who.email);
      expect(res.error).toBe("domain_not_verified");
    });

    test("an unverified domain signs nobody in", async () => {
      const orgId = await makeOrg("unverified");
      const owner = await person("owner@unverified.example");
      await join(orgId, owner, "owner");
      const browser = (await passwordSignIn(owner.email)).browser;
      await call(browser, "PUT", base(orgId), {
        tenant_id: TENANT,
        client_id: CLIENT,
        client_secret: SECRET,
      });
      await call(browser, "POST", `${base(orgId)}/domains`, { domain: "unverified.example" });
      const none = await authPost(new Browser(), "/org-sign-in/start", {
        email: owner.email,
        callbackURL: DASHBOARD,
      });
      expect(none.body.code).toBe("SSO_NOT_AVAILABLE");
      // By organisation id the way to Microsoft opens, and the callback refuses the domain.
      const other = new Browser();
      const url = await start(other, { orgId });
      const to = await back(
        other,
        entra.authorize(url, { claims: { oid: "u", email: owner.email } }),
      );
      expect(to.searchParams.get("sso_error")).toBe("domain_not_verified");
      const failedTest = await testSignIn(browser, orgId, owner.email);
      expect(failedTest.searchParams.get("sso_error")).toBe("domain_not_verified");
    });

    test("the browser limit counts a Microsoft sign-in", async () => {
      const who = await person(`browsers@${o.domain}`);
      await passwordSignIn(who.email, { [DEVICE_ID_HEADER]: "browser-laptop-0001" });
      await passwordSignIn(who.email, { [DEVICE_ID_HEADER]: "browser-phone-0002" });
      const third = new Browser({ [DEVICE_ID_HEADER]: "browser-tablet-0003" });
      const url = await start(third, { email: who.email });
      const at = entra.authorize(url, { claims: { oid: "browsers", email: who.email } });
      // Coming back from Microsoft is a plain navigation: no header of the dashboard's.
      delete third.headers[DEVICE_ID_HEADER];
      expect((await back(third, at)).searchParams.get("sso_error")).toBeNull();
      const [held] = await database.db
        .select()
        .from(schema.auth_session)
        .where(and(eq(schema.auth_session.userId, who.id), eq(schema.auth_session.held, true)));
      expect(held?.deviceId).toBe("browser-tablet-0003");
    });
  });

  // ---- requiring it ----

  describe("when Microsoft sign-in is required", () => {
    let o: Awaited<ReturnType<typeof configured>>;
    beforeAll(async () => {
      o = await configured("required");
      await enforce(o);
    });

    const refused = (res: { status: number; body: Json }) => {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("SSO_REQUIRED");
    };

    test("discover says so", async () => {
      const res = await authPost(new Browser(), "/org-sign-in/discover", {
        email: o.member.email,
      });
      expect(res.body).toEqual({ required: true, start: true });
    });

    test("password, emailed code, sign-up and reset are refused for the domain", async () => {
      for (const email of [
        o.member.email,
        o.member.email.toUpperCase(),
        o.manager.email,
        `nobody@${o.domain}`,
      ]) {
        const b = new Browser();
        refused(await authPost(b, "/sign-in/email", { email, password: PASSWORD }));
        refused(await authPost(b, "/sign-up/email", { email, password: PASSWORD, name: "N" }));
        refused(await authPost(b, "/email-otp/send-verification-otp", { email, type: "sign-in" }));
        refused(
          await authPost(b, "/email-otp/send-verification-otp", {
            email,
            type: "forget-password",
          }),
        );
        refused(await authPost(b, "/sign-in/email-otp", { email, otp: "123456" }));
        refused(await authPost(b, "/email-otp/request-password-reset", { email }));
        refused(await authPost(b, "/forget-password/email-otp", { email }));
        refused(
          await authPost(b, "/email-otp/reset-password", {
            email,
            otp: "123456",
            password: PASSWORD,
          }),
        );
      }
      expect([...codes.keys()].filter((e) => e.endsWith(o.domain))).toEqual([]);
      expect(resets.filter((e) => e.endsWith(o.domain))).toEqual([]);
      expect(await userByEmail(`nobody@${o.domain}`)).toBeUndefined();
      await expect(
        auth.api.signInEmail({ body: { email: o.member.email, password: PASSWORD } }),
      ).rejects.toThrow("Your organisation signs in with Microsoft");
    });

    test("no sign-in code is sent by any other path either", async () => {
      const gate = codeSignInGate({ db: database.db, now: () => new Date() });
      expect(await gate(o.member.email)).toBe(false);
      expect(await gate("member@signin.example")).toBe(true);
    });

    test("registration says to use Microsoft", async () => {
      const ctx = {
        deps: { db: database.db, limiter: { check: async () => {} } },
      } as never;
      await expect(
        register(ctx, "127.0.0.1", {
          email: `someone@${o.domain}`,
          password: PASSWORD,
          first_name: "S",
          last_name: null,
          verification_url: `${DASHBOARD}/verify-email`,
        }),
      ).rejects.toMatchObject({ code: "sso.required", status: 403 });
    });

    test("other domains are untouched, and Microsoft sign-in works", async () => {
      const other = await person("free@untouched.example");
      expect((await passwordSignIn(other.email)).status).toBe(200);
      const res = await microsoft(o.member.email);
      expect(res.error).toBeNull();
      expect(await signedInAs(res.browser)).toBe(o.member.email);
    });

    test("an owner keeps password and two-step as the way back in", async () => {
      // Without two-step there is no break-glass.
      refused(await passwordSignIn(o.owner.email));
      await twoStep(o.owner);
      const res = await passwordSignIn(o.owner.email);
      expect(res.status).toBe(200);
      expect(res.body.twoFactorRedirect).toBe(true);
      // The password alone signs nobody in.
      expect(await signedInAs(res.browser)).toBeNull();
      expect(
        (await authPost(new Browser(), "/request-password-reset", { email: o.owner.email })).status,
      ).toBe(200);
      // Emailed codes skip two-step, so they are never part of it.
      refused(
        await authPost(new Browser(), "/email-otp/send-verification-otp", {
          email: o.owner.email,
          type: "sign-in",
        }),
      );
      refused(
        await authPost(new Browser(), "/sign-in/email-otp", {
          email: o.owner.email,
          otp: "123456",
        }),
      );
      // An admin with two-step is not an owner.
      await twoStep(o.manager);
      refused(await passwordSignIn(o.manager.email));
      // The organisation can switch the exception off.
      await owners(o, { owners_keep_password: false });
      refused(await passwordSignIn(o.owner.email));
      await call(o.adminBrowser, "PUT", `${base(o.orgId)}/enforce`, {
        owners_keep_password: true,
      });
      expect((await passwordSignIn(o.owner.email)).status).toBe(200);
    });

    test("an owner of another organisation gets no exception", async () => {
      const elsewhere = await makeOrg("elsewhere");
      // Made before the domain was theirs to require: sign-up is closed to it now.
      const who = await person("boss@later.example");
      who.email = `boss@${o.domain}`;
      await database.db
        .update(schema.auth_user)
        .set({ email: who.email })
        .where(eq(schema.auth_user.id, who.id));
      await join(elsewhere, who, "owner");
      await twoStep(who);
      refused(await passwordSignIn(who.email));
    });

    /** Google's answer to the code, in place of the network. */
    const google = async (email: string) => {
      const browser = new Browser();
      const res = await authPost(browser, "/sign-in/social", {
        provider: "google",
        callbackURL: `${DASHBOARD}/home`,
        errorCallbackURL: LOGIN,
      });
      const state = new URL(res.body.url).searchParams.get("state") as string;
      const real = globalThis.fetch;
      const part = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
      const idToken = `${part({ alg: "none" })}.${part({ sub: `g-${email}`, email, email_verified: true, name: "G" })}.x`;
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

    test("Google sign-in is refused for the domain, and makes no account", async () => {
      // The stand-in works for any other domain.
      const free = await google("someone@google-ok.example");
      expect(await signedInAs(free.browser)).toBe("someone@google-ok.example");

      const known = await google(o.member.email);
      expect(known.to.searchParams.get("error")).toBe("SSO_REQUIRED");
      expect(await signedInAs(known.browser)).toBeNull();
      const stranger = await google(`google-new@${o.domain}`);
      expect(stranger.to.searchParams.get("error")).toBe("SSO_REQUIRED");
      expect(await userByEmail(`google-new@${o.domain}`)).toBeUndefined();
    });

    test("a wrong password reads the same for everyone, owners with two-step included", async () => {
      // An owner without two-step. Made elsewhere first: sign-up is closed to the domain.
      const second = await person("owner-without@later-owner.example");
      await database.db
        .update(schema.auth_user)
        .set({ email: `owner-without@${o.domain}` })
        .where(eq(schema.auth_user.id, second.id));
      await join(o.orgId, second, "owner");
      const verify = spyOn(Bun.password, "verify");
      const answers: unknown[] = [];
      try {
        for (const email of [
          o.owner.email,
          o.owner.email.toUpperCase(),
          `owner-without@${o.domain}`,
          o.manager.email,
          o.member.email,
          `nobody-at-all@${o.domain}`,
        ]) {
          verify.mockClear();
          const res = await app.request(`${API}/api/auth/sign-in/email`, {
            method: "POST",
            headers: { "content-type": "application/json", origin: DASHBOARD },
            body: JSON.stringify({ email, password: "not-the-password" }),
          });
          // One password is checked whoever asks, so no answer comes back sooner.
          expect(verify).toHaveBeenCalledTimes(1);
          answers.push({
            status: res.status,
            headers: [...res.headers].filter(([name]) => name !== "date"),
            body: await res.text(),
          });
        }
      } finally {
        verify.mockRestore();
      }
      expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
      expect(answers[0]).toMatchObject({ status: 403 });
      // The right password is the only thing that tells an owner's backup apart.
      refused(await passwordSignIn(o.manager.email));
      expect((await passwordSignIn(o.owner.email)).body.twoFactorRedirect).toBe(true);
    });

    test("a reset link request answers every address alike and mails only the backup", async () => {
      const addresses = [
        o.owner.email,
        o.manager.email,
        o.member.email,
        `nobody-at-all@${o.domain}`,
      ];
      const ask = async (path: string) => {
        const answers = [];
        for (const email of addresses) {
          const res = await authPost(new Browser(), path, { email, redirectTo: DASHBOARD });
          answers.push(JSON.stringify([res.status, res.body]));
        }
        expect(new Set(answers).size).toBe(1);
        return JSON.parse(answers[0] as string) as [number, Json];
      };
      resets.length = 0;
      const [status, body] = await ask("/request-password-reset");
      expect(status).toBe(200);
      expect(body.status).toBe(true);
      expect(resets).toEqual([o.owner.email]);
      // The older name answers every address alike too, and sends nothing.
      await ask("/forget-password");
      expect(resets).toEqual([o.owner.email]);
    });

    test("an invitation is enough to come in through Microsoft", async () => {
      const email = `newcomer@${o.domain}`;
      await invite(o.orgId, email, o.owner);
      const res = await microsoft(email);
      expect(res.error).toBeNull();
      expect(await signedInAs(res.browser)).toBe(email);
    });
  });

  // ---- what switching it on ends ----

  describe("switching the requirement on", () => {
    const sessionsOf = (who: Person) =>
      database.db.select().from(schema.auth_session).where(eq(schema.auth_session.userId, who.id));

    test("ends other sessions and agent access of the accounts it holds", async () => {
      const o = await configured("ending");
      const visitor = await person(`visitor@${o.domain}`);
      const unrelated = await person("unrelated@ending-elsewhere.example");
      const secondOwner = await person(`second-owner@${o.domain}`);
      await join(o.orgId, secondOwner, "owner");
      const browsers = {
        member: (await passwordSignIn(o.member.email)).browser,
        visitor: (await passwordSignIn(visitor.email)).browser,
        unrelated: (await passwordSignIn(unrelated.email)).browser,
        // Signed in before two-step was switched on, as the backup keeps them.
        owner: (await passwordSignIn(o.owner.email)).browser,
        secondOwner: (await passwordSignIn(secondOwner.email)).browser,
        microsoft: (await microsoft(o.member.email)).browser,
      };
      await twoStep(o.owner);
      const grants = {
        member: await grantAgent(o.member),
        visitor: await grantAgent(visitor),
        unrelated: await grantAgent(unrelated),
        owner: await grantAgent(o.owner),
        secondOwner: await grantAgent(secondOwner),
      };
      const who = async () =>
        Object.fromEntries(
          await Promise.all(
            Object.entries({ ...browsers, admin: o.adminBrowser }).map(async ([name, b]) => [
              name,
              Boolean(await signedInAs(b)),
            ]),
          ),
        );
      const live = async () =>
        Object.fromEntries(
          await Promise.all(
            Object.entries(grants).map(async ([name, id]) => [name, await agentLive(id)]),
          ),
        );

      await requireMicrosoft(o);
      expect(await who()).toEqual({
        member: false,
        visitor: false,
        unrelated: true,
        owner: true,
        // An owner without two-step has no backup.
        secondOwner: false,
        microsoft: true,
        // The admin who switched it on signed in with a password too.
        admin: false,
      });
      expect(await live()).toEqual({
        member: false,
        visitor: false,
        unrelated: true,
        owner: true,
        secondOwner: false,
      });
      expect((await sessionsOf(o.member)).map((s) => s.ssoTenantId)).toEqual([TENANT]);

      // A session that replaces a Microsoft one still counts as one.
      await database.db
        .update(schema.auth_user)
        .set({ twoFactorEnabled: true })
        .where(eq(schema.auth_user.id, o.member.id));
      await gaveCode(o.member.id);
      const [before] = await sessionsOf(o.member);
      const changed = await authPost(browsers.microsoft, "/two-factor/disable", {
        password: PASSWORD,
      });
      expect(changed.status).toBe(200);
      expect((await sessionsOf(o.member)).map((s) => s.id)).not.toContain(before?.id);
      expect((await sessionsOf(o.member)).map((s) => s.ssoTenantId)).toEqual([TENANT]);
      o.adminBrowser = await freshMicrosoft(o.manager.email);

      // Taking the owners' backup away holds them to it too.
      await owners(o, { owners_keep_password: false });
      expect(await signedInAs(browsers.owner)).toBeNull();
      expect(await agentLive(grants.owner)).toBe(false);
      expect(await signedInAs(browsers.microsoft)).toBe(o.member.email);
      expect(await signedInAs(browsers.unrelated)).toBe(unrelated.email);
      expect(await agentLive(grants.unrelated)).toBe(true);
    });

    test("a domain verified while it is on brings its accounts under it", async () => {
      const o = await configured("growing");
      await enforce(o);
      const late = await person("someone@growing-more.example");
      const browser = (await passwordSignIn(late.email)).browser;
      const grant = await grantAgent(late);
      const added = await call(o.adminBrowser, "POST", `${base(o.orgId)}/domains`, {
        domain: "growing-more.example",
      });
      const d = added.body.domains[1];
      expect(await signedInAs(browser)).toBe(late.email);
      dns.set(d.record_name, [d.record_value]);
      await call(o.adminBrowser, "POST", `${base(o.orgId)}/domains/${d.id}/verify`);
      expect(await signedInAs(browser)).toBeNull();
      expect(await agentLive(grant)).toBe(false);
      expect(await signedInAs(o.adminBrowser)).toBe(o.manager.email);
    });

    test("a two-step sign-in begun before it cannot be finished after, except as backup", async () => {
      const o = await configured("midway");
      const codesOf = {
        member: await twoStepWithCodes(o.member),
        owner: await twoStepWithCodes(o.owner),
      };
      const member = await passwordSignIn(o.member.email);
      expect(member.body.twoFactorRedirect).toBe(true);
      await enforce(o);
      const late = await authPost(member.browser, "/two-factor/verify-backup-code", {
        code: codesOf.member[0],
      });
      expect(late.status).toBe(403);
      expect(await signedInAs(member.browser)).toBeNull();

      const owner = await passwordSignIn(o.owner.email);
      const done = await authPost(owner.browser, "/two-factor/verify-backup-code", {
        code: codesOf.owner[0],
      });
      expect(done.status).toBe(200);
      expect(await signedInAs(owner.browser)).toBe(o.owner.email);
    });

    test("a reset link made before it gives no password, except to the backup", async () => {
      const o = await configured("tokens");
      await twoStep(o.owner);
      const linkFor = async (who: Person) => {
        await authPost(new Browser(), "/request-password-reset", {
          email: who.email,
          redirectTo: DASHBOARD,
        });
        return resetTokens.get(who.email) as string;
      };
      const member = await linkFor(o.member);
      const owner = await linkFor(o.owner);
      await enforce(o);
      const hashOf = async (who: Person) =>
        (await accountsOf(who.id)).find((a) => a.providerId === "credential")?.password;
      const before = await hashOf(o.member);
      const newPassword = "another-long-password";
      for (const res of [
        await authPost(new Browser(), "/reset-password", { token: member, newPassword }),
        await authPost(new Browser(), `/reset-password?token=${member}`, { newPassword }),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("SSO_REQUIRED");
      }
      expect(await hashOf(o.member)).toBe(before as string);
      const unknown = await authPost(new Browser(), "/reset-password", {
        token: "no-such-token",
        newPassword,
      });
      expect(unknown.body.code).toBe("INVALID_TOKEN");
      const ownerBefore = await hashOf(o.owner);
      expect(
        (await authPost(new Browser(), "/reset-password", { token: owner, newPassword })).status,
      ).toBe(200);
      expect(await hashOf(o.owner)).not.toBe(ownerBefore as string);

      // Without the backup the owner's link is no use either.
      const again = await linkFor(o.owner);
      await owners(o, { owners_keep_password: false });
      const res = await authPost(new Browser(), "/reset-password", { token: again, newPassword });
      expect(res.body.code).toBe("SSO_REQUIRED");
    });
  });

  describe("an owner who loses the backup", () => {
    /** Another owner on the domain, made while sign-up is still open to it. */
    const anotherOwner = async (o: Configured, name: string) => {
      const who = await person(`${name}@${o.domain}`);
      await join(o.orgId, who, "owner");
      return { who, codes: await twoStepWithCodes(who) };
    };

    /** Signs in with password and a two-step backup code. */
    const withPassword = async (who: Person, codes: string[]) => {
      const { browser } = await passwordSignIn(who.email);
      const done = await authPost(browser, "/two-factor/verify-backup-code", { code: codes[0] });
      expect(done.status).toBe(200);
      expect(await signedInAs(browser)).toBe(who.email);
      return browser;
    };

    const member = (o: Configured, who: Person) =>
      `/api/v2/orgs/${o.orgId}/members/${who.appUserId}`;

    test("by turning two-step off loses password sessions and agent access", async () => {
      const o = await configured("unstepped");
      const codesOf = await twoStepWithCodes(o.owner);
      const second = await anotherOwner(o, "second-owner");
      await enforce(o);
      const password = await withPassword(o.owner, codesOf);
      const elsewhere = (await microsoft(o.owner.email)).browser;
      const other = await withPassword(second.who, second.codes);
      const grant = await grantAgent(o.owner);
      const others = await grantAgent(second.who);

      const wrong = await authPost(password, "/two-factor/disable", { password: "not-it" });
      expect(wrong.status).toBe(400);
      expect(await signedInAs(password)).toBe(o.owner.email);
      expect(await agentLive(grant)).toBe(true);

      const off = await authPost(password, "/two-factor/disable", { password: PASSWORD });
      expect(off.status).toBe(200);
      expect(await signedInAs(password)).toBeNull();
      expect(await signedInAs(elsewhere)).toBe(o.owner.email);
      expect(await signedInAs(other)).toBe(second.who.email);
      expect(await signedInAs(o.adminBrowser)).toBe(o.manager.email);
      expect(await agentLive(grant)).toBe(false);
      expect(await agentLive(others)).toBe(true);
    });

    test("through the dashboard's two-step setting too", async () => {
      const o = await configured("settings");
      const identity = identityAccount(auth, database.db);
      const set = await identity.generateTotp(o.owner.id, PASSWORD, "dembrane");
      const { secret } = set as { secret: string };
      expect(await identity.enableTotp(o.owner.id, totp(secret))).toBe("ok");
      await enforce(o);
      const password = (await passwordSignIn(o.owner.email)).browser;
      await authPost(password, "/two-factor/verify-totp", { code: totp(secret) });
      expect(await signedInAs(password)).toBe(o.owner.email);
      const elsewhere = (await microsoft(o.owner.email)).browser;
      const grant = await grantAgent(o.owner);

      expect(await identity.disableTotp(o.owner.id, totp(secret))).toBe("ok");
      expect(await signedInAs(password)).toBeNull();
      expect(await signedInAs(elsewhere)).toBe(o.owner.email);
      expect(await agentLive(grant)).toBe(false);
    });

    test("by no longer being an owner loses password sessions and agent access", async () => {
      const o = await configured("demoted");
      const codesOf = await twoStepWithCodes(o.owner);
      const second = await anotherOwner(o, "second-owner");
      await enforce(o);
      const password = await withPassword(o.owner, codesOf);
      const elsewhere = (await microsoft(o.owner.email)).browser;
      const other = await withPassword(second.who, second.codes);
      const grant = await grantAgent(o.owner);
      const others = await grantAgent(second.who);

      const changed = await call(other, "PATCH", member(o, o.owner), { role: "admin" });
      expect(changed.status).toBe(200);
      expect(await signedInAs(password)).toBeNull();
      expect(await signedInAs(elsewhere)).toBe(o.owner.email);
      expect(await signedInAs(other)).toBe(second.who.email);
      expect(await agentLive(grant)).toBe(false);
      expect(await agentLive(others)).toBe(true);
    });

    test("by being removed, or by leaving, loses password sessions and agent access", async () => {
      const o = await configured("departing");
      const codesOf = await twoStepWithCodes(o.owner);
      const second = await anotherOwner(o, "second-owner");
      const third = await anotherOwner(o, "third-owner");
      await enforce(o);
      const password = await withPassword(o.owner, codesOf);
      const secondBrowser = await withPassword(second.who, second.codes);
      const thirdBrowser = await withPassword(third.who, third.codes);
      const grants = {
        removed: await grantAgent(o.owner),
        left: await grantAgent(second.who),
        staying: await grantAgent(third.who),
      };

      const removed = await call(secondBrowser, "DELETE", member(o, o.owner));
      expect(removed.status).toBe(200);
      expect(await signedInAs(password)).toBeNull();
      expect(await signedInAs(secondBrowser)).toBe(second.who.email);
      expect(await agentLive(grants.removed)).toBe(false);
      expect(await agentLive(grants.left)).toBe(true);

      const left = await call(secondBrowser, "DELETE", member(o, second.who));
      expect(left.status).toBe(200);
      expect(await signedInAs(secondBrowser)).toBeNull();
      expect(await signedInAs(thirdBrowser)).toBe(third.who.email);
      expect(await agentLive(grants.left)).toBe(false);
      expect(await agentLive(grants.staying)).toBe(true);
    });

    test("without having been an owner there keeps agent access", async () => {
      const o = await configured("never-owner");
      await twoStepWithCodes(o.member);
      const elsewhere = await configured("never-owner-other");
      await join(elsewhere.orgId, o.member, "owner");
      await enforce(o);
      const browser = (await microsoft(o.member.email)).browser;
      const grant = await grantAgent(o.member);

      // The owner role of an organisation that does not hold the account.
      const other = (await passwordSignIn(elsewhere.owner.email)).browser;
      const demoted = await call(other, "PATCH", member(elsewhere, o.member), { role: "member" });
      expect(demoted.status).toBe(200);
      expect(await agentLive(grant)).toBe(true);
      await gaveCode(o.member.id);
      const off = await authPost(browser, "/two-factor/disable", { password: PASSWORD });
      expect(off.status).toBe(200);
      expect(await agentLive(grant)).toBe(true);
    });

    test("not on a required domain stays signed in", async () => {
      const o = await configured("unheld");
      const codesOf = await twoStepWithCodes(o.owner);
      const outside = await person("owner@unheld-elsewhere.example");
      await join(o.orgId, outside, "owner");
      await twoStepWithCodes(outside);
      await enforce(o);
      const owner = await withPassword(o.owner, codesOf);
      const grant = await grantAgent(outside);
      // Marked off for a moment, so that the password alone signs in.
      const mark = (twoFactorEnabled: boolean) =>
        database.db
          .update(schema.auth_user)
          .set({ twoFactorEnabled })
          .where(eq(schema.auth_user.id, outside.id));
      await mark(false);
      const { browser } = await passwordSignIn(outside.email);
      await mark(true);
      await gaveCode(outside.id);

      const off = await authPost(browser, "/two-factor/disable", { password: PASSWORD });
      expect(off.status).toBe(200);
      expect(await signedInAs(browser)).toBe(outside.email);
      const changed = await call(owner, "PATCH", member(o, outside), { role: "member" });
      expect(changed.status).toBe(200);
      expect(await signedInAs(browser)).toBe(outside.email);
      expect(await agentLive(grant)).toBe(true);
    });
  });
});
