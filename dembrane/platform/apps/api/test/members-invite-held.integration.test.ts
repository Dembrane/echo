import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore, MemoryStaffAudit } from "@dembrane/access";
import { emailHandler, sendEmail } from "@dembrane/account";
import {
  accountsRoutes,
  canDeliverAccountMail,
  ensureUser,
  contract as K,
} from "@dembrane/accounts";
import { createAuth, identityAccount } from "@dembrane/auth";
import type { Billing } from "@dembrane/billing";
import { loadConfig, publicValues } from "@dembrane/config";
import { newId } from "@dembrane/core";
import { schema } from "@dembrane/db";
import { MemoryMailer } from "@dembrane/mail";
import { createLogger, initTracing } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { deliverTenancyEmail, emailJob, MemoryJobSink, tenancyRoutes } from "@dembrane/tenancy";
import { and, eq, isNull } from "drizzle-orm";
import {
  admin,
  call,
  dropDatabase,
  type World,
  world,
} from "../../../packages/accounts/test/helpers";
import { buildApp } from "../src/app";
import type { Deps } from "../src/deps";

// The real Members and accounts routes share a database and have separate queues.
// An invitation's purpose, deadline and revocation must survive either order of actions.
const run = admin ? describe : describe.skip;
const DB = `api_members_invite_held_${process.pid}`;

