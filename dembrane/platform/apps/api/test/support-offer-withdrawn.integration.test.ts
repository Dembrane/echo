import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Writable } from "node:stream";
import { DrizzleAccessStore, DrizzleStaffAudit } from "@dembrane/access";
import { ensureUser } from "@dembrane/accounts";
import { createBilling, FakeMollie } from "@dembrane/billing";
import { newId, PlatformError } from "@dembrane/core";
import { createDb, migrate, schema } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { MemoryMailer } from "@dembrane/mail";
import { createLogger } from "@dembrane/observability";
import { staffRoutes } from "@dembrane/staff";
import { MemoryJobSink, tenancyRoutes } from "@dembrane/tenancy";
import { and, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import postgres from "postgres";

// A ticket's offer of access is consent: turning the switch off or removing the staff member
// withdraws it, so join-support with the ticket no longer lets staff in.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const DB = `support_offer_withdrawn_${process.pid}`;

run("a ticket's access offer ends when the customer withdraws consent", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let db: ReturnType<typeof createDb>["db"];
  let app: Hono<Env>;
  const byId = new Map<string, Signed>();
  const people = {} as Record<"staff" | "customer", Signed>;
  const ws = { org: newId(), workspace: newId(), billing: newId() };

  const call = async (who: Signed, method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { "x-as": who.directusUserId, "content-type": "application/json" },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };
  const join = (ticketId: string) =>
    call(people.staff, "POST", `/api/v2/admin/workspaces/${ws.workspace}/join-support`, {
      ticket_id: ticketId,
    });
  const setSwitch = (on: boolean) =>
    call(people.customer, "PATCH", `/api/v2/workspaces/${ws.workspace}/settings`, {
      allow_support_access: on,
    });
  /** A ticket the customer opened on the workspace, offering access for the next hour. */
  const offered = async () => {
    const id = newId();
    await db.insert(schema.support_ticket).values({
      id,
      scope: "workspace",
      orgId: ws.org,
      workspaceId: ws.workspace,
      subject: "Export fails",
      requesterUserId: people.customer.directusUserId,
      source: "app",
      supportAccessUntil: new Date(Date.now() + 3_600_000),
    });
    return id;
  };
  const refused = { status: 403, data: { code: "staff.support_access_disabled" } };

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.unsafe(`create database ${DB}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${DB}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    db = database.db;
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
      const p: Signed = {
        appUserId: u.appUserId,
        directusUserId: u.userId,
        isStaff: Boolean(directusRoleId),
      };
      byId.set(p.directusUserId, p);
      return p;
    };
    people.staff = await person("staff@dembrane.example", "Sam Support", role);
    people.customer = await person("pat@riverbend.example", "Pat Rivers");

    await db.insert(schema.org).values({ id: ws.org, name: "Riverbend Housing" });
    await db
      .insert(schema.billing_account)
      .values({ id: ws.billing, org_id: ws.org, tier: "free" });
    await db.insert(schema.org_membership).values({
      id: newId(),
      org_id: ws.org,
      user_id: people.customer.appUserId as string,
      role: "owner",
    });
    await db.insert(schema.workspace).values({
      id: ws.workspace,
      org_id: ws.org,
      name: "Riverbend",
      billing_account_id: ws.billing,
      visibility: "open_to_organisation",
      allow_support_access: false,
    });
    await db.insert(schema.workspace_membership).values({
      id: newId(),
      workspace_id: ws.workspace,
      user_id: people.customer.appUserId as string,
      role: "admin",
      source: "direct",
    });

    const mailer = new MemoryMailer();
    const dashboardUrl = "https://dashboard.dembrane.example";
    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("requestId", "req-test");
      c.set("principal", byId.get(c.req.header("x-as") ?? "") ?? null);
      await next();
    });
    app.route(
      "/",
      tenancyRoutes({
        db,
        accessStore: new DrizzleAccessStore(db),
        jobs: new MemoryJobSink(),
        dashboardUrl,
        inviteSecret: "test-secret",
      }),
    );
    app.route(
      "/",
      staffRoutes({
        db,
        staffAudit: new DrizzleStaffAudit(db),
        billing: createBilling({
          db,
          mollie: new FakeMollie(),
          mailer,
          logger,
          billingConfig: { webhookUrl: null, forceReconcileFailure: false, dashboardUrl },
        }),
        mailer,
        logger,
        config: { http: { dashboardUrl } },
      }),
    );
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json({ code: err.code }, err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
  });
  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.end();
  });

  test("the switch goes on, then off: the ticket's offer no longer lets staff join", async () => {
    const ticket = await offered();
    expect((await setSwitch(true)).status).toBe(200);
    expect((await setSwitch(false)).status).toBe(200);
    expect(await join(ticket)).toEqual(refused);
  });

  test("staff who joined on the offer are removed: the offer no longer lets them back", async () => {
    const ticket = await offered();
    const joined = await join(ticket);
    expect(joined.status).toBe(200);
    const removed = await call(
      people.customer,
      "DELETE",
      `/api/v2/workspaces/${ws.workspace}/members/${joined.data.membership_id}`,
    );
    expect(removed.status).toBe(200);
    expect(await join(ticket)).toEqual(refused);
    const live = await db
      .select({ id: schema.workspace_membership.id })
      .from(schema.workspace_membership)
      .where(
        and(
          eq(schema.workspace_membership.workspace_id, ws.workspace),
          eq(schema.workspace_membership.user_id, people.staff.appUserId as string),
          isNull(schema.workspace_membership.deleted_at),
        ),
      );
    expect(live).toEqual([]);
  });
});
