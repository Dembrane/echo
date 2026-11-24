import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore, DrizzleStaffAudit } from "@dembrane/access";
import { errorBody, newId, PlatformError } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import postgres from "postgres";
import { contract as K, raiseTicket, supportRoutes } from "../src";

setDefaultTimeout(60_000);

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `support_routes_${process.pid}`;

const T = "/api/v2/support/tickets";
const S = "/api/v2/admin/support";
const wordToken = () => `q${newId().slice(-12)}`;

run("support routes", () => {
  let database: ReturnType<typeof createDb>;
  let db: ReturnType<typeof createDb>["db"];
  let sql: postgres.Sql;
  let access: Access;
  let app: Hono<Env>;
  let clock = Date.UTC(2026, 10, 1, 9);
  const people = new Map<string, Signed>();
  let staff: Signed;
  const emails: { to: string; data: Record<string, string> }[] = [];

  type Who = Signed & { appUserId: string; email: string };
  const person = async (o: { first?: string; last?: string; staff?: boolean } = {}) => {
    const p: Who = {
      directusUserId: newId(),
      appUserId: newId(),
      isStaff: o.staff ?? false,
      email: `${wordToken()}@example.test`,
    };
    await sql`insert into directus_users (id, first_name, last_name, email)
      values (${p.directusUserId}, ${o.first ?? null}, ${o.last ?? null}, ${p.email})`;
    await sql`insert into app_user (id, directus_user_id) values (${p.appUserId}, ${p.directusUserId})`;
    people.set(p.directusUserId, p);
    return p;
  };

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    db = database.db;
    sql = database.client;
    access = new Access(new DrizzleAccessStore(db));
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
        access,
        staffAudit: new DrizzleStaffAudit(db),
        limiter: new RateLimiter(new MemoryRateCounter()),
        now: () => {
          clock += 60_000;
          return new Date(clock);
        },
        replyEmail: {
          jobs: {
            enqueue: async (_def, p) => {
              emails.push({ to: p.to, data: p.data });
            },
          },
          dashboardUrl: "https://dash.test",
          content: "full",
        },
      }),
    );
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json(errorBody(err), err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
    staff = await person({ first: "Sam", last: "Staff", staff: true });
  });

  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const call = async (as: Signed | null, method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: {
        ...(as && { "x-as": as.directusUserId }),
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };
  const refused = (r: { status: number; data: Record<string, unknown> }) => [r.status, r.data.code];

  const team = async () => {
    const orgId = newId();
    await sql`insert into org (id, name) values (${orgId}, 'Acme')`;
    const ws = newId();
    const billing = newId();
    await sql`insert into billing_account (id, org_id, tier) values (${billing}, ${orgId}, 'free')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id, visibility)
      values (${ws}, 'Research', ${orgId}, ${billing}, 'open_to_organisation')`;
    const requester = await person({ first: "Ada", last: "Lovelace" });
    const wsAdmin = await person();
    for (const [who, role] of [
      [requester, "member"],
      [wsAdmin, "admin"],
    ] as const) {
      await sql`insert into org_membership (id, org_id, user_id, role)
        values (${newId()}, ${orgId}, ${who.appUserId}, 'member')`;
      await sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
        values (${newId()}, ${ws}, ${who.appUserId}, ${role}, 'direct')`;
    }
    return { orgId, ws, requester, wsAdmin };
  };

  const raise = (who: Signed, workspaceId: string | null, over: Record<string, unknown> = {}) =>
    call(who, "POST", T, {
      workspace_id: workspaceId,
      kind: "request",
      subject: "Export fails",
      body: "It spins forever",
      suggested_category: "problem",
      page_url: "https://dashboard.example/en-US/projects",
      ...over,
    });
  const raised = async (who: Signed, workspaceId: string | null, over = {}) =>
    K.CustomerTicket.parse((await raise(who, workspaceId, over)).data);
  const thread = async (who: Signed, id: string) =>
    K.CustomerTicket.parse((await call(who, "GET", `${T}/${id}`)).data);
  // Raw, not parsed: a schema would strip a leaked key.
  const customerJson = async (who: Signed, raisedAs: { data: Record<string, unknown> }) => {
    const id = raisedAs.data.id;
    const list = (await call(who, "GET", T)).data.tickets as Record<string, unknown>[];
    const one = (await call(who, "GET", `${T}/${id}`)).data;
    return [raisedAs.data, list.find((row) => row.id === id), one];
  };
  const expectHidden = async (
    who: Signed,
    raisedAs: { data: Record<string, unknown> },
    key: string,
  ) => {
    for (const seen of await customerJson(who, raisedAs)) {
      expect(seen).toHaveProperty("id", raisedAs.data.id);
      expect(seen).not.toHaveProperty(key);
    }
  };

  test("every route needs a signed-in caller", async () => {
    for (const [method, path] of [
      ["GET", T],
      ["POST", T],
      ["GET", `${S}/tickets`],
      ["GET", `${S}/people?email=a@example.test`],
    ] as const)
      expect(refused(await call(null, method, path))).toEqual([401, "auth.session_expired"]);
  });

  test("a raised ticket answers 201 and reads back the same on the list and by id", async () => {
    const { orgId, ws, requester } = await team();
    const r = await raise(requester, ws);
    expect(r.status).toBe(201);
    for (const gone of ["private", "can_change_privacy"]) expect(r.data).not.toHaveProperty(gone);
    const t = K.CustomerTicket.parse(r.data);
    expect(t).toMatchObject({
      subject: "Export fails",
      status: "waiting_on_dembrane",
      kind: "request",
      scope: "workspace",
      mine: true,
      workspace: { id: ws, name: "Research" },
      org: { id: orgId, name: "Acme" },
      suggested_category: "problem",
      source: "app",
      resolved_at: null,
    });
    expect(t.messages).toEqual([
      {
        id: expect.any(String),
        body: "It spins forever",
        from: "customer",
        mine: true,
        author_name: null,
        created_at: t.created_at,
      },
    ]);
    expect(await thread(requester, t.id)).toEqual(t);
    expect(K.CustomerTicketList.parse((await call(requester, "GET", T)).data)).toEqual({
      tickets: [t],
    });
  });

  test("one person raises at most 10 tickets and sends at most 60 replies an hour", async () => {
    const { ws, requester, wsAdmin } = await team();
    const own = await raised(requester, ws);
    for (let i = 0; i < 9; i++) expect((await raise(requester, ws)).status).toBe(201);
    const over = await raise(requester, ws);
    expect(refused(over)).toEqual([429, "rate_limit.exceeded"]);
    expect(over.data.params).toEqual({ retry_after_seconds: expect.any(Number) });
    const t = await raised(wsAdmin, ws);
    const reply = () => call(wsAdmin, "POST", `${T}/${t.id}/messages`, { body: "Any news?" });
    for (let i = 0; i < 60; i++) expect((await reply()).status).toBe(200);
    expect(refused(await reply())).toEqual([429, "rate_limit.exceeded"]);
    const ownReply = await call(requester, "POST", `${T}/${own.id}/messages`, { body: "Me too" });
    expect(ownReply.status).toBe(200);
  });

  test("a ticket with no workspace is unplaced and shows no workspace or org", async () => {
    const requester = await person();
    const t = await raised(requester, null);
    expect(t).toMatchObject({ scope: "unplaced", workspace: null, org: null, mine: true });
  });

  test("malformed ids and bodies are refused with 404 or 422, never 500", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    expect(refused(await call(requester, "GET", `${T}/not-a-uuid`))).toEqual([
      404,
      "support.ticket_not_found",
    ]);
    expect(refused(await call(staff, "GET", `${S}/tickets/not-a-uuid`))).toEqual([
      404,
      "support.ticket_not_found",
    ]);
    expect((await raise(requester, "not-a-uuid")).status).toBe(422);
    expect(refused(await raise(requester, newId()))).toEqual([404, "workspace.not_found"]);
    expect((await raise(requester, ws, { subject: " " })).status).toBe(422);
    expect((await raise(requester, ws, { subject: "x".repeat(256) })).status).toBe(422);
    expect((await raise(requester, ws, { kind: "internal" })).status).toBe(422);
    expect((await call(requester, "POST", `${T}/${t.id}/messages`, {})).status).toBe(422);
    expect(
      (await call(staff, "POST", `${S}/tickets/${t.id}/place`, { workspace_id: "x" })).status,
    ).toBe(422);
    const where = async (path: string) => {
      const r = await call(staff, "GET", path);
      return [r.status, (r.data.detail as { loc: string[] }[]).map((i) => i.loc)];
    };
    expect(await where(`${S}/people/not-a-uuid/workspaces`)).toEqual([422, [["path", "userId"]]]);
    expect(await where(`${S}/tickets?queue=everything`)).toEqual([422, [["query", "queue"]]]);
    expect(await where(`${S}/people`)).toEqual([422, [["query", "email"]]]);
  });

  test("another person's ticket reads for the workspace admin and is 404 to an outsider", async () => {
    const { ws, requester, wsAdmin } = await team();
    const t = await raised(requester, ws);
    expect((await call(wsAdmin, "GET", `${T}/${t.id}`)).status).toBe(200);
    expect(refused(await call(await person(), "GET", `${T}/${t.id}`))).toEqual([
      404,
      "support.ticket_not_found",
    ]);
  });

  test("others' messages carry the author's name; own and dembrane's carry none", async () => {
    const { ws, requester, wsAdmin } = await team();
    const t = await raised(requester, ws);
    await call(wsAdmin, "POST", `${T}/${t.id}/messages`, { body: "Seeing it too" });
    await call(staff, "POST", `${S}/tickets/${t.id}/messages`, { body: "On it" });
    const names = (x: K.CustomerTicket) => x.messages.map((m) => [m.from, m.author_name, m.mine]);
    const asAdmin = await thread(wsAdmin, t.id);
    expect(asAdmin.mine).toBe(false);
    expect(names(asAdmin)).toEqual([
      ["customer", "Ada Lovelace", false],
      ["customer", null, true],
      ["dembrane", null, false],
    ]);
    expect(names(await thread(requester, t.id))).toEqual([
      ["customer", null, true],
      ["customer", wsAdmin.email.replace(/@.*/, ""), false],
      ["dembrane", null, false],
    ]);
  });

  test("a teammate's ticket names who raised it; your own and an erased requester's do not", async () => {
    const { ws, requester, wsAdmin } = await team();
    const t = await raised(requester, ws);
    const listed = async (as: Signed) =>
      K.CustomerTicketList.parse((await call(as, "GET", T)).data).tickets.find(
        (x) => x.id === t.id,
      );
    expect((await thread(requester, t.id)).requester_name).toBeNull();
    expect((await listed(requester))?.requester_name).toBeNull();
    expect((await thread(wsAdmin, t.id)).requester_name).toBe("Ada Lovelace");
    expect((await listed(wsAdmin))?.requester_name).toBe("Ada Lovelace");
    await sql`update support_ticket set requester_user_id = ${newId()} where id = ${t.id}`;
    expect((await thread(wsAdmin, t.id)).requester_name).toBeNull();
  });

  test("a message whose author was erased is nobody's own and has no name", async () => {
    const { ws, requester, wsAdmin } = await team();
    const t = await raised(requester, ws);
    const reply = K.CustomerTicket.parse(
      (await call(wsAdmin, "POST", `${T}/${t.id}/messages`, { body: "Seeing it too" })).data,
    ).messages.at(-1);
    await sql`update support_ticket_message set author_user_id = null where id = ${reply?.id ?? ""}`;
    expect(
      (await thread(requester, t.id)).messages.map((m) => [m.body, m.mine, m.author_name]),
    ).toEqual([
      ["It spins forever", true, null],
      ["Seeing it too", false, null],
    ]);
  });

  test("the requester solves a ticket and a reply reopens it", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const solved = K.CustomerTicket.parse(
      (await call(requester, "POST", `${T}/${t.id}/resolve`)).data,
    );
    expect(solved.status).toBe("resolved");
    expect(solved.resolved_at).not.toBeNull();
    const reopened = K.CustomerTicket.parse(
      (await call(requester, "POST", `${T}/${t.id}/messages`, { body: "Back again" })).data,
    );
    expect([reopened.status, reopened.resolved_at]).toEqual(["waiting_on_dembrane", null]);
  });

  test("a workspace admin replies on a member's ticket but cannot mark it solved", async () => {
    const { ws, requester, wsAdmin } = await team();
    const t = await raised(requester, ws);
    expect(
      (await call(wsAdmin, "POST", `${T}/${t.id}/messages`, { body: "Seeing it too" })).status,
    ).toBe(200);
    expect(refused(await call(wsAdmin, "POST", `${T}/${t.id}/resolve`))).toEqual([
      403,
      "access.forbidden",
    ]);
    expect((await thread(requester, t.id)).status).toBe("waiting_on_dembrane");
  });

  test("a staff note never reaches the customer, on the thread, the list or by email", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const say = (body: unknown) => call(staff, "POST", `${S}/tickets/${t.id}/messages`, body);
    expect((await say({ body: "Internal: VIP account", note: true })).status).toBe(200);
    expect((await say({ body: "Fixed, try again" })).status).toBe(200);
    const seen = await thread(requester, t.id);
    expect(seen.status).toBe("waiting_on_customer");
    expect(seen.messages.map((m) => [m.from, m.body])).toEqual([
      ["customer", "It spins forever"],
      ["dembrane", "Fixed, try again"],
    ]);
    expect(JSON.stringify((await call(requester, "GET", T)).data)).not.toContain("VIP");
    const full = K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${t.id}`)).data);
    expect(full.messages.map((m) => [m.visibility, m.body, m.author_name, m.mine])).toEqual([
      ["public", "It spins forever", "Ada Lovelace", false],
      ["internal_note", "Internal: VIP account", "Sam Staff", true],
      ["public", "Fixed, try again", "Sam Staff", true],
    ]);
    expect(full.first_response_at).not.toBeNull();
    expect(emails.filter((e) => e.data.ticket_url?.endsWith(t.id))).toEqual([
      {
        to: requester.email,
        data: expect.objectContaining({ message: "Fixed, try again", author_name: "Sam" }),
      },
    ]);
  });

  test("staff see the page a ticket was raised from; the customer does not", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const asStaff = await call(staff, "GET", `${S}/tickets/${t.id}`);
    expect(K.StaffTicket.parse(asStaff.data).page_url).toBe(
      "https://dashboard.example/en-US/projects",
    );
    expect((await call(requester, "GET", `${T}/${t.id}`)).data).not.toHaveProperty("page_url");
    const blank = await raised(requester, ws, { page_url: null });
    const opened = await call(staff, "POST", `${S}/tickets`, {
      internal: true,
      subject: "Check the mailer",
      body: "Bounces are up",
    });
    for (const id of [blank.id, K.StaffTicket.parse(opened.data).id])
      expect(
        K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${id}`)).data).page_url,
      ).toBeNull();
  });

  test("staff read where a ticket came from as named places; gone ones are left out", async () => {
    const { orgId, ws, requester } = await team();
    const [project, conversation, chat, unnamed] = [newId(), newId(), newId(), newId()];
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed)
      values (${project}, 'Council survey', ${ws}, true)`;
    await sql`insert into conversation (id, project_id, participant_name)
      values (${conversation}, ${project}, 'Group 3')`;
    await sql`insert into project_chat (id, project_id, name) values (${chat}, ${project}, 'Themes')`;
    await sql`insert into project_chat (id, project_id) values (${unnamed}, ${project})`;
    const base = `/w/${ws}/projects/${project}`;
    const trailOf = async (path: string) => {
      const r = await raise(requester, ws, { page_url: `https://dashboard.example/nl-NL${path}` });
      await expectHidden(requester, r, "came_from");
      return K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${r.data.id}`)).data)
        .came_from;
    };
    const head: K.StaffTicket["came_from"] = [
      { kind: "org", name: "Acme", path: `/o/${orgId}/overview` },
      { kind: "workspace", name: "Research", path: `/w/${ws}/home` },
      { kind: "project", name: "Council survey", path: `${base}/home` },
    ];
    expect(await trailOf(`${base}/conversations/${conversation}`)).toEqual([
      ...head,
      { kind: "conversation", name: "Group 3", path: `${base}/conversations/${conversation}` },
    ]);
    expect((await trailOf(`${base}/chats/${chat}`)).at(-1)?.name).toBe("Themes");
    expect((await trailOf(`${base}/chats/${unnamed}`)).at(-1)?.name).toBe("Untitled");
    const theirs = await team();
    const [theirProject, theirConversation] = [newId(), newId()];
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed)
      values (${theirProject}, 'Their project', ${theirs.ws}, true)`;
    await sql`insert into conversation (id, project_id, participant_name)
      values (${theirConversation}, ${theirProject}, 'Their participant')`;
    const crafted = `/w/${ws}/projects/${theirProject}/conversations/${theirConversation}`;
    expect(await trailOf(crafted)).toEqual(head.slice(0, 2));
    expect(await trailOf(`${base}/conversations/${theirConversation}`)).toEqual(head);
    await sql`update conversation set deleted_at = now() where id = ${conversation}`;
    expect(await trailOf(`${base}/conversations/${conversation}`)).toEqual(head);
    expect(await trailOf("/projects")).toEqual([]);
  });

  test("the browser details a ticket was raised with are bounded and shown to staff only", async () => {
    const { ws, requester } = await team();
    const clientOf = async (client: unknown) => {
      const r = await raise(requester, ws, { client });
      expect(r.status).toBe(201);
      await expectHidden(requester, r, "client");
      return K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${r.data.id}`)).data)
        .client;
    };
    const full = {
      release: "570f8e96e3a1",
      browser: "Chrome 131 on Windows",
      locale: "nl-NL",
      viewport: "1366x900",
      last_error: { code: "support.ticket_not_found", at: "2026-11-24T10:00:00.000Z" },
    };
    expect(await clientOf({ ...full, user_agent: "Mozilla/5.0 (secret)" })).toEqual(full);
    expect(
      await clientOf({
        release: "a".repeat(121),
        browser: 131,
        locale: "en-US",
        last_error: { code: "x", at: "yesterday" },
      }),
    ).toEqual({ locale: "en-US" });
    expect(await clientOf("Chrome")).toBeNull();
    expect(await clientOf(undefined)).toBeNull();
  });

  test("a page_url that is not an http(s) link is dropped, never refused", async () => {
    const { ws, requester } = await team();
    const pageOf = async (page_url: unknown) => {
      const r = await raise(requester, ws, { page_url });
      expect(r.status).toBe(201);
      const id = K.CustomerTicket.parse(r.data).id;
      return K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${id}`)).data).page_url;
    };
    for (const bad of [
      "javascript:alert(1)",
      "/en-US/projects",
      "https://dashboard.example/<script>",
      `https://dashboard.example/${"a".repeat(2048)}`,
    ])
      expect(await pageOf(bad)).toBeNull();
    expect(await pageOf("http://localhost:5173/en-US/projects")).toBe(
      "http://localhost:5173/en-US/projects",
    );
  });

  test("staff routes refuse non-staff and leave an audit row before the body is read", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const audit = async () => [
      ...(await sql`select staff_user_id, permission, action, target_type
        from staff_audit_event where target_id = ${t.id} order by created_at, action`),
    ];
    expect(refused(await call(requester, "GET", `${S}/tickets`))).toEqual([
      403,
      "access.staff_only",
    ]);
    expect((await call(requester, "GET", `${S}/tickets/${t.id}`)).status).toBe(403);
    expect(await audit()).toEqual([]);
    expect((await call(staff, "GET", `${S}/tickets/${t.id}`)).status).toBe(200);
    expect((await call(staff, "POST", `${S}/tickets/${t.id}/messages`, {})).status).toBe(422);
    const row = { staff_user_id: staff.directusUserId, permission: "staff:support" };
    expect(await audit()).toEqual([
      { ...row, action: "support.ticket.read", target_type: "ticket" },
      { ...row, action: "support.ticket.message", target_type: "ticket" },
    ]);
  });

  test("the inbox lists by queue; assign takes only me or nobody; category is staff's", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const queue = async (q: string) =>
      K.InboxList.parse((await call(staff, "GET", `${S}/tickets?queue=${q}`)).data)
        .tickets.map((r) => r.id)
        .filter((id) => id === t.id);
    const patch = (b: unknown) => call(staff, "PATCH", `${S}/tickets/${t.id}`, b);
    expect([await queue("unassigned"), await queue("mine")]).toEqual([[t.id], []]);
    const mine = K.StaffTicket.parse((await patch({ assignee: "me" })).data);
    expect(mine.assignee_user_id).toBe(staff.directusUserId);
    expect([await queue("unassigned"), await queue("mine")]).toEqual([[], [t.id]]);
    expect((await patch({ assignee: requester.directusUserId })).status).toBe(422);
    expect(K.StaffTicket.parse((await patch({ assignee: null })).data).assignee_user_id).toBeNull();
    const billed = K.StaffTicket.parse((await patch({ category: "billing" })).data);
    expect([billed.category, billed.suggested_category]).toEqual(["billing", "problem"]);
    expect((await patch({ category: "nonsense" })).status).toBe(422);
    const [row] = K.InboxList.parse(
      (await call(staff, "GET", `${S}/tickets?queue=all&q=%23${t.number}`)).data,
    ).tickets;
    expect(row).toMatchObject({
      number: t.number,
      org_name: "Acme",
      workspace_name: "Research",
      requester_email: requester.email,
      category: "billing",
    });
    const done = K.StaffTicket.parse(
      (await call(staff, "POST", `${S}/tickets/${t.id}/resolve`)).data,
    );
    expect(done.status).toBe("resolved");
    const found = await call(staff, "GET", `${S}/tickets?queue=unassigned&q=%23${t.number}`);
    expect(K.InboxList.parse(found.data).tickets.map((r) => [r.id, r.status])).toEqual([
      [t.id, "resolved"],
    ]);
  });

  test("staff see who took a ticket by name, on the inbox and the ticket", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const colleague = await person({ staff: true });
    const row = async (as: Signed) =>
      K.InboxList.parse((await call(as, "GET", `${S}/tickets?queue=all&q=%23${t.number}`)).data)
        .tickets[0];
    expect((await row(staff))?.assignee_name).toBeNull();
    const taken = K.StaffTicket.parse(
      (await call(staff, "PATCH", `${S}/tickets/${t.id}`, { assignee: "me" })).data,
    );
    expect(taken.assignee_name).toBe("Sam Staff");
    expect((await row(colleague))?.assignee_name).toBe("Sam Staff");
    const seen = K.StaffTicket.parse((await call(colleague, "GET", `${S}/tickets/${t.id}`)).data);
    expect(seen.assignee_name).toBe("Sam Staff");
    await sql`update support_ticket set assignee_user_id = ${newId()} where id = ${t.id}`;
    expect((await row(staff))?.assignee_name).toBeNull();
  });

  test("staff find a person by email, open a ticket on their behalf and place it", async () => {
    const { orgId, ws, requester } = await team();
    expect(refused(await call(staff, "GET", `${S}/people?email=nobody@example.test`))).toEqual([
      404,
      "support.requester_unknown",
    ]);
    const found = K.Person.parse(
      (await call(staff, "GET", `${S}/people?email=${requester.email.toUpperCase()}`)).data,
    );
    const workspaces = [{ id: ws, name: "Research", org_name: "Acme" }];
    expect(found).toEqual({ user_id: requester.directusUserId, workspaces });
    const listed = await call(staff, "GET", `${S}/people/${requester.directusUserId}/workspaces`);
    expect(K.PersonWorkspaces.parse(listed.data)).toEqual({ workspaces });
    const opened = await call(staff, "POST", `${S}/tickets`, {
      requester_email: requester.email,
      workspace_id: null,
      internal: false,
      subject: "We saw your export fail",
      body: "Want a hand?",
    });
    expect(opened.status).toBe(201);
    const t = K.StaffTicket.parse(opened.data);
    expect(t).toMatchObject({ scope: "unplaced", status: "waiting_on_customer" });
    const placed = K.StaffTicket.parse(
      (await call(staff, "POST", `${S}/tickets/${t.id}/place`, { workspace_id: ws })).data,
    );
    expect(placed).toMatchObject({ scope: "workspace", workspace_id: ws, org_id: orgId });
    const seen = await thread(requester, t.id);
    expect(seen).toMatchObject({
      mine: true,
      source: "staff",
      workspace: { id: ws, name: "Research" },
    });
    expect(seen.messages.map((m) => [m.from, m.body])).toEqual([["dembrane", "Want a hand?"]]);
    expect(emails.filter((e) => e.data.ticket_url?.endsWith(t.id))).toEqual([
      { to: requester.email, data: expect.objectContaining({ message: "Want a hand?" }) },
    ]);
  });

  test("staff cannot open on behalf or place into a workspace the requester does not reach", async () => {
    const { requester } = await team();
    const elsewhere = (await team()).ws;
    const field = (r: { status: number; data: Record<string, unknown> }) => [
      r.status,
      r.data.code,
      (r.data.detail as { loc: string[] }[]).map((i) => i.loc),
    ];
    const refusal = [422, "validation.invalid_input", [["body", "workspace_id"]]];
    const opened = await call(staff, "POST", `${S}/tickets`, {
      requester_email: requester.email,
      workspace_id: elsewhere,
      internal: false,
      subject: "We saw your export fail",
      body: "Want a hand?",
    });
    expect(field(opened)).toEqual(refusal);
    const t = await raised(requester, null);
    const placed = await call(staff, "POST", `${S}/tickets/${t.id}/place`, {
      workspace_id: elsewhere,
    });
    expect(field(placed)).toEqual(refusal);
  });

  test("an internal ticket is never on a Support page", async () => {
    const requester = await person();
    const r = await call(staff, "POST", `${S}/tickets`, {
      internal: true,
      subject: "Check the mailer",
      body: "Bounces are up",
    });
    const t = K.StaffTicket.parse(r.data);
    expect([r.status, t.kind, t.requester_user_id]).toEqual([201, "internal", null]);
    expect((await call(requester, "GET", `${T}/${t.id}`)).status).toBe(404);
  });

  test("the Support page lists the newest 100 tickets", async () => {
    const { ws, requester } = await team();
    for (let i = 0; i <= 100; i++)
      await raiseTicket(db, access, requester, {
        workspaceId: ws,
        kind: "request",
        subject: `Ticket ${i}`,
        body: "b",
        suggestedCategory: null,
        pageUrl: null,
        now: new Date(Date.UTC(2026, 9, 1) + i * 60_000).toISOString(),
      });
    const { tickets } = K.CustomerTicketList.parse((await call(requester, "GET", T)).data);
    expect(tickets).toHaveLength(100);
    expect([tickets[0]?.subject, tickets.at(-1)?.subject]).toEqual(["Ticket 100", "Ticket 1"]);
  });

  test("an open ticket stays on the Support page behind 100 newer resolved ones", async () => {
    const { ws, requester } = await team();
    for (let i = 0; i <= 100; i++)
      await raiseTicket(db, access, requester, {
        workspaceId: ws,
        kind: "request",
        subject: i === 0 ? "Still open" : `Done ${i}`,
        body: "b",
        suggestedCategory: null,
        pageUrl: null,
        now: new Date(Date.UTC(2026, 9, 1) + i * 60_000).toISOString(),
      });
    await sql`update support_ticket set status = 'resolved', resolved_at = now()
      where requester_user_id = ${requester.directusUserId} and subject <> 'Still open'`;
    const { tickets } = K.CustomerTicketList.parse((await call(requester, "GET", T)).data);
    expect(tickets).toHaveLength(100);
    expect([tickets[0]?.subject, tickets[1]?.subject, tickets.at(-1)?.subject]).toEqual([
      "Still open",
      "Done 100",
      "Done 2",
    ]);
  });
});
