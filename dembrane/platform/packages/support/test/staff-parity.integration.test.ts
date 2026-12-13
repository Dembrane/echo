import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Access, DrizzleAccessStore, DrizzleStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { errorBody, newId, PlatformError } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { FilesystemStorage } from "@dembrane/storage";
import { Hono } from "hono";
import postgres from "postgres";
import { supportRoutes } from "../src";
import { grantSupport } from "./support-agent";

// Labels, triage, bulk, macros and the customer card through the mounted supportRoutes,
// on a freshly migrated database (0068): TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
setDefaultTimeout(60_000);

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `support_parity_${process.pid}`;
const S = "/api/v2/admin/support";

type Res = { status: number; data: Record<string, unknown> };

run("staff support parity on Postgres", () => {
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  let app: Hono<Env>;
  let clock = Date.UTC(2026, 11, 1, 9);
  const people = new Map<string, Signed>();
  const ADMIN_ROLE = newId();
  let staff: Signed;

  type Who = Signed & { appUserId: string; email: string };
  const person = async (o: { first?: string; staff?: boolean } = {}) => {
    const p: Who = {
      directusUserId: newId(),
      appUserId: newId(),
      isStaff: o.staff ?? false,
      staffPolicies: (o.staff ?? false) ? STAFF_POLICIES : [],
      email: `p${newId().slice(-12)}@example.test`,
    };
    await sql`insert into directus_users (id, first_name, email, role, status)
      values (${p.directusUserId}, ${o.first ?? null}, ${p.email}, ${o.staff ? ADMIN_ROLE : null}, 'active')`;
    await sql`insert into app_user (id, directus_user_id) values (${p.appUserId}, ${p.directusUserId})`;
    if (o.staff) await grantSupport(sql, p.directusUserId);
    people.set(p.directusUserId, p);
    return p;
  };

  const call = async (as: Signed, method: string, path: string, body?: unknown): Promise<Res> => {
    const res = await app.request(path, {
      method,
      headers: {
        "x-as": as.directusUserId,
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };

  const team = async () => {
    const orgId = newId();
    const ws = newId();
    const billing = newId();
    await sql`insert into org (id, name) values (${orgId}, 'Gemeente Utrecht')`;
    await sql`insert into billing_account (id, org_id, tier) values (${billing}, ${orgId}, 'changemaker')`;
    await sql`insert into billing_account (id, org_id, tier) values (${newId()}, ${orgId}, 'free')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id, visibility)
      values (${ws}, 'Research', ${orgId}, ${billing}, 'open_to_organisation')`;
    const requester = await person({ first: "Ada" });
    await sql`insert into org_membership (id, org_id, user_id, role)
      values (${newId()}, ${orgId}, ${requester.appUserId}, 'member')`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${newId()}, ${ws}, ${requester.appUserId}, 'member', 'direct')`;
    return { orgId, ws, requester };
  };

  const raise = async (who: Signed, ws: string) => {
    const r = await call(who, "POST", "/api/v2/support/tickets", {
      workspace_id: ws,
      kind: "request",
      subject: "Export fails",
      body: "It spins forever",
      suggested_category: "problem",
    });
    expect(r.status).toBe(201);
    return r.data.id as string;
  };

  const meta = async (id: string) => (await call(staff, "GET", `${S}/tickets/${id}/meta`)).data;

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    sql = database.client;
    const db = database.db;
    await sql`insert into directus_roles (id, name) values (${ADMIN_ROLE}, 'Administrator')`;
    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("requestId", "req-test");
      c.set("principal", people.get(c.req.header("x-as") ?? "") ?? null);
      await next();
    });
    app.route(
      "/",
      supportRoutes({
        db,
        access: new Access(new DrizzleAccessStore(db)),
        staffAudit: new DrizzleStaffAudit(db),
        limiter: new RateLimiter(new MemoryRateCounter()),
        now: () => {
          clock += 60_000;
          return new Date(clock);
        },
        replyEmail: {
          jobs: { enqueue: async () => {} },
          dashboardUrl: "https://dash.test",
          content: "full",
        },
        storage: new FilesystemStorage(
          mkdtempSync(join(tmpdir(), "support-parity-")),
          "http://files.test",
        ),
      }),
    );
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json(errorBody(err), err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
    staff = await person({ first: "Sam", staff: true });
  });

  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("triage sets priority, SLA, snooze and labels; a versioned update still lands after it", async () => {
    const { requester, ws } = await team();
    const id = await raise(requester, ws);
    expect(await meta(id)).toMatchObject({ priority: "normal", labels: [] });

    const label = await call(staff, "POST", `${S}/labels`, {
      slug: "Data Export!",
      name: "Data export",
    });
    expect(label.status).toBe(201);
    expect(label.data.slug).toBe("data-export");

    const before = (await call(staff, "GET", `${S}/tickets/${id}`)).data;
    const snooze = "2026-12-05T08:00:00.000Z";
    const t = await call(staff, "PATCH", `${S}/tickets/${id}/triage`, {
      priority: "urgent",
      snoozed_until: snooze,
      label_ids: [label.data.id],
    });
    expect(t.status).toBe(200);
    expect(t.data).toMatchObject({ priority: "urgent", labels: [{ slug: "data-export" }] });
    expect(new Date(t.data.snoozed_until as string).toISOString()).toBe(snooze);
    expect(t.data.sla_due_at).toEqual(expect.any(String));

    // The version read before triage still holds: triage is not on the versioned ticket.
    const reply = await call(staff, "POST", `${S}/tickets/${id}/messages`, {
      id: newId(),
      body: "Looking into it",
      version: before.version,
    });
    expect(reply.status).toBe(200);
    const ticket = (await call(staff, "GET", `${S}/tickets/${id}`)).data;
    const bulk = await call(staff, "POST", `${S}/tickets/bulk`, {
      ticket_ids: [id],
      priority: "low",
    });
    expect(bulk.status).toBe(200);
    const upd = await call(staff, "PATCH", `${S}/tickets/${id}`, {
      category: "billing",
      version: ticket.version,
    });
    expect(upd.status).toBe(200);

    const batch = await call(staff, "GET", `${S}/tickets-meta?ticket_ids=${id},${newId()}`);
    expect(Object.keys(batch.data.tickets as object)).toEqual([id]);

    expect((await call(staff, "DELETE", `${S}/labels/${label.data.id}`)).status).toBe(200);
    expect((await meta(id)).labels).toEqual([]);
  });

  test("bulk sets priority with an SLA on every ticket and adds a label once", async () => {
    const { requester, ws } = await team();
    const ids = [await raise(requester, ws), await raise(requester, ws)];
    const high = await call(staff, "POST", `${S}/tickets/bulk`, {
      ticket_ids: ids,
      priority: "high",
    });
    expect(high.data).toMatchObject({ updated_count: 2 });
    for (const id of ids) {
      const m = await meta(id);
      expect(m.priority).toBe("high");
      expect(m.sla_due_at).toEqual(expect.any(String));
    }
    const label = await call(staff, "POST", `${S}/labels`, { slug: "bulk", name: "Bulk" });
    for (let i = 0; i < 2; i++) {
      const r = await call(staff, "POST", `${S}/tickets/bulk`, {
        ticket_ids: ids,
        add_label_id: label.data.id,
      });
      expect(r.status).toBe(200);
    }
    for (const id of ids) expect((await meta(id)).labels).toHaveLength(1);
  });

  test("macros seed the defaults once and can be created, edited and deleted", async () => {
    const first = await call(staff, "GET", `${S}/macros`);
    const shortcuts = (first.data.macros as { shortcut: string }[]).map((m) => m.shortcut);
    for (const s of ["/ack", "/dpa", "/cap", "/resolved"]) expect(shortcuts).toContain(s);
    expect(shortcuts).not.toContain("/access");
    const again = await call(staff, "GET", `${S}/macros`);
    expect((again.data.macros as unknown[]).length).toBe(shortcuts.length);

    const made = await call(staff, "POST", `${S}/macros`, {
      shortcut: "thanks",
      title: "Thanks",
      body: "Thanks {{first_name}}",
      set_priority: "low",
    });
    expect(made.status).toBe(201);
    expect(made.data.shortcut).toBe("/thanks");
    const dup = await call(staff, "POST", `${S}/macros`, {
      shortcut: "/thanks",
      title: "x",
      body: "y",
    });
    expect(dup.status).toBe(409);
    const edited = await call(staff, "PATCH", `${S}/macros/${made.data.id}`, {
      title: "Thank you",
    });
    expect(edited.data.title).toBe("Thank you");
    expect((await call(staff, "DELETE", `${S}/macros/${made.data.id}`)).status).toBe(200);
  });

  test("the customer card names the requester, their org at its highest tier and recent negative feedback", async () => {
    const { orgId, ws, requester } = await team();
    await sql`insert into account_shared_workspace (org_id, workspace_id) values (${orgId}, ${ws})`;
    await sql`insert into model_response_feedback (id, user_id, rating, reasons, comment, target_type, target_id)
      values (${newId()}, ${requester.directusUserId}, 'down', ${JSON.stringify(["wrong"])}::json, 'Missed the point', 'chat_message', ${newId()})`;
    await sql`insert into model_response_feedback (id, user_id, rating, target_type, target_id)
      values (${newId()}, ${requester.directusUserId}, 'up', 'chat_message', ${newId()})`;
    const id = await raise(requester, ws);
    const card = await call(staff, "GET", `${S}/tickets/${id}/customer-card`);
    expect(card.status).toBe(200);
    expect(card.data).toMatchObject({
      requester: {
        user_id: requester.directusUserId,
        app_user_id: requester.appUserId,
        display_name: "Ada",
        email: requester.email,
      },
      organisation: {
        org_id: orgId,
        name: "Gemeente Utrecht",
        tier: "changemaker",
        shared_workspace_id: ws,
        workspace_count: 1,
      },
      recent_negative_feedback: [{ reasons: ["wrong"], comment: "Missed the point" }],
      open_ticket_count: 1,
      resolved_ticket_count: 0,
    });
  });

  test("an id that is not a UUID is 404, after the audit row is written", async () => {
    for (const [method, path] of [
      ["GET", `${S}/tickets/x/meta`],
      ["GET", `${S}/tickets/x/customer-card`],
      ["DELETE", `${S}/labels/x`],
      ["DELETE", `${S}/macros/x`],
    ] as const)
      expect((await call(staff, method, path)).status).toBe(404);
  });
});
