import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { createHash } from "node:crypto";
import { DrizzleAccessStore } from "@dembrane/access";
import { auditTrail } from "@dembrane/audit";
import { createAuth, signInSetup } from "@dembrane/auth";
import { newId } from "@dembrane/core";
import { createDb, migrate, schema } from "@dembrane/db";
import { createLogger } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import {
  checkPendingDomains,
  MemoryJobSink,
  PER_PASS,
  tenancyRoutes,
  tenancyWorker,
} from "@dembrane/tenancy";
import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import postgres from "postgres";
import type { Deps, Env } from "../src/deps";
import { auditMiddleware } from "../src/middleware/audit";
import { clientAddress } from "../src/middleware/client-ip";
import { onError } from "../src/middleware/errors";
import { session } from "../src/middleware/session";
import { principalLookup } from "../src/principals";
import { fakeEntra } from "./support/fake-entra";

// Setting up Microsoft sign-in: the tenant looked up from a domain, the automatic DNS checks,
// the setup link, and the credentials checked at Save. Against a scratch database:
// TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `sign_in_setup_${process.pid}`;

type Json = ReturnType<typeof JSON.parse>;

const DASHBOARD = "http://localhost:5173";
const API = "http://localhost:8080";
const PASSWORD = "a-long-enough-password";
const DAY = 86_400_000;

const TENANT = "11111111-1111-4111-8111-111111111111";
const OTHER_TENANT = "22222222-2222-4222-8222-222222222222";
const MICROSOFT_RUN = "9cd80435-793b-4f48-844b-6b3f37d1c1f3";
const PERSONAL = "9188040d-6c67-4c5b-b112-36a304b66dad";
const CLIENT = "33333333-3333-4333-8333-333333333333";
/** Registered in the other tenant only. */
const ELSEWHERE = "44444444-4444-4444-8444-444444444444";
const SECRET = "fake-secret-value-for-tests-0001";
const SECRET_ID = "55555555-5555-4555-8555-555555555555";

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

