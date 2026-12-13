import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore, DrizzleStaffAudit } from "@dembrane/access";
import { ensureUser, staffKeyClaims } from "@dembrane/accounts";
import { LocalMedia } from "@dembrane/audio";
import { createBilling, FakeMollie } from "@dembrane/billing";
import { loadConfig, publicValues } from "@dembrane/config";
import { newId } from "@dembrane/core";
import { createDb, migrate, schema } from "@dembrane/db";
import { carryOverStaffGrants } from "@dembrane/db/testing";
import { fakeModels } from "@dembrane/llm";
import { MemoryMailer, StreamRouterMailer } from "@dembrane/mail";
import { Notifier } from "@dembrane/notifications";
import { createLogger, initTracing } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { runCommunicationsTick } from "@dembrane/staff";
import { FilesystemStorage } from "@dembrane/storage";
import { FakeTranscriber } from "@dembrane/transcription";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { buildApp } from "../src/app";
import type { Deps } from "../src/deps";
import { principalLookup } from "../src/principals";
import { sessionIds } from "./staff-key-fixture";

// The staff dashboard's routes, called through the whole app as main.ts wires it: the
// session middleware, the real principal lookup and every route mounted in buildApp. Only
// Better Auth's session read is replaced: it names the signed-in user (and, for a staff API
// key, its user agent) from test headers, so the test writes no sessions. The language model
// is a fake that answers the two support translation prompts.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const DB = `staff_dashboard_routes_${process.pid}`;

const ROUTES = [
  "/api/v2/admin/overview",
  "/api/v2/admin/triage",
  "/api/v2/admin/views",
  "/api/v2/admin/fields",
  "/api/v2/admin/crm/organisations",
  "/api/v2/admin/crm/deals",
  "/api/v2/admin/crm/quotes",
  "/api/v2/admin/crm/people",
  "/api/v2/admin/shared-workspaces",
  "/api/v2/admin/billing/metrics",
  "/api/v2/admin/billing/invoices",
  "/api/v2/admin/partners-prm/directory",
  "/api/v2/admin/governance/staff-roster",
  "/api/v2/admin/training/offerings",
  "/api/v2/admin/support/macros",
];

