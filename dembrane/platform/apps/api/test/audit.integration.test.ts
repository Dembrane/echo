import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore, DrizzleStaffAudit } from "@dembrane/access";
import { ensureUser } from "@dembrane/accounts";
import { LocalMedia } from "@dembrane/audio";
import {
  auditTrail,
  auditWriter,
  KEPT_NAMES,
  KINDS,
  NAMED_BY_OBJECT,
  runAuditPurge,
} from "@dembrane/audit";
import { createAuth, identityAccount } from "@dembrane/auth";
import { createBilling, FakeMollie } from "@dembrane/billing";
import { loadConfig, publicValues } from "@dembrane/config";
import { newId } from "@dembrane/core";
import { createDb, grantRuntimeRole, migrate, schema } from "@dembrane/db";
import type { Models } from "@dembrane/llm";
import { MemoryMailer } from "@dembrane/mail";
import { Notifier } from "@dembrane/notifications";
import { createLogger, initTracing } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { FilesystemStorage } from "@dembrane/storage";
import { FakeTranscriber } from "@dembrane/transcription";
import postgres from "postgres";
import { hashToken } from "../../../packages/agent-access/src/secrets";
import { buildApp } from "../src/app";
import type { Deps } from "../src/deps";
import { principalLookup } from "../src/principals";

// A scratch database per run: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const DB = `audit_trail_${process.pid}`;
const ROLE = `audit_runtime_${process.pid}`;
const PASSWORD = "a-long-enough-password";
const DASHBOARD = "http://localhost:5173";
const REQUEST = "0192f5a0-7b1c-7e3a-9c4d-2a5b6c7d8e9f";