run("a Members invitation of someone a naming or the room invited", () => {
  setDefaultTimeout(60_000);
  let w: World;
  const tenancyJobs = new MemoryJobSink();
  const C = () => `/api/v2/orgs/${w.orgId}/account`;
  const S = () => `/api/v2/admin/accounts/${w.orgId}`;
  let n = 0;
  const fresh = (who: string) => `${who}-${++n}@testdorp.example`;
  const person = (email: string) => ({ name: email.split("@")[0] as string, email, role: null });

  const pushed = async () => {
    const r = await call(w, "POST", `${S()}/offers`, "staff", {
      template: "subscription",
      language: "nl",
      offer_name: "Gemeente Testdorp",
      person_name: "Anna",
      reference: `OFFER-MEMBERS-HELD-${++n}`,
      items: [
        { description: "Licentie", quantity: 12, unit_price_cents: 8600, vat_rate_bps: 2100 },
      ],
    });
    expect(r.status).toBe(201);
    return K.PushOfferResponse.parse(r.data).document;
  };
  const names = async (docId: string, email: string) => {
    const r = await call(w, "POST", `${C()}/documents/${docId}/signer`, "admin", person(email));
    expect(r.status).toBe(200);
  };
  const addToRoom = async (email: string) => {
    const r = await call(w, "POST", `${C()}/room/people`, "admin", {
      email,
      name: "Kamer Lid",
      labels: ["it_security"],
      other: null,
    });
    expect(r.status).toBe(200);
    return (r.data as { person: { id: string } }).person.id;
  };
  const takeOutOfRoom = async (id: string) => {
    const r = await call(w, "POST", `${C()}/room/people/${id}/remove`, "admin", {});
    expect(r.status).toBe(200);
  };
  /** The Members page's invite, as an owner or admin sends it. */
  const membersInvite = async (email: string, role: string) => {
    const r = await call(w, "POST", `/api/v2/orgs/${w.orgId}/invites`, "admin", { email, role });
    expect(r.status).toBe(200);
    return r.data as { status: string; email_sent: boolean; invite_url: string };
  };

  /** Pending records including expired ones, so silent extensions are visible. */
  const waiting = (email: string) =>
    w.db
      .select()
      .from(schema.org_invite)
      .where(
        and(
          eq(schema.org_invite.org_id, w.orgId),
          eq(schema.org_invite.email, email),
          isNull(schema.org_invite.accepted_at),
          isNull(schema.org_invite.deleted_at),
        ),
      );
  const one = async (email: string, purpose?: "membership" | "room" | "signer") => {
    const rows = (await waiting(email)).filter((i) => !purpose || i.purpose === purpose);
    expect(rows).toHaveLength(1);
    return rows[0] as (typeof rows)[number];
  };
  /** The Members page's invitation emails to the address. */
  const membersEmails = (email: string) =>
    tenancyJobs.jobs.filter((j) => (j.payload as { to?: string }).to === email);
  /** The Members invite through the whole API, as buildApp wires it. */
  let api: ReturnType<typeof buildApp>;
  let auth: ReturnType<typeof createAuth>;
  let queueFails = false;
  const authCodes = new Map<string, string>();
  const actionMailer = new MemoryMailer();
  const apiQueued: { name: string; payload: unknown }[] = [];
  /** The accounts emails (signing, room) to the address. */
  const accountsEmails = (email: string) =>
    w.jobs.of("account.send-email").filter((m) => (m as { to?: string }).to === email);

  beforeAll(async () => {
    w = await world(DB, accountsRoutes);
    // As apps/api/src/app.ts wires the Members page.
    w.app.route(
      "/",
      tenancyRoutes({
        db: w.db,
        accessStore: new DrizzleAccessStore(w.db),
        jobs: tenancyJobs,
        dashboardUrl: "https://dash.test",
        inviteSecret: "x".repeat(32),
        now: () => w.clock.now,
      }),
    );
    // The whole API, as main.ts builds it, on the same database; the session is the x-as
    // header's person. Only the Members invite is called through it.
    const loaded = loadConfig({
      APP_ENV: "test",
      DATABASE_URL: w.url,
      AUTH_SECRET: "s".repeat(48),
      INVITE_HASH_SECRET: "i".repeat(32),
    });
    const people = w.people as Record<string, { directusUserId: string; email: string }>;
    auth = createAuth({
      db: w.db,
      secret: loaded.values.auth.secret,
      baseURL: "http://localhost:8080",
      trustedOrigins: [loaded.values.http.dashboardUrl],
      secureCookies: false,
      defaultDirectusRoleId: null,
      sendCode: async (email, code) => {
        authCodes.set(email, code);
      },
    });
    api = buildApp({
      config: loaded.values,
      publicConfig: publicValues(loaded),
      logger: createLogger(
        { service: "t", release: "r", env: "test", level: "error" },
        new Writable({ write: (_c, _e, cb) => cb() }),
      ),
      tracer: initTracing({ service: "t", release: "r", env: "test", sampleRatio: 1 }).tracer,
      pingDb: async () => 1,
      workerFreshness: async () => ({ ageS: 4, jobAgeS: 30 }),
      auth: {
        ...auth,
        api: {
          getSession: async ({ headers }: { headers: Headers }) => {
            if (headers.has("cookie")) return auth.api.getSession({ headers });
            const as = people[headers.get("x-as") ?? ""];
            return as
              ? {
                  user: { id: as.directusUserId, email: as.email, emailVerified: true },
                  session: {
                    id: "s",
                    held: false,
                    createdAt: new Date(),
                    lastSeenAt: new Date(),
                    expiresAt: new Date(Date.now() + 3600_000),
                  },
                }
              : null;
          },
        },
      } as unknown as Deps["auth"],
      principalFor: async (userId) =>
        Object.values(w.people).find((p) => p.directusUserId === userId) ?? null,
      access: new Access(new DrizzleAccessStore(w.db)),
      db: w.db,
      models: {} as Deps["models"],
      queue: {
        enqueue: async (def: { name: string }, payload: unknown) => {
          apiQueued.push({ name: def.name, payload });
          return null;
        },
      } as unknown as Deps["queue"],
      deliverWebhook: async () => ({ status: 200, text: "" }),
      identity: identityAccount(auth, w.db),
      notifier: {} as Deps["notifier"],
      limiter: new RateLimiter(new MemoryRateCounter()),
      jobs: {
        enqueue: async (def, payload) => {
          if (queueFails) throw new Error("test queue unavailable");
          apiQueued.push({ name: def.name, payload });
          return null;
        },
      },
      files: w.files,
      staffAudit: new MemoryStaffAudit(),
      mailer: actionMailer,
      billing: { service: {}, store: {}, notifier: {}, mollie: {} } as unknown as Billing,
      siteToken: null,
      audio: {} as Deps["audio"],
      media: {} as Deps["media"],
      transcriber: {} as Deps["transcriber"],
      hub: null,
    });
  });
  // An hour on each time, so the namings per hour never run out.
  beforeEach(() => {
    w.clock.now = new Date(w.clock.now.getTime() + 3_700_000);
  });
  afterAll(async () => {
    await w?.close();
    await dropDatabase(DB);
  });

  test("named, then invited from Members: a fresh invitation in the admin's role that a new signer does not withdraw", async () => {
    const [a, b] = [fresh("a"), fresh("b")];
    const doc = await pushed();
    await names(doc.id, a);
    const naming = await one(a);
    expect(naming.role).toBe("billing");

    const answer = await membersInvite(a, "member");
    expect(answer).toMatchObject({ status: "invited", email_sent: true });
    const members = await one(a);
    expect(members.id).not.toBe(naming.id);
    expect(members.role).toBe("member");
    expect(Date.parse(members.expires_at) - w.clock.now.getTime()).toBe(30 * 86_400_000);
    expect(members.purpose).toBe("membership");
    expect(membersEmails(a)).toHaveLength(1);

    // Asked again from Members: the same invitation, nothing sent.
    expect(await membersInvite(a, "member")).toMatchObject({
      status: "already_invited",
      email_sent: false,
    });
    expect(membersEmails(a)).toHaveLength(1);

    await names(doc.id, b);
    expect((await one(a)).id).toBe(members.id);
    const replaced = (await w.db.select().from(schema.account_event)).find(
      (e) => e.subjectId === doc.id && e.type === "document.signer_replaced",
    );
    expect(replaced?.detail).toMatchObject({ withdrawn_invite_ids: [] });
    // One signing email to them, no more.
    expect(accountsEmails(a)).toHaveLength(1);
  });

  test("invited from Members, then named and replaced (an order that already worked): the Members invitation stays the only one", async () => {
    const [a, b] = [fresh("a"), fresh("b")];
    await membersInvite(a, "billing");
    const members = await one(a);
    const doc = await pushed();
    await names(doc.id, a);
    expect((await one(a)).id).toBe(members.id);
    await names(doc.id, b);
    expect((await one(a)).id).toBe(members.id);
    expect(membersEmails(a)).toHaveLength(1);
    expect(accountsEmails(a)).toHaveLength(1);
  });

  test("brought into the room, then invited from Members: taking them out of the room leaves the Members invitation", async () => {
    const a = fresh("a");
    const row = await addToRoom(a);
    const room = await one(a);
    expect(await membersInvite(a, "admin")).toMatchObject({ status: "invited" });
    const members = await one(a, "membership");
    expect([members.id === room.id, members.role]).toEqual([false, "admin"]);
    await takeOutOfRoom(row);
    expect((await one(a)).id).toBe(members.id);
    expect(membersEmails(a)).toHaveLength(1);
    expect(accountsEmails(a)).toHaveLength(1);
  });

  const roomToken = (a: string) => {
    const mail = accountsEmails(a).at(-1) as { data: { room_url: string } };
    return new URL(mail.data.room_url).searchParams.get("invite") as string;
  };

  async function recipient(a: string) {
    const id = newId();
    await w.db.insert(schema.auth_user).values({
      id,
      name: "",
      email: a,
      emailVerified: true,
      createdAt: w.clock.now,
      updatedAt: w.clock.now,
    });
    await w.db.insert(schema.directus_users).values({ id, email: a });
    (w.people as Record<string, unknown>).joiner = {
      appUserId: null,
      directusUserId: id,
      isStaff: false,
      email: a,
    };
    return id;
  }
  const acceptRoom = (token: string) =>
    call(w, "POST", `${C()}/room/invite/accept`, "joiner" as "admin", {
      invite: token,
      first_name: "Kamer",
      last_name: "Lid",
    });
  const joinedAs = async (a: string) => {
    const [joined] = await w.db
      .select({ role: schema.org_membership.role })
      .from(schema.org_membership)
      .innerJoin(schema.app_user, eq(schema.app_user.id, schema.org_membership.user_id))
      .where(and(eq(schema.org_membership.org_id, w.orgId), eq(schema.app_user.email, a)));
    return joined?.role;
  };

  for (const first of ["room", "members"]) {
    test(`${first} first: each link has 30 days from its own issue and the room grants only member`, async () => {
      const a = fresh("a");
      const start = w.clock.now.getTime();
      const day = 86_400_000;
      if (first === "room") await addToRoom(a);
      else await membersInvite(a, "admin");
      w.clock.now = new Date(start + 2 * day);
      if (first === "members") await addToRoom(a);
      else await membersInvite(a, "admin");
      const token = roomToken(a);
      const grants = await waiting(a);
      expect(
        grants.map((i) => [i.purpose, i.role, Date.parse(i.expires_at) - start]).sort(),
      ).toEqual([
        ["membership", "admin", (first === "members" ? 30 : 32) * day],
        ["room", "member", (first === "room" ? 30 : 32) * day],
      ]);
      await recipient(a);
      w.clock.now = new Date(start + 29 * day);
      expect((await acceptRoom(token)).status).toBe(200);
      expect(await joinedAs(a)).toBe("member");
      expect((await one(a)).purpose).toBe("membership");
      expect((await acceptRoom(token)).status).toBe(200);
    });
  }

  test("a live Members role is never taken up through a room link", async () => {
    const a = fresh("a");
    await addToRoom(a);
    await membersInvite(a, "billing");
    await recipient(a);
    expect((await acceptRoom(roomToken(a))).status).toBe(200);
    expect(await joinedAs(a)).toBe("member");
    expect((await one(a)).role).toBe("billing");
  });

  const apiAs = (as: string, method: string, path: string, body?: unknown) =>
    api.request(`/api/v2/${path}`, {
      method,
      headers: { "x-as": as, "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  const register = async (email: string) => {
    const id = await recipient(email);
    const u = await w.db.transaction((tx) =>
      ensureUser(tx, {
        email,
        name: "Recipient",
        passwordHash: null,
        nowIso: new Date().toISOString(),
      }),
    );
    expect(u.userId).toBe(id);
    (w.people as Record<string, unknown>).joiner = {
      appUserId: u.appUserId,
      directusUserId: id,
      isStaff: false,
      email,
    };
    return u.appUserId;
  };

  test("recent confirmation belongs only to the same signed-in browser and cannot replay a code", async () => {
    const email = w.people.admin.email;
    const post = (path: string, body: unknown, cookie?: string, binding?: string) =>
      api.request(`/api/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(cookie ? { cookie } : {}),
          ...(binding ? { "x-confirmation-session": binding } : {}),
        },
        body: JSON.stringify(body),
      });
    const signIn = async () => {
      await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
      const login = await post("auth/sign-in/email-otp", { email, otp: authCodes.get(email) });
      expect(login.status).toBe(200);
      return login.headers
        .getSetCookie()
        .map((h) => h.split(";")[0])
        .join("; ");
    };
    const laptop = await signIn();
    const target = `v2/orgs/${w.orgId}/invites`;
    const grant = { email: fresh("grant"), role: "admin" };
    expect((await post(target, { email: fresh("recent"), role: "admin" }, laptop)).status).toBe(
      200,
    );
    const sessions = schema.auth_session;
    const user = w.people.admin.directusUserId;
    const old = new Date(Date.now() - 11 * 60_000);
    const age = async () =>
      w.db
        .update(sessions)
        .set({ createdAt: old, updatedAt: new Date(), lastSeenAt: new Date() })
        .where(eq(sessions.userId, user));
    await age();
    const refusal = await post(target, grant, laptop);
    expect(refusal.status).toBe(403);
    const data = (await refusal.json()) as {
      code: string;
      detail: { session: string; method: string };
    };
    expect(data.code).toBe("auth.confirmation_required");
    expect(data.detail.method).toBe("email");
    const { session } = data.detail;
    expect(session).toBeTruthy();
    expect(await waiting(grant.email)).toHaveLength(0);
    const check = "v2/me/confirmation/check";
    expect((await post(check, {}, laptop)).status).toBe(403);
    const ask = "v2/me/confirmation/code";
    const verify = "v2/me/confirmation/verify";
    const evil = await api.request(`/api/${ask}`, {
      method: "POST",
      headers: {
        cookie: laptop,
        origin: "https://other.invalid",
        "content-type": "application/json",
      },
      body: JSON.stringify({ session }),
    });
    expect(evil.status).toBe(403);
    const promote = await api.request(
      `/api/v2/orgs/${w.orgId}/members/${w.people.member.appUserId}`,
      {
        method: "PATCH",
        headers: { cookie: laptop, "content-type": "application/json" },
        body: JSON.stringify({ role: "billing" }),
      },
    );
    expect(promote.status).toBe(403);
    expect(await promote.json()).toMatchObject({ code: "auth.confirmation_required" });
    expect((await post(target, { email: fresh("plain"), role: "member" }, laptop)).status).toBe(
      200,
    );
    expect((await post(ask, { session, email: "someone-else@example.test" }, laptop)).status).toBe(
      400,
    );
    expect(actionMailer.sent).toHaveLength(0);
    const requested = await post(ask, { session }, laptop);
    expect(requested.status).toBe(200);
    expect(requested.headers.get("cache-control")).toContain("no-store");
    expect(actionMailer.sent).toHaveLength(1);
    const message = actionMailer.sent[0]!;
    expect(message.to).toBe(email);
    const code = message.text?.match(/\b\d{6}\b/)?.[0];
    if (!code) throw new Error("Missing test code");
    expect(message.subject).not.toContain(code);
    expect(await requested.text()).not.toContain(code);
    const lookup = await api.request("/api/auth/get-session", { headers: { cookie: laptop } });
    expect(lookup.status).toBe(200);
    const publicSession = ((await lookup.json()) as { session: Record<string, unknown> }).session;
    expect(publicSession).not.toHaveProperty("accountCodeDigest");
    expect(publicSession).not.toHaveProperty("accountCodeExpiresAt");
    expect((await post(ask, { session }, laptop)).status).toBe(429);
    const phone = await signIn();
    expect((await post(target, grant, phone, session)).status).toBe(409);
    expect((await post(verify, { session, code }, phone)).status).toBe(409);
    await age();
    expect((await post(verify, { session, code: "bad" }, laptop)).status).toBe(400);
    const attempts = await Promise.all([0, 1].map(() => post(verify, { session, code }, laptop)));
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 400]);
    expect((await post(target, grant, phone)).status).toBe(403);
    expect(await waiting(grant.email)).toHaveLength(0);
    const ready = await post(check, {}, laptop, session);
    expect(ready.status).toBe(200);
    expect(ready.headers.get("cache-control")).toContain("no-store");
    expect(await ready.json()).toEqual({ session });
    expect((await post(check, {}, phone, session)).status).toBe(409);
    expect((await post(target, grant, laptop, session)).status).toBe(200);
    expect((await one(grant.email)).role).toBe("admin");
    const rows = await w.db.select().from(sessions).where(eq(sessions.userId, user));
    expect(rows.filter((r) => r.accountConfirmedAt)).toHaveLength(1);
    expect(rows.every((r) => !r.staffConfirmedAt && !r.secondFactor)).toBe(true);
    await w.db
      .update(sessions)
      .set({ accountConfirmedAt: old, lastSeenAt: new Date() })
      .where(eq(sessions.userId, user));
    expect(
      (await post(target, { email: fresh("after-window"), role: "billing" }, laptop)).status,
    ).toBe(403);
  });

  test("a scoped staff key cannot inspect, decline or claim the holder's personal invitations", async () => {
    const a = fresh("key");
    await register(a);
    const sent = await apiAs("admin", "POST", `orgs/${w.orgId}/invites`, {
      email: a,
      role: "admin",
    });
    expect(sent.status).toBe(200);
    const grant = await one(a);
    const hash = new URL(
      ((await sent.json()) as { invite_url: string }).invite_url,
    ).searchParams.get("h");
    expect(
      await (await apiAs("joiner", "GET", `me/invites/by-hash?h=${hash}`)).json(),
    ).toMatchObject({ status: "pending", role: "admin" });
    const actors = w.people as Record<string, unknown>;
    const joiner = actors.joiner;
    actors.joiner = {
      ...(joiner as object),
      authKind: "staff_api_key",
      staffPolicies: ["staff:accounts"],
    };
    try {
      const listing = await apiAs("joiner", "GET", "me/invites");
      expect(listing.status).toBe(401);
      expect(await listing.json()).toMatchObject({ code: "auth.session_expired" });
      expect((await apiAs("joiner", "GET", `me/invites/by-hash?h=${hash}`)).status).toBe(401);
      expect((await apiAs("joiner", "POST", `me/invites/${grant.id}/decline`)).status).toBe(401);
      expect((await apiAs("joiner", "POST", `me/invites/${grant.id}/accept`)).status).toBe(401);
      expect((await apiAs("joiner", "POST", "me/invites/accept-by-hash", { hash })).status).toBe(
        401,
      );
      expect((await apiAs("joiner", "POST", "onboarding/complete", {})).status).toBe(401);
      expect(await joinedAs(a)).toBeUndefined();
      expect(await one(a)).toEqual(grant);
    } finally {
      actors.joiner = joiner;
    }
    expect(await (await apiAs("joiner", "GET", "me/invites")).json()).toMatchObject([
      { id: grant.id },
    ]);
  });

  test("the worker drops withdrawn, expired and superseded messages on a delayed attempt", async () => {
    const a = fresh("delay");
    const room = await addToRoom(a);
    const doc = await pushed();
    await names(doc.id, a);
    await membersInvite(a, "member");
    const members = emailJob.schema.parse(membersEmails(a)[0]?.payload);
    const [join, sign] = accountsEmails(a).map((m) => sendEmail.schema.parse(m));
    if (!join || !sign) throw new Error("Missing test invitations");
    const mailer = new MemoryMailer();
    const deliver = emailHandler(mailer, w.deps.logger, undefined, (grant, to) =>
      canDeliverAccountMail(w.db, grant, to, w.clock.now),
    );
    const sendMember = () =>
      deliverTenancyEmail({ db: w.db, mailer, now: () => w.clock.now }, members);
    await deliver(join);
    await deliver(sign);
    await sendMember();
    expect(mailer.sent).toHaveLength(3);
    expect(mailer.sent[0]?.text).toContain("UTC");
    expect(mailer.sent[1]?.text).toContain("UTC");
    expect(mailer.sent[2]?.text).toContain("UTC");
    await deliver({ ...join, to: fresh("wrong") });
    await deliverTenancyEmail(
      { db: w.db, mailer, now: () => w.clock.now },
      { ...members, to: fresh("wrong") },
    );
    const old = w.clock.now;
    w.clock.now = new Date(old.getTime() + 30 * 86_400_000);
    await deliver(join);
    await sendMember();
    w.clock.now = old;
    await takeOutOfRoom(room);
    await names(doc.id, fresh("replacement"));
    await names(doc.id, a);
    expect(
      (await apiAs("admin", "DELETE", `invites/${(await one(a, "membership")).id}`)).status,
    ).toBe(200);
    await deliver(join);
    await deliver(sign);
    await sendMember();
    expect(mailer.sent).toHaveLength(3);

    // Prior workers queued the rendered Members invitation and its resend on
    // different queues. Both lack delivery evidence, as do old room and signer jobs.
    const oldJobs = await Promise.allSettled([
      deliverTenancyEmail({ db: w.db, mailer }, { ...members, membership: undefined }),
      ...[join, sign, { ...join, template: "org_invite" }].map((message) =>
        deliver({ ...message, delivery: undefined }),
      ),
    ]);
    expect(mailer.sent).toHaveLength(3);
    for (const job of oldJobs)
      expect(job).toMatchObject({
        status: "rejected",
        reason: {
          message: expect.stringMatching(/^Missing (membership|account) email delivery evidence$/),
        },
      });
  });

  test("a failed delivery can retry without logging a recipient, and withdrawal stops that retry", async () => {
    const a = fresh("private");
    const id = await addToRoom(a);
    await membersInvite(a, "admin");
    const join = sendEmail.schema.parse(accountsEmails(a)[0]);
    const grant = emailJob.schema.parse(membersEmails(a)[0]?.payload);
    const messages: string[] = [];
    const logger = createLogger(
      { service: "t", release: "r", env: "test", level: "error" },
      new Writable({
        write: (chunk, _e, cb) => {
          messages.push(String(chunk));
          cb();
        },
      }),
    );
    let attempts = 0;
    const mailer = {
      send: async () => {
        attempts++;
        throw new Error(`${a} private-token`);
      },
    };
    const deliver = emailHandler(mailer, logger, undefined, (grant, to) =>
      canDeliverAccountMail(w.db, grant, to, w.clock.now),
    );
    await expect(deliver(join)).rejects.toThrow("Invitation delivery failed");
    await expect(
      deliverTenancyEmail({ db: w.db, mailer, now: () => w.clock.now }, grant),
    ).rejects.toThrow("Membership invitation delivery failed");
    expect(messages.join("")).not.toContain(a);
    expect(messages.join("")).not.toContain("private-token");
    await takeOutOfRoom(id);
    await deliver(join);
    expect(attempts).toBe(2);
  });

  test("an ordinary resend preserves the promised deadline, including on queue failure", async () => {
    const a = fresh("resend");
    w.clock.now = new Date(Date.now() - 3 * 86_400_000);
    const userId = await register(a);
    await membersInvite(a, "admin");
    const grant = await one(a);
    const resend = () => apiAs("admin", "POST", `invites/${grant.id}/resend`);
    queueFails = true;
    try {
      expect(await (await resend()).json()).toMatchObject({ email_sent: false });
    } finally {
      queueFails = false;
    }
    expect((await one(a)).expires_at).toBe(grant.expires_at);
    expect(await (await resend()).json()).toMatchObject({ email_sent: true });
    expect((await one(a)).expires_at).toBe(grant.expires_at);
    const [notice] = await w.db
      .select()
      .from(schema.notification)
      .where(eq(schema.notification.audience_user_id, userId));
    expect(notice?.expires_at).toBe(grant.expires_at);
    const sent = apiQueued.filter((j) => (j.payload as { to: string }).to === a);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.payload).toMatchObject({ text: expect.stringContaining("UTC") });
  });

  test("a seven-day invitation issued before the change keeps its deadline on resend", async () => {
    const a = fresh("legacy");
    w.clock.now = new Date(Date.now() - 5 * 86_400_000);
    await register(a);
    await membersInvite(a, "admin");
    const grant = await one(a);
    const expires = new Date(w.clock.now.getTime() + 7 * 86_400_000).toISOString();
    await w.db
      .update(schema.org_invite)
      .set({ expires_at: expires })
      .where(eq(schema.org_invite.id, grant.id));
    expect((await apiAs("admin", "POST", `invites/${grant.id}/resend`)).status).toBe(200);
    expect(Date.parse((await one(a)).expires_at)).toBe(Date.parse(expires));
    const sent = apiQueued.filter((j) => (j.payload as { to: string }).to === a);
    expect(sent).toHaveLength(1);
    const reminder = emailJob.schema.parse(sent[0]?.payload);
    expect(reminder.membership?.id).toBe(grant.id);
    expect(reminder.membership?.expiresAt).toBe((await one(a)).expires_at);
  });

  test("a resend cannot revive an expired Members link", async () => {
    const a = fresh("expired");
    w.clock.now = new Date(Date.now() - 30 * 86_400_000);
    await membersInvite(a, "admin");
    const grant = await one(a);
    expect((await apiAs("admin", "POST", `invites/${grant.id}/resend`)).status).toBe(400);
    expect((await one(a)).expires_at).toBe(grant.expires_at);
  });

  test("a Members email still offers the verified higher role after joining the room", async () => {
    const a = fresh("by-hash");
    w.clock.now = new Date();
    await addToRoom(a);
    await register(a);
    const sent = await apiAs("admin", "POST", `orgs/${w.orgId}/invites`, {
      email: a,
      role: "billing",
    });
    expect(sent.status).toBe(200);
    const hash = new URL(
      ((await sent.json()) as { invite_url: string }).invite_url,
    ).searchParams.get("h");
    expect((await acceptRoom(roomToken(a))).status).toBe(200);
    const pending = await apiAs("joiner", "GET", "me/invites");
    expect(pending.headers.get("cache-control")).toContain("no-store");
    expect(await pending.json()).toMatchObject([
      { org_id: w.orgId, role: "billing", current_role: "member", type: "org" },
    ]);
    const inspect = await apiAs("joiner", "GET", `me/invites/by-hash?h=${hash}`);
    expect(await inspect.json()).toMatchObject({
      status: "pending",
      is_member: true,
      current_role: "member",
      role: "billing",
    });
    expect(inspect.headers.get("cache-control")).toContain("no-store");
    const probe = await apiAs(
      "joiner",
      "GET",
      `auth/invite-status?email=${encodeURIComponent(a)}&h=${hash}`,
    );
    const status = await probe.json();
    expect(status).toMatchObject({ status: "pending", role: "billing" });
    expect(status).not.toHaveProperty("current_role");
    expect(probe.headers.get("cache-control")).toContain("no-store");
    expect(await joinedAs(a)).toBe("member");
    const accept = () =>
      apiAs("joiner", "POST", "me/invites/accept-by-hash", { hash, claimed_role: "billing" });
    expect((await accept()).status).toBe(200);
    expect(await joinedAs(a)).toBe("billing");
    expect(
      await (await apiAs("joiner", "GET", `me/invites/by-hash?h=${hash}`)).json(),
    ).toMatchObject({
      status: "accepted",
      is_member: true,
    });
    expect(await (await accept()).json()).toMatchObject({ status: "already_member" });
  });

  for (const role of ["admin", "billing"]) {
    test(`accepting ${role} first allows label edits without taking up the separate room grant`, async () => {
      const a = fresh("labels");
      w.clock.now = new Date();
      const user = await register(a);
      const row = await addToRoom(a);
      const token = roomToken(a);
      await membersInvite(a, role);
      const invitation = await one(a, "membership");
      expect((await apiAs("joiner", "POST", `me/invites/${invitation.id}/accept`)).status).toBe(
        200,
      );
      const room = await one(a, "room");
      const view = async () =>
        K.RoomPage.parse((await call(w, "GET", `${C()}/room`, "joiner" as "admin")).data);
      const save = () =>
        call(w, "POST", `${C()}/room/me/labels`, "joiner" as "admin", {
          labels: ["rollout"],
          other: null,
        });
      const before = await view();
      expect(before.people.find((p) => p.app_user_id === user)).toMatchObject({
        id: row,
        room: "by_role",
        labels: ["it_security"],
        may_relabel: true,
      });
      expect((await save()).status).toBe(200);
      expect(before.me?.labels_question).toBe(true);
      expect((await view()).me?.labels_question).toBe(false);
      // Nobody needs to accept the room link to keep their labels on the account.
      if (role === "billing") w.clock.now = new Date(w.clock.now.getTime() + 31 * 86_400_000);
      expect((await view()).people.find((p) => p.app_user_id === user)).toMatchObject({
        id: row,
        room: "by_role",
        labels: ["rollout"],
        org_role: role,
      });
      expect((await save()).status).toBe(200);
      expect(await one(a, "room")).toEqual(room);
      expect(accountsEmails(a)).toHaveLength(1);
      expect(await joinedAs(a)).toBe(role);
      expect(
        (await apiAs("admin", "PATCH", `orgs/${w.orgId}/members/${user}`, { role: "member" }))
          .status,
      ).toBe(200);
      expect((await call(w, "GET", `${C()}/room`, "joiner" as "admin")).status).toBe(403);
      expect((await acceptRoom(token)).status).toBe(role === "admin" ? 200 : 404);
      if (role === "admin") {
        expect((await view()).people.find((p) => p.app_user_id === user)).toMatchObject({
          room: "by_invite",
          labels: ["rollout"],
        });
      }
    });
  }

  test("an expired, unclaimed room offer supplies no labels to an admin invited later", async () => {
    const email = fresh("later");
    w.clock.now = new Date(Date.now() - 31 * 86_400_000);
    await addToRoom(email);
    const token = roomToken(email);
    w.clock.now = new Date();
    const user = await register(email);
    await membersInvite(email, "admin");
    const grant = await one(email, "membership");
    expect((await apiAs("joiner", "POST", `me/invites/${grant.id}/accept`)).status).toBe(200);
    const view = K.RoomPage.parse((await call(w, "GET", `${C()}/room`, "joiner" as "admin")).data);
    expect(view.people.find((p) => p.app_user_id === user)).toMatchObject({
      room: "by_role",
      labels: [],
      other: null,
      invited_by: null,
      invited_at: null,
    });
    expect(view.me?.labels_question).toBe(false);
    const save = await call(w, "POST", `${C()}/room/me/labels`, "joiner" as "admin", {
      labels: ["rollout"],
      other: null,
    });
    expect(save.status).toBe(200);
    expect(save.data).toMatchObject({ labels: ["rollout"], invited_by: null, invited_at: null });
    expect((await acceptRoom(token)).status).toBe(404);
  });

  test("a label edit for an account member cannot transfer a pending link to a recycled address", async () => {
    const email = fresh("recycled");
    w.clock.now = new Date();
    const user = await register(email);
    const id = await addToRoom(email);
    const token = roomToken(email);
    await membersInvite(email, "billing");
    const invitation = await one(email, "membership");
    expect((await apiAs("joiner", "POST", `me/invites/${invitation.id}/accept`)).status).toBe(200);
    const edit = await call(w, "POST", `${C()}/room/people`, "admin", {
      email,
      name: "Kamer Lid",
      labels: ["privacy_ai"],
      other: null,
      labels_only: { person_id: id, app_user_id: user },
    });
    expect(edit.status).toBe(200);
    expect(edit.data).toMatchObject({
      status: "updated",
      email_sent: false,
      person: { labels: ["privacy_ai"] },
    });
    const job = sendEmail.schema.parse(accountsEmails(email)[0]);
    if (!job.delivery) throw new Error("Missing room delivery check");
    expect(await canDeliverAccountMail(w.db, job.delivery, email, w.clock.now)).toBe(true);
    const next = fresh("moved");
    const actor = w.people["joiner" as "admin"].directusUserId;
    await w.db.update(schema.auth_user).set({ email: next }).where(eq(schema.auth_user.id, actor));
    await w.db
      .update(schema.directus_users)
      .set({ email: next })
      .where(eq(schema.directus_users.id, actor));
    await recipient(email);
    expect(await canDeliverAccountMail(w.db, job.delivery, email, w.clock.now)).toBe(false);
    expect((await acceptRoom(token)).status).toBe(404);
    expect(await one(email, "room")).toMatchObject({ accepted_at: null });
    const [bound] = await w.db
      .select()
      .from(schema.account_room_person)
      .where(eq(schema.account_room_person.id, id));
    expect(bound).toMatchObject({ appUserId: user, labels: ["privacy_ai"] });
  });

  test("a separate Members link can be accepted explicitly after joining the room on day 29", async () => {
    const a = fresh("explicit");
    w.clock.now = new Date(Date.now() - 29 * 86_400_000);
    await addToRoom(a);
    await register(a);
    await membersInvite(a, "admin");
    const grant = await one(a, "membership");
    expect((await acceptRoom(roomToken(a))).status).toBe(200);
    expect(await joinedAs(a)).toBe("member");
    expect((await apiAs("joiner", "POST", `me/invites/${grant.id}/accept`)).status).toBe(200);
    expect(await joinedAs(a)).toBe("admin");
    expect((await apiAs("joiner", "POST", `me/invites/${grant.id}/accept`)).status).toBe(400);
  });

  test("onboarding and ordinary invite endpoints cannot consume or resend a room grant or signer hold", async () => {
    const a = fresh("conditional");
    w.clock.now = new Date();
    const doc = await pushed();
    await register(a);
    await names(doc.id, a);
    await addToRoom(a);
    const grants = await waiting(a);
    expect(grants).toHaveLength(2);
    expect(await (await apiAs("joiner", "GET", "me/invites")).json()).toEqual([]);
    for (const grant of grants) {
      expect((await apiAs("joiner", "POST", `me/invites/${grant.id}/accept`)).status).toBe(404);
      expect((await apiAs("admin", "POST", `invites/${grant.id}/resend`)).status).toBe(404);
    }
    expect((await apiAs("joiner", "POST", "onboarding/complete", {})).status).toBe(200);
    expect(await joinedAs(a)).toBeUndefined();
    expect(await waiting(a)).toHaveLength(2);
  });

  test("an invitation cannot be both accepted and revoked in a race", async () => {
    const a = fresh("race");
    w.clock.now = new Date();
    await register(a);
    await membersInvite(a, "member");
    const grant = await one(a);
    const [accept, revoke] = await Promise.all([
      apiAs("joiner", "POST", `me/invites/${grant.id}/accept`),
      apiAs("admin", "DELETE", `invites/${grant.id}`),
    ]);
    const [final] = await w.db
      .select()
      .from(schema.org_invite)
      .where(eq(schema.org_invite.id, grant.id));
    expect([accept, revoke].filter((r) => r.ok)).toHaveLength(1);
    expect(Boolean(final?.accepted_at)).toBe(accept.ok);
    expect(Boolean(final?.deleted_at)).toBe(revoke.ok);
    expect(Boolean(await joinedAs(a))).toBe(accept.ok);
  });

  test("regaining plain membership does not bring back removed room access", async () => {
    const a = fresh("rejoin");
    w.clock.now = new Date();
    const user = await register(a);
    await addToRoom(a);
    const token = roomToken(a);
    expect((await acceptRoom(token)).status).toBe(200);
    expect((await apiAs("admin", "DELETE", `orgs/${w.orgId}/members/${user}`)).status).toBe(200);
    await membersInvite(a, "member");
    const grant = await one(a);
    expect((await apiAs("joiner", "POST", `me/invites/${grant.id}/accept`)).status).toBe(200);
    expect((await apiAs("joiner", "GET", `orgs/${w.orgId}/account/room`)).status).toBe(403);
    expect((await acceptRoom(token)).status).toBe(404);
  });

  test("a later role change closes the old invitation and its notification", async () => {
    const a = fresh("role");
    w.clock.now = new Date();
    const user = await register(a);
    await addToRoom(a);
    await membersInvite(a, "admin");
    const grant = await one(a, "membership");
    expect((await acceptRoom(roomToken(a))).status).toBe(200);
    expect(
      (await apiAs("admin", "PATCH", `orgs/${w.orgId}/members/${user}`, { role: "billing" }))
        .status,
    ).toBe(200);
    expect((await apiAs("joiner", "POST", `me/invites/${grant.id}/accept`)).status).toBe(404);
    expect(await joinedAs(a)).toBe("billing");
    const notices = await w.db
      .select()
      .from(schema.notification)
      .where(
        and(
          eq(schema.notification.audience_user_id, user),
          eq(schema.notification.event_code, "INVITE_RECEIVED"),
        ),
      );
    expect(notices).toHaveLength(1);
    expect(notices[0]?.read_at).toBeTruthy();
  });

  test("an admin with an unverified identity can neither issue nor promote", async () => {
    const id = w.people.admin.directusUserId;
    w.clock.now = new Date();
    const pending = fresh("requires-verification");
    await membersInvite(pending, "billing");
    const grant = await one(pending);
    const verified = async (emailVerified: boolean) =>
      w.db.update(schema.auth_user).set({ emailVerified }).where(eq(schema.auth_user.id, id));
    await verified(false);
    try {
      const a = fresh("unverified");
      expect((await apiAs("admin", "POST", `invites/${grant.id}/resend`)).status).toBe(403);
      expect((await apiAs("admin", "DELETE", `invites/${grant.id}`)).status).toBe(403);
      expect(
        (await apiAs("admin", "POST", `orgs/${w.orgId}/invites`, { email: a, role: "admin" }))
          .status,
      ).toBe(403);
      expect(
        (
          await apiAs("admin", "PATCH", `orgs/${w.orgId}/members/${w.people.member.appUserId}`, {
            role: "admin",
          })
        ).status,
      ).toBe(403);
      expect(await waiting(a)).toHaveLength(0);
    } finally {
      await verified(true);
    }
  });

  test("a fresh Members invitation never revives a lapsed room link", async () => {
    const a = fresh("a");
    await addToRoom(a);
    const token = roomToken(a);
    w.clock.now = new Date(w.clock.now.getTime() + 30 * 86_400_000);
    await membersInvite(a, "admin");
    await recipient(a);
    expect((await acceptRoom(token)).status).toBe(404);
    expect(await joinedAs(a)).toBeUndefined();
  });

  test("parallel Members sends create one ordinary invitation, with the same role on every link", async () => {
    const a = fresh("a");
    await addToRoom(a);
    const responses = await Promise.all([membersInvite(a, "member"), membersInvite(a, "admin")]);
    expect(responses.map((r) => r.status).sort()).toEqual(["already_invited", "invited"]);
    expect(membersEmails(a)).toHaveLength(1);
    const granted = await one(a, "membership");
    for (const response of responses)
      expect(new URL(response.invite_url).searchParams.get("role")).toBe(granted.role);
  });

  test("invited from Members, then brought into the room and taken out (an order that already worked): the Members invitation stays", async () => {
    const a = fresh("a");
    await membersInvite(a, "member");
    const members = await one(a);
    const row = await addToRoom(a);
    expect((await one(a, "membership")).id).toBe(members.id);
    await takeOutOfRoom(row);
    expect((await one(a)).id).toBe(members.id);
    expect(membersEmails(a)).toHaveLength(1);
  });

  test("named, in the room, then invited from Members: neither the room nor a new signer withdraws it", async () => {
    const [a, b] = [fresh("a"), fresh("b")];
    const doc = await pushed();
    await names(doc.id, a);
    const row = await addToRoom(a);
    await membersInvite(a, "member");
    const members = await one(a, "membership");
    await takeOutOfRoom(row);
    await names(doc.id, b);
    expect((await one(a)).id).toBe(members.id);
  });
  test("through buildApp: named, then invited from Members, a fresh invitation in the admin's role", async () => {
    // buildApp's Members route keeps real time: the naming is made now too.
    w.clock.now = new Date(Math.max(Date.now(), w.clock.now.getTime()));
    const a = fresh("a");
    const doc = await pushed();
    await names(doc.id, a);
    const naming = await one(a);
    const r = await api.request(`/api/v2/orgs/${w.orgId}/invites`, {
      method: "POST",
      headers: { "x-as": "admin", "content-type": "application/json" },
      body: JSON.stringify({ email: a, role: "member" }),
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: "invited", email_sent: true });
    const members = await one(a);
    expect([members.id === naming.id, members.role]).toEqual([false, "member"]);
    expect(apiQueued.filter((j) => (j.payload as { to?: string }).to === a)).toHaveLength(1);
  });

  test("named, and the naming's invitation taken up before the Members invite runs: already a member, nothing sent", async () => {
    const a = fresh("a");
    const doc = await pushed();
    await names(doc.id, a);
    const naming = await one(a);
    const nowIso = w.clock.now.toISOString();
    const user = await register(a);
    await w.db.insert(schema.org_membership).values({
      id: newId(),
      org_id: w.orgId,
      user_id: user,
      role: naming.role,
    });
    await w.db
      .update(schema.org_invite)
      .set({ accepted_at: nowIso })
      .where(eq(schema.org_invite.id, naming.id));
    expect(await membersInvite(a, "member")).toMatchObject({
      status: "already_member",
      email_sent: false,
    });
    const rows = await w.db
      .select()
      .from(schema.org_invite)
      .where(and(eq(schema.org_invite.org_id, w.orgId), eq(schema.org_invite.email, a)));
    expect(rows.map((r) => r.id)).toEqual([naming.id]);
    expect(membersEmails(a)).toHaveLength(0);
  });

  test("replacement racing with a Members invitation cannot lose the new invitation", async () => {
    const a = fresh("a");
    const doc = await pushed();
    await names(doc.id, a);
    const [answer] = await Promise.all([membersInvite(a, "member"), names(doc.id, fresh("b"))]);
    expect(answer).toMatchObject({ status: "invited", email_sent: true });
    expect(await one(a)).toMatchObject({ role: "member", purpose: "membership" });
    expect(membersEmails(a)).toHaveLength(1);
  });
});