run("setting up Microsoft sign-in", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let auth: ReturnType<typeof createAuth>;
  let app: Hono<Env>;
  let entra: Awaited<ReturnType<typeof fakeEntra>>;
  const dns = new Map<string, string[]>();
  const looked: string[] = [];
  let dnsDown = false;
  /** How far the platform's clock runs ahead of the real one. */
  let ahead = 0;
  const now = () => new Date(Date.now() + ahead);
  let visitors = 0;
  const logger = createLogger({ level: "silent", service: "test", release: "test", env: "test" });
  /** What happens elsewhere while Microsoft is being asked about a tenant. */
  let duringTenantCheck: (() => Promise<void>) | undefined;

  const txtRecords = async (name: string) => {
    looked.push(name);
    if (dnsDown) throw new Error("dns timeout");
    return dns.get(name) ?? [];
  };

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
    entra.register(ELSEWHERE, SECRET, [OTHER_TENANT]);
    auth = createAuth({
      db: database.db,
      secret: "x".repeat(48),
      baseURL: API,
      trustedOrigins: [DASHBOARD],
      secureCookies: false,
      defaultDirectusRoleId: null,
      sendCode: async () => {},
      sendResetPassword: async () => {},
    });
    const limiter = new RateLimiter(new MemoryRateCounter());
    const deps = {
      auth,
      db: database.db,
      logger,
      principalFor: principalLookup(database.db),
      audit: auditTrail(database.db, logger),
      limiter,
      config: { http: { publicUrl: API }, auth: {} },
    } as unknown as Deps;
    app = new Hono<Env>();
    app.onError(onError);
    app.use("*", (c, next) => {
      c.set("clientIp", c.req.header("x-test-ip") ?? "10.0.0.1");
      return next();
    });
    app.use("/api/*", auditMiddleware(deps));
    app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
    app.use("/api/*", session(deps));
    app.route(
      "/",
      tenancyRoutes({
        db: database.db,
        accessStore: new DrizzleAccessStore(database.db),
        jobs: new MemoryJobSink(),
        dashboardUrl: DASHBOARD,
        inviteSecret: "invite-secret-for-tests",
        signIn: (() => {
          const real = signInSetup(auth, { authority: entra.url, txtRecords });
          return {
            ...real,
            tenant: async (id: string) => {
              await duringTenantCheck?.();
              return real.tenant(id);
            },
          };
        })(),
        limiter,
        now,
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
    dnsDown = false;
    ahead = 0;
    looked.length = 0;
    entra.down.clear();
    duringTenantCheck = undefined;
  });

  // ---- people, organisations and calls ----

  const person = async (email: string, name: string, language = "en-US") => {
    const res = await auth.api.signUpEmail({ body: { email, password: PASSWORD, name } });
    await database.db
      .update(schema.auth_user)
      .set({ emailVerified: true })
      .where(eq(schema.auth_user.id, res.user.id));
    await database.db
      .update(schema.directus_users)
      .set({ status: "active", language })
      .where(eq(schema.directus_users.id, res.user.id));
    const appUserId = newId();
    await database.db
      .insert(schema.app_user)
      .values({ id: appUserId, directus_user_id: res.user.id, email, display_name: name });
    return { id: res.user.id, appUserId, email };
  };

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

  const base = (orgId: string) => `/api/v2/orgs/${orgId}/sign-in`;

  /** An organisation with an owner who is signed in, an admin and a member. */
  const organisation = async (slug: string, language = "en-US") => {
    const orgId = newId();
    await database.db.insert(schema.org).values({ id: orgId, name: `Org ${slug}` });
    const domain = `${slug}.example`;
    const owner = await person(`owner@${domain}`, "Sanne de Wit", language);
    const colleague = await person(`admin@${domain}`, "Jan Bakker");
    const member = await person(`member@${domain}`, "Mo Member");
    for (const [who, role] of [
      [owner, "owner"],
      [colleague, "admin"],
      [member, "member"],
    ] as const)
      await database.db
        .insert(schema.org_membership)
        .values({ id: newId(), org_id: orgId, user_id: who.appUserId, role });
    const browserOf = async (email: string) => {
      const browser = new Browser();
      await call(browser, "POST", "/api/auth/sign-in/email", { email, password: PASSWORD });
      return browser;
    };
    return {
      orgId,
      domain,
      owner,
      colleague,
      member,
      browser: await browserOf(owner.email),
      browserOf,
    };
  };
  type Org = Awaited<ReturnType<typeof organisation>>;

  /** Step 1: the domain and its tenant. */
  const begin = async (o: Org, domain = o.domain, tenant = TENANT) => {
    const res = await call(o.browser, "PUT", `${base(o.orgId)}/setup`, {
      domain,
      tenant_id: tenant,
    });
    expect(res.status).toBe(200);
    return res.body;
  };

  const state = async (o: Org) => (await call(o.browser, "GET", base(o.orgId))).body;

  const makeLink = async (o: Org) => {
    const res = await call(o.browser, "POST", `${base(o.orgId)}/setup/link`);
    expect(res.status).toBe(200);
    return {
      body: res.body,
      token: new URL(res.body.link_url).hash.slice(1),
    };
  };

  /** A visitor with a link and no account, each from their own address. */
  const visitor = () => new Browser({ "x-test-ip": `198.51.100.${++visitors}` });
  const open = (token: string, who = visitor()) =>
    call(who, "POST", "/api/v2/sign-in-setup/open", { token });
  const send = (token: string, over: Record<string, unknown> = {}, who = visitor()) =>
    call(who, "POST", "/api/v2/sign-in-setup/save", {
      token,
      client_id: CLIENT,
      client_secret: SECRET,
      secret_expires_on: "2031-01-01",
      ...over,
    });

  const save = (o: Org, over: Record<string, unknown> = {}) =>
    call(o.browser, "PUT", base(o.orgId), {
      tenant_id: TENANT,
      client_id: CLIENT,
      client_secret: SECRET,
      secret_expires_on: "2031-01-01",
      ...over,
    });

  const verifyByDns = async (o: Org) => {
    const d = (await state(o)).domains[0];
    dns.set(d.record_name, [d.record_value]);
  };

  const check = (at = now()) =>
    checkPendingDomains({ db: database.db, logger, now: at, txtRecords });

  const notices = async (appUserId: string) =>
    database.db
      .select()
      .from(schema.notification)
      .where(eq(schema.notification.audience_user_id, appUserId))
      .orderBy(desc(schema.notification.created_at));

  const trail = async (orgId: string, action: string) =>
    database.db
      .select()
      .from(schema.audit_event)
      .where(and(eq(schema.audit_event.orgId, orgId), eq(schema.audit_event.action, action)))
      .orderBy(schema.audit_event.seq);

  const linkRows = async (orgId: string) =>
    database.db
      .select()
      .from(schema.org_sso_setup_link)
      .where(eq(schema.org_sso_setup_link.orgId, orgId));

  // ---- the tenant behind a domain ----

  describe("looking up a domain's tenant", () => {
    const lookUp = (o: Org, domain: string) =>
      call(o.browser, "POST", `${base(o.orgId)}/lookup`, { domain });

    test("names the organisation's tenant, and says when there is none to use", async () => {
      const o = await organisation("lookup");
      entra.domains.set("contoso.example", TENANT);
      entra.domains.set("webmail.example", MICROSOFT_RUN);
      entra.domains.set("private.example", PERSONAL);
      expect((await lookUp(o, "@Contoso.Example")).body).toEqual({
        domain: "contoso.example",
        tenant: "found",
        tenant_id: TENANT,
      });
      expect((await lookUp(o, "webmail.example")).body).toMatchObject({
        tenant: "none",
        tenant_id: null,
      });
      expect((await lookUp(o, "nobody.example")).body).toMatchObject({ tenant: "none" });
      expect((await lookUp(o, "private.example")).body).toMatchObject({
        tenant: "personal",
        tenant_id: PERSONAL,
      });
      // Looking up starts nothing.
      expect((await state(o)).setup).toBeNull();
    });

    test("says when Microsoft does not answer: an error, and no answer in time", async () => {
      const o = await organisation("offline");
      entra.down.add("discovery");
      const refused = await lookUp(o, "contoso.example");
      expect([refused.status, refused.body.code]).toEqual([503, "sso.microsoft_unreachable"]);
      entra.down.clear();
      entra.domains.set("slow.example", "hang");
      const late = await lookUp(o, "slow.example");
      expect([late.status, late.body.code]).toEqual([503, "sso.microsoft_unreachable"]);
    });

    test("refuses public domains and domains another organisation verified", async () => {
      const first = await organisation("taken");
      await begin(first);
      await verifyByDns(first);
      await check();
      const second = await organisation("late");
      expect((await lookUp(second, "gmail.com")).body.code).toBe("sso.domain_public");
      expect((await lookUp(second, first.domain)).body.code).toBe("sso.domain_claimed");
      expect((await lookUp(second, "not a domain")).body.code).toBe("sso.domain_invalid");
    });
  });

  // ---- step 1 and who may ----

  describe("the first step", () => {
    test("starts the set-up with the domain, its tenant and a week of checks", async () => {
      const o = await organisation("begin");
      const body = await begin(o);
      expect(body.setup).toMatchObject({
        tenant_id: TENANT,
        started_by: "Sanne de Wit",
        link: null,
      });
      expect(body.connection).toBeNull();
      expect(body.domains).toHaveLength(1);
      const until = new Date(body.domains[0].check_until).getTime();
      expect(Math.abs(until - (Date.now() + 7 * DAY))).toBeLessThan(60_000);
      expect(body.domains[0].check_stopped).toBe(false);
      expect(await trail(o.orgId, "sso.domain_add")).toHaveLength(1);
    });

    test("refuses a personal or unknown tenant", async () => {
      const o = await organisation("badtenant");
      for (const [tenant, code] of [
        [PERSONAL, "sso.tenant_id_personal"],
        [newId(), "sso.tenant_not_found"],
        ["contoso", "sso.tenant_id_invalid"],
      ]) {
        const res = await call(o.browser, "PUT", `${base(o.orgId)}/setup`, {
          domain: o.domain,
          tenant_id: tenant,
        });
        expect(res.body.code).toBe(code as string);
      }
      expect((await state(o)).setup).toBeNull();
    });

    test("changing the tenant drops the app details and asks for the domain again", async () => {
      const o = await organisation("moved");
      const first = await begin(o);
      await save(o);
      await verifyByDns(o);
      await check();
      const changed = await begin(o, o.domain, OTHER_TENANT);
      expect(changed.connection).toBeNull();
      expect(changed.setup.tenant_id).toBe(OTHER_TENANT);
      expect(changed.domains[0].verified).toBe(false);
      expect(changed.domains[0].record_value).not.toBe(first.domains[0].record_value);
      const other = await begin(o, "other-moved.example", OTHER_TENANT);
      expect(other.domains.map((d: Json) => d.domain)).toEqual(["other-moved.example"]);
    });

    test("a tenant change that drops the details is recorded as a connection change", async () => {
      const o = await organisation("relabel");
      await begin(o);
      await save(o);
      await begin(o, o.domain, OTHER_TENANT);
      expect(await trail(o.orgId, "sso.domain_add")).toHaveLength(1);
      // The save, and the change of tenant that undid it.
      expect(await trail(o.orgId, "sso.connection_change")).toHaveLength(2);
    });

    /** What another admin's Require does while this request waits on Microsoft. */
    const otherAdminFinishes = (o: Org, enforced: boolean) => async () => {
      duringTenantCheck = undefined;
      await database.db
        .update(schema.org_sso_connection)
        .set({ enforced })
        .where(eq(schema.org_sso_connection.orgId, o.orgId));
      await database.db.delete(schema.org_sso_setup).where(eq(schema.org_sso_setup.orgId, o.orgId));
    };

    const setupRows = (o: Org) =>
      database.db
        .select()
        .from(schema.org_sso_setup)
        .where(eq(schema.org_sso_setup.orgId, o.orgId));

    test.each([true, false])(
      "never starts again beside a connection finished meanwhile (required: %p)",
      async (enforced) => {
        const o = await organisation(`race-${enforced}`);
        await begin(o);
        await save(o);
        await verifyByDns(o);
        await check();
        duringTenantCheck = otherAdminFinishes(o, enforced);
        const res = await call(o.browser, "PUT", `${base(o.orgId)}/setup`, {
          domain: `second-${o.domain}`,
          tenant_id: OTHER_TENANT,
        });
        // Required, another tenant is refused; otherwise the domain is only added.
        expect(res.body.code ?? "added").toBe(enforced ? "sso.requirement_on" : "added");
        expect(await setupRows(o)).toEqual([]);
        const after = await state(o);
        expect(after.connection).toMatchObject({ tenant_id: TENANT, enforced });
        expect(after.domains.find((d: Json) => d.domain === o.domain)?.verified).toBe(true);
      },
    );

    test("tenant lookups are limited per organisation", async () => {
      const o = await organisation("many");
      const other = await organisation("few");
      const lookUp = (who: Org) =>
        call(who.browser, "POST", `${base(who.orgId)}/lookup`, { domain: "nobody.example" });
      for (let i = 0; i < 20; i++) expect((await lookUp(o)).status).toBe(200);
      expect((await lookUp(o)).status).toBe(429);
      expect((await lookUp(other)).status).toBe(200);
    });

    test("is for owners and admins, asked from the dashboard", async () => {
      const o = await organisation("guarded");
      await begin(o);
      const member = await o.browserOf(o.member.email);
      const nobody = new Browser();
      const elsewhere = new Browser({ origin: "https://evil.example" });
      await call(elsewhere, "POST", "/api/auth/sign-in/email", {
        email: o.owner.email,
        password: PASSWORD,
      });
      for (const [method, path, body] of [
        ["POST", "/lookup", { domain: "contoso.example" }],
        ["PUT", "/setup", { domain: o.domain, tenant_id: TENANT }],
        ["DELETE", "/setup", undefined],
        ["POST", "/setup/finish", undefined],
        ["POST", "/setup/link", undefined],
        ["DELETE", "/setup/link", undefined],
      ] as const) {
        expect((await call(member, method, `${base(o.orgId)}${path}`, body)).status).toBe(403);
        expect((await call(nobody, method, `${base(o.orgId)}${path}`, body)).status).toBe(401);
        const refused = await call(
          new Browser({ ...o.browser.send(), origin: "https://evil.example" }),
          method,
          `${base(o.orgId)}${path}`,
          body,
        );
        expect(refused.body.code).toBe("request.origin_refused");
      }
      expect((await state(o)).domains).toHaveLength(1);
    });
  });

  // ---- the automatic DNS checks ----

  describe("the automatic DNS checks", () => {
    test("run every 15 minutes on the job queue", async () => {
      const scheduled: [string, string][] = [];
      const worked: string[] = [];
      await tenancyWorker({
        db: database.db,
        jobs: new MemoryJobSink(),
        dashboardUrl: DASHBOARD,
        mailer: {} as never,
        logger,
      }).register({
        work: async (def: { name: string }) => {
          worked.push(def.name);
        },
        schedule: async (def: { name: string }, cron: string) => {
          scheduled.push([def.name, cron]);
        },
      } as never);
      expect(worked).toContain("tenancy.sign-in-domains");
      expect(scheduled).toContainEqual(["tenancy.sign-in-domains", "*/15 * * * *"]);
    });

    test("keep looking while the record is not there", async () => {
      const o = await organisation("waiting");
      await begin(o);
      await check();
      const d = (await state(o)).domains[0];
      expect(d).toMatchObject({ verified: false, check_stopped: false });
      expect(d.last_checked_at).not.toBeNull();
      expect(looked).toContain(`_dembrane.${o.domain}`);
      expect(await notices(o.owner.appUserId)).toHaveLength(0);
    });

    test("verify the domain once found and tell the admin who started", async () => {
      const o = await organisation("found");
      await begin(o);
      await verifyByDns(o);
      await check();
      expect((await state(o)).domains[0].verified).toBe(true);
      expect(await notices(o.owner.appUserId)).toMatchObject([
        {
          event_code: "SSO_SETUP_DOMAIN_VERIFIED",
          title: `${o.domain} is verified`,
          message: "Continue setting up Microsoft sign-in.",
          ref_org_id: o.orgId,
        },
      ]);
      expect(await notices(o.colleague.appUserId)).toHaveLength(0);
      expect(await trail(o.orgId, "sso.domain_verify")).toMatchObject([{ actorKind: "system" }]);
      looked.length = 0;
      await check();
      expect(looked).not.toContain(`_dembrane.${o.domain}`);
      expect(await notices(o.owner.appUserId)).toHaveLength(1);
    });

    test("stop after 7 days, say so once, and start again on a check by hand", async () => {
      const o = await organisation("stops", "nl-NL");
      await begin(o);
      await check(new Date(Date.now() + 7 * DAY - 60_000));
      expect(await notices(o.owner.appUserId)).toHaveLength(0);
      ahead = 7 * DAY + 60_000;
      await check();
      await check();
      expect(await notices(o.owner.appUserId)).toMatchObject([
        {
          event_code: "SSO_SETUP_DOMAIN_STOPPED",
          title: `We controleren ${o.domain} niet meer`,
          message: "Het DNS-record is in 7 dagen niet gevonden.",
          severity: "action_required",
        },
      ]);
      const stopped = (await state(o)).domains[0];
      expect(stopped).toMatchObject({ verified: false, check_stopped: true });
      looked.length = 0;
      await check();
      expect(looked).not.toContain(`_dembrane.${o.domain}`);
      // By hand: one look now, and another week.
      const again = await call(o.browser, "POST", `${base(o.orgId)}/domains/${stopped.id}/verify`);
      expect(again.body.check.result).toBe("record_not_found");
      expect(again.body.domains[0].check_stopped).toBe(false);
      expect(new Date(again.body.domains[0].check_until).getTime()).toBeGreaterThan(
        now().getTime() + 6 * DAY,
      );
      looked.length = 0;
      await check();
      expect(looked).toContain(`_dembrane.${o.domain}`);
    });

    test("a DNS that does not answer verifies nothing and stops nothing early", async () => {
      const o = await organisation("dnsdown");
      await begin(o);
      dnsDown = true;
      await check();
      expect((await state(o)).domains[0]).toMatchObject({ verified: false, check_stopped: false });
      expect(await notices(o.owner.appUserId)).toHaveLength(0);
    });

    test("tell nobody who no longer manages the organisation", async () => {
      const o = await organisation("demoted");
      await begin(o);
      await database.db
        .update(schema.org_membership)
        .set({ role: "member" })
        .where(eq(schema.org_membership.user_id, o.owner.appUserId));
      const d = (
        await database.db
          .select()
          .from(schema.org_sso_domain)
          .where(eq(schema.org_sso_domain.orgId, o.orgId))
      )[0];
      dns.set(`_dembrane.${o.domain}`, [`dembrane-verification=${d?.token}`]);
      await check();
      expect(await notices(o.owner.appUserId)).toHaveLength(0);
    });

    test("a domain added once set up says only that it is verified", async () => {
      const o = await organisation("later");
      await save(o);
      const added = await call(o.browser, "POST", `${base(o.orgId)}/domains`, {
        domain: o.domain,
      });
      dns.set(added.body.domains[0].record_name, [added.body.domains[0].record_value]);
      await check();
      expect(await notices(o.owner.appUserId)).toMatchObject([
        { event_code: "SSO_DOMAIN_VERIFIED", message: null },
      ]);
    });
  });

  // ---- Save asks Microsoft ----

  describe("saving the app details", () => {
    test("checks them with Microsoft and keeps nothing that is refused", async () => {
      const o = await organisation("creds");
      await begin(o);
      const wrongTenant = await save(o, { client_id: ELSEWHERE });
      expect(wrongTenant.body).toMatchObject({
        code: "sso.app_not_in_tenant",
        params: { tenant: TENANT },
      });
      expect((await save(o, { client_secret: SECRET_ID })).body.code).toBe("sso.secret_refused");
      entra.expired.add(CLIENT);
      expect((await save(o)).body.code).toBe("sso.secret_expired");
      entra.expired.clear();
      entra.down.add("token");
      expect((await save(o)).status).toBe(503);
      entra.down.clear();
      expect((await state(o)).connection).toBeNull();

      const saved = await save(o);
      expect(saved.status).toBe(200);
      expect(saved.body.connection).toMatchObject({ secret_last4: "0001", status: "untested" });
      expect(JSON.stringify(saved.body)).not.toContain(SECRET);
      const asked = entra.requests.at(-1) as URLSearchParams;
      expect(asked.get("grant_type")).toBe("client_credentials");
    });
  });

  // ---- one pass of the checks ----

  test("one pass looks up only so many domains, the longest waiting first", async () => {
    const orgId = newId();
    await database.db.insert(schema.org).values({ id: orgId, name: "Org many domains" });
    await database.db.update(schema.org_sso_domain).set({ checkUntil: null });
    const hour = 3_600_000;
    const rows = Array.from({ length: PER_PASS + 5 }, (_, i) => ({
      id: newId(),
      orgId,
      domain: `d${i}.many.example`,
      token: "t",
      checkUntil: new Date(Date.now() + 7 * DAY),
      // The last five were never looked for; the rest an hour ago.
      lastCheckedAt: i < PER_PASS ? new Date(Date.now() - hour) : null,
    }));
    await database.db.insert(schema.org_sso_domain).values(rows);
    dnsDown = true;
    expect((await check()).checked).toBe(PER_PASS);
    expect(looked).toHaveLength(PER_PASS);
    expect(looked).toContain(`_dembrane.d${PER_PASS + 4}.many.example`);
    const left = new Set(rows.map((r) => `_dembrane.${r.domain}`));
    for (const name of looked) left.delete(name);
    looked.length = 0;
    await check(new Date(Date.now() + 1000));
    // The five left over lead the next pass, though no DNS server answers.
    for (const name of left) expect(looked).toContain(name);
    await database.db.delete(schema.org_sso_domain).where(eq(schema.org_sso_domain.orgId, orgId));
  });

  test("the setup link's limit follows the caller's address through our proxies", async () => {
    const proxied = new Hono<Env>();
    proxied.onError(onError);
    proxied.use("*", (c, next) => {
      c.set("logger", logger);
      return next();
    });
    proxied.use(
      "*",
      clientAddress({ config: { http: { trustedProxies: ["10.0.0.0/8"] } } } as unknown as Deps),
    );
    proxied.route(
      "/",
      tenancyRoutes({
        db: database.db,
        accessStore: new DrizzleAccessStore(database.db),
        jobs: new MemoryJobSink(),
        dashboardUrl: DASHBOARD,
        inviteSecret: "invite-secret-for-tests",
        signIn: signInSetup(auth, { authority: entra.url, txtRecords }),
        limiter: new RateLimiter(new MemoryRateCounter()),
      }),
    );
    const open = async (chain: string) =>
      (
        await proxied.request(`${API}/api/v2/sign-in-setup/open`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": chain },
          body: JSON.stringify({ token: "nothing" }),
        })
      ).status;
    for (let i = 0; i < 30; i++) expect(await open("203.0.113.5, 10.1.2.3")).toBe(200);
    expect(await open("203.0.113.5, 10.1.2.3")).toBe(429);
    // Whatever the caller writes in front changes nothing; another caller is unaffected.
    expect(await open("192.0.2.9, 203.0.113.5, 10.1.2.3")).toBe(429);
    expect(await open("203.0.113.6, 10.1.2.3")).toBe(200);
  });

  // ---- the setup link ----

  describe("the setup link", () => {
    test("is shown once, kept as a hash, and recorded", async () => {
      const o = await organisation("make");
      expect((await call(o.browser, "POST", `${base(o.orgId)}/setup/link`)).body.code).toBe(
        "sso.setup_not_started",
      );
      await begin(o);
      const { body, token } = await makeLink(o);
      expect(body.link_url).toBe(`${DASHBOARD}/setup#${token}`);
      // What a browser asks the web server for holds nothing of it.
      const sent = new URL(body.link_url);
      expect(`${sent.pathname}${sent.search}`).toBe("/setup");
      expect(token).toHaveLength(43);
      const [row] = await linkRows(o.orgId);
      expect(row?.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
      expect(JSON.stringify(row)).not.toContain(token);
      const later = await state(o);
      expect(later.setup.link).toMatchObject({ state: "open", made_by: "Sanne de Wit" });
      expect(JSON.stringify(later)).not.toContain(token);
      // The refused try before the set-up started is on record too.
      expect(await trail(o.orgId, "sso.setup_link_make")).toMatchObject([
        { result: "failed" },
        { actorUserId: o.owner.appUserId, objectType: "sso_connection", result: "ok" },
      ]);
    });

    test("opens without an account and shows nothing else of the organisation", async () => {
      const o = await organisation("page");
      await begin(o);
      const { token } = await makeLink(o);
      const who = visitor();
      const page = await open(token, who);
      expect(page.status).toBe(200);
      expect(Object.keys(page.body).sort()).toEqual([
        "expires_at",
        "name",
        "organisation",
        "redirect_uri",
        "state",
        "tenant_id",
      ]);
      expect(page.body).toMatchObject({
        state: "open",
        name: "Sanne de Wit",
        organisation: "Org page",
        tenant_id: TENANT,
        redirect_uri: `${API}/api/auth/org-sign-in/callback`,
      });
      const text = JSON.stringify(page.body);
      for (const secret of [o.orgId, o.domain, "Jan Bakker", o.owner.email])
        expect(text).not.toContain(secret);
      // The link is no sign-in: the organisation's own routes stay closed.
      expect((await call(who, "GET", base(o.orgId))).status).toBe(401);
      // Opening uses nothing up.
      expect((await open(token)).body.state).toBe("open");
    });

    test("saves once, through a Save that succeeds", async () => {
      const o = await organisation("use");
      await begin(o);
      const { token } = await makeLink(o);
      expect((await send(token, { client_id: "dembrane" })).body.code).toBe(
        "sso.client_id_invalid",
      );
      expect((await send(token, { client_id: ELSEWHERE })).body.code).toBe("sso.app_not_in_tenant");
      expect((await send(token, { client_secret: SECRET_ID })).body.code).toBe(
        "sso.secret_refused",
      );
      expect((await send(token, { secret_expires_on: "2027-02-30" })).body.code).toBe(
        "sso.expiry_invalid",
      );
      expect((await open(token)).body.state).toBe("open");
      expect((await state(o)).connection).toBeNull();

      const saved = await send(token);
      expect([saved.status, saved.body]).toEqual([200, { state: "saved" }]);
      const after = await state(o);
      expect(after.connection).toMatchObject({
        tenant_id: TENANT,
        client_id: CLIENT,
        secret_expires_on: "2031-01-01",
        status: "untested",
        enforced: false,
      });
      expect(after.connection.entered_by_link_at).not.toBeNull();
      expect(after.setup.link.state).toBe("used");
      expect(JSON.stringify(after)).not.toContain(SECRET);
      const again = await send(token);
      expect([again.status, again.body.code]).toEqual([404, "sso.setup_link_closed"]);
      expect((await open(token)).body).toEqual({ state: "closed", name: "Sanne de Wit" });
      expect(await notices(o.owner.appUserId)).toMatchObject([
        {
          event_code: "SSO_SETUP_LINK_USED",
          title: "Your setup link was used",
          message: "The app details are saved. Test the sign-in next.",
        },
      ]);
      // Whoever holds the link has no account: what was done is kept, not from where.
      expect(await trail(o.orgId, "sso.setup_link_use")).toMatchObject([
        {
          actorUserId: null,
          objectType: "sso_connection",
          result: "ok",
          ip: null,
          userAgent: null,
        },
      ]);
    });

    test("is used by one of two Saves sent at once", async () => {
      const o = await organisation("twice");
      await begin(o);
      const { token } = await makeLink(o);
      const both = await Promise.all([send(token), send(token)]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 404]);
    });

    test("an unknown token opens nothing and names nobody", async () => {
      const token = "x".repeat(43);
      expect((await open(token)).body).toEqual({ state: "closed", name: null });
      expect((await send(token)).body.code).toBe("sso.setup_link_closed");
    });

    test("closes when revoked, replaced, or a week old", async () => {
      const o = await organisation("closes");
      await begin(o);
      const first = await makeLink(o);
      const revoked = await call(o.browser, "DELETE", `${base(o.orgId)}/setup/link`);
      expect(revoked.body.setup.link.state).toBe("revoked");
      expect((await open(first.token)).body).toEqual({ state: "closed", name: "Sanne de Wit" });
      expect((await send(first.token)).body.code).toBe("sso.setup_link_closed");
      expect(await trail(o.orgId, "sso.setup_link_revoke")).toHaveLength(1);

      const second = await makeLink(o);
      const third = await makeLink(o);
      expect((await open(second.token)).body.state).toBe("closed");
      expect((await open(third.token)).body.state).toBe("open");

      ahead = 7 * DAY - 60_000;
      expect((await open(third.token)).body.state).toBe("open");
      ahead = 7 * DAY + 60_000;
      expect((await open(third.token)).body).toEqual({ state: "closed", name: "Sanne de Wit" });
      expect((await send(third.token)).body.code).toBe("sso.setup_link_closed");
      expect((await state(o)).setup.link.state).toBe("expired");
    });

    test("closes when its maker no longer manages the organisation", async () => {
      const o = await organisation("leaver");
      await begin(o);
      const { token } = await makeLink(o);
      await database.db
        .update(schema.org_membership)
        .set({ role: "member" })
        .where(eq(schema.org_membership.user_id, o.owner.appUserId));
      expect((await open(token)).body.state).toBe("closed");
      expect((await send(token)).body.code).toBe("sso.setup_link_closed");
    });

    test("ends when the admin enters the details, with an entry of its own", async () => {
      const o = await organisation("self");
      await begin(o);
      const { token } = await makeLink(o);
      await save(o);
      expect((await open(token)).body.state).toBe("closed");
      expect((await state(o)).connection.entered_by_link_at).toBeNull();
      expect(await trail(o.orgId, "sso.setup_link_revoke")).toHaveLength(1);
      expect(await trail(o.orgId, "sso.connection_change")).toHaveLength(1);
    });

    test("allows 30 tries from one address in 10 minutes", async () => {
      const who = new Browser({ "x-test-ip": "203.0.113.9" });
      const token = "y".repeat(43);
      for (let i = 0; i < 30; i++) expect((await open(token, who)).status).toBe(200);
      const over = await open(token, who);
      expect([over.status, over.body.code]).toEqual([429, "rate_limit.exceeded"]);
      expect((await send(token, {}, who)).status).toBe(429);
      expect((await open(token)).status).toBe(200);
    });
  });

  // ---- finishing and stopping ----

  describe("finishing and stopping", () => {
    test("finishes without requiring once a domain is verified and the app saved", async () => {
      const o = await organisation("finish");
      await begin(o);
      const early = await call(o.browser, "POST", `${base(o.orgId)}/setup/finish`);
      expect(early.body.code).toBe("sso.setup_not_ready");
      await save(o);
      await verifyByDns(o);
      await check();
      const done = await call(o.browser, "POST", `${base(o.orgId)}/setup/finish`);
      expect(done.body.setup).toBeNull();
      expect(done.body.connection).toMatchObject({ enforced: false });
      expect(done.body.domains[0].verified).toBe(true);
      // Nothing is left to stop: a finished connection stays.
      const stop = await call(o.browser, "DELETE", `${base(o.orgId)}/setup`);
      expect(stop.body.connection).not.toBeNull();
      expect(stop.body.domains).toHaveLength(1);
    });

    test("requiring finishes the set-up, with the same proof as before", async () => {
      const o = await organisation("require");
      await begin(o);
      await save(o);
      await verifyByDns(o);
      await check();
      const untested = await call(o.browser, "PUT", `${base(o.orgId)}/enforce`, {
        enforced: true,
      });
      expect(untested.body.code).toBe("sso.enforce_needs_test");
      expect((await state(o)).setup).not.toBeNull();
      await database.db
        .update(schema.org_sso_connection)
        .set({ status: "ok", lastTestedBy: o.owner.appUserId, lastTestedAt: new Date() })
        .where(eq(schema.org_sso_connection.orgId, o.orgId));
      const { token } = await makeLink(o);
      const required = await call(o.browser, "PUT", `${base(o.orgId)}/enforce`, {
        enforced: true,
      });
      expect(required.status).toBe(200);
      const [row] = await database.db
        .select()
        .from(schema.org_sso_setup)
        .where(eq(schema.org_sso_setup.orgId, o.orgId));
      expect(row).toBeUndefined();
      expect((await open(token)).body.state).toBe("closed");
    });

    test("stopping removes the domain and app details and revokes the link", async () => {
      const o = await organisation("stop");
      await begin(o);
      await save(o);
      const { token } = await makeLink(o);
      const stopped = await call(o.browser, "DELETE", `${base(o.orgId)}/setup`);
      expect(stopped.body).toMatchObject({ setup: null, connection: null, domains: [] });
      expect((await open(token)).body.state).toBe("closed");
      expect(await trail(o.orgId, "sso.setup_link_revoke")).toHaveLength(1);
      // A new set-up says nothing about the old one's link.
      expect((await begin(o)).setup.link).toBeNull();
    });
  });
});