/** The six digits an authenticator app shows for a base32 secret right now (RFC 6238). */
function totp(secret: string): string {
  const bits = [...secret]
    .map((ch) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(ch).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const at = (mac.at(-1) as number) & 0x0f;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

interface Entry {
  seq: number;
  event_id: string;
  org_id: string | null;
  workspace_id: string | null;
  project_id: string | null;
  actor_user_id: string | null;
  actor_account_id: string | null;
  actor_email: string | null;
  actor_kind: string;
  action: string;
  object_type: string | null;
  object_id: string | null;
  object_name: string | null;
  details: unknown;
  status: number;
  result: string;
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
  host: string;
  application: string;
}

run("the organisation audit trail, through the whole API", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  let url: string;
  let app: ReturnType<typeof buildApp>;
  let auth: ReturnType<typeof createAuth>;
  let trail: ReturnType<typeof auditTrail>;
  let deps: Deps;
  const logged: string[] = [];

  const harbour = { org: newId(), billing: newId(), workspace: newId(), project: newId() };
  const meadow = { org: newId(), billing: newId(), workspace: newId(), project: newId() };
  const conversation = newId();
  type Person = { userId: string; appUserId: string; email: string; token: string };
  const people = {} as Record<"owner" | "admin" | "member" | "other" | "guest", Person>;

  /** One request as the dashboard sends it, then every entry it left. */
  const send = async (
    method: string,
    path: string,
    opts: { as?: Person; body?: unknown; headers?: Record<string, string> } = {},
  ) => {
    const [before] = await sql`select coalesce(max(seq), 0)::int as seq from audit_event`;
    const res = await app.request(path, {
      method,
      headers: {
        origin: DASHBOARD,
        "user-agent": "TestBrowser/1.0",
        "x-forwarded-for": "198.51.100.23",
        ...(opts.body !== undefined && { "content-type": "application/json" }),
        ...(opts.as && { authorization: `Bearer ${opts.as.token}` }),
        ...opts.headers,
      },
      ...(opts.body !== undefined && { body: JSON.stringify(opts.body) }),
    });
    const text = await res.text();
    await trail.writer.flush();
    const entries = (await sql`
      select * from audit_event where seq > ${before?.seq ?? 0} order by seq`) as unknown as Entry[];
    return { res, text, entries };
  };

  const only = (entries: Entry[]) => {
    expect(entries).toHaveLength(1);
    return entries[0] as Entry;
  };

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.unsafe(`create database ${DB}`);
    await a.unsafe(`drop role if exists ${ROLE}`);
    await a.unsafe(`create role ${ROLE} login password 'runtime'`);
    await a.end();
    url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${DB}`;
    await migrate(url, { appEnv: "test" });
    await grantRuntimeRole(url, ROLE, ["public"]);
    database = createDb({ url, poolMax: 6 });
    sql = postgres(url, { max: 2, onnotice: () => {} });
    const db = database.db;

    const nowIso = new Date().toISOString();
    const hash = await Bun.password.hash(PASSWORD, { algorithm: "argon2id" });
    for (const [key, email, name] of [
      ["owner", "olive@harbour.example", "Olive Owner"],
      ["admin", "ada@harbour.example", "Ada Admin"],
      ["member", "milo@harbour.example", "Milo Member"],
      ["other", "otto@meadow.example", "Otto Other"],
      ["guest", "gwen@guest.example", "Gwen Guest"],
    ] as const) {
      const u = await db.transaction((tx) =>
        ensureUser(tx, { email, name, passwordHash: hash, nowIso }),
      );
      people[key] = { userId: u.userId, appUserId: u.appUserId, email, token: "" };
    }
    for (const [o, name] of [
      [harbour, "Example Harbour Council"],
      [meadow, "Sample Meadow Foundation"],
    ] as const) {
      await db.insert(schema.org).values({ id: o.org, name });
      await db.insert(schema.billing_account).values({ id: o.billing, org_id: o.org, tier: "pro" });
      await db.insert(schema.workspace).values({
        id: o.workspace,
        org_id: o.org,
        name: `${name} workspace`,
        billing_account_id: o.billing,
      });
      await db.insert(schema.project).values({
        id: o.project,
        workspace_id: o.workspace,
        name: "Listening round",
        is_conversation_allowed: true,
      });
    }
    for (const [who, orgId, workspaceId, role] of [
      ["owner", harbour.org, harbour.workspace, "owner"],
      ["admin", harbour.org, harbour.workspace, "admin"],
      ["member", harbour.org, harbour.workspace, "member"],
      ["other", meadow.org, meadow.workspace, "owner"],
    ] as const) {
      await db
        .insert(schema.org_membership)
        .values({ id: newId(), org_id: orgId, user_id: people[who].appUserId, role });
      await db.insert(schema.workspace_membership).values({
        id: newId(),
        workspace_id: workspaceId,
        user_id: people[who].appUserId,
        role: role === "member" ? "member" : "owner",
      });
    }
    await db.insert(schema.conversation).values({
      id: conversation,
      project_id: harbour.project,
      participant_name: "Pim Participant",
      title: "PRIVATE-TITLE about the quay",
    });
    await db.insert(schema.conversation_chunk).values({
      id: newId(),
      conversation_id: conversation,
      transcript: "PRIVATE-TRANSCRIPT words",
      timestamp: nowIso,
    });

    const loaded = loadConfig({
      APP_ENV: "test",
      DATABASE_URL: url,
      AUTH_SECRET: "s".repeat(48),
      INVITE_HASH_SECRET: "i".repeat(32),
    });
    const logger = createLogger(
      { service: "t", release: "r", env: "test", level: "error" },
      new Writable({
        write: (c, _e, cb) => {
          logged.push(c.toString());
          cb();
        },
      }),
    );
    auth = createAuth({
      db,
      secret: loaded.values.auth.secret,
      baseURL: loaded.values.http.publicUrl,
      trustedOrigins: [DASHBOARD],
      secureCookies: false,
      defaultDirectusRoleId: null,
      sendCode: async () => {},
    });
    const root = mkdtempSync(join(tmpdir(), "audit-test-"));
    const files = new FilesystemStorage(root, loaded.values.http.publicUrl);
    const mailer = new MemoryMailer();
    trail = auditTrail(db, logger);
    deps = {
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
      models: {} as Models,
      queue: { enqueue: async () => null },
      deliverWebhook: async () => ({ status: 200, text: "" }),
      identity: identityAccount(auth, db),
      notifier: new Notifier(db, logger),
      limiter: new RateLimiter(new MemoryRateCounter()),
      jobs: { enqueue: async () => null },
      files,
      audit: trail,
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
          dashboardUrl: DASHBOARD,
        },
      }),
      siteToken: null,
      audio: new FilesystemStorage(root, loaded.values.http.publicUrl, "/_local-audio"),
      media: new LocalMedia(),
      transcriber: new FakeTranscriber(),
      hub: null,
    };
    app = buildApp(deps);

    for (const who of Object.keys(people) as (keyof typeof people)[]) {
      const res = await app.request("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: DASHBOARD },
        body: JSON.stringify({ email: people[who].email, password: PASSWORD }),
      });
      expect(res.status).toBe(200);
      people[who].token = res.headers.get("set-auth-token") as string;
      expect(people[who].token).toBeTruthy();
    }
    await trail.writer.flush();
  });

  afterAll(async () => {
    await trail?.writer.flush();
    await sql?.end();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.unsafe(`drop role if exists ${ROLE}`);
    await a.end();
  });

  test("a change writes one entry with the organisation, the person, the object and the address", async () => {
    const { res, entries } = await send("PATCH", `/api/v2/bff/projects/${harbour.project}`, {
      as: people.admin,
      body: { name: "Listening round, spring", context: "PRIVATE-CONTEXT" },
      headers: { "x-request-id": REQUEST },
    });
    expect(res.status).toBe(200);
    expect(only(entries)).toMatchObject({
      org_id: harbour.org,
      workspace_id: harbour.workspace,
      project_id: harbour.project,
      actor_user_id: people.admin.appUserId,
      actor_account_id: people.admin.userId,
      actor_email: people.admin.email,
      actor_kind: "user",
      action: "project.update",
      object_type: "project",
      object_id: harbour.project,
      // The name it had when the change arrived.
      object_name: "Listening round",
      status: 200,
      result: "ok",
      ip: "198.51.100.23",
      user_agent: "TestBrowser/1.0",
      request_id: REQUEST,
      host: "api.test",
      application: "api",
    });
  });

  test("a refused change is recorded in the organisation it aimed at, and only there", async () => {
    const { res, entries } = await send("DELETE", `/api/conversations/${conversation}`, {
      as: people.other,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const e = only(entries);
    expect(e).toMatchObject({
      org_id: harbour.org,
      project_id: harbour.project,
      actor_email: people.other.email,
      action: "conversation.delete",
      object_id: conversation,
    });
    expect(e.result).not.toBe("ok");
  });

  test("an object that does not exist reaches no organisation's trail", async () => {
    const { entries } = await send("DELETE", `/api/conversations/${newId()}`, { as: people.admin });
    expect(only(entries).org_id).toBeNull();
  });

  test("an id in a request body moves an entry only on routes that act by it", async () => {
    const stray = await send("PATCH", "/api/user-settings/name", {
      as: people.member,
      body: { first_name: "PRIVATE-FIRST", org_id: meadow.org, project_id: meadow.project },
    });
    expect(stray.entries.map((e) => e.org_id)).toEqual([null]);
    const created = await send("POST", "/api/v2/bff/tags", {
      as: people.admin,
      body: { project_id: harbour.project, text: "Quay" },
    });
    expect(only(created.entries)).toMatchObject({
      org_id: harbour.org,
      project_id: harbour.project,
      action: "tag.create",
      object_name: "Quay",
    });
  });

  test("sign-in, failure, sign-out and password change name the person", async () => {
    const wrong = await send("POST", "/api/auth/sign-in/email", {
      body: { email: people.member.email, password: "PRIVATE-WRONG-PASSWORD" },
    });
    expect(only(wrong.entries)).toMatchObject({
      org_id: harbour.org,
      actor_email: people.member.email,
      action: "auth.sign_in",
      result: "denied",
      ip: "198.51.100.23",
    });

    const unknown = await send("POST", "/api/auth/sign-in/email", {
      body: { email: "PRIVATE-typo@nowhere.example", password: PASSWORD },
    });
    expect(only(unknown.entries)).toMatchObject({ org_id: null, actor_email: null });

    const ok = await send("POST", "/api/auth/sign-in/email", {
      body: { email: people.member.email, password: PASSWORD },
    });
    expect(only(ok.entries)).toMatchObject({
      org_id: harbour.org,
      actor_account_id: people.member.userId,
      action: "auth.sign_in",
      result: "ok",
    });

    const token = ok.res.headers.get("set-auth-token") as string;
    const out = await send("POST", "/api/auth/sign-out", {
      body: {},
      headers: { authorization: `Bearer ${token}` },
    });
    expect(out.res.status).toBe(200);
    expect(only(out.entries)).toMatchObject({
      org_id: harbour.org,
      actor_email: people.member.email,
      action: "auth.sign_out",
    });

    const changed = await send("PATCH", "/api/user-settings/password", {
      as: people.member,
      body: { current_password: PASSWORD, new_password: "PRIVATE-New-Password-1!x" },
    });
    expect(changed.res.status).toBe(200);
    expect(only(changed.entries)).toMatchObject({
      org_id: harbour.org,
      actor_email: people.member.email,
      action: "auth.password_change",
      result: "ok",
    });
  });

  test("a failed sign-in sent by someone signed in names the account that was tried", async () => {
    const { entries } = await send("POST", "/api/auth/sign-in/email", {
      as: people.other,
      body: { email: people.admin.email, password: "PRIVATE-WRONG-PASSWORD" },
    });
    expect(only(entries)).toMatchObject({
      org_id: harbour.org,
      actor_email: people.admin.email,
      result: "denied",
    });
  });

  test("two-step sign-in: the password, the code and a wrong code each name the person", async () => {
    const nowIso = new Date().toISOString();
    const email = "tess@meadow.example";
    const hash = await Bun.password.hash(PASSWORD, { algorithm: "argon2id" });
    const u = await database.db.transaction((tx) =>
      ensureUser(tx, { email, name: "Tess Twostep", passwordHash: hash, nowIso }),
    );
    await database.db.insert(schema.org_membership).values({
      id: newId(),
      org_id: meadow.org,
      user_id: u.appUserId,
      role: "member",
    });
    const identity = identityAccount(auth, database.db);
    const started = await identity.generateTotp(u.userId, PASSWORD, "dembrane");
    const { secret } = started as { secret: string };
    expect(await identity.enableTotp(u.userId, totp(secret))).toBe("ok");

    const first = await send("POST", "/api/auth/sign-in/email", {
      body: { email, password: PASSWORD },
    });
    expect(only(first.entries)).toMatchObject({
      action: "auth.sign_in_second_step_needed",
      actor_email: email,
      org_id: meadow.org,
    });
    const cookie = first.res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const wrong = await send("POST", "/api/auth/two-factor/verify-totp", {
      body: { code: "000000" },
      headers: { cookie },
    });
    expect(only(wrong.entries)).toMatchObject({
      action: "auth.sign_in",
      actor_email: email,
    });
    expect(wrong.entries[0]?.result).not.toBe("ok");
    const right = await send("POST", "/api/auth/two-factor/verify-totp", {
      body: { code: totp(secret) },
      headers: { cookie },
    });
    expect(right.res.status).toBe(200);
    expect(only(right.entries)).toMatchObject({
      action: "auth.sign_in",
      actor_email: email,
      result: "ok",
    });
  });

  test("a person with no organisation keeps their own entry", async () => {
    const { entries } = await send("POST", "/api/v2/me/notifications/read-all", {
      as: people.guest,
    });
    expect(only(entries)).toMatchObject({ org_id: null, actor_email: people.guest.email });
  });

  test("the portal records a conversation's start and finish, not its plumbing", async () => {
    const start = await send(
      "POST",
      `/api/participant/projects/${harbour.project}/conversations/initiate`,
      { body: { name: "PRIVATE-PARTICIPANT", pin: "", source: "PORTAL_AUDIO" } },
    );
    expect(start.res.status).toBe(200);
    const id = (JSON.parse(start.text) as { id: string }).id;
    expect(only(start.entries)).toMatchObject({
      org_id: harbour.org,
      actor_kind: "participant",
      actor_email: null,
      action: "conversation.start",
      object_type: "conversation",
      object_id: id,
      application: "portal",
    });
    for (const path of [
      `/api/participant/conversations/${id}/ping`,
      `/api/participant/conversations/${id}/check-s3`,
      `/api/participant/projects/${harbour.project}/visitors/${newId()}/ping`,
    ])
      expect((await send("POST", path, { body: {} })).entries).toEqual([]);
    const finish = await send("POST", `/api/participant/conversations/${id}/finish`, { body: {} });
    expect(only(finish.entries)).toMatchObject({
      org_id: harbour.org,
      action: "conversation.finish",
      object_id: id,
      actor_kind: "participant",
    });
  });

  test("someone without an account leaves no address and no browser in the trail", async () => {
    const project = harbour.project;
    const path = `/api/participant/projects/${project}/conversations/initiate`;
    const body = { name: "PRIVATE-PARTICIPANT", pin: "", source: "PORTAL_AUDIO" };
    const nothing = { actor_kind: "participant", ip: null, user_agent: null };
    const start = await send("POST", path, { body });
    expect(start.res.status).toBe(200);
    expect(only(start.entries)).toMatchObject({ action: "conversation.start", ...nothing });
    const id = (JSON.parse(start.text) as { id: string }).id;
    for (const [action, to, sent] of [
      [
        "conversation.text_submit",
        `/api/participant/conversations/${id}/upload-text`,
        { content: "PRIVATE-TEXT", timestamp: new Date().toISOString() },
      ],
      ["conversation.finish", `/api/participant/conversations/${id}/finish`, {}],
      [
        "report.subscribe",
        "/api/participant/report/subscribe",
        { emails: ["resident@example.org"], project_id: project, conversation_id: id },
      ],
    ] as const) {
      const r = await send("POST", to, { body: sent });
      expect([action, r.res.status, r.text.slice(0, 200)]).toEqual([
        action,
        200,
        expect.anything(),
      ]);
      expect(only(r.entries)).toMatchObject({ action, ...nothing });
    }
    const signedIn = await send("POST", path, { as: people.member, body });
    expect(only(signedIn.entries)).toMatchObject({
      actor_kind: "user",
      ip: "198.51.100.23",
      user_agent: "TestBrowser/1.0",
    });
  });

  test("transcript reads are recorded once while open; downloads every time", async () => {
    const chunks = `/api/v2/bff/conversations/${conversation}/chunks`;
    const first = await send("GET", `${chunks}?fields=id,transcript&limit=10`, {
      as: people.admin,
    });
    expect(first.res.status).toBe(200);
    expect(only(first.entries)).toMatchObject({
      action: "transcript.view",
      object_id: conversation,
      org_id: harbour.org,
    });
    expect(
      (await send("GET", `${chunks}?fields=id,transcript`, { as: people.admin })).entries,
    ).toEqual([]);
    // Asking only for ids shows nothing that was said.
    expect((await send("GET", `${chunks}?fields=id`, { as: people.owner })).entries).toEqual([]);
    for (let i = 0; i < 2; i++) {
      const d = await send("GET", `/api/conversations/${conversation}/transcript`, {
        as: people.admin,
      });
      expect(only(d.entries).action).toBe("transcript.download");
    }
    // Ordinary reads are not recorded.
    expect((await send("GET", "/api/v2/me", { as: people.admin })).entries).toEqual([]);
  });

  test("an agent's tool calls are recorded for the person it acts for", async () => {
    await sql`update org set agent_access_enabled = true where id = ${harbour.org}`;
    const grant = newId();
    const client = newId();
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 3_600_000).toISOString();
    await sql`insert into agent_client (id, client_name, created_at)
      values (${client}, 'Test agent', ${now})`;
    await sql`insert into agent_grant (id, client_id, app_user_id, directus_user_id, org_ids,
        scopes, created_at, expires_at, consent_accepted_at)
      values (${grant}, ${client}, ${people.admin.appUserId}, ${people.admin.userId},
        ${sql.json([harbour.org])}, ${sql.json(["read"])}, ${now}, ${later}, ${now})`;
    await sql`insert into agent_token (id, grant_id, pair_id, kind, token_hash, created_at, expires_at)
      values (${newId()}, ${grant}, ${newId()}, 'access', ${hashToken("agent-test-token")},
        ${now}, ${later})`;
    const headers = {
      authorization: "Bearer agent-test-token",
      accept: "application/json, text/event-stream",
    };
    const mcp = await send("POST", "/api/mcp", {
      headers,
      body: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "dembrane_read_transcript",
          arguments: { conversation_id: conversation },
        },
      },
    });
    expect(mcp.res.status).toBe(200);
    expect(only(mcp.entries)).toMatchObject({
      org_id: harbour.org,
      actor_kind: "agent",
      actor_email: people.admin.email,
      action: "transcript.view",
      object_id: conversation,
      application: "agent",
    });
    const handshake = await send("POST", "/api/mcp", {
      headers,
      body: { jsonrpc: "2.0", id: 2, method: "tools/list" },
    });
    expect(handshake.entries).toEqual([]);
    const rest = await send("GET", `/api/v2/agent/conversations/${conversation}/transcript`, {
      headers,
    });
    expect(only(rest.entries)).toMatchObject({ actor_kind: "agent", action: "transcript.view" });
  });

  test("every kind of name is looked up in the real schema", async () => {
    const refs = [...NAMED_BY_OBJECT].flatMap((type) =>
      [newId(), "999999"].map((id) => ({ orgId: harbour.org, type, id })),
    );
    const names = await trail.names.current(refs);
    expect(refs.map(names).filter(Boolean)).toEqual([]);
    for (const type of KEPT_NAMES)
      expect([type, await trail.names.toKeep({ type, id: newId() })]).toEqual([type, null]);
  });

  test("every kind of object a route can name is looked up in the real schema", async () => {
    // A lookup that names a column the schema lacks would only show as a log line.
    for (const kind of KINDS)
      expect([
        kind,
        await trail.resolve({ kind, id: kind === "report" ? "999999" : newId() }),
      ]).toEqual([kind, null]);
    expect(await trail.resolve({ kind: "conversation", id: conversation })).toEqual([
      { orgId: harbour.org, workspaceId: harbour.workspace, projectId: harbour.project },
    ]);
    expect(await trail.resolve({ kind: "billing_account", id: harbour.billing })).toEqual([
      { orgId: harbour.org, workspaceId: null, projectId: null },
    ]);
  });

  test("no request body, content or secret is stored", async () => {
    const stored = JSON.stringify(await sql`select * from audit_event`);
    expect(stored).toContain("project.update");
    // Not a context, a transcript, a conversation's title or a participant's name.
    expect(stored).not.toContain("PRIVATE");
    expect(stored).not.toContain("Pim Participant");
    expect(stored).not.toContain(PASSWORD);
    expect(stored).not.toContain(people.admin.token.split(".")[0] as string);
    expect(logged.join("")).not.toContain("audit.lookup_failed");
    expect(logged.join("")).not.toContain("audit.write_failed");
  });

  const list = async (who: Person, query = "") => {
    const res = await app.request(`/api/user-settings/audit-logs?page_size=500${query}`, {
      headers: { authorization: `Bearer ${who.token}` },
    });
    const body = (await res.json()) as {
      items: {
        id: number;
        org_id: string | null;
        action: string;
        timestamp: string;
        project_name: string | null;
        ip: string | null;
        user_agent: string | null;
        actor: { id: string | null; email: string | null };
      }[];
      has_more: boolean;
      next_cursor: number | null;
    };
    return { status: res.status, ...body };
  };

  test("owners and admins read the organisation's whole trail", async () => {
    for (const who of [people.owner, people.admin]) {
      const all = await list(who, `&org_id=${harbour.org}`);
      expect(all.status).toBe(200);
      expect(new Set(all.items.map((i) => i.org_id))).toEqual(new Set([harbour.org]));
      const actors = new Set(all.items.map((i) => i.actor.email));
      expect(actors).toContain(people.member.email);
      expect(actors).toContain(people.admin.email);
      // The outsider's refused attempt on this organisation shows here.
      expect(actors).toContain(people.other.email);
    }
  });

  test("someone who does not run the organisation reads only their own actions", async () => {
    expect((await list(people.member, `&org_id=${harbour.org}`)).status).toBe(403);
    const own = await list(people.member);
    expect(own.items.length).toBeGreaterThan(0);
    expect(new Set(own.items.map((i) => i.actor.id))).toEqual(new Set([people.member.appUserId]));
    // Naming someone else as a filter narrows their own rows to nothing.
    expect((await list(people.member, `&person=${people.admin.appUserId}`)).items).toEqual([]);
  });

  test("an admin cannot read another organisation's trail, its options or its export", async () => {
    for (const path of [
      `/api/user-settings/audit-logs?org_id=${meadow.org}`,
      `/api/user-settings/audit-logs/options?org_id=${meadow.org}`,
      `/api/user-settings/audit-logs/export?org_id=${meadow.org}`,
      `/api/v2/orgs/${meadow.org}/audit-retention`,
    ])
      expect([path, (await send("GET", path, { as: people.admin })).res.status]).toEqual([
        path,
        403,
      ]);
  });

  test("a person in two organisations sees one action once", async () => {
    await database.db.insert(schema.org_membership).values({
      id: newId(),
      org_id: meadow.org,
      user_id: people.guest.appUserId,
      role: "member",
    });
    await database.db.insert(schema.org_membership).values({
      id: newId(),
      org_id: harbour.org,
      user_id: people.guest.appUserId,
      role: "member",
    });
    const { entries } = await send("POST", "/api/auth/sign-in/email", {
      body: { email: people.guest.email, password: PASSWORD },
    });
    expect(new Set(entries.map((e) => e.org_id))).toEqual(new Set([harbour.org, meadow.org]));
    expect(new Set(entries.map((e) => e.event_id)).size).toBe(1);
    const own = await list(people.guest);
    const ids = entries.map((e) => Number(e.seq));
    expect(own.items.filter((i) => ids.includes(i.id))).toHaveLength(1);
  });

  test("filters narrow by action, person, project and time; pages follow the cursor", async () => {
    const org = `&org_id=${harbour.org}`;
    const byAction = await list(people.owner, `${org}&actions=project.update,tag.create`);
    expect(new Set(byAction.items.map((i) => i.action))).toEqual(
      new Set(["project.update", "tag.create"]),
    );
    expect(byAction.items[0]?.project_name).toBe("Listening round, spring");
    const byPerson = await list(people.owner, `${org}&person=${people.member.appUserId}`);
    expect(new Set(byPerson.items.map((i) => i.actor.email))).toEqual(
      new Set([people.member.email]),
    );
    const byProject = await list(people.owner, `${org}&project_id=${meadow.project}`);
    expect(byProject.items).toEqual([]);
    const future = new Date(Date.now() + 86_400_000).toISOString();
    expect((await list(people.owner, `${org}&from=${future}`)).items).toEqual([]);
    expect((await list(people.owner, `${org}&to=2000-01-01`)).items).toEqual([]);

    const page = await app.request(`/api/user-settings/audit-logs?page_size=2${org}`, {
      headers: { authorization: `Bearer ${people.owner.token}` },
    });
    const one = (await page.json()) as Awaited<ReturnType<typeof list>>;
    expect(one.has_more).toBe(true);
    const two = await list(people.owner, `${org}&cursor=${one.next_cursor}`);
    expect(two.items[0]?.id).toBeLessThan(one.items[1]?.id as number);

    const options = await send(
      "GET",
      `/api/user-settings/audit-logs/options?org_id=${harbour.org}`,
      {
        as: people.owner,
      },
    );
    const o = JSON.parse(options.text) as Record<string, { value?: string; id?: string }[]>;
    expect(o.organisations?.map((x) => x.id)).toEqual([harbour.org]);
    const dutch = await send(
      "GET",
      `/api/user-settings/audit-logs/options?org_id=${harbour.org}&language=nl-NL`,
      { as: people.owner },
    );
    expect((JSON.parse(dutch.text) as { actions: unknown[] }).actions).toContainEqual(
      expect.objectContaining({ value: "project.update", label: "Project wijzigen" }),
    );
    expect(o.workspaces?.map((x) => x.value)).toEqual([harbour.workspace]);
    expect(o.projects?.map((x) => x.value)).toEqual([harbour.project]);
  });

  test("the export holds the filtered set of one organisation and is itself recorded", async () => {
    const out = await send(
      "GET",
      `/api/user-settings/audit-logs/export?org_id=${harbour.org}&actions=project.update`,
      { as: people.owner },
    );
    expect(out.res.status).toBe(200);
    expect(out.res.headers.get("content-type")).toContain("text/csv");
    const lines = out.text.trim().split("\r\n");
    expect(lines[0]).toStartWith("sequence,event_id,time_utc,user_email");
    expect(lines[0]).toContain(",action,action_label,object_type,object_label,");
    expect(lines[1]).toContain('"project.update","Change project","project","Project"');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(people.admin.email);
    expect(lines[1]).toContain("198.51.100.23");
    expect(out.text).not.toContain(meadow.org);
    expect(only(out.entries)).toMatchObject({ action: "audit.export", org_id: harbour.org });
    const json = await send(
      "GET",
      `/api/user-settings/audit-logs/export?org_id=${harbour.org}&format=json`,
      { as: people.owner },
    );
    expect((JSON.parse(json.text) as unknown[]).length).toBeGreaterThan(5);
  });

  test("retention: owners and admins choose 6 to 24 months, staff hold, and it is recorded", async () => {
    const path = `/api/v2/orgs/${harbour.org}/audit-retention`;
    expect((await send("PUT", path, { as: people.member, body: { months: 6 } })).res.status).toBe(
      403,
    );
    for (const months of [5, 25])
      expect((await send("PUT", path, { as: people.admin, body: { months } })).res.status).toBe(
        422,
      );
    const ok = await send("PUT", path, { as: people.admin, body: { months: 18 } });
    expect(JSON.parse(ok.text)).toMatchObject({ months: 18, hold_until: null });
    expect(only(ok.entries)).toMatchObject({
      action: "audit.retention_change",
      org_id: harbour.org,
    });
    const hold = `/api/v2/admin/orgs/${harbour.org}/audit-hold`;
    const refused = await send("PUT", hold, { as: people.owner, body: { hold_until: null } });
    expect(refused.res.status).toBe(403);
    await sql`insert into directus_roles (id, name) values (${newId()}, 'Administrator')`;
    await sql`update directus_users set role =
      (select id from directus_roles where name = 'Administrator' limit 1)
      where id = ${people.guest.userId}`;
    const held = await send("PUT", hold, {
      as: people.guest,
      body: { hold_until: "2099-01-31" },
    });
    expect(JSON.parse(held.text)).toMatchObject({ months: 18, hold_until: "2099-01-31" });
    expect(only(held.entries)).toMatchObject({
      action: "audit.hold_change",
      actor_kind: "staff",
      org_id: harbour.org,
    });
  });

  const refusal = async (q: Promise<unknown>) =>
    q.then(
      () => "allowed",
      (err: Error) => err.message,
    );

  test("the organisation's own roles are named as made, changed, assigned, exported and deleted", async () => {
    const roles = `/api/v2/orgs/${harbour.org}/roles`;
    const owner = people.owner;
    const body = { name: "Report reader", policies: ["project:read", "report:view"] };
    const made = await send("POST", roles, { as: owner, body });
    const id = (JSON.parse(made.text) as { id: string }).id;
    expect(only(made.entries)).toMatchObject({
      action: "role.create",
      org_id: harbour.org,
      object_type: "role",
      object_id: id,
    });
    const changed = await send("PUT", `${roles}/${id}`, {
      as: owner,
      body: { ...body, name: "Reader" },
    });
    expect(only(changed.entries)).toMatchObject({ action: "role.update", object_id: id });

    const [membership] = await sql`select id from workspace_membership
      where workspace_id = ${harbour.workspace} and user_id = ${people.member.appUserId}`;
    const member = `/api/v2/workspaces/${harbour.workspace}/members/${membership?.id}`;
    const assigned = await send("PATCH", member, { as: owner, body: { custom_role_id: id } });
    expect(assigned.res.status).toBe(200);
    expect(only(assigned.entries)).toMatchObject({
      action: "role.assign",
      org_id: harbour.org,
      workspace_id: harbour.workspace,
    });
    const back = await send("PATCH", member, { as: owner, body: { role: "member" } });
    expect(only(back.entries)).toMatchObject({ action: "member.role_change" });

    const exported = await send("GET", `/api/v2/orgs/${harbour.org}/access-report/people.csv`, {
      as: owner,
    });
    expect(only(exported.entries)).toMatchObject({
      action: "access_report.export",
      org_id: harbour.org,
    });
    const removed = await send("DELETE", `${roles}/${id}`, { as: owner });
    expect(only(removed.entries)).toMatchObject({ action: "role.delete", object_id: id });
  });

  test("a change of roles, retention, time-outs or sign-in rules says what it was and what it is", async () => {
    const org = `/api/v2/orgs/${harbour.org}`;
    const owner = people.owner;
    const changes = async (method: string, path: string, body?: unknown) => {
      const r = await send(method, path, { as: owner, ...(body !== undefined && { body }) });
      if (r.res.status >= 300) throw new Error(`error: ${path} ${r.res.status} ${r.text}`);
      return { entry: only(r.entries), text: r.text };
    };
    const said = async (method: string, path: string, body?: unknown) =>
      (await changes(method, path, body)).entry.details;

    expect(
      await said("PUT", `${org}/session-policy`, { idle_minutes: 60, absolute_minutes: null }),
    ).toEqual([{ field: "idle_minutes", from: null, to: 60 }]);
    expect(
      await said("PUT", `${org}/session-policy`, { idle_minutes: 15, absolute_minutes: null }),
    ).toEqual([{ field: "idle_minutes", from: 60, to: 15 }]);
    // Saving what is already there changes nothing.
    expect(
      await said("PUT", `${org}/session-policy`, { idle_minutes: 15, absolute_minutes: null }),
    ).toBeNull();

    expect(await said("PUT", `${org}/two-step`, { required: false, skips_allowed: 1 })).toEqual([
      { field: "two_step_skips", from: 2, to: 1 },
    ]);

    const [kept] = await sql`select months from audit_retention where org_id = ${harbour.org}`;
    const months = (kept?.months as number) ?? 12;
    expect(await said("PUT", `${org}/audit-retention`, { months: months + 1 })).toEqual([
      { field: "audit_months", from: months, to: months + 1 },
    ]);

    const grace = await changes("PATCH", `${org}/deletion/settings`, { grace_days: 30 });
    expect(grace.entry.details).toEqual([
      { field: "grace_days", from: expect.any(Number), to: 30 },
    ]);

    const role = await changes("POST", `${org}/roles`, {
      name: "Listener",
      policies: ["project:read"],
    });
    const id = (JSON.parse(role.text) as { id: string }).id;
    expect(role.entry.details).toEqual([
      { field: "role_name", from: null, to: "Listener" },
      { field: "permissions", from: null, to: ["project:read"] },
    ]);
    expect(
      await said("PUT", `${org}/roles/${id}`, {
        name: "Listener",
        policies: ["project:read", "report:view"],
      }),
    ).toEqual([
      { field: "permissions", from: ["project:read"], to: ["project:read", "report:view"] },
    ]);

    const [membership] = await sql`select id from workspace_membership
      where workspace_id = ${harbour.workspace} and user_id = ${people.member.appUserId}`;
    const member = `/api/v2/workspaces/${harbour.workspace}/members/${membership?.id}`;
    expect(await said("PATCH", member, { custom_role_id: id })).toEqual([
      { field: "role", from: "member", to: "Listener" },
    ]);
    expect(await said("PATCH", member, { role: "member" })).toEqual([
      { field: "role", from: "Listener", to: "member" },
    ]);
    const inOrg = `${org}/members/${people.member.appUserId}`;
    expect(await said("PATCH", inOrg, { role: "billing" })).toEqual([
      { field: "role", from: "member", to: "billing" },
    ]);
    await changes("PATCH", inOrg, { role: "member" });

    expect(await said("DELETE", `${org}/roles/${id}`)).toEqual([
      { field: "role_name", from: "Listener", to: null },
      { field: "permissions", from: ["project:read", "report:view"], to: null },
    ]);

    // The list and the file say it too.
    const list = await app.request(
      `/api/user-settings/audit-logs?org_id=${harbour.org}&page_size=100`,
      { headers: { authorization: `Bearer ${owner.token}` } },
    );
    const items = ((await list.json()) as { items: { changes: unknown[] }[] }).items;
    expect(items.flatMap((i) => i.changes)).toContainEqual({
      field: "idle_minutes",
      from: 60,
      to: 15,
    });
    const csv = await app.request(`/api/user-settings/audit-logs/export?org_id=${harbour.org}`, {
      headers: { authorization: `Bearer ${owner.token}` },
    });
    expect(await csv.text()).toContain("idle_minutes: 60 -> 15");
  });

  test("a support ticket is in the trail of the organisation it is about, staff's side as staff", async () => {
    const nowIso = new Date().toISOString();
    const role = newId();
    await sql`insert into directus_roles (id, name) values (${role}, 'Administrator')`;
    const email = "sam@dembrane.example";
    const u = await database.db.transaction((tx) =>
      ensureUser(tx, {
        email,
        name: "Sam Support",
        passwordHash: null,
        nowIso,
        directusRoleId: role,
      }),
    );
    const staff = { userId: u.userId, appUserId: u.appUserId, email, token: "" };
    staff.token = newId();
    await sql`insert into auth_session (id, token, user_id, expires_at, created_at, updated_at)
      values (${newId()}, ${staff.token}, ${u.userId}, now() + interval '1 day', now(), now())`;

    // A form, as the screen sends one with pictures: its workspace is not in a JSON body.
    const form = new FormData();
    for (const [k, v] of Object.entries({
      id: newId(),
      workspace_id: harbour.workspace,
      kind: "request",
      subject: "PRIVATE-SUBJECT",
      body: "PRIVATE-BODY",
      offer_access: "true",
    }))
      form.set(k, v);
    const [before] = await sql`select coalesce(max(seq), 0)::int as seq from audit_event`;
    const raised = await app.request("/api/v2/support/tickets", {
      method: "POST",
      headers: { origin: DASHBOARD, authorization: `Bearer ${people.owner.token}` },
      body: form,
    });
    expect(raised.status).toBe(201);
    const ticket = ((await raised.json()) as { id: string }).id;
    await trail.writer.flush();
    const offered = (await sql`select * from audit_event
      where seq > ${before?.seq ?? 0}`) as unknown as Entry[];
    expect(only(offered)).toMatchObject({
      action: "support.access_offer",
      org_id: harbour.org,
      object_type: "ticket",
      object_id: ticket,
      actor_kind: "user",
    });

    const path = `/api/v2/admin/support/tickets/${ticket}`;
    for (const [method, url, body, action] of [
      ["POST", `${path}/messages`, { body: "PRIVATE-REPLY" }, "support.ticket_reply"],
      ["PATCH", path, { category: "question" }, "support.ticket_update"],
      ["POST", `${path}/resolve`, {}, "support.ticket_resolve"],
    ] as const) {
      const done = await send(method, url, { as: staff, body });
      expect([action, done.res.status]).toEqual([action, 200]);
      expect(only(done.entries)).toMatchObject({
        action,
        org_id: harbour.org,
        workspace_id: harbour.workspace,
        object_type: "ticket",
        actor_kind: "staff",
      });
    }

    // A note touches nothing of the organisation's: it is kept, in no organisation's trail,
    // as is one refused for an older version or an unreadable body.
    for (const [body, status] of [
      [{ body: "PRIVATE-NOTE", note: true }, 200],
      [{ body: "PRIVATE-NOTE", note: true, version: 0 }, 409],
      [{ note: true }, 422],
    ] as const) {
      const noted = await send("POST", `${path}/messages`, { as: staff, body });
      expect(noted.res.status).toBe(status);
      expect(only(noted.entries)).toMatchObject({
        action: "support.ticket_note",
        org_id: null,
        workspace_id: null,
        object_type: "ticket",
        object_id: ticket,
        object_name: null,
        actor_kind: "staff",
      });
    }
    const [logged] = await sql`select count(*)::int as n from staff_audit_event
      where action = 'support.ticket.message' and target_id = ${ticket}`;
    expect(logged?.n).toBe(4);
    const internal = await send("POST", "/api/v2/admin/support/tickets", {
      as: staff,
      body: { internal: true, subject: "PRIVATE-SUBJECT", body: "PRIVATE-BODY" },
    });
    expect(internal.res.status).toBe(201);
    expect(internal.entries.map((e) => e.org_id)).toEqual([null]);
  });

  test("what an admin does with deleted data is named; counting a selection is not recorded", async () => {
    const owner = people.owner;
    const ws = `/api/v2/workspaces/${harbour.workspace}/deletion`;
    const org = `/api/v2/orgs/${harbour.org}/deletion`;
    const batch = newId();
    for (const [method, path, body, action] of [
      ["PATCH", `${org}/settings`, { grace_days: 14 }, "deletion.window_change"],
      [
        "PATCH",
        `${ws}/settings`,
        { metadata_on_destruction: "keep" },
        "deletion.log_setting_change",
      ],
      ["POST", `${ws}/restore`, { type: "conversation", id: batch }, "deletion.restore"],
      ["POST", `${ws}/restore-batch`, { batch_id: batch }, "deletion.bulk_restore"],
      ["POST", `${ws}/destroy`, { type: "conversation", id: batch }, "deletion.destroy_now"],
      [
        "POST",
        `${ws}/bulk`,
        { project_ids: [harbour.project], confirm_count: 99 },
        "conversation.bulk_delete",
      ],
      ["POST", `${org}/workspaces/${harbour.workspace}/restore`, undefined, "workspace.restore"],
      [
        "POST",
        `${org}/workspaces/${harbour.workspace}/destroy`,
        undefined,
        "workspace.destroy_now",
      ],
      ["GET", `${ws}/log.csv`, undefined, "deletion.log_export"],
      ["GET", `${org}/log.csv`, undefined, "deletion.log_export"],
      ["GET", `${ws}/batches/${batch}/statement.pdf`, undefined, "deletion.statement_download"],
      ["GET", `${org}/batches/${batch}/statement.pdf`, undefined, "deletion.statement_download"],
    ] as const) {
      const sent = await send(method, path, { as: owner, body });
      expect([path, only(sent.entries).action, only(sent.entries).org_id]).toEqual([
        path,
        action,
        harbour.org,
      ]);
    }
    // Restoring and destroying name the item, not only the workspace it was in. A type or
    // id the route would not take is not copied into the entry.
    for (const [path, body, object] of [
      ["restore", { type: "project", id: harbour.project }, ["project", harbour.project]],
      ["destroy", { type: "conversation", id: batch }, ["conversation", batch]],
      ["restore-batch", { batch_id: batch }, ["deletion_batch", batch]],
      ["destroy", { type: "organisation", id: "free text" }, ["workspace", harbour.workspace]],
    ] as const) {
      const entry = only((await send("POST", `${ws}/${path}`, { as: owner, body })).entries);
      expect([entry.object_type, entry.object_id]).toEqual([...object]);
    }
    // A restore says which project it was in, though its address names only the workspace:
    // that is work on the project.
    await sql`update project set deleted_at = now() where id = ${harbour.project}`;
    const restored = await send("POST", `${ws}/restore`, {
      as: owner,
      body: { type: "project", id: harbour.project },
    });
    expect(restored.res.status).toBe(200);
    expect(only(restored.entries)).toMatchObject({ project_id: harbour.project });
    const statement = await send("GET", `${org}/batches/${batch}/statement.pdf`, { as: owner });
    expect(only(statement.entries)).toMatchObject({
      object_type: "deletion_batch",
      object_id: batch,
    });
    const counted = await send("POST", `${ws}/bulk/preview`, {
      as: owner,
      body: { project_ids: [harbour.project] },
    });
    expect(counted.res.status).toBe(200);
    expect(counted.entries).toEqual([]);
  });

  test("nobody edits or removes an entry: the runtime login lacks the right, triggers hold for the owner", async () => {
    const runtimeUrl = new URL(url);
    runtimeUrl.username = ROLE;
    runtimeUrl.password = "runtime";
    const runtime = postgres(runtimeUrl.toString(), { max: 1, onnotice: () => {} });
    try {
      expect((await runtime`select count(*)::int as n from audit_event`)[0]?.n).toBeGreaterThan(0);
      await runtime`insert into audit_event
        (id, event_id, occurred_at, actor_kind, action, status, result, host, application)
        values (gen_random_uuid(), gen_random_uuid(), now(), 'system', 'test.insert', 200, 'ok',
          'localhost', 'api')`;
      for (const q of [
        "update audit_event set action = 'x'",
        "delete from audit_event",
        "truncate audit_event",
        "select setval('audit_event_seq_seq', 1)",
      ])
        expect([q, await refusal(runtime.unsafe(q))]).toEqual([
          q,
          expect.stringContaining("permission denied"),
        ]);
      await runtime`select set_config('dembrane.audit_purge', 'on', false)`;
      expect(await refusal(runtime`delete from audit_event`)).toContain("permission denied");
      for (const q of ["alter table audit_event disable trigger all", "drop table audit_event"])
        expect(await refusal(runtime.unsafe(q))).toContain("must be owner");
    } finally {
      await runtime.end();
    }
    // The owner, a superuser here, is held by the triggers.
    for (const q of [
      "update audit_event set action = 'x'",
      "delete from audit_event",
      "truncate audit_event",
      // Even with the purge's marker set by hand, a row inside retention stays.
      "begin; set local dembrane.audit_purge = 'on'; delete from audit_event; commit",
    ]) {
      // A connection of its own: a refused block leaves it in an aborted transaction.
      const owner = postgres(url, { max: 1, onnotice: () => {} });
      expect([q, await refusal(owner.unsafe(q).simple())]).toEqual([
        q,
        expect.stringContaining("append-only"),
      ]);
      await owner.end();
    }
    // The database sets when a row was written, whatever the caller says.
    const [row] = await sql`insert into audit_event
      (id, event_id, occurred_at, recorded_at, actor_kind, action, status, result, host, application)
      values (gen_random_uuid(), gen_random_uuid(), now(), '2001-01-01', 'system', 'test.backdate',
        200, 'ok', 'localhost', 'api') returning recorded_at > now() - interval '1 minute' as fresh`;
    expect(row?.fresh).toBe(true);
  });

  test("the purge removes only entries past their organisation's retention", async () => {
    const org = { short: newId(), plain: newId(), held: newId(), lapsed: newId() };
    await sql`insert into audit_retention (org_id, months) values (${org.short}, 6)`;
    await sql`insert into audit_retention (org_id, months, hold_until)
      values (${org.held}, 6, current_date), (${org.lapsed}, 6, current_date - 1)`;
    const ages: [string | null, number, boolean][] = [
      [org.short, 5, true],
      [org.short, 7, false],
      [org.short, 8, false],
      [org.plain, 11, true],
      [org.plain, 13, false],
      [org.held, 35, true],
      [org.held, 37, false],
      [org.lapsed, 7, false],
      [null, 11, true],
      [null, 13, false],
    ];
    // Ageing a row takes the owner switching the triggers off, for this session only.
    const owner = postgres(url, { max: 1, onnotice: () => {} });
    await owner`set session_replication_role = replica`;
    for (const [orgId, months, kept] of ages)
      await owner`insert into audit_event (id, event_id, occurred_at, recorded_at, org_id,
          actor_kind, action, status, result, host, application)
        values (gen_random_uuid(), gen_random_uuid(), now(),
          now() - make_interval(months => ${months}), ${orgId}, 'system',
          ${`purge.${kept ? "kept" : "gone"}.${months}`}, 200, 'ok', 'localhost', 'api')`;
    await owner.end();
    const [{ n: before }] = (await sql`select count(*)::int as n from audit_event`) as unknown as [
      { n: number },
    ];
    // As the worker runs it: the runtime login, in batches smaller than the work.
    const runtimeUrl = new URL(url);
    runtimeUrl.username = ROLE;
    runtimeUrl.password = "runtime";
    const runtime = createDb({ url: runtimeUrl.toString(), poolMax: 1 });
    const logger = createLogger({ service: "t", release: "r", env: "test", level: "silent" });
    expect(await runAuditPurge({ db: runtime.db, logger }, 2)).toBe(
      ages.filter(([, , kept]) => !kept).length,
    );
    await runtime.close();
    const left = await sql`select action from audit_event where action like 'purge.%'`;
    expect(left.every((r) => (r.action as string).startsWith("purge.kept"))).toBe(true);
    expect(left).toHaveLength(ages.filter(([, , kept]) => kept).length);
    const [{ n: after }] = (await sql`select count(*)::int as n from audit_event`) as unknown as [
      { n: number },
    ];
    // Each organisation that lost entries gains one saying how many.
    const said = await sql`select org_id::text as org_id, object_type, object_id, actor_kind,
        actor_account_id, item_count, result from audit_event where action = 'audit.purge'`;
    expect(
      Object.fromEntries(said.map((r) => [r.org_id as string, r.item_count as number])),
    ).toEqual({ [org.short]: 2, [org.plain]: 1, [org.held]: 1, [org.lapsed]: 1 });
    expect(said).toHaveLength(4);
    for (const r of said)
      expect(r).toMatchObject({
        actor_kind: "system",
        actor_account_id: null,
        object_type: "org",
        object_id: r.org_id,
        result: "ok",
      });
    expect(before - after).toBe(ages.filter(([, , kept]) => !kept).length - said.length);
  });

  test("one organisation whose purge fails does not stop the purge of the rest", async () => {
    const orgs = [newId(), newId(), newId()].sort() as [string, string, string];
    const [first, stuck, last] = orgs;
    const owner = postgres(url, { max: 1, onnotice: () => {} });
    await owner`set session_replication_role = replica`;
    for (const orgId of orgs)
      await owner`insert into audit_event (id, event_id, occurred_at, recorded_at, org_id,
          actor_kind, action, status, result, host, application)
        values (gen_random_uuid(), gen_random_uuid(), now(), now() - make_interval(months => 13),
          ${orgId}, 'system', 'test.stuck', 200, 'ok', 'localhost', 'api')`;
    await owner`set session_replication_role = origin`;
    await owner.unsafe(`create function test_stuck_purge() returns trigger language plpgsql as
      $$ begin if old.org_id = '${stuck}'::uuid then raise 'stuck'; end if; return old; end $$`);
    await owner.unsafe(`create trigger test_stuck_purge before delete on audit_event
      for each row execute function test_stuck_purge()`);
    const lines: string[] = [];
    const logger = createLogger(
      { service: "t", release: "r", env: "test", level: "error" },
      new Writable({
        write: (c, _e, cb) => {
          lines.push(c.toString());
          cb();
        },
      }),
    );
    try {
      // The run still fails, so the queue shows it.
      await expect(runAuditPurge({ db: database.db, logger })).rejects.toThrow("1 organisation");
    } finally {
      await owner.unsafe("drop trigger test_stuck_purge on audit_event");
      await owner.unsafe("drop function test_stuck_purge()");
      await owner.end();
    }
    const left = await sql`select org_id::text as org_id from audit_event
      where action = 'test.stuck' order by org_id`;
    expect(left.map((r) => r.org_id)).toEqual([stuck]);
    expect([first, last]).not.toContain(left[0]?.org_id);
    expect(lines.join("")).toContain("audit.purge_failed");
    expect(lines.join("")).toContain(stuck);
  });

  test("one purge call removes one organisation's old entries and no other's", async () => {
    const [mine, theirs] = [newId(), newId()];
    const owner = postgres(url, { max: 1, onnotice: () => {} });
    await owner`set session_replication_role = replica`;
    for (const orgId of [mine, theirs])
      await owner`insert into audit_event (id, event_id, occurred_at, recorded_at, org_id,
          actor_kind, action, status, result, host, application)
        values (gen_random_uuid(), gen_random_uuid(), now(), now() - make_interval(months => 13),
          ${orgId}, 'system', 'test.old', 200, 'ok', 'localhost', 'api')`;
    await owner.end();
    const [row] = await sql`select audit_event_purge(${mine}::uuid, 100) as removed`;
    expect(row?.removed).toBe(1);
    const left = await sql`select org_id::text as org_id from audit_event
      where org_id in (${mine}, ${theirs})`;
    expect(left.map((r) => r.org_id)).toEqual([theirs]);
  });

  test("a write that cannot happen neither fails the caller nor disappears quietly", async () => {
    const lines: string[] = [];
    const logger = createLogger(
      { service: "t", release: "r", env: "test", level: "error" },
      new Writable({
        write: (c, _e, cb) => {
          lines.push(c.toString());
          cb();
        },
      }),
    );
    const gone = createDb({ url: `${url}_missing`, poolMax: 1 });
    const writer = auditWriter(gone.db, logger, { attempts: 2, backoffMs: 1 });
    writer.record(
      async () => [
        {
          id: newId(),
          eventId: newId(),
          occurredAt: new Date(),
          actorKind: "user",
          action: "project.delete",
          status: 200,
          result: "ok",
          host: "localhost",
          application: "api",
        },
      ],
      {},
    );
    await writer.flush();
    await gone.close();
    expect(lines.join("")).toContain("audit.write_failed");
    expect(lines.join("")).toContain("project.delete");
  });

  /** A request as an unidentified or signed-in caller from an address of its own. */
  const from = (ip: string, opts: Parameters<typeof send>[2] = {}) => ({
    ...opts,
    headers: { "x-forwarded-for": ip, ...opts.headers },
  });

  /** A new person who belongs to these organisations, signed in. */
  const person = async (email: string, orgIds: string[]): Promise<Person> => {
    const hash = await Bun.password.hash(PASSWORD, { algorithm: "argon2id" });
    const u = await database.db.transaction((tx) =>
      ensureUser(tx, {
        email,
        name: "Nia New",
        passwordHash: hash,
        nowIso: new Date().toISOString(),
      }),
    );
    for (const orgId of orgIds)
      await database.db
        .insert(schema.org_membership)
        .values({ id: newId(), org_id: orgId, user_id: u.appUserId, role: "member" });
    const res = await app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: DASHBOARD },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    await trail.writer.flush();
    const token = res.headers.get("set-auth-token") as string;
    return { userId: u.userId, appUserId: u.appUserId, email, token };
  };

  test("every spelling of a read that returns what was said is recorded", async () => {
    const one = `/api/v2/bff/conversations/${conversation}`;
    const all = `/api/v2/bff/conversations?project_id=${harbour.project}`;
    let n = 0;
    const read = async (path: string) => {
      const r = await send("GET", path, from(`203.0.113.${++n}`, { as: people.admin }));
      expect([path, r.res.status]).toEqual([path, 200]);
      return r.entries.map((e) => e.action);
    };
    for (const path of [
      `${one}/chunks?fields=*`,
      `${one}/chunks?fields=id,*`,
      `${one}/chunks?fields=id,%20raw_transcript`,
      `${one}/chunks?fields=segments`,
      `${one}?include_chunks=t`,
      `${one}?include_chunks=y`,
      `${one}?include_chunks=%20TRUE%20`,
      `${all}&include_chunks=t`,
      `${all}&fields=merged_transcript`,
      `${all}&fields=*`,
      `${all}&fields=id,*`,
    ])
      expect([path, await read(path)]).toEqual([path, ["transcript.view"]]);
    // A list that names no fields carries summaries.
    expect(await read(all)).toEqual(["conversation.summary_view"]);
    for (const path of [`${all}&fields=id,title&include_chunks=n`, `${one}/chunks?fields=id`])
      expect([path, await read(path)]).toEqual([path, []]);
  });

  test("a screen that shows anything made from conversations is on record", async () => {
    let n = 0;
    const read = async (path: string) => {
      const r = await send("GET", path, from(`198.51.100.${++n}`, { as: people.admin }));
      if (r.res.status !== 200) throw new Error(`error: ${path} ${r.res.status} ${r.text}`);
      return r.entries.map((e) => [e.action, e.org_id]);
    };
    const project = harbour.project;
    for (const [path, action] of [
      ["/api/home/search?query=harbour", "transcript.search"],
      [
        `/api/v2/bff/conversations?project_id=${project}&fields=id,summary`,
        "conversation.summary_view",
      ],
      [`/api/v2/bff/conversations/monitor?project_id=${project}`, "transcript.view"],
      [`/api/agentic/projects/${project}/monitor`, "transcript.view"],
      [`/api/agentic/projects/${project}/conversations`, "conversation.summary_view"],
      [`/api/agentic/projects/${project}/conversations?transcript_query=ferry`, "transcript.view"],
      [`/api/agentic/projects/${project}/memory`, "assistant.view"],
      [`/api/v2/bff/memory/project/${project}`, "assistant.view"],
      [`/api/v2/bff/analysis/projects/${project}/objects`, "analysis.view"],
      [`/api/v2/bff/map/projects/${project}`, "map.view"],
      [`/api/verify/artifacts/${conversation}`, "verify.view"],
    ] as const)
      expect([path, await read(path)]).toEqual([path, [[action, harbour.org]]]);
    // Names and counts say nothing that was said.
    for (const path of [
      `/api/v2/bff/conversations?project_id=${project}&fields=id,title,participant_name`,
      `/api/v2/bff/conversations/count?project_id=${project}`,
      `/api/v2/bff/chats?project_id=${project}`,
    ])
      expect([path, await read(path)]).toEqual([path, []]);
  });

  test("a published result opened without signing in is in its organisation's trail", async () => {
    const token = "published-link-token-000000000000000000000";
    const [report] = await sql`
      insert into project_report (project_id, kind, status, content, public_token, date_created)
      values (${harbour.project}, 'popcorn', 'published', '', ${token}, now()) returning id`;
    await sql`
      insert into canvas_config_revision (id, report_id, popcorn_settings, created_at)
      values (${newId()}, ${report?.id}, '{"public":true}'::json, now())`;
    const r = await send(
      "GET",
      `/api/v2/popcorn/public/${token}/data/bundle.json`,
      from("198.51.100.200"),
    );
    expect([r.res.status, r.text.slice(0, 200)]).toEqual([200, expect.any(String)]);
    expect(only(r.entries)).toMatchObject({
      action: "popcorn.view",
      actor_kind: "participant",
      ip: null,
      user_agent: null,
      org_id: harbour.org,
      project_id: harbour.project,
      object_id: null,
    });
    expect(JSON.stringify(r.entries)).not.toContain(token);
    await sql`delete from project_report where id = ${report?.id}`;
  });

  test("opening a conversation is a summary view, or a transcript view if it carries one", async () => {
    const path = `/api/v2/bff/conversations/${conversation}`;
    const plain = await send("GET", path, from("203.0.113.40", { as: people.admin }));
    expect(only(plain.entries)).toMatchObject({
      action: "conversation.summary_view",
      object_type: "conversation",
      object_id: conversation,
      org_id: harbour.org,
    });
    await sql`update conversation set merged_transcript = 'PRIVATE-MERGED' where id = ${conversation}`;
    const merged = await send("GET", path, from("203.0.113.41", { as: people.admin }));
    expect(merged.text).toContain("PRIVATE-MERGED");
    expect(only(merged.entries).action).toBe("transcript.view");
    await sql`update conversation set merged_transcript = null where id = ${conversation}`;
  });

  test("opening a chat is recorded, and so is an agent reading a summary", async () => {
    const chat = newId();
    const runId = newId();
    const nowIso = new Date().toISOString();
    await database.db.insert(schema.project_chat).values({
      id: chat,
      project_id: harbour.project,
      user_created: people.admin.userId,
      date_created: nowIso,
    });
    await database.db.insert(schema.project_agentic_run).values({
      id: runId,
      project_id: harbour.project,
      project_chat_id: chat,
      directus_user_id: people.admin.userId,
      status: "completed",
      created_at: nowIso,
    });
    for (const [path, type, id] of [
      [`/api/v2/bff/chat-messages?chat_id=${chat}`, "chat", chat],
      [`/api/agentic/chats/${chat}/messages`, "chat", chat],
      [`/api/agentic/runs/${runId}/events`, "run", runId],
    ] as const) {
      const first = await send("GET", path, from("203.0.113.50", { as: people.admin }));
      expect([path, first.res.status]).toEqual([path, 200]);
      // The two message routes name the same chat, so the second is a repeat of the first.
      if (path.startsWith("/api/agentic/chats/")) continue;
      expect(only(first.entries)).toMatchObject({
        action: "chat.view",
        object_id: id,
        org_id: harbour.org,
        project_id: harbour.project,
      });
      expect(only(first.entries).object_type).toContain(type);
    }
    const assistant = await send(
      "GET",
      `/api/agentic/chats/${chat}/messages`,
      from("203.0.113.51", { as: people.admin }),
    );
    expect(only(assistant.entries).action).toBe("chat.view");
    const headers = {
      authorization: "Bearer agent-test-token",
      accept: "application/json, text/event-stream",
    };
    const rest = await send("GET", `/api/v2/agent/conversations/${conversation}`, { headers });
    expect(only(rest.entries)).toMatchObject({
      actor_kind: "agent",
      action: "conversation.summary_view",
      object_id: conversation,
    });
  });

  test("lists of conversations, a chat's context and one's tickets are on record", async () => {
    const chat = newId();
    await database.db.insert(schema.project_chat).values({
      id: chat,
      project_id: harbour.project,
      user_created: people.admin.userId,
      date_created: new Date().toISOString(),
    });
    let n = 0;
    const read = async (path: string, opts: { headers?: Record<string, string> } = {}) => {
      const r = await send(
        "GET",
        path,
        from(`192.0.2.${++n}`, opts.headers ? opts : { as: people.admin }),
      );
      expect([path, r.res.status]).toEqual([path, 200]);
      return r.entries.map((e) => e.action);
    };
    const project = harbour.project;
    for (const [path, action] of [
      [`/api/v2/projects/${project}/conversation-usage`, "conversation.list_view"],
      [`/api/v2/bff/conversations/live?project_id=${project}`, "conversation.list_view"],
      [`/api/chats/${chat}/context`, "chat.view"],
      ["/api/v2/support/tickets", "support.ticket_view"],
    ] as const)
      expect([path, await read(path)]).toEqual([path, [action]]);
    // What the assistant remembers about a person is theirs alone to read.
    expect(await read("/api/v2/bff/memory/user")).toEqual([]);
    // An agent asking a list for more than names gets the summaries with it.
    const headers = { authorization: "Bearer agent-test-token" };
    const list = `/api/v2/agent/projects/${project}/conversations`;
    expect(await read(list, { headers })).toEqual([]);
    expect(await read(`${list}?format=detailed`, { headers })).toEqual([
      "conversation.summary_view",
    ]);
  });

  test("the portal's chunks are on record when someone with an account reads them", async () => {
    const path = `/api/participant/projects/${harbour.project}/conversations/${conversation}/chunks`;
    const anonymous = await send("GET", path, from("192.0.2.60"));
    expect([anonymous.res.status, anonymous.entries]).toEqual([200, []]);
    const signedIn = await send("GET", path, from("192.0.2.61", { as: people.admin }));
    expect(signedIn.res.status).toBe(200);
    expect(only(signedIn.entries)).toMatchObject({
      action: "transcript.view",
      actor_kind: "user",
      actor_email: people.admin.email,
      object_id: conversation,
      org_id: harbour.org,
      application: "portal",
    });
  });

  test("looking at the trail itself writes nothing", async () => {
    for (const path of [
      `/api/user-settings/audit-logs?org_id=${harbour.org}`,
      `/api/user-settings/audit-logs/options?org_id=${harbour.org}`,
    ])
      expect((await send("GET", path, { as: people.owner })).entries).toEqual([]);
  });

  test("a refusal with nobody signed in reaches no organisation, a bounded number of times", async () => {
    const ip = "192.0.2.77";
    const path = `/api/projects/${harbour.project}`;
    const first = await send(
      "DELETE",
      path,
      from(ip, {
        headers: { "x-request-id": "free text <b>", "user-agent": "u".repeat(500) },
      }),
    );
    expect(first.res.status).toBe(401);
    expect(only(first.entries)).toMatchObject({
      org_id: null,
      workspace_id: null,
      project_id: null,
      action: "project.delete",
      object_id: harbour.project,
      result: "denied",
      ip,
      request_id: null,
      user_agent: "u".repeat(200),
    });
    const participant = await send(
      "POST",
      `/api/participant/projects/${harbour.project}/conversations/initiate`,
      from("192.0.2.78", { body: {} }),
    );
    expect(participant.res.status).toBeGreaterThanOrEqual(400);
    expect(only(participant.entries).org_id).toBeNull();
    for (let i = 0; i < 30; i++)
      await app.request(path, { method: "DELETE", headers: { "x-forwarded-for": ip } });
    await trail.writer.flush();
    const [row] = await sql`select count(*)::int as n,
        count(org_id)::int as in_an_organisation from audit_event where ip = ${ip}`;
    expect(row).toMatchObject({ n: 20, in_an_organisation: 0 });
    // Another address is counted on its own.
    expect((await send("DELETE", path, from("192.0.2.79"))).entries).toHaveLength(1);
  });

  test("failed sign-ins from one address add a bounded number of entries", async () => {
    const target = await person("tara@harbour.example", [harbour.org]);
    const ip = "192.0.2.90";
    for (let i = 0; i < 36; i++)
      await app.request("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: DASHBOARD, "x-forwarded-for": ip },
        body: JSON.stringify({ email: target.email, password: "PRIVATE-WRONG-PASSWORD" }),
      });
    await trail.writer.flush();
    const [row] = await sql`select count(*)::int as n from audit_event where ip = ${ip}`;
    expect(row?.n).toBe(30);
  });

  test("a person's own settings make one entry that no organisation gets", async () => {
    const nia = await person("nia@harbour.example", [harbour.org, meadow.org]);
    for (const [method, path, body] of [
      ["POST", `/api/v2/me/notifications/${newId()}/read`, undefined],
      ["POST", "/api/v2/me/notifications/read-all", undefined],
      ["PATCH", "/api/user-settings/name", { first_name: "Nia" }],
    ] as const) {
      const { entries } = await send(method, path, { as: nia, body });
      expect(only(entries)).toMatchObject({ org_id: null, actor_email: nia.email });
    }
    const own = await list(nia);
    expect(own.items.filter((i) => i.action === "notification.read_all")).toHaveLength(1);
  });

  test("a change is on record before its response leaves; a read does not wait", async () => {
    const holder = postgres(url, { max: 1, onnotice: () => {} });
    let answered = false;
    let change: Promise<Response> | undefined;
    await holder.begin(async (tx) => {
      // Reading stays possible; no entry can be inserted until this ends.
      await tx`lock table audit_event in share mode`;
      change = Promise.resolve(
        app.request("/api/v2/bff/tags", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: DASHBOARD,
            authorization: `Bearer ${people.admin.token}`,
            "x-request-id": "0192f5a0-0000-7000-8000-00000000aaaa",
          },
          body: JSON.stringify({ project_id: harbour.project, text: "on record" }),
        }),
      );
      void change.then(() => {
        answered = true;
      });
      const read = await app.request(`/api/conversations/${conversation}/transcript`, {
        headers: { authorization: `Bearer ${people.admin.token}` },
      });
      expect(read.status).toBe(200);
      await Bun.sleep(700);
      expect(answered).toBe(false);
    });
    expect((await change)?.status).toBeLessThan(300);
    // No flush: the entry is there as soon as the answer is.
    const rows = await sql`select action from audit_event
      where request_id = '0192f5a0-0000-7000-8000-00000000aaaa'`;
    expect(rows.map((r) => r.action)).toEqual(["tag.create"]);
    await trail.writer.flush();
    await holder.end();
  });

  test("a change whose entry cannot be written is answered and logged with its request", async () => {
    const lines: string[] = [];
    const logger = createLogger(
      { service: "t", release: "r", env: "test", level: "error" },
      new Writable({
        write: (c, _e, cb) => {
          lines.push(c.toString());
          cb();
        },
      }),
    );
    const gone = createDb({ url: `${url}_missing`, poolMax: 1 });
    // No later tries here: what the last one leaves behind is what has to be told.
    const writer = auditWriter(gone.db, logger, { retryMs: [] });
    const broken = buildApp({ ...deps, audit: { ...trail, writer } });
    const res = await broken.request("/api/v2/bff/tags", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: DASHBOARD,
        authorization: `Bearer ${people.admin.token}`,
        "x-request-id": "0192f5a0-0000-7000-8000-00000000bbbb",
      },
      body: JSON.stringify({ project_id: harbour.project, text: "unrecorded" }),
    });
    expect(res.status).toBeLessThan(300);
    const failure = lines.find((l) => l.includes("audit.write_failed"));
    expect(failure).toContain('"requestId":"0192f5a0-0000-7000-8000-00000000bbbb"');
    expect(failure).toContain("tag.create");
    await gone.close();
  });

  test("a repeated read is a new entry once the object belongs to another organisation", async () => {
    let orgId = harbour.org;
    const moving = buildApp({
      ...deps,
      audit: {
        ...trail,
        resolve: async () => [{ orgId, workspaceId: null, projectId: null }],
      },
    });
    const read = async () => {
      const [before] = await sql`select coalesce(max(seq), 0)::int as seq from audit_event`;
      await moving.request(`/api/v2/bff/conversations/${conversation}/final-transcript`, {
        headers: {
          authorization: `Bearer ${people.admin.token}`,
          "x-forwarded-for": "203.0.113.60",
        },
      });
      await trail.writer.flush();
      const rows = await sql`select org_id::text as org_id from audit_event
        where seq > ${before?.seq ?? 0}`;
      return rows.map((r) => r.org_id);
    };
    expect(await read()).toEqual([harbour.org]);
    expect(await read()).toEqual([]);
    orgId = meadow.org;
    expect(await read()).toEqual([meadow.org]);
  });

  test("the filter pickers offer what happened in the last 90 days", async () => {
    for (const [action, days] of [
      ["test.recent", 89],
      ["test.long_ago", 91],
    ] as const)
      await sql`insert into audit_event (id, event_id, occurred_at, org_id, actor_kind, action,
          status, result, host, application)
        values (gen_random_uuid(), gen_random_uuid(), now() - make_interval(days => ${days}),
          ${harbour.org}, 'system', ${action}, 200, 'ok', 'localhost', 'api')`;
    const res = await send("GET", `/api/user-settings/audit-logs/options?org_id=${harbour.org}`, {
      as: people.owner,
    });
    const options = JSON.parse(res.text) as { actions: { value: string }[] };
    const actions = options.actions.map((a) => a.value);
    expect(actions).toContain("test.recent");
    expect(actions).not.toContain("test.long_ago");
  });

  test("an entry names its object, and no organisation names another's", async () => {
    type Named = { object_type: string; object_id: string; object_name: string | null };
    const org = `org_id=${harbour.org}`;
    const base = "/api/user-settings/audit-logs";
    const read = async (who: Person, query: string) => {
      const res = await app.request(`${base}?page_size=500&${query}`, {
        headers: { authorization: `Bearer ${who.token}` },
      });
      return ((await res.json()) as { items: (Named & { action: string })[] }).items;
    };
    const insert = (orgId: string, type: string, id: string, action: string) =>
      sql`insert into audit_event (id, event_id, occurred_at, org_id, actor_kind, action,
          object_type, object_id, status, result, host, application)
        values (gen_random_uuid(), gen_random_uuid(), now(), ${orgId}, 'system', ${action},
          ${type}, ${id}, 200, 'ok', 'localhost', 'api')`;
    const nameIn = async (query: string, action: string) =>
      (await read(people.admin, query)).find((i) => i.action === action)?.object_name;

    const tag = newId();
    const gone = newId();
    await sql`insert into project_tag (id, project_id, text) values (${tag}, ${harbour.project}, 'Dyke')`;
    await database.db.insert(schema.conversation).values({
      id: gone,
      project_id: harbour.project,
      participant_name: "Gus Gone",
    });
    const [report] = await sql`insert into project_report (project_id, content, kind, status)
      values (${harbour.project}, ${"Intro\n# What the harbour heard\nPRIVATE-BODY"}, 'report',
        'published') returning id::text as id`;

    // Entries from before names were written are named from the object as it is now.
    await insert(harbour.org, "project", harbour.project, "test.old_project");
    await insert(harbour.org, "conversation", gone, "test.old_conversation");
    await insert(harbour.org, "report", report?.id, "test.old_report");
    await insert(harbour.org, "user", people.member.appUserId, "test.old_user");
    await insert(harbour.org, "conversation", newId(), "test.never_there");
    // An object of another organisation is never named.
    await insert(harbour.org, "project", meadow.project, "test.elsewhere");
    await insert(harbour.org, "user", people.other.appUserId, "test.elsewhere_user");
    const [current] = await sql`select name from project where id = ${harbour.project}`;
    expect(await nameIn(org, "test.old_project")).toBe(current?.name);
    expect(await nameIn(org, "test.old_conversation")).toBe("Gus Gone");
    expect(await nameIn(org, "test.old_report")).toBe("What the harbour heard");
    const [milo] = await sql`select display_name from app_user
      where id = ${people.member.appUserId}`;
    expect(await nameIn(org, "test.old_user")).toBe(milo?.display_name);
    for (const action of ["test.never_there", "test.elsewhere", "test.elsewhere_user"])
      expect([action, await nameIn(org, action)]).toEqual([action, null]);

    // A removed tag keeps the name on its entry.
    const removed = await send("DELETE", `/api/projects/${harbour.project}/tags/${tag}`, {
      as: people.admin,
    });
    expect(only(removed.entries)).toMatchObject({ action: "tag.delete", object_name: "Dyke" });
    await sql`delete from project_tag where id = ${tag}`;
    expect(await nameIn(`${org}&actions=tag.delete`, "tag.delete")).toBe("Dyke");

    // An organisation's own role is named from the moment it is made.
    const roles = `/api/v2/orgs/${harbour.org}/roles`;
    const made = await send("POST", roles, {
      as: people.owner,
      body: { name: "Archivist", policies: ["project:read"] },
    });
    expect(only(made.entries)).toMatchObject({ action: "role.create", object_name: "Archivist" });
    const dropped = await send("DELETE", `${roles}/${only(made.entries).object_id}`, {
      as: people.owner,
    });
    expect(only(dropped.entries)).toMatchObject({
      action: "role.delete",
      object_name: "Archivist",
    });

    // A conversation's name is never written, so it goes when the conversation does.
    const opened = await send(
      "GET",
      `/api/v2/bff/conversations/${gone}`,
      from("203.0.113.90", { as: people.admin }),
    );
    expect(only(opened.entries)).toMatchObject({ object_id: gone, object_name: null });
    const views = `${org}&actions=conversation.summary_view`;
    const ofGone = async () => (await read(people.admin, views)).find((i) => i.object_id === gone);
    expect((await ofGone())?.object_name).toBe("Gus Gone");
    await sql`delete from conversation where id = ${gone}`;
    expect(await ofGone()).toMatchObject({ object_name: null });

    // Both exports carry the name.
    const csv = await app.request(`${base}/export?${org}&actions=tag.delete`, {
      headers: { authorization: `Bearer ${people.admin.token}` },
    });
    const lines = (await csv.text()).trim().split("\r\n");
    expect(lines[0]).toContain(",object_label,object_name,object_id,");
    expect(lines[1]).toContain('"Dyke"');
    const json = await app.request(`${base}/export?${org}&actions=tag.delete&format=json`, {
      headers: { authorization: `Bearer ${people.admin.token}` },
    });
    expect(((await json.json()) as Named[])[0]?.object_name).toBe("Dyke");

    // In one's own entries a refused request names nothing.
    await send("DELETE", `/api/projects/${harbour.project}`, { as: people.other });
    const refused = (await read(people.other, "")).filter((i) => i.action === "project.delete");
    expect(refused.length).toBeGreaterThan(0);
    expect(new Set(refused.map((i) => i.object_name))).toEqual(new Set([null]));
  });

  test("an organisation's admins read dembrane staff by name, with no address", async () => {
    const IP = "203.0.113.177";
    const BROWSER = "StaffBrowser/9.9";
    const email = "sam.support@dembrane.example";
    const nowIso = new Date().toISOString();
    const hash = await Bun.password.hash(PASSWORD, { algorithm: "argon2id" });
    const u = await database.db.transaction((tx) =>
      ensureUser(tx, { email, name: "Sam Support", passwordHash: hash, nowIso }),
    );
    const role = newId();
    await sql`insert into directus_roles (id, name) values (${role}, 'Administrator')`;
    await sql`update directus_users set role = ${role} where id = ${u.userId}`;
    await database.db
      .insert(schema.org_membership)
      .values({ id: newId(), org_id: harbour.org, user_id: u.appUserId, role: "admin" });
    await database.db.insert(schema.workspace_membership).values({
      id: newId(),
      workspace_id: harbour.workspace,
      user_id: u.appUserId,
      role: "admin",
    });
    const signIn = await app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: DASHBOARD,
        "x-forwarded-for": IP,
        "user-agent": BROWSER,
      },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    const staff: Person = {
      userId: u.userId,
      appUserId: u.appUserId,
      email,
      token: signIn.headers.get("set-auth-token") as string,
    };
    const changed = await send("PATCH", `/api/v2/bff/projects/${harbour.project}`, {
      as: staff,
      body: { name: "Listening round two" },
      headers: { "x-forwarded-for": IP, "user-agent": BROWSER },
    });
    expect(only(changed.entries)).toMatchObject({
      actor_kind: "staff",
      actor_email: email,
      ip: IP,
    });

    // Through an agent the entry is a staff entry too.
    const grant = newId();
    const client = newId();
    const later = new Date(Date.now() + 3_600_000).toISOString();
    await sql`update org set agent_access_enabled = true where id = ${harbour.org}`;
    await sql`insert into agent_client (id, client_name, created_at)
      values (${client}, 'Support agent', ${nowIso})`;
    await sql`insert into agent_grant (id, client_id, app_user_id, directus_user_id, org_ids,
        scopes, created_at, expires_at, consent_accepted_at)
      values (${grant}, ${client}, ${u.appUserId}, ${u.userId}, ${sql.json([harbour.org])},
        ${sql.json(["read"])}, ${nowIso}, ${later}, ${nowIso})`;
    await sql`insert into agent_token (id, grant_id, pair_id, kind, token_hash, created_at, expires_at)
      values (${newId()}, ${grant}, ${newId()}, 'access', ${hashToken("support-agent-token")},
        ${nowIso}, ${later})`;
    const agent = await send("GET", `/api/v2/agent/conversations/${conversation}/transcript`, {
      headers: {
        authorization: "Bearer support-agent-token",
        "x-forwarded-for": IP,
        "user-agent": BROWSER,
      },
    });
    expect(only(agent.entries)).toMatchObject({ actor_kind: "staff", application: "agent" });

    const as = (who: Person, path: string) =>
      app.request(path, { headers: { authorization: `Bearer ${who.token}` } });
    const org = `org_id=${harbour.org}`;
    const base = "/api/user-settings/audit-logs";
    for (const path of [
      `${base}?page_size=500&${org}`,
      `${base}/options?${org}`,
      `${base}/export?${org}`,
      `${base}/export?${org}&format=json`,
    ]) {
      const res = await as(people.admin, path);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect([path, ...[email, IP, BROWSER].map((s) => text.includes(s))]).toEqual([
        path,
        false,
        false,
        false,
      ]);
      expect(text).toContain("dembrane support, Sam Support");
    }

    const mine = (items: Awaited<ReturnType<typeof list>>["items"]) =>
      items.filter((i) => i.actor.id === u.appUserId);
    const theirs = mine((await list(people.admin, `&${org}`)).items);
    expect(theirs.length).toBeGreaterThanOrEqual(3);
    for (const item of theirs)
      expect(item).toMatchObject({
        ip: null,
        user_agent: null,
        actor: { email: null, name: "dembrane support, Sam Support", kind: "staff" },
      });
    // Everyone else still reads with their address.
    expect((await list(people.owner, `&${org}`)).items.map((i) => i.actor.email)).toContain(
      people.admin.email,
    );
    // Staff, reading the same trail or their own entries, see all of it.
    for (const query of [`&${org}`, ""]) {
      const seen = mine((await list(staff, query)).items);
      expect(seen.map((i) => i.actor.email)).toContain(email);
      expect(seen.map((i) => i.ip)).toContain(IP);
      expect(seen.map((i) => i.user_agent)).toContain(BROWSER);
    }
  });
});