run("staff dashboard routes through buildApp", () => {
  setDefaultTimeout(60_000);
  let app: ReturnType<typeof buildApp>;
  let base: Deps;
  let close: () => Promise<void>;
  const users = {} as Record<"staff" | "customer", string>;

  const get = (path: string, as?: string, agent?: string) =>
    app.request(path, {
      headers: { ...(as && { "x-test-user": as }), ...(agent && { "x-test-agent": agent }) },
    });
  const send = (method: "POST" | "PUT", path: string, as: string, body: unknown) =>
    app.request(path, {
      method,
      headers: { "x-test-user": as, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  // A staff API key that may only open tickets and add notes (sam's key), as its session's
  // user agent carries it (packages/accounts/src/staff-key.ts).
  const SUPPORT_OPEN_KEY = "staff-api-key:sam|scope=staff:support_open";

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.unsafe(`create database ${DB}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${DB}`;
    await migrate(url, { appEnv: "test" });
    const database = createDb({ url, poolMax: 4 });
    const db = database.db;
    const logger = createLogger(
      { service: "t", release: "r", env: "test", level: "error" },
      new Writable({ write: (_c, _e, cb) => cb() }),
    );
    const nowIso = new Date().toISOString();
    const role = newId();
    await db.insert(schema.directus_roles).values({ id: role, name: "Administrator" });
    const person = async (email: string, name: string, directusRoleId?: string) => {
      const u = await db.transaction((tx) =>
        ensureUser(tx, {
          email,
          name,
          passwordHash: null,
          nowIso,
          ...(directusRoleId && { directusRoleId }),
        }),
      );
      return u.userId;
    };
    users.staff = await person("staff@example.test", "Sam Staff", role);
    users.customer = await person("pat@example.test", "Pat Rivers");
    // Staff who existed before named grants, as migration 0084 wrote them down.
    await carryOverStaffGrants(db);
    const sessionId = sessionIds(db);

    const loaded = loadConfig({
      APP_ENV: "test",
      DATABASE_URL: url,
      AUTH_SECRET: "s".repeat(48),
      INVITE_HASH_SECRET: "i".repeat(32),
    });
    const mailer = new MemoryMailer();
    const root = mkdtempSync(join(tmpdir(), "echo-staff-routes-"));
    // Answers the thread prompt with each message id it was sent, and the reply prompt in Dutch.
    const models = fakeModels({
      text: (prompt) => {
        const textOf = (role: "system" | "user") =>
          prompt
            .filter((m) => m.role === role)
            .map((m) =>
              typeof m.content === "string"
                ? m.content
                : m.content.map((part) => (part.type === "text" ? part.text : "")).join(""),
            )
            .join("\n");
        const system = textOf("system");
        if (system.includes("outbound support replies"))
          return JSON.stringify({
            translated_body: "Bedankt, we kijken ernaar.",
            back_translation_en: "Thanks, we are looking into it.",
            target_language_code: "nl",
            target_language_name: "Dutch",
          });
        if (system.includes("customer support tickets")) {
          const sent = JSON.parse(textOf("user")) as { messages: { id: string }[] };
          return JSON.stringify({
            detected_language_code: "nl",
            detected_language_name: "Dutch",
            subject_en: "The export does not work",
            messages: sent.messages.map((m) => ({ id: m.id, text_en: "The export fails." })),
          });
        }
        throw new Error("no other model calls in the staff dashboard test");
      },
    });
    const auth = {
      handler: async () => new Response("auth"),
      api: {
        getSession: async ({ headers }: { headers: Headers }) => {
          const id = headers.get("x-test-user");
          if (!id) return null;
          const userAgent = headers.get("x-test-agent");
          return {
            user: { id, twoFactorEnabled: true },
            session: {
              id: await sessionId(id, headers.get("x-test-agent")),
              held: false,
              userAgent,
              // A staff sign-in that passed the authenticator code, unless a test says otherwise.
              secondFactor: headers.get("x-test-second-factor") !== "0",
              createdAt: new Date(headers.get("x-test-signed-in-at") ?? Date.now()),
            },
          };
        },
      },
    } as unknown as Deps["auth"];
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
      models,
      queue: { enqueue: async () => null } as unknown as Deps["queue"],
      deliverWebhook: async () => ({ status: 200, text: "" }),
      identity: {} as Deps["identity"],
      notifier: new Notifier(db, logger),
      limiter: new RateLimiter(new MemoryRateCounter()),
      jobs: { enqueue: async () => null } as unknown as Deps["jobs"],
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
    base = deps;
    app = buildApp(deps);
    close = async () => {
      await database.close();
      const b = postgres(admin as string, { max: 1, onnotice: () => {} });
      await b.unsafe(`drop database if exists ${DB} with (force)`);
      await b.end();
    };
  });

  afterAll(async () => {
    await close?.();
  });

  test.each(ROUTES)("%s answers staff with 200", async (path) => {
    const res = await get(path, users.staff);
    expect({ path, status: res.status }).toEqual({ path, status: 200 });
  });

  test.each(ROUTES)("%s refuses a signed-in customer", async (path) => {
    const res = await get(path, users.customer);
    expect([401, 403]).toContain(res.status);
  });

  test.each(ROUTES)("%s refuses an anonymous caller", async (path) => {
    const res = await get(path);
    expect([401, 403]).toContain(res.status);
  });

  test("an anonymous caller gets 401 on the overview", async () => {
    expect((await get("/api/v2/admin/overview")).status).toBe(401);
  });

  test("the narrow key reads as staff:support_open only", () => {
    expect(staffKeyClaims(SUPPORT_OPEN_KEY, new Date())?.scope).toEqual(["staff:support_open"]);
  });

  test.each(["/api/v2/admin/overview", "/api/v2/admin/triage"])(
    "%s refuses a staff key scoped to staff:support_open",
    async (path) => {
      const res = await get(path, users.staff, SUPPORT_OPEN_KEY);
      expect(res.status).toBe(403);
    },
  );

  test("seeded legacy fields take a value with an external reference", async () => {
    const seeded = await send("POST", "/api/v2/admin/fields/seed-legacy", users.staff, {});
    expect(seeded.status).toBe(200);
    const { fields } = (await seeded.json()) as {
      fields: { id: string; object_key: string; slug: string }[];
    };
    const sector = fields.find((f) => f.object_key === "organisation" && f.slug === "sector");
    expect(sector).toBeDefined();
    const entity = newId();
    const put = await send(
      "PUT",
      `/api/v2/admin/field-values/${sector?.id}/${entity}`,
      users.staff,
      { value: "Public sector", external_ref: "attio:rec_123" },
    );
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({
      entity_id: entity,
      value: "Public sector",
      external_ref: "attio:rec_123",
      slug: "sector",
    });
  });

  test("staff translate a ticket thread and a reply", async () => {
    const opened = await send("POST", "/api/v2/admin/support/tickets", users.staff, {
      requester_email: "pat@example.test",
      subject: "De export werkt niet",
      body: "De export mislukt.",
    });
    expect(opened.status).toBeLessThan(300);
    const { id } = (await opened.json()) as { id: string };

    const thread = await send(
      "POST",
      `/api/v2/admin/support/tickets/${id}/translate-thread`,
      users.staff,
      {},
    );
    expect(thread.status).toBe(200);
    const translated = (await thread.json()) as {
      from_cache: boolean;
      cached: { detected_language_code: string; messages_en: Record<string, string> };
    };
    expect(translated.from_cache).toBe(false);
    expect(translated.cached.detected_language_code).toBe("nl");
    expect(Object.values(translated.cached.messages_en)).toContain("The export fails.");

    const again = await send(
      "POST",
      `/api/v2/admin/support/tickets/${id}/translate-thread`,
      users.staff,
      {},
    );
    expect(((await again.json()) as { from_cache: boolean }).from_cache).toBe(true);

    const reply = await send(
      "POST",
      `/api/v2/admin/support/tickets/${id}/translate-reply`,
      users.staff,
      { body: "Thanks, we are looking into it." },
    );
    expect(reply.status).toBe(200);
    expect(await reply.json()).toMatchObject({
      translated_body: "Bedankt, we kijken ernaar.",
      target_language_code: "nl",
    });
  });

  test("a deployment has a broadcast stream only with a broadcast sender of its own", async () => {
    // The same app as a deployed environment builds it: no local stand-in for the sender.
    const configured = async (mail: Partial<Deps["config"]["mail"]>) => {
      const deployed = buildApp({
        ...base,
        config: {
          ...base.config,
          app: { ...base.config.app, env: "staging" },
          mail: {
            ...base.config.mail,
            suppressionHmacKey: "h".repeat(32),
            unsubscribeSecret: "u".repeat(32),
            webhookSecret: "w".repeat(32),
            ...mail,
          },
        },
      });
      const res = await deployed.request("/api/v2/admin/communications/deliverability", {
        headers: { "x-test-user": users.staff },
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { broadcastStreamConfigured: boolean })
        .broadcastStreamConfigured;
    };
    const sender = {
      broadcastProvider: "sendgrid",
      broadcastFromEmail: "updates@updates.example.test",
      broadcastSendgridApiKey: "broadcast-key",
    } as const;
    // The transactional sender alone never carries a campaign: there is no stream.
    expect(await configured({ sendgridApiKey: "transactional-key" })).toBe(false);
    expect(await configured(sender)).toBe(true);
    // Half set up is not set up: no provider, no address, or no key it may use.
    expect(await configured({ ...sender, broadcastProvider: "none" })).toBe(false);
    expect(await configured({ ...sender, broadcastFromEmail: undefined })).toBe(false);
    expect(await configured({ ...sender, broadcastSendgridApiKey: undefined })).toBe(false);
    // The transactional key is borrowed only for an address on another domain.
    const borrowed = { ...sender, broadcastSendgridApiKey: undefined, sendgridApiKey: "t-key" };
    expect(await configured(borrowed)).toBe(true);
    expect(await configured({ ...borrowed, broadcastFromEmail: "updates@dembrane.com" })).toBe(
      false,
    );
    // Local and test keep their stand-in: the stream is there without a sender.
    const local = await app.request("/api/v2/admin/communications/deliverability", {
      headers: { "x-test-user": users.staff },
    });
    expect(await local.json()).toMatchObject({ broadcastStreamConfigured: true });
  });

  test("a deal won in the CRM starts the offer signed flow; a loaded or edited won deal does not", async () => {
    // The deal routes (accounts) write what the flow's trigger (staff) reads, and the two
    // packages share no code. Here they meet, through the app as it is wired.
    const db = base.db;
    const orgId = newId();
    await db
      .insert(schema.org)
      .values({ id: orgId, name: "Gemeente Meppel", account_stage: "customer" });
    await db
      .update(schema.auth_user)
      .set({ emailVerified: true })
      .where(eq(schema.auth_user.id, users.customer));
    const [pat] = await db
      .select({ id: schema.app_user.id })
      .from(schema.app_user)
      .where(eq(schema.app_user.directus_user_id, users.customer));
    await db
      .insert(schema.org_membership)
      .values({ id: newId(), org_id: orgId, user_id: pat?.id as string, role: "owner" });
    const flowIs = (active: boolean) =>
      db
        .update(schema.email_flow)
        .set({ active, ...(active && { activatedAt: new Date(Date.now() - 60_000) }) })
        .where(eq(schema.email_flow.slug, "offer-signed-rollout"));
    const tick = () =>
      runCommunicationsTick({
        db,
        mailer: new StreamRouterMailer({
          transactional: new MemoryMailer(),
          allowDevFallback: true,
        }),
        secrets: {
          suppressionHmacKey: "h".repeat(32),
          unsubscribeSecret: "u".repeat(32),
          webhookSecret: "w".repeat(32),
        },
        apiPublicUrl: "https://api.test",
        dashboardUrl: "https://dashboard.test",
        now: () => new Date(),
        sendingEnabled: true,
      });
    const enrolled = async () =>
      (
        await db
          .select({
            deal: schema.email_flow_enrollment.triggerEntityId,
            to: schema.email_flow_enrollment.recipientEmail,
          })
          .from(schema.email_flow_enrollment)
      ).map((e) => [e.deal, e.to]);
    const patch = (dealId: string, body: unknown) =>
      app.request(`/api/v2/admin/crm/deals/${dealId}`, {
        method: "PATCH",
        headers: { "x-test-user": users.staff, "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    await flowIs(true);
    try {
      // A deal won years ago, loaded straight into the table, then edited in the CRM: its
      // row is as new as a row gets, and nobody won anything.
      const loaded = newId();
      const then = new Date("2024-03-15T09:00:00.000Z");
      await db.insert(schema.account_deal).values({
        id: loaded,
        orgId,
        name: "Jaarplan 2024",
        stage: "won",
        createdAt: then,
        updatedAt: then,
      });
      expect((await patch(loaded, { notes: "Renewed by phone", stage: "won" })).status).toBe(200);
      expect((await tick()).enrolled).toBe(0);
      expect(await enrolled()).toEqual([]);

      // A deal moved to won in the CRM: the organisation's owner is enrolled, for that deal.
      const created = await send("POST", "/api/v2/admin/crm/deals", users.staff, {
        org_id: orgId,
        name: "Jaarplan 2027",
        stage: "negotiation",
      });
      expect(created.status).toBe(201);
      const { deal } = (await created.json()) as { deal: { id: string } };
      expect((await tick()).enrolled).toBe(0);
      expect((await patch(deal.id, { stage: "won" })).status).toBe(200);
      expect((await tick()).enrolled).toBe(1);
      expect((await tick()).enrolled).toBe(0);
      expect(await enrolled()).toEqual([[deal.id, "pat@example.test"]]);
    } finally {
      await flowIs(false);
    }
  });
});
