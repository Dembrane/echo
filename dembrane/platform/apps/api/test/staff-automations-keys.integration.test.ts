import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore, DrizzleStaffAudit } from "@dembrane/access";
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
import { AUTOMATIONS, hashStaffKey } from "@dembrane/staff";
import { FilesystemStorage } from "@dembrane/storage";
import { FakeTranscriber } from "@dembrane/transcription";
import postgres from "postgres";
import { buildApp } from "../src/app";
import type { Deps } from "../src/deps";
import { principalLookup } from "../src/principals";
import { sessionIds } from "./staff-key-fixture";

// Staff automations and hashed staff API keys through the whole app as main.ts wires it: the
// real session middleware, the real principal lookup and every route in buildApp. Better
// Auth's session read is the one thing replaced: it names the signed-in person from a test
// header, so the test writes no sessions. A `dmb_sk_` key is presented the way a client
// presents it, as a bearer token, and no header vouches for it.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const DB = `staff_automations_keys_${process.pid}`;

const A = "/api/v2/admin/automations";
const R = "/api/v2/admin/automation-runs";
const K = "/api/v2/admin/governance/staff-keys";

run("staff automations and API keys through buildApp", () => {
  setDefaultTimeout(60_000);
  let app: ReturnType<typeof buildApp>;
  let sql: postgres.Sql;
  let close: () => Promise<void>;
  const users = {} as Record<"staff" | "colleague" | "customer", string>;
  const mailer = new MemoryMailer();
  const enqueued: unknown[] = [];
  let role: string;

  /** A request as a signed-in person (`as`) or with a bearer token (`bearer`), never both. */
  const call = (
    method: string,
    path: string,
    who: { as?: string; bearer?: string; agent?: string } = {},
    body?: unknown,
  ) =>
    app.request(path, {
      method,
      headers: {
        ...(who.as && { "x-test-user": who.as }),
        ...(who.agent && { "x-test-agent": who.agent }),
        ...(who.bearer && { authorization: `Bearer ${who.bearer}` }),
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const mint = async (scopes: string[], extra: object = {}) => {
    const res = await call("POST", K, { as: users.staff }, { label: "Test key", scopes, ...extra });
    expect(res.status).toBe(201);
    return (await res.json()) as { key: { id: string; token_prefix: string }; raw_token: string };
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
      { service: "t", release: "r", env: "test", level: "error" },
      new Writable({ write: (_c, _e, cb) => cb() }),
    );
    const nowIso = new Date().toISOString();
    role = newId();
    await db.insert(schema.directus_roles).values({ id: role, name: "Administrator" });
    const person = async (email: string, name: string, directusRoleId?: string) =>
      (
        await db.transaction((tx) =>
          ensureUser(tx, {
            email,
            name,
            passwordHash: null,
            nowIso,
            ...(directusRoleId && { directusRoleId }),
          }),
        )
      ).userId;
    users.staff = await person("staff@example.test", "Sam Staff", role);
    users.colleague = await person("noor@example.test", "Noor van Dijk", role);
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
    const root = mkdtempSync(join(tmpdir(), "echo-staff-automations-"));
    const auth = {
      handler: async () => new Response("auth"),
      api: {
        getSession: async ({ headers }: { headers: Headers }) => {
          const id = headers.get("x-test-user");
          if (!id) return null;
          return {
            user: { id, twoFactorEnabled: true },
            session: {
              id: await sessionId(id, headers.get("x-test-agent")),
              held: false,
              userAgent: headers.get("x-test-agent"),
              // A staff sign-in that passed the authenticator code, unless a test says otherwise.
              secondFactor: headers.get("x-test-second-factor") !== "0",
              createdAt: new Date(headers.get("x-test-signed-in-at") ?? Date.now()),
            },
          };
        },
      },
    } as unknown as Deps["auth"];
    const queue = {
      enqueue: async (...args: unknown[]) => {
        enqueued.push(args[0]);
        return null;
      },
    } as unknown as Deps["queue"];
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
      identity: {} as Deps["identity"],
      notifier: new Notifier(db, logger),
      limiter: new RateLimiter(new MemoryRateCounter()),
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

  test("building the app writes nothing; the first request to the automations does", async () => {
    expect((await sql`select count(*)::int as n from automation_definition`)[0]?.n).toBe(0);
    expect((await call("GET", A)).status).toBe(401);
    expect((await call("GET", A, { as: users.customer })).status).toBe(403);
    expect((await sql`select count(*)::int as n from automation_definition`)[0]?.n).toBe(0);
    const res = await call("GET", A, { as: users.staff });
    expect(res.status).toBe(200);
    const { automations } = (await res.json()) as {
      automations: { slug: string; enabled: boolean; workflow_domain: string }[];
    };
    expect(automations.map((a) => a.slug).sort()).toEqual(AUTOMATIONS.map((a) => a.slug).sort());
    // Deployed, an automation waits for staff to switch it on.
    expect(automations.every((a) => !a.enabled)).toBe(true);
    expect(new Set(automations.map((a) => a.workflow_domain)).size).toBe(8);
    expect((await sql`select count(*)::int as n from automation_definition`)[0]?.n).toBe(
      AUTOMATIONS.length,
    );
  });

  test("a staff member's key signs in by its hash and acts with its scopes only", async () => {
    const { key, raw_token } = await mint(["staff:automations"]);
    const bearer = { bearer: raw_token };
    // In scope: read, switch, dry-run.
    expect((await call("GET", A, bearer)).status).toBe(200);
    expect((await call("GET", `${A}/support-sla-escalation`, bearer)).status).toBe(200);
    const dry = await call("POST", `${A}/support-sla-escalation/dry-run`, bearer, {});
    expect(dry.status).toBe(200);
    expect(await dry.json()).toMatchObject({
      run: { dry_run: true, status: "succeeded", actor_email: "staff@example.test" },
      impact: { summary: "No ticket needs a higher priority", affected_count: 0 },
    });
    // Out of scope: a live run, the audit log, billing, the keys themselves.
    expect((await call("POST", `${A}/support-sla-escalation/run`, bearer, {})).status).toBe(403);
    expect((await call("GET", "/api/v2/admin/governance/audit-events", bearer)).status).toBe(403);
    expect((await call("GET", "/api/v2/admin/billing-rollup", bearer)).status).toBe(403);
    expect((await call("GET", K, bearer)).status).toBe(403);
    // Each use is on the audit log under the staff member the key acts as.
    const [used] = await sql`select permission, action from staff_audit_event
      where staff_user_id = ${users.staff} and action = 'automation.dry_run'`;
    expect(used).toEqual({ permission: "staff:automations", action: "automation.dry_run" });
    const [row] =
      await sql`select token_hash, last_used_at from staff_api_key where id = ${key.id}`;
    expect(row?.token_hash).toBe(hashStaffKey(raw_token));
    expect(row?.last_used_at).toBeInstanceOf(Date);
  });

  test("a key with the run permission starts a live run and reads it; a key for customer accounts reads no run", async () => {
    const runner = { bearer: (await mint(["staff:automations_run"])).raw_token };
    const res = await call("POST", `${A}/accounting-mrr-monthly-snapshot/run`, runner, {});
    expect(res.status).toBe(201);
    const { run } = (await res.json()) as {
      run: { id: string; status: string; trigger_kind: string };
    };
    expect(run).toMatchObject({ status: "succeeded", trigger_kind: "manual" });
    // Whoever runs an automation reads what it did; changing one is another permission.
    expect((await call("GET", `${R}/${run.id}`, runner)).status).toBe(200);
    expect(
      (await call("PATCH", `${A}/support-sla-escalation`, runner, { enabled: true })).status,
    ).toBe(403);

    // The trace of that run holds the company's revenue. The scope a key gets when none is
    // named opens customer accounts, and with them no automation, run or trace.
    const accounts = {
      bearer: (await mint(["staff:accounts", "staff:workspaces", "staff:announcements"])).raw_token,
    };
    for (const path of [A, `${A}/accounting-mrr-monthly-snapshot`, R, `${R}/${run.id}`])
      expect([path, (await call("GET", path, accounts)).status]).toEqual([path, 403]);
    const proposal = {
      workflow_domain: "sales",
      title: "From a key for accounts",
      trigger_description: "Whenever.",
      desired_outcome: "A ticket nobody asked for.",
    };
    expect((await call("POST", `${A}/propose-new`, accounts, proposal)).status).toBe(403);
    // The audit log's reader reads runs too, and nothing else here.
    const auditor = { bearer: (await mint(["staff:audit"])).raw_token };
    const traced = await call("GET", `${R}/${run.id}`, auditor);
    expect(traced.status).toBe(200);
    expect(JSON.stringify(await traced.json())).toContain("mrr_cents");
    expect((await call("POST", `${A}/support-sla-escalation/dry-run`, auditor, {})).status).toBe(
      403,
    );
  });

  test("a key that may change automations switches none on without the permission to run them", async () => {
    const changer = { bearer: (await mint(["staff:automations"])).raw_token };
    const slug = "support-stale-ticket-nudge";
    const state = async () =>
      (
        await sql`select enabled, schedule_override, next_run_at from automation_definition
          where slug = ${slug}`
      )[0];
    const before = await state();
    expect(before).toMatchObject({ enabled: false, next_run_at: null });
    for (const body of [
      { enabled: true, schedule_override: "* * * * *" },
      { enabled: true },
      { schedule_override: "* * * * *" },
      { timezone: "UTC" },
    ])
      expect([body, (await call("PATCH", `${A}/${slug}`, changer, body)).status]).toEqual([
        body,
        403,
      ]);
    expect(await state()).toEqual(before);
    // With both permissions the same key switches it on; either key may switch it off.
    const both = { bearer: (await mint(["staff:automations", "staff:automations_run"])).raw_token };
    expect((await call("PATCH", `${A}/${slug}`, both, { enabled: true })).status).toBe(200);
    expect((await state())?.enabled).toBe(true);
    expect((await call("PATCH", `${A}/${slug}`, changer, { enabled: false })).status).toBe(200);
    expect(await state()).toEqual(before);
  });

  test("a key mints no key and revokes none, whatever it is", async () => {
    const { key, raw_token } = await mint(["staff:automations", "staff:accounts"]);
    const body = { label: "From a key", scopes: ["staff:automations"] };
    const refused = await call("POST", K, { bearer: raw_token }, body);
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { detail: string }).detail).toBe(
      "Staff API keys are minted from a signed-in staff session, never with a key",
    );
    expect((await call("POST", `${K}/${key.id}/revoke`, { bearer: raw_token })).status).toBe(403);
    // A key the CLI made, were its session to claim staff:grant, is refused the same way.
    const legacy = {
      as: users.staff,
      agent: "staff-api-key:old|scope=staff:grant,staff:automations",
    };
    expect((await call("GET", A, legacy)).status).toBe(200);
    expect((await call("POST", K, legacy, body)).status).toBe(403);
    // No scope a key may never hold, from a person either.
    for (const scope of [
      "staff:grant",
      "staff:support_join",
      "staff:privacy",
      "staff:communications_send",
    ])
      expect(
        (await call("POST", K, { as: users.staff }, { label: "Too much", scopes: [scope] })).status,
      ).toBe(403);
    expect((await call("POST", K, { as: users.customer }, body)).status).toBe(403);
    expect((await call("POST", K, {}, body)).status).toBe(401);
  });

  test("the key works only while its principal is staff, on every request", async () => {
    const { raw_token } = await mint(["staff:automations"], {
      principal_app_user_id: users.colleague,
    });
    const bearer = { bearer: raw_token };
    const status = async () => (await call("GET", A, bearer)).status;
    expect(await status()).toBe(200);
    // Demoted: the next request is nobody's.
    await sql`update directus_users set role = null where id = ${users.colleague}`;
    expect(await status()).toBe(401);
    await sql`update directus_users set role = ${role} where id = ${users.colleague}`;
    expect(await status()).toBe(200);
    for (const gone of ["suspended", "archived"]) {
      await sql`update directus_users set status = ${gone} where id = ${users.colleague}`;
      expect([gone, await status()]).toEqual([gone, 401]);
    }
    await sql`update directus_users set status = 'active' where id = ${users.colleague}`;
    expect(await status()).toBe(200);
  });

  test("revoked or expired, a key is nobody; so is a token that is no key", async () => {
    const revoked = await mint(["staff:automations"]);
    expect((await call("GET", A, { bearer: revoked.raw_token })).status).toBe(200);
    const res = await call("POST", `${K}/${revoked.key.id}/revoke`, { as: users.staff });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, revoked_at: expect.any(String) });
    expect((await call("GET", A, { bearer: revoked.raw_token })).status).toBe(401);

    const expired = await mint(["staff:automations"], { expires_in_days: 1 });
    await sql`update staff_api_key set expires_at = now() - interval '1 second' where id = ${expired.key.id}`;
    expect((await call("GET", A, { bearer: expired.raw_token })).status).toBe(401);

    for (const bogus of [
      `dmb_sk_${"0".repeat(64)}`,
      "dmb_sk_",
      `${revoked.raw_token}0`,
      `dmb_sk_${"x".repeat(500)}`,
    ])
      expect([bogus.slice(0, 20), (await call("GET", A, { bearer: bogus })).status]).toEqual([
        bogus.slice(0, 20),
        401,
      ]);
    // A key is never also a session: a header naming a person beside it changes nothing.
    expect(
      (await call("GET", K, { as: users.staff, bearer: `dmb_sk_${"0".repeat(64)}` })).status,
    ).toBe(401);
  });

  test("the list of keys shows prefix, scopes and status, and no key or hash", async () => {
    const res = await call("GET", K, { as: users.staff });
    expect(res.status).toBe(200);
    const text = await res.text();
    const { keys } = JSON.parse(text) as {
      keys: {
        token_prefix: string | null;
        legacy: boolean;
        status: string;
        principal_email: string;
      }[];
    };
    const issued = keys.filter((k) => !k.legacy);
    expect(issued.length).toBeGreaterThanOrEqual(6);
    expect(keys.filter((k) => k.legacy).every((k) => k.token_prefix === null)).toBe(true);
    expect(new Set(keys.map((k) => k.status))).toEqual(new Set(["active", "revoked", "expired"]));
    expect(issued.every((k) => /^dmb_sk_[0-9a-f]{8}$/.test(k.token_prefix ?? ""))).toBe(true);
    const hashes = (await sql`select token_hash from staff_api_key`).map(
      (r) => r.token_hash as string,
    );
    expect(hashes.length).toBe(issued.length);
    expect(hashes.some((h) => text.includes(h))).toBe(false);
    expect(res.headers.get("cache-control") ?? "").not.toContain("public");
  });

  test("a proposed change opens an internal ticket that waits on dembrane, is labelled, and mails nobody", async () => {
    const sent = mailer.sent.length;
    const queued = enqueued.length;
    const slug = "sales-offer-expiry-reminder";
    const res = await call(
      "POST",
      `${A}/${slug}/propose-change`,
      { as: users.staff },
      {
        title: "Warn two weeks ahead",
        description: "A week is too short for a council to decide.",
        change_type: "modify_logic",
        step_key: "find_offers",
      },
    );
    expect(res.status).toBe(201);
    const made = (await res.json()) as {
      ticket_id: string;
      ticket_number: number;
      subject: string;
    };
    expect(made.subject).toBe(`[Automation: ${slug}] Warn two weeks ahead`);
    const [ticket] = await sql`select number, kind, scope, status, source, category, org_id,
        requester_user_id, opened_by, sla_due_at, context -> 'automation' as automation
      from support_ticket where id = ${made.ticket_id}`;
    expect(ticket).toMatchObject({
      number: made.ticket_number,
      kind: "internal",
      scope: "internal",
      status: "waiting_on_dembrane",
      source: "staff",
      category: "idea",
      org_id: null,
      requester_user_id: null,
      opened_by: users.staff,
      sla_due_at: null,
      automation: {
        proposal_kind: "change",
        slug,
        workflow_domain: "sales",
        change_type: "modify_logic",
        step_key: "find_offers",
        source_file: "dembrane/platform/packages/staff/src/automations/registry.ts",
      },
    });
    expect(
      (
        await sql`select l.slug from support_ticket_label tl join support_label l on l.id = tl.label_id
          where tl.ticket_id = ${made.ticket_id} order by l.slug`
      ).map((r) => r.slug),
    ).toEqual(["automation", `automation:${slug}`]);
    const [message] = await sql`select body, from_staff, visibility from support_ticket_message
      where ticket_id = ${made.ticket_id}`;
    expect(message).toMatchObject({ from_staff: true, visibility: "public" });
    expect(String(message?.body)).toContain("A week is too short for a council to decide.");
    expect(String(message?.body)).toContain("1. `find_offers` (query)");
    // Nobody outside dembrane hears of it: no email, no notice queued for a requester.
    expect(mailer.sent.length).toBe(sent);
    expect(enqueued.length).toBe(queued);

    // It is in Triage and in the support inbox's waiting queue straight away.
    const triage = (await (
      await call("GET", "/api/v2/admin/triage", { as: users.staff })
    ).json()) as {
      items: { item_kind: string; item_id: string; title: string }[];
    };
    expect(triage.items.find((i) => i.item_id === made.ticket_id)).toMatchObject({
      item_kind: "ticket",
    });
    const inbox = (await (
      await call("GET", "/api/v2/admin/support/tickets?queue=waiting_on_dembrane", {
        as: users.staff,
      })
    ).json()) as { tickets: { id: string }[] };
    expect(inbox.tickets.map((t) => t.id)).toContain(made.ticket_id);
    // A second proposal for the same automation reuses its labels.
    expect(
      (
        await call(
          "POST",
          `${A}/${slug}/propose-change`,
          { as: users.staff },
          {
            title: "Switch it off in August",
            description: "Nobody signs in August.",
            change_type: "change_schedule",
          },
        )
      ).status,
    ).toBe(201);
    expect(
      (await sql`select count(*)::int as n from support_label where slug like 'automation%'`)[0]?.n,
    ).toBe(2);
  });

  test("a proposed new automation opens an internal ticket labelled automation:new", async () => {
    const res = await call(
      "POST",
      `${A}/propose-new`,
      { as: users.staff },
      {
        workflow_domain: "renewals",
        title: "Chase unsigned DPAs",
        trigger_description: "Every Monday morning.",
        desired_outcome: "A Triage item per DPA sent more than two weeks ago and not signed.",
      },
    );
    expect(res.status).toBe(201);
    const made = (await res.json()) as { ticket_id: string; subject: string };
    expect(made.subject).toBe("[New automation] Chase unsigned DPAs");
    const [ticket] =
      await sql`select kind, scope, status from support_ticket where id = ${made.ticket_id}`;
    expect(ticket).toEqual({ kind: "internal", scope: "internal", status: "waiting_on_dembrane" });
    expect(
      (
        await sql`select l.slug from support_ticket_label tl join support_label l on l.id = tl.label_id
          where tl.ticket_id = ${made.ticket_id} order by l.slug`
      ).map((r) => r.slug),
    ).toEqual(["automation", "automation:new"]);
  });

  test("support metrics carry the three cross-object series", async () => {
    const res = await call("GET", "/api/v2/admin/support/metrics", { as: users.staff });
    expect(res.status).toBe(200);
    const m = (await res.json()) as {
      months: unknown[];
      by_staff: unknown[];
      by_org: unknown[];
      sla_trend: {
        month: string;
        met: number;
        breached: number;
        opened: number;
        resolved: number;
      }[];
    };
    expect(m.months).toHaveLength(6);
    // Internal tickets, the proposals above included, count for nobody here.
    expect(m.by_staff).toEqual([]);
    expect(m.by_org).toEqual([]);
    expect(m.sla_trend).toHaveLength(6);
    expect(m.sla_trend.every((x) => x.met + x.breached + x.opened + x.resolved === 0)).toBe(true);
    expect(m.sla_trend.map((x) => x.month)).toEqual([...m.sla_trend.map((x) => x.month)].sort());
  });
});
