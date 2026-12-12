import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore, DrizzleStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { errorBody, newId, PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import { responseRoutes } from "../src";

// Response-feedback triage through the mounted responseRoutes, on a freshly migrated database
// (0068): TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
setDefaultTimeout(60_000);

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `feedback_triage_${process.pid}`;
const B = "/api/v2/admin/response-feedback";

run("response-feedback triage on Postgres", () => {
  let database: ReturnType<typeof createDb>;
  let app: Hono<Env>;
  const ADMIN_ROLE = newId();
  const staff: Signed = {
    directusUserId: newId(),
    appUserId: newId(),
    isStaff: true,
    staffPolicies: STAFF_POLICIES,
  };
  const fb = [newId(), newId()];

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: {
        "x-as": "staff",
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 2 });
    const sql = database.client;
    await sql`insert into directus_roles (id, name) values (${ADMIN_ROLE}, 'Administrator')`;
    await sql`insert into directus_users (id, email, role, status)
      values (${staff.directusUserId}, 'staff@example.test', ${ADMIN_ROLE}, 'active')`;
    await sql`insert into app_user (id, directus_user_id) values (${staff.appUserId}, ${staff.directusUserId})`;
    for (const id of fb)
      await sql`insert into model_response_feedback (id, rating, target_type, target_id)
        values (${id}, 'down', 'chat_message', ${newId()})`;
    const db = database.db;
    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("requestId", "req-test");
      c.set("principal", c.req.header("x-as") === "staff" ? staff : null);
      await next();
    });
    app.route(
      "/",
      responseRoutes({
        db,
        access: new Access(new DrizzleAccessStore(db)),
        staffAudit: new DrizzleStaffAudit(db),
        limiter: new RateLimiter(new MemoryRateCounter()),
      }),
    );
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json(errorBody(err), err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
  });

  afterAll(async () => {
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("new feedback reads untriaged; a triage with a linked ticket reads back on the batch", async () => {
    const before = await call("GET", `${B}/triage-states?ids=${fb.join(",")}`);
    expect(before.data).toEqual({
      [fb[0] as string]: { triage_status: "untriaged", linked_ticket_id: null },
      [fb[1] as string]: { triage_status: "untriaged", linked_ticket_id: null },
    });

    const ticket = newId();
    const t = await call("PATCH", `${B}/${fb[0]}/triage`, {
      triage_status: "ticket_opened",
      linked_ticket_id: ticket,
    });
    expect(t.status).toBe(200);
    expect(t.data).toMatchObject({
      triage_status: "ticket_opened",
      linked_ticket_id: ticket,
      reviewed_by: staff.directusUserId,
    });

    const back = await call("PATCH", `${B}/${fb[0]}/triage`, { triage_status: "untriaged" });
    expect(back.data).toMatchObject({ triage_status: "untriaged", reviewed_by: null });
    expect(back.data.linked_ticket_id).toBe(ticket);

    const after = await call("GET", `${B}/triage-states?ids=${fb[0]}`);
    expect(after.data[fb[0] as string]).toMatchObject({ triage_status: "untriaged" });
  });

  test("an unknown entry is 404", async () => {
    const r = await call("PATCH", `${B}/${newId()}/triage`, { triage_status: "reviewed" });
    expect(r.status).toBe(404);
    const x = await call("PATCH", `${B}/x/triage`, { triage_status: "reviewed" });
    expect(x.status).toBe(404);
  });
});
