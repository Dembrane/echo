import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Access, DrizzleAccessStore, DrizzleStaffAudit } from "@dembrane/access";
import { errorBody, newId, PlatformError } from "@dembrane/core";
import { createDb, createTestDatabase } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { FilesystemStorage, type ObjectStorage } from "@dembrane/storage";
import { Hono } from "hono";
import postgres from "postgres";
import { contract as K, openAgentTicket, raiseTicket, supportRoutes } from "../src";

setDefaultTimeout(60_000);

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `support_routes_${process.pid}`;

const T = "/api/v2/support/tickets";
const S = "/api/v2/admin/support";
const F = "/api/v2/feedback/reports";
const PL = "/api/v2/support/places";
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
  const fileRoot = mkdtempSync(join(tmpdir(), "support-files-"));
  const files = new FilesystemStorage(fileRoot, "http://files.test");
  // An upload waits here while a test holds it.
  let uploadGate: Promise<void> = Promise.resolve();
  let uploading = () => {};
  const storage: ObjectStorage = {
    put: async (key, body, type) => {
      uploading();
      await uploadGate;
      return files.put(key, body, type);
    },
    get: (key) => files.get(key),
    exists: (key) => files.exists(key),
    delete: (key) => files.delete(key),
    size: (key) => files.size(key),
    presignUpload: (key, o) => files.presignUpload(key, o),
    presignDownload: (key, o) => files.presignDownload(key, o),
    presignPost: (key, o) => files.presignPost(key, o),
  };
  const emails: { to: string; data: Record<string, string> }[] = [];
  const queued: {
    template: string;
    workflowId: string;
    to: string;
    data: Record<string, string>;
  }[] = [];

  type Who = Signed & { appUserId: string; email: string };
  const ADMIN_ROLE = newId();
  const person = async (
    o: { first?: string; last?: string; staff?: boolean; status?: string } = {},
  ) => {
    const p: Who = {
      directusUserId: newId(),
      appUserId: newId(),
      isStaff: o.staff ?? false,
      email: `${wordToken()}@example.test`,
    };
    await sql`insert into directus_users (id, first_name, last_name, email, role, status)
      values (${p.directusUserId}, ${o.first ?? null}, ${o.last ?? null}, ${p.email},
        ${o.staff ? ADMIN_ROLE : null}, ${o.status ?? "active"})`;
    await sql`insert into app_user (id, directus_user_id) values (${p.appUserId}, ${p.directusUserId})`;
    people.set(p.directusUserId, p);
    return p;
  };

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, dbName);
    database = createDb({ url, poolMax: 4 });
    db = database.db;
    sql = database.client;
    access = new Access(new DrizzleAccessStore(db));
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
        access,
        staffAudit: new DrizzleStaffAudit(db),
        limiter: new RateLimiter(new MemoryRateCounter()),
        now: () => {
          clock += 60_000;
          return new Date(clock);
        },
        replyEmail: {
          jobs: {
            enqueue: async (_def, p, o) => {
              emails.push({ to: p.to, data: p.data });
              queued.push({
                template: p.template,
                workflowId: o.workflowId,
                to: p.to,
                data: p.data,
              });
            },
          },
          dashboardUrl: "https://dash.test",
          content: "full",
        },
        storage,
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

  const png = (name: string, size = 16) =>
    new File([new Uint8Array(size)], name, { type: "image/png" });
  // Multipart as the dashboard sends it: objects and booleans JSON-encoded, nulls left out.
  const form = (fields: Record<string, unknown>, images: File[]) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields))
      if (v !== null) fd.append(k, typeof v === "string" ? v : JSON.stringify(v));
    for (const f of images) fd.append("attachments", f);
    return fd;
  };
  const post = async (as: Signed, path: string, fd: FormData) => {
    const res = await app.request(path, {
      method: "POST",
      headers: { "x-as": as.directusUserId },
      body: fd,
    });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };
  const open = async (as: Signed, url: string) => {
    const res = await app.request(url, { headers: { "x-as": as.directusUserId } });
    return [res.status, res.headers.get("location")];
  };
  // Keys as message/index-name; each send's own folder between them is dropped.
  const storedUnder = (ticketId: string) => {
    const dir = join(fileRoot, "support", ticketId);
    const keys = existsSync(dir) ? [...new Bun.Glob("**/*").scanSync({ cwd: dir })] : [];
    return keys.map((k) => k.replace(/\/[0-9a-f-]{36}\//, "/")).sort();
  };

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
  const raiseWith = (who: Signed, workspaceId: string | null, images: File[], over = {}) =>
    post(
      who,
      T,
      form(
        {
          workspace_id: workspaceId,
          kind: "request",
          subject: "Export fails",
          body: "It spins forever",
          suggested_category: "problem",
          ...over,
        },
        images,
      ),
    );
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
      ["POST", F],
      ["POST", PL],
      ["GET", `${S}/tickets`],
      ["GET", `${S}/people?q=example`],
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
        attachments: [],
      },
    ]);
    expect(await thread(requester, t.id)).toEqual(t);
    expect(K.CustomerTicketList.parse((await call(requester, "GET", T)).data)).toEqual({
      tickets: [t],
      more: false,
      next: null,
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
    expect(await where(`${S}/people`)).toEqual([422, [["query", "q"]]]);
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

  test("a note that asks to resolve is refused and writes nothing: resolving tells the customer, a note does not", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const r = await call(staff, "POST", `${S}/tickets/${t.id}/messages`, {
      body: "Quietly done",
      note: true,
      resolve: true,
    });
    expect(r.status).toBe(422);
    const full = K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${t.id}`)).data);
    expect([full.status, full.messages.length]).toEqual(["waiting_on_dembrane", 1]);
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
        data: expect.objectContaining({ message: "It spins forever", author_name: "Ada" }),
      },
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
    expect(K.StaffTicket.parse(asStaff.data).page_url).toBe("/en-US/projects");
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

  test("staff read where a ticket came from as named places, each saying whether they can open it; gone ones are left out", async () => {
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
      { kind: "org", name: "Acme", path: `/o/${orgId}/overview`, open: false },
      { kind: "workspace", name: "Research", path: `/w/${ws}/home`, open: false },
      { kind: "project", name: "Council survey", path: `${base}/home`, open: false },
    ];
    expect(await trailOf(`${base}/conversations/${conversation}`)).toEqual([
      ...head,
      {
        kind: "conversation",
        name: "Group 3",
        path: `${base}/conversations/${conversation}`,
        open: false,
      },
    ]);
    expect((await trailOf(`${base}/chats/${chat}`)).at(-1)?.name).toBe("Themes");
    expect((await trailOf(`${base}/chats/${unnamed}`)).at(-1)?.name).toBe("Untitled");
    // A support session opens the workspace and what is in it, not the organisation's pages.
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${newId()}, ${ws}, ${staff.appUserId}, 'member', 'staff_support')`;
    expect(
      (await trailOf(`${base}/conversations/${conversation}`)).map((c) => [c.kind, c.open]),
    ).toEqual([
      ["org", false],
      ["workspace", true],
      ["project", true],
      ["conversation", true],
    ]);
    await sql`delete from workspace_membership where workspace_id = ${ws} and user_id = ${staff.appUserId}`;
    const theirs = await team();
    const [theirProject, theirConversation] = [newId(), newId()];
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed)
      values (${theirProject}, 'Their project', ${theirs.ws}, true)`;
    await sql`insert into conversation (id, project_id, participant_name)
      values (${theirConversation}, ${theirProject}, 'Their participant')`;
    // A page the requester cannot open is not kept, so a crafted pairing names nothing.
    const crafted = `/w/${ws}/projects/${theirProject}/conversations/${theirConversation}`;
    expect(await trailOf(crafted)).toEqual([]);
    expect(await trailOf(`${base}/conversations/${theirConversation}`)).toEqual([]);
    const later = await raise(requester, ws, {
      page_url: `https://dashboard.example/nl-NL${base}/conversations/${conversation}`,
    });
    await sql`update conversation set deleted_at = now() where id = ${conversation}`;
    expect((await staffSees(later.data.id)).came_from).toEqual(head);
    expect(await trailOf("/projects")).toEqual([]);
  });

  test("staff see an assistant ticket come from its chat, with the assistant's note; an MCP one names its client", async () => {
    const { orgId, ws, requester } = await team();
    const [project, chat, conversation] = [newId(), newId(), newId()];
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed)
      values (${project}, 'Council survey', ${ws}, true)`;
    await sql`insert into project_chat (id, project_id, name) values (${chat}, ${project}, 'Themes')`;
    await sql`insert into conversation (id, project_id, participant_name)
      values (${conversation}, ${project}, 'Group 3')`;
    const filed = (source: "assistant" | "mcp", context: Record<string, unknown>) =>
      openAgentTicket(db, {
        source,
        requesterUserId: requester.directusUserId,
        workspaceId: ws,
        title: "Export fails",
        body: "It spins forever",
        suggestedCategory: null,
        context,
        now: new Date(clock).toISOString(),
      });
    const staffSees = async (id: string) =>
      K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${id}`)).data);
    const base = `/w/${ws}/projects/${project}`;
    const head: K.StaffTicket["came_from"] = [
      { kind: "org", name: "Acme", path: `/o/${orgId}/overview`, open: false },
      { kind: "workspace", name: "Research", path: `/w/${ws}/home`, open: false },
      { kind: "project", name: "Council survey", path: `${base}/home`, open: false },
    ];
    const asked = await filed("assistant", {
      project_id: project,
      chat_id: chat,
      message_id: "m-1",
      page_context: "Trying to export the report as PDF",
    });
    expect(await staffSees(asked.id)).toMatchObject({
      source: "assistant",
      page_url: null,
      came_from: [
        ...head,
        { kind: "chat", name: "Themes", path: `${base}/chats/${chat}`, open: false },
      ],
      page_context: "Trying to export the report as PDF",
      mcp_client: null,
    });
    const reported = await filed("mcp", {
      client_name: "Claude",
      client_id: "client-1",
      grant_id: "grant-1",
      project_id: project,
      conversation_id: conversation,
      page_context: "Only the assistant's note is shown",
    });
    expect(await staffSees(reported.id)).toMatchObject({
      source: "mcp",
      came_from: [
        ...head,
        {
          kind: "conversation",
          name: "Group 3",
          path: `${base}/conversations/${conversation}`,
          open: false,
        },
      ],
      page_context: null,
      mcp_client: "Claude",
    });
    const theirProject = newId();
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed)
      values (${theirProject}, 'Their project', ${(await team()).ws}, true)`;
    const elsewhere = await filed("mcp", { client_name: "Claude", project_id: theirProject });
    expect((await staffSees(elsewhere.id)).came_from).toEqual(head.slice(0, 2));
    for (const t of [asked, reported]) {
      const seen = (await call(requester, "GET", `${T}/${t.id}`)).data;
      expect(seen).toHaveProperty("id", t.id);
      for (const key of ["page_context", "mcp_client", "came_from"])
        expect(seen).not.toHaveProperty(key);
    }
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

  test("a page_url that is not an http(s) link is dropped, never refused; only its path is kept", async () => {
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
    expect(await pageOf("http://localhost:5173/en-US/projects")).toBe("/en-US/projects");
    expect(await pageOf("https://elsewhere.example/en-US/projects?x=1#y")).toBe("/en-US/projects");
  });

  const surveyIn = async (ws: string) => {
    const [project, conversation] = [newId(), newId()];
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed)
      values (${project}, 'Council survey', ${ws}, true)`;
    await sql`insert into conversation (id, project_id, title)
      values (${conversation}, ${project}, 'Wijkavond Noord')`;
    const base = `/w/${ws}/projects/${project}`;
    return { project, conversation, base, talk: `${base}/conversations/${conversation}` };
  };
  const staffSees = async (id: unknown) =>
    K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${id}`)).data);
  // Keeps the open queues, which list at most 200, to the tests that read them.
  const settle = (...who: Signed[]) =>
    sql`update support_ticket set status = 'resolved', resolved_at = now()
      where requester_user_id in ${sql(who.map((w) => w.directusUserId))}`;

  test("a trail rides on a raised ticket and on Give feedback; staff see each page named, the customer never", async () => {
    const { orgId, ws, requester } = await team();
    const { base, talk } = await surveyIn(ws);
    const trail = {
      pages: [
        { path: `${base}/home`, at: "2026-11-24T09:58:00.000Z" },
        { path: talk, at: "2026-11-24T10:01:00.000Z" },
        { path: "/settings/account", at: "2026-11-24T10:03:00.000Z" },
      ],
      errors: [{ code: "transcription.timeout", at: "2026-11-24T10:02:00.000Z", path: talk }],
    };
    const r = await raise(requester, ws, { trail });
    expect(r.status).toBe(201);
    await expectHidden(requester, r, "trail");
    await expectHidden(requester, r, "about");
    const head: K.StaffTicket["came_from"] = [
      { kind: "org", name: "Acme", path: `/o/${orgId}/overview`, open: false },
      { kind: "workspace", name: "Research", path: `/w/${ws}/home`, open: false },
      { kind: "project", name: "Council survey", path: `${base}/home`, open: false },
    ];
    expect((await staffSees(r.data.id)).trail).toEqual({
      pages: [
        { ...(trail.pages[0] as { path: string; at: string }), crumbs: head },
        {
          ...(trail.pages[1] as { path: string; at: string }),
          crumbs: [
            ...head,
            { kind: "conversation", name: "Wijkavond Noord", path: talk, open: false },
          ],
        },
        {
          ...(trail.pages[2] as { path: string; at: string }),
          crumbs: [{ kind: "page", name: "User settings", path: "/settings/account", open: true }],
        },
      ],
      errors: trail.errors,
    });
    const withImage = await raiseWith(requester, ws, [png("a.png")], { trail });
    expect((await staffSees(withImage.data.id)).trail?.errors).toEqual(trail.errors);
    const fed = await post(
      requester,
      F,
      form({ message: "Stuck", workspace_id: ws, trail: { pages: trail.pages } }, []),
    );
    expect(fed.status).toBe(201);
    expect((await staffSees(fed.data.ticket_id)).trail).toMatchObject({
      pages: [{ path: `${base}/home` }, { path: talk }, { path: "/settings/account" }],
      errors: [],
    });
    expect((await staffSees((await raised(requester, ws)).id)).trail).toBeNull();
    await settle(requester);
  });

  test("a bad trail is dropped whole, never refused", async () => {
    const at = "2026-11-24T10:00:00.000Z";
    const page = (path: string) => ({ path, at });
    const raisers: Signed[] = [];
    const trailOf = async (trail: unknown) => {
      const who = await person();
      raisers.push(who);
      const r = await raise(who, null, { trail });
      expect(r.status).toBe(201);
      return (await staffSees(r.data.id)).trail;
    };
    for (const bad of [
      "pages",
      { pages: Array.from({ length: 11 }, (_, i) => page(`/p${i}`)) },
      { pages: [page("/w/x?token=secret")] },
      { pages: [page("https://evil.example/x")] },
      { pages: [page("//evil.example/x")] },
      { pages: [page(`/${"a".repeat(2048)}`)] },
      { pages: [{ path: "/x", at: "yesterday" }] },
      { pages: [], errors: Array.from({ length: 4 }, () => ({ code: "x", at, path: "/x" })) },
      { pages: [], errors: [{ code: "a".repeat(121), at, path: "/x" }] },
      { pages: [], errors: [] },
    ])
      expect(await trailOf(bad)).toBeNull();
    expect(
      await trailOf({ pages: Array.from({ length: 10 }, (_, i) => page(`/p${i}`)) }),
    ).toMatchObject({
      pages: expect.any(Array),
    });
    expect(await trailOf({ pages: [page(`/${"a".repeat(2047)}`)], extra: 1 })).toEqual({
      pages: [{ ...page(`/${"a".repeat(2047)}`), crumbs: [] }],
      errors: [],
    });
    await settle(...raisers);
  });

  test("places names only thing pages the person can open; a path into a workspace they are not in returns nothing", async () => {
    const { ws, requester } = await team();
    const mine = await surveyIn(ws);
    const theirs = await team();
    const other = await surveyIn(theirs.ws);
    const places = async (paths: string[], as: Signed = requester) => {
      const r = await call(as, "POST", PL, { paths });
      expect(r.status).toBe(200);
      return K.OpenPlaces.parse(r.data).places;
    };
    expect(await places([`/nl-NL${mine.talk}`])).toEqual([
      {
        path: `/nl-NL${mine.talk}`,
        kind: "conversation",
        id: mine.conversation,
        name: "Wijkavond Noord",
        crumbs: expect.arrayContaining([
          { kind: "conversation", name: "Wijkavond Noord", path: mine.talk },
        ]),
      },
    ]);
    expect(await places([other.talk, `${other.base}/home`, `${other.base}/report`])).toEqual([]);
    expect(await places([`${mine.base}/conversations/${other.conversation}`])).toEqual([]);
    expect(await places([`/w/${ws}/projects/${other.project}`])).toEqual([]);
    expect(await places([`${mine.base}/conversations/${newId()}`])).toEqual([]);
    expect(await places([`${mine.base}/conversations`, `/w/${ws}/home`, "/settings"])).toEqual([]);
    const both = await places([other.talk, `${mine.base}/home`, `${mine.base}/report`]);
    expect(both.map((p) => [p.kind, p.name])).toEqual([
      ["project", "Council survey"],
      ["report", "Council survey"],
    ]);
    // Outside the team, the same paths name nothing.
    expect(await places([mine.talk, `${mine.base}/home`], await person())).toEqual([]);
    const tooMany = Array.from({ length: 11 }, () => mine.talk);
    expect(refused(await call(requester, "POST", PL, { paths: tooMany }))).toEqual([
      422,
      "validation.invalid_input",
    ]);
  });

  test("places in a private project are named only for those it is shared with or who run the workspace", async () => {
    const { ws, requester, wsAdmin } = await team();
    const hidden = await surveyIn(ws);
    await sql`update project set visibility = 'private' where id = ${hidden.project}`;
    expect(
      K.OpenPlaces.parse((await call(requester, "POST", PL, { paths: [hidden.talk] })).data),
    ).toEqual({ places: [] });
    const seen = K.OpenPlaces.parse(
      (await call(wsAdmin, "POST", PL, { paths: [hidden.talk] })).data,
    );
    expect(seen.places.map((p) => p.name)).toEqual(["Wijkavond Noord"]);
  });

  test("naming places is limited per person", async () => {
    const someone = await person();
    for (let i = 0; i < 120; i++)
      expect((await call(someone, "POST", PL, { paths: [] })).status).toBe(200);
    expect(refused(await call(someone, "POST", PL, { paths: [] }))).toEqual([
      429,
      "rate_limit.exceeded",
    ]);
    // Counted before the body is read: a bad body past the limit is still 429.
    expect(refused(await call(someone, "POST", PL, { paths: "x" }))).toEqual([
      429,
      "rate_limit.exceeded",
    ]);
  });

  test("a places body past 32 KB is refused before it is read", async () => {
    const someone = await person();
    const res = await app.request(PL, {
      method: "POST",
      headers: { "x-as": someone.directusUserId, "content-type": "application/json" },
      body: JSON.stringify({ paths: ["/x"], pad: "a".repeat(33 * 1024) }),
    });
    expect([res.status, ((await res.json()) as { code: string }).code]).toEqual([
      413,
      "request.too_large",
    ]);
  });

  test("a colleague's private chat, or any chat without chat:use, is never named", async () => {
    const { orgId, ws, requester, wsAdmin } = await team();
    const { base, project } = await surveyIn(ws);
    const chatOf = async (owner: Signed, isPrivate: boolean) => {
      const id = newId();
      await sql`insert into project_chat (id, project_id, name, is_private, user_created)
        values (${id}, ${project}, 'Private notes', ${isPrivate}, ${owner.directusUserId})`;
      return `${base}/chats/${id}`;
    };
    const theirs = await chatOf(wsAdmin, true);
    const own = await chatOf(requester, true);
    const shared = await chatOf(wsAdmin, false);
    const names = async (as: Signed, path: string) =>
      K.OpenPlaces.parse((await call(as, "POST", PL, { paths: [path] })).data).places.map(
        (p) => p.name,
      );
    expect(await names(requester, theirs)).toEqual([]);
    expect(await names(wsAdmin, theirs)).toEqual(["Private notes"]);
    expect(await names(requester, own)).toEqual(["Private notes"]);
    expect(await names(requester, shared)).toEqual(["Private notes"]);
    // An observer cannot raise on the workspace, so raises unplaced.
    const about = async (as: Signed, about_path: string, on: string | null = ws) => {
      const r = await raise(as, on, { about_path });
      expect(r.status).toBe(201);
      return (await staffSees(r.data.id)).about?.id ?? null;
    };
    expect(await about(requester, theirs)).toBeNull();
    expect(await about(requester, own)).toBe(own.split("/").at(-1) ?? "");
    const observer = await person();
    await sql`insert into org_membership (id, org_id, user_id, role)
      values (${newId()}, ${orgId}, ${observer.appUserId}, 'member')`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${newId()}, ${ws}, ${observer.appUserId}, 'observer', 'direct')`;
    expect(await names(observer, shared)).toEqual([]);
    expect(await names(observer, `${base}/home`)).toEqual(["Council survey"]);
    expect(await about(observer, shared, null)).toBeNull();
    await settle(requester, observer);
  });

  test("someone in two workspaces: a path pairing one workspace with the other's project names nothing", async () => {
    const a = await team();
    const b = await team();
    const both = a.requester;
    await sql`insert into org_membership (id, org_id, user_id, role)
      values (${newId()}, ${b.orgId}, ${both.appUserId}, 'member')`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${newId()}, ${b.ws}, ${both.appUserId}, 'member', 'direct')`;
    const inB = await surveyIn(b.ws);
    const crossed = `/w/${a.ws}/projects/${inB.project}/conversations/${inB.conversation}`;
    const asked = async (paths: string[]) =>
      K.OpenPlaces.parse((await call(both, "POST", PL, { paths })).data).places.map((p) => p.id);
    expect(await asked([inB.talk])).toEqual([inB.conversation]);
    expect(await asked([crossed, `/w/${a.ws}/projects/${inB.project}`])).toEqual([]);
    const r = await raise(both, a.ws, { about_path: crossed });
    expect((await staffSees(r.data.id)).about).toBeNull();
    await settle(both);
  });

  test("the trail keeps only pages the requester can open; own org pages and fixed screens stay", async () => {
    const { orgId, ws, requester } = await team();
    const mine = await surveyIn(ws);
    const elsewhere = await team();
    const other = await surveyIn(elsewhere.ws);
    const at = "2026-11-24T10:00:00.000Z";
    const visits = [
      mine.talk,
      other.talk,
      `${other.base}/home`,
      `/w/${elsewhere.ws}/settings/members`,
      `/o/${orgId}/usage`,
      `/o/${elsewhere.orgId}/usage`,
      "/settings/account",
      "/release-notes",
    ];
    const errors = [{ code: "boom", at, path: other.talk }];
    const trail = { pages: visits.map((path) => ({ path, at })), errors };
    const r = await raise(requester, ws, { trail });
    const seen = (await staffSees(r.data.id)).trail;
    expect(seen?.pages.map((p) => p.path)).toEqual([
      mine.talk,
      `/o/${orgId}/usage`,
      "/settings/account",
      "/release-notes",
    ]);
    expect(JSON.stringify(seen?.pages)).not.toContain(other.project);
    expect(JSON.stringify(seen?.pages)).not.toContain(elsewhere.ws);
    expect(JSON.stringify(seen?.pages)).not.toContain(elsewhere.orgId);
    expect(seen?.errors).toEqual(errors);
    const [row] = await sql`select context from support_ticket where id = ${String(r.data.id)}`;
    expect(row?.context.trail.pages.map((p: { path: string }) => p.path)).toEqual([
      mine.talk,
      `/o/${orgId}/usage`,
      "/settings/account",
      "/release-notes",
    ]);
    const fed = await post(requester, F, form({ message: "Stuck", trail }, []));
    expect((await staffSees(fed.data.ticket_id)).trail?.pages.map((p) => p.path)).toEqual([
      mine.talk,
      `/o/${orgId}/usage`,
      "/settings/account",
      "/release-notes",
    ]);
    await settle(requester);
  });

  test("about_path is kept, named for staff, only when the requester can open it; otherwise dropped", async () => {
    const { orgId, ws, requester } = await team();
    const mine = await surveyIn(ws);
    const other = await surveyIn((await team()).ws);
    const aboutOf = async (about_path: unknown) => {
      const r = await raise(requester, ws, { about_path });
      expect(r.status).toBe(201);
      await expectHidden(requester, r, "about");
      return (await staffSees(r.data.id)).about;
    };
    expect(await aboutOf(`/en-US${mine.talk}/transcript`)).toEqual({
      kind: "conversation",
      id: mine.conversation,
      path: `${mine.talk}/transcript`,
      picked: false,
      crumbs: [
        { kind: "org", name: "Acme", path: `/o/${orgId}/overview`, open: false },
        { kind: "workspace", name: "Research", path: `/w/${ws}/home`, open: false },
        { kind: "project", name: "Council survey", path: `${mine.base}/home`, open: false },
        { kind: "conversation", name: "Wijkavond Noord", path: mine.talk, open: false },
      ],
    });
    for (const dropped of [
      other.talk,
      `${mine.base}/conversations/${other.conversation}`,
      `${mine.base}/conversations`,
      "https://evil.example/x",
      `${mine.talk}?q=1`,
      42,
      null,
    ])
      expect([dropped, await aboutOf(dropped)]).toEqual([dropped, null]);
    const [row] = await sql`select context from support_ticket
      where requester_user_id = ${requester.directusUserId} order by created_at limit 1`;
    expect(row?.context.about).toEqual({
      kind: "conversation",
      id: mine.conversation,
      path: `${mine.talk}/transcript`,
      picked: false,
    });
    const picked = await raise(requester, ws, { about_path: mine.talk, about_picked: true });
    expect((await staffSees(picked.data.id)).about?.picked).toBe(true);
    const odd = await raise(requester, ws, { about_path: mine.talk, about_picked: "yes" });
    expect([odd.status, (await staffSees(odd.data.id)).about?.picked]).toEqual([201, false]);
    await settle(requester);
  });

  test("screenshots ride on a raised ticket and a reply; whoever sees the message opens them", async () => {
    const { ws, requester, wsAdmin } = await team();
    const r = await raiseWith(requester, ws, [png("Screen Shot 1.png"), png("crash.png", 32)]);
    expect(r.status).toBe(201);
    const t = K.CustomerTicket.parse(r.data);
    const first = t.messages[0]?.id ?? "";
    const base = `${T}/${t.id}/messages/${first}/attachments`;
    expect(t.messages[0]?.attachments).toEqual([
      {
        id: 0,
        filename: "Screen_Shot_1.png",
        content_type: "image/png",
        size: 16,
        url: `${base}/0`,
      },
      { id: 1, filename: "crash.png", content_type: "image/png", size: 32, url: `${base}/1` },
    ]);
    expect(storedUnder(t.id)).toEqual([`${first}/0-Screen_Shot_1.png`, `${first}/1-crash.png`]);
    const [status, location] = await open(requester, `${base}/1`);
    expect(status).toBe(307);
    expect(location).toMatch(
      new RegExp(
        `^http://files.test/_local-storage/support/${t.id}/${first}/[0-9a-f-]{36}/1-crash.png\\?expires=`,
      ),
    );
    expect((await open(wsAdmin, `${base}/0`))[0]).toBe(307);
    for (const [as, url] of [
      [await person(), `${base}/0`],
      [requester, `${base}/2`],
      [requester, `${base}/x`],
      [requester, `${T}/${t.id}/messages/${newId()}/attachments/0`],
      [requester, `${T}/${t.id}/messages/not-a-uuid/attachments/0`],
    ] as const)
      expect([url, (await open(as, url))[0]]).toEqual([url, 404]);

    const reply = await post(
      wsAdmin,
      `${T}/${t.id}/messages`,
      form({ body: "Mine too" }, [png("mine.png")]),
    );
    expect(reply.status).toBe(200);
    expect(K.CustomerTicket.parse(reply.data).messages.at(-1)).toMatchObject({
      body: "Mine too",
      attachments: [{ id: 0, filename: "mine.png", size: 16 }],
    });
    const asStaff = K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${t.id}`)).data);
    const staffUrl = asStaff.messages[0]?.attachments[1]?.url ?? "";
    expect(staffUrl).toBe(`${S}/tickets/${t.id}/messages/${first}/attachments/1`);
    expect((await open(staff, staffUrl))[0]).toBe(307);
  });

  test("images past feedback's limits are refused before anything is stored", async () => {
    const { ws, requester } = await team();
    const five = [1, 2, 3, 4, 5].map((i) => png(`${i}.png`));
    const tooMany = await raiseWith(requester, ws, five);
    expect([tooMany.status, tooMany.data.code, tooMany.data.params]).toEqual([
      400,
      "support.too_many_attachments",
      { max: 4 },
    ]);
    const text = await raiseWith(requester, ws, [
      new File(["hi"], "a.txt", { type: "text/plain" }),
    ]);
    expect([text.status, text.data.code, text.data.params]).toEqual([
      400,
      "upload.unsupported_type",
      { accepted: "image", content_type: expect.stringMatching(/^text\/plain/) },
    ]);
    const big = await raiseWith(requester, ws, [png("big.png", 10 * 1024 * 1024 + 1)]);
    expect([big.status, big.data.code, big.data.params]).toEqual([
      400,
      "upload.too_large",
      { max_mb: 10 },
    ]);
    const broken = await app.request(T, {
      method: "POST",
      headers: {
        "x-as": requester.directusUserId,
        "content-type": "multipart/form-data; boundary=x",
      },
      body: "not a form",
    });
    expect(broken.status).toBe(400);
    expect((await call(requester, "GET", T)).data.tickets).toEqual([]);
  });

  test("raises, replies and feedback are counted before the body is read: past the limit a bad body is 429", async () => {
    const { ws, requester } = await team();
    for (let i = 0; i < 10; i++) expect((await raise(requester, ws)).status).toBe(201);
    const t = await raised(await person(), null);
    const bad = { subject: "", body: "" };
    expect(refused(await call(requester, "POST", T, bad))).toEqual([429, "rate_limit.exceeded"]);
    const replier = await person();
    for (let i = 0; i < 60; i++)
      expect((await call(replier, "POST", `${T}/${t.id}/messages`, bad)).status).toBe(422);
    expect(refused(await call(replier, "POST", `${T}/${t.id}/messages`, bad))).toEqual([
      429,
      "rate_limit.exceeded",
    ]);
    const reporter = await person();
    for (let i = 0; i < 5; i++)
      expect((await call(reporter, "POST", F, { message: "" })).status).toBe(422);
    expect(refused(await call(reporter, "POST", F, { message: "" }))).toEqual([
      429,
      "rate_limit.exceeded",
    ]);
    await settle(requester);
  });

  test("replies with images count toward the reply limit", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const reply = () =>
      post(requester, `${T}/${t.id}/messages`, form({ body: "Still broken" }, [png("a.png")]));
    for (let i = 0; i < 60; i++) expect((await reply()).status).toBe(200);
    expect(refused(await reply())).toEqual([429, "rate_limit.exceeded"]);
  });

  test("a body past four full images is refused before it is read; four full images pass", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const padded = form({ body: "Hi", padding: "x".repeat(42 * 1024 * 1024) }, []);
    for (const path of [T, `${T}/${t.id}/messages`]) {
      const r = await post(requester, path, padded);
      expect([path, r.status, r.data.code]).toEqual([path, 413, "request.too_large"]);
    }
    const staffSays = await post(staff, `${S}/tickets/${t.id}/messages`, padded);
    expect([staffSays.status, staffSays.data.code]).toEqual([413, "request.too_large"]);
    const full = [1, 2, 3, 4].map((i) => png(`${i}.png`, 10 * 1024 * 1024));
    expect((await raiseWith(requester, ws, full)).status).toBe(201);
  });

  test("the stored key takes the image type's extension; a long name is cut to 120 characters", async () => {
    const { ws, requester } = await team();
    // Bun types a part by its name's extension, so the names here are ones it maps to images.
    const r = await raiseWith(requester, ws, [
      png("Shot.PNG"),
      png("photo.jpeg"),
      png(`${"a".repeat(1000)}.png`),
    ]);
    expect(r.status).toBe(201);
    const t = K.CustomerTicket.parse(r.data);
    const m = t.messages[0];
    const long = `${"a".repeat(116)}.png`;
    expect(m?.attachments.map((a) => [a.filename, a.content_type])).toEqual([
      ["Shot.PNG", "image/png"],
      ["photo.jpeg", "image/jpeg"],
      [long, "image/png"],
    ]);
    expect(storedUnder(t.id)).toEqual([
      `${m?.id}/0-Shot.png`,
      `${m?.id}/1-photo.jpg`,
      `${m?.id}/2-${long}`,
    ]);
  });

  test("a note's screenshot stays with staff; a reply's reaches the customer", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const say = (fields: Record<string, unknown>, images: File[]) =>
      post(staff, `${S}/tickets/${t.id}/messages`, form(fields, images));
    const noted = await say({ body: "Internal: logs attached", note: true }, [png("logs.png")]);
    const note = K.StaffTicket.parse(noted.data).messages.at(-1);
    expect(note).toMatchObject({
      visibility: "internal_note",
      attachments: [{ filename: "logs.png" }],
    });
    const solved = K.StaffTicket.parse(
      (await say({ body: "Fixed, see this", resolve: true }, [png("fixed.png")])).data,
    );
    expect(solved.status).toBe("resolved");
    const reply = solved.messages.at(-1);
    expect(reply).toMatchObject({ visibility: "public", attachments: [{ filename: "fixed.png" }] });

    expect((await open(requester, `${T}/${t.id}/messages/${note?.id}/attachments/0`))[0]).toBe(404);
    expect(JSON.stringify((await call(requester, "GET", `${T}/${t.id}`)).data)).not.toContain(
      "logs.png",
    );
    expect((await open(requester, `${T}/${t.id}/messages/${reply?.id}/attachments/0`))[0]).toBe(
      307,
    );
    const noteUrl = note?.attachments[0]?.url ?? "";
    expect((await open(requester, noteUrl))[0]).toBe(403);
    expect((await open(staff, noteUrl))[0]).toBe(307);
    const audit = await sql`select action from staff_audit_event
      where target_id = ${t.id} and action = 'support.attachment.read'`;
    expect(audit).toHaveLength(1);
  });

  test("a message that cannot be written takes its stored images with it", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    await sql`create or replace function refuse_message() returns trigger language plpgsql as $$
      begin if new.body = 'Refused' then raise exception 'refused'; end if; return new; end $$`;
    await sql`create trigger refuse_message before insert on support_ticket_message
      for each row execute function refuse_message()`;
    try {
      const r = await post(
        requester,
        `${T}/${t.id}/messages`,
        form({ body: "Refused" }, [png("a.png"), png("b.png")]),
      );
      expect(r.status).toBe(500);
    } finally {
      await sql`drop trigger refuse_message on support_ticket_message`;
    }
    expect(storedUnder(t.id)).toEqual([]);
    expect((await thread(requester, t.id)).messages).toHaveLength(1);
  });

  test("a session replay link sent by an older app is dropped, never stored or shown", async () => {
    const { ws, requester } = await team();
    const link = "https://eu.posthog.com/project/1/replay/abc?t=12";
    const r = await raise(requester, ws, { client: { locale: "en-US", replay_url: link } });
    expect(r.status).toBe(201);
    const staffView = (await call(staff, "GET", `${S}/tickets/${r.data.id}`)).data;
    expect(K.StaffTicket.parse(staffView).client).toEqual({ locale: "en-US" });
    expect(JSON.stringify(staffView)).not.toContain("replay");
    const [row] = await sql`select context from support_ticket where id = ${String(r.data.id)}`;
    expect(JSON.stringify(row?.context)).not.toContain("replay");
  });

  test("Give feedback answers the ticket's id and number, images on its first message", async () => {
    const { ws, requester } = await team();
    const projectId = newId();
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed)
      values (${projectId}, 'Census', ${ws}, true)`;
    const page = `https://dash.test/en-US/w/${ws}/projects/${projectId}/home`;
    const client = {
      locale: "nl-NL",
      browser: "Chrome 131 on Windows",
    };
    const r = await post(
      requester,
      F,
      form(
        {
          message: "  Export fails\nIt spins forever.  ",
          suggested_category: "problem",
          workspace_id: ws,
          project_id: projectId,
          page_url: page,
          client,
        },
        [png("Screen Shot.png")],
      ),
    );
    expect(r.status).toBe(201);
    expect(r.data).toEqual({ ticket_id: expect.any(String), number: expect.any(Number) });
    const t = await thread(requester, String(r.data.ticket_id));
    expect(t).toMatchObject({
      number: r.data.number,
      subject: "Export fails",
      kind: "request",
      scope: "workspace",
      source: "feedback",
      suggested_category: "problem",
      workspace: { id: ws },
    });
    const first = t.messages[0]?.id;
    expect(t.messages).toHaveLength(1);
    expect(t.messages[0]).toMatchObject({
      body: "Export fails\nIt spins forever.",
      from: "customer",
      attachments: [{ filename: "Screen_Shot.png", size: 16 }],
    });
    expect(storedUnder(t.id)).toEqual([`${first}/0-Screen_Shot.png`]);
    const asStaff = K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${t.id}`)).data);
    expect(asStaff).toMatchObject({ page_url: new URL(page).pathname, client });
    const [row] = await sql`select context from support_ticket where id = ${t.id}`;
    expect(row?.context.project_id).toBe(projectId);
  });

  test("Give feedback: an idea is feedback, the previous release's form is a problem, and JSON without images works", async () => {
    const reporter = await person();
    const idea = await call(reporter, "POST", F, {
      message: "Dark mode please",
      suggested_category: "idea",
    });
    expect(idea.status).toBe(201);
    expect(await thread(reporter, String(idea.data.ticket_id))).toMatchObject({
      kind: "feedback",
      suggested_category: "idea",
      scope: "unplaced",
      workspace: null,
    });
    const old = await post(
      reporter,
      F,
      form({ message: "It broke", user_agent: "UA", session_replay_url: "x", locale: "en-US" }, []),
    );
    expect(old.status).toBe(201);
    expect(await thread(reporter, String(old.data.ticket_id))).toMatchObject({
      kind: "request",
      suggested_category: "problem",
    });
    expect(
      refused(await call(reporter, "POST", F, { message: "x", suggested_category: "billing" })),
    ).toEqual([422, "validation.invalid_input"]);
  });

  test("a bad id, link or browser detail from the page never refuses feedback; an empty or long message does", async () => {
    const reporter = await person();
    const r = await call(reporter, "POST", F, {
      message: "Hi",
      workspace_id: "not-a-uuid",
      project_id: "../x",
      page_url: "javascript:alert(1)",
      client: "garbage",
    });
    expect(r.status).toBe(201);
    const asStaff = K.StaffTicket.parse(
      (await call(staff, "GET", `${S}/tickets/${r.data.ticket_id}`)).data,
    );
    expect(asStaff).toMatchObject({ scope: "unplaced", page_url: null, client: null });
    const [row] =
      await sql`select context from support_ticket where id = ${String(r.data.ticket_id)}`;
    expect(row?.context).toEqual({ page_url: null });
    for (const message of ["   ", "x".repeat(5001)])
      expect(refused(await call(reporter, "POST", F, { message }))).toEqual([
        422,
        "validation.invalid_input",
      ]);
  });

  test("line breaks count once, as typed, though multipart sends them as CRLF", async () => {
    const reporter = await person();
    const lines = "a\n".repeat(2500).trim();
    const r = await post(reporter, F, form({ message: lines }, [png("a.png")]));
    expect(r.status).toBe(201);
    const t = await thread(reporter, String(r.data.ticket_id));
    expect(t.messages[0]?.body).toBe(lines);
  });

  test("five feedback reports per person in ten minutes", async () => {
    const reporter = await person();
    for (let i = 0; i < 5; i++)
      expect((await call(reporter, "POST", F, { message: `Report ${i}` })).status).toBe(201);
    expect(refused(await call(reporter, "POST", F, { message: "One more" }))).toEqual([
      429,
      "rate_limit.exceeded",
    ]);
    expect((await raise(reporter, null)).status).toBe(201);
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

  test("the inbox lists by queue; assign takes me, a colleague or nobody; category is staff's", async () => {
    const { orgId, ws, requester } = await team();
    const t = await raised(requester, ws);
    // The customer's pick is the category staff see set, until they change it.
    const opened = K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${t.id}`)).data);
    expect([opened.category, opened.suggested_category]).toEqual(["problem", "problem"]);
    const queue = async (q: string) =>
      K.InboxList.parse((await call(staff, "GET", `${S}/tickets?queue=${q}`)).data)
        .tickets.map((r) => r.id)
        .filter((id) => id === t.id);
    const patch = (b: unknown) => call(staff, "PATCH", `${S}/tickets/${t.id}`, b);
    expect([await queue("unassigned"), await queue("mine")]).toEqual([[t.id], []]);
    const mine = K.StaffTicket.parse((await patch({ assignee: "me" })).data);
    expect(mine.assignee_user_id).toBe(staff.directusUserId);
    expect([await queue("unassigned"), await queue("mine")]).toEqual([[], [t.id]]);
    expect(refused(await patch({ assignee: requester.directusUserId }))).toEqual([
      422,
      "support.assignee_not_staff",
    ]);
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
    expect(K.InboxList.parse(found.data).org).toBeNull();
    const byOrg = K.InboxList.parse(
      (await call(staff, "GET", `${S}/tickets?queue=unassigned&org=${orgId}`)).data,
    );
    expect(byOrg.org).toEqual({ id: orgId, name: "Acme" });
    expect(byOrg.tickets.map((r) => [r.id, r.status])).toEqual([[t.id, "resolved"]]);
    expect((await call(staff, "GET", `${S}/tickets?org=nope`)).status).toBe(422);
    expect(
      K.InboxList.parse((await call(staff, "GET", `${S}/tickets?org=${newId()}`)).data),
    ).toEqual({ tickets: [], org: null, more: false, next: null });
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
    expect(taken.assignee_avatar).toBeNull();
    expect((await row(colleague))?.assignee_name).toBe("Sam Staff");
    // Their picture goes with their name, on the list, the ticket and the staff list.
    const picture = newId();
    await sql`update directus_users set avatar = ${picture} where id = ${staff.directusUserId}`;
    expect((await row(colleague))?.assignee_avatar).toBe(picture);
    expect(
      K.StaffTicket.parse((await call(colleague, "GET", `${S}/tickets/${t.id}`)).data)
        .assignee_avatar,
    ).toBe(picture);
    const note = await call(staff, "POST", `${S}/tickets/${t.id}/messages`, {
      body: "Checking.",
      note: true,
    });
    expect(note.status).toBe(200);
    const thread = K.StaffTicket.parse(
      (await call(colleague, "GET", `${S}/tickets/${t.id}`)).data,
    ).messages;
    expect(thread.at(-1)?.author_avatar).toBe(picture);
    expect(thread[0]?.author_avatar).toBeNull();
    expect(
      K.StaffList.parse((await call(colleague, "GET", `${S}/staff`)).data).staff.find(
        (m) => m.id === staff.directusUserId,
      )?.avatar,
    ).toBe(picture);
    const seen = K.StaffTicket.parse((await call(colleague, "GET", `${S}/tickets/${t.id}`)).data);
    expect(seen.assignee_name).toBe("Sam Staff");
    await sql`update support_ticket set assignee_user_id = ${newId()} where id = ${t.id}`;
    expect((await row(staff))?.assignee_name).toBeNull();
  });

  test("staff assign a colleague; anyone not active staff is refused and the ticket keeps its holder", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const colleague = await person({ first: "Kim", last: "Colleague", staff: true });
    const gone = await person({ first: "Old", last: "Staff", staff: true, status: "suspended" });
    const patch = (assignee: unknown) => call(staff, "PATCH", `${S}/tickets/${t.id}`, { assignee });
    const taken = K.StaffTicket.parse((await patch(colleague.directusUserId)).data);
    expect([taken.assignee_user_id, taken.assignee_name]).toEqual([
      colleague.directusUserId,
      "Kim Colleague",
    ]);
    const mine = await call(colleague, "GET", `${S}/tickets?queue=mine`);
    expect(K.InboxList.parse(mine.data).tickets.map((r) => r.id)).toContain(t.id);
    for (const id of [gone.directusUserId, requester.directusUserId, newId()])
      expect(refused(await patch(id))).toEqual([422, "support.assignee_not_staff"]);
    expect((await patch("someone")).status).toBe(422);
    const kept = K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${t.id}`)).data);
    expect(kept.assignee_user_id).toBe(colleague.directusUserId);
  });

  test("staff list every active staff member by name, audited; others are refused", async () => {
    const zed = await person({ first: "Zed", last: "Zulu", staff: true });
    const amy = await person({ first: "Amy", staff: true });
    const mailOnly = await person({ staff: true });
    const archived = await person({ first: "Arch", staff: true, status: "archived" });
    const outsider = await person({ first: "Aaron", last: "Customer" });
    expect(refused(await call(outsider, "GET", `${S}/staff`))).toEqual([403, "access.staff_only"]);
    const { staff: list } = K.StaffList.parse((await call(staff, "GET", `${S}/staff`)).data);
    const ids = list.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining([zed.directusUserId, amy.directusUserId]));
    expect(ids).not.toContain(archived.directusUserId);
    expect(ids).not.toContain(outsider.directusUserId);
    expect(list.find((s) => s.id === mailOnly.directusUserId)?.name).toBe(
      mailOnly.email.split("@")[0],
    );
    expect(list.find((s) => s.id === staff.directusUserId)?.name).toBe("Sam Staff");
    const names = list.map((s) => s.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    const [audit] = await sql`select action from staff_audit_event
      where staff_user_id = ${staff.directusUserId} and action = 'support.staff.list'`;
    expect(audit?.action).toBe("support.staff.list");
  });

  test("an inbox row names its requester and previews the last message, notes marked", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const row = async () =>
      K.InboxList.parse((await call(staff, "GET", `${S}/tickets?q=%23${t.number}`)).data)
        .tickets[0];
    expect(await row()).toMatchObject({
      requester_name: "Ada Lovelace",
      last_message: { body: "It spins forever", visibility: "public" },
    });
    await call(staff, "POST", `${S}/tickets/${t.id}/messages`, {
      body: `${"x".repeat(300)} end`,
      note: true,
    });
    const noted = await row();
    expect(noted?.last_message?.visibility).toBe("internal_note");
    expect(noted?.last_message?.body).toBe("x".repeat(200));
  });

  const find = async (q: string) =>
    K.PeopleFound.parse(
      (await call(staff, "GET", `${S}/people?${new URLSearchParams({ q })}`)).data,
    );

  test("staff find a person by part of their email, open a ticket on their behalf and place it", async () => {
    const { orgId, ws, requester } = await team();
    expect(await find("nobody-at-all@example.test")).toEqual({ people: [], more: false });
    const found = await find(requester.email.split("@")[0]?.toUpperCase() ?? "");
    expect(found).toEqual({
      people: [
        {
          user_id: requester.directusUserId,
          email: requester.email,
          name: "Ada Lovelace",
          orgs: [{ id: orgId, name: "Acme", workspaces: [{ id: ws, name: "Research" }] }],
        },
      ],
      more: false,
    });
    const workspaces = [{ id: ws, name: "Research", org_name: "Acme" }];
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

  test("people match part of an email, name, org or workspace name, grouped by org; 10 at most with more", async () => {
    const tag = wordToken();
    const orgId = newId();
    await sql`insert into org (id, name) values (${orgId}, ${`Gemeente ${tag}`})`;
    const billing = newId();
    await sql`insert into billing_account (id, org_id, tier) values (${billing}, ${orgId}, 'free')`;
    const open = newId();
    const shut = newId();
    // Org members reach the panel without a membership of their own; the board is private.
    await sql`insert into workspace (id, name, org_id, billing_account_id, visibility, settings)
      values (${open}, ${`Panel ${tag}`}, ${orgId}, ${billing}, 'open_to_organisation',
          '{"inherit_organisation_members": true}'),
        (${shut}, 'Board', ${orgId}, ${billing}, 'private', '{}')`;
    const named = await person({ first: "Grace", last: `Hopper${tag}` });
    const inOrg = await person();
    const direct = await person();
    await sql`insert into org_membership (id, org_id, user_id, role)
      values (${newId()}, ${orgId}, ${inOrg.appUserId}, 'member')`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${newId()}, ${shut}, ${direct.appUserId}, 'member', 'direct')`;
    const visitor = await person();
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${newId()}, ${open}, ${visitor.appUserId}, 'admin', 'staff_support')`;
    const ids = (f: K.PeopleFound) => f.people.map((x) => x.user_id).sort();
    // A name, whole or in part.
    expect(ids(await find(`grace hopper${tag}`))).toEqual([named.directusUserId]);
    // An org name finds its members and its workspaces' direct members, with what they reach.
    const byOrg = await find(`gemeente ${tag}`.toUpperCase());
    expect(ids(byOrg)).toEqual([inOrg.directusUserId, direct.directusUserId].sort());
    const orgsOf = (who: { directusUserId: string }) =>
      byOrg.people.find((x) => x.user_id === who.directusUserId)?.orgs;
    expect(orgsOf(inOrg)).toEqual([
      { id: orgId, name: `Gemeente ${tag}`, workspaces: [{ id: open, name: `Panel ${tag}` }] },
    ]);
    expect(orgsOf(direct)).toEqual([
      { id: orgId, name: `Gemeente ${tag}`, workspaces: [{ id: shut, name: "Board" }] },
    ]);
    // A workspace name finds who reaches it: through the org, or a direct membership; a support visit never counts.
    expect(ids(await find(`panel ${tag}`))).toEqual([inOrg.directusUserId]);
    await sql`update workspace set name = ${`Board ${tag}`} where id = ${shut}`;
    expect(ids(await find(`board ${tag}`))).toEqual([direct.directusUserId]);
    // Like wildcards are matched as text.
    expect(await find(`${tag}%_`)).toEqual({ people: [], more: false });
    for (let i = 0; i < 11; i++) await person({ first: `Many${tag}` });
    const many = await find(`many${tag}`);
    expect([many.people.length, many.more]).toEqual([10, true]);
  });

  test("a q under 2 characters is 422", async () => {
    for (const q of ["", "a", " b "])
      expect((await call(staff, "GET", `${S}/people?${new URLSearchParams({ q })}`)).status).toBe(
        422,
      );
    expect((await call(staff, "GET", `${S}/people`)).status).toBe(422);
    expect((await call(staff, "GET", `${S}/people?q=${"x".repeat(256)}`)).status).toBe(422);
  });

  // sam's key: open and note only, under its own permission.
  const openOnly = async () => {
    const sam = await person({ first: "Sam", last: "Bot", staff: true });
    const key = { ...sam, isStaff: false, staffPolicies: ["staff:support_open" as const] };
    people.set(sam.directusUserId, key);
    return key;
  };

  test("a support_open key opens a ticket and adds a note, answered with id, number and link only", async () => {
    const { requester } = await team();
    const sam = await openOnly();
    const opened = await call(sam, "POST", `${S}/tickets`, {
      requester_email: requester.email,
      workspace_id: null,
      internal: false,
      subject: "From WhatsApp",
      body: "Their export fails",
    });
    expect(opened.status).toBe(201);
    expect(Object.keys(opened.data).sort()).toEqual(["id", "link", "number"]);
    const id = String(opened.data.id);
    expect(opened.data.link).toBe(`https://dash.test/en-US/admin/support/${id}`);
    expect(queued.some((q) => q.workflowId.startsWith("support.opened:"))).toBe(true);
    expect(
      queued.filter((q) => q.to === requester.email && q.data.ticket_url?.endsWith(id)),
    ).toHaveLength(1);
    const noted = await call(sam, "POST", `${S}/tickets/${id}/messages`, {
      body: "Follow-up from WhatsApp",
      note: true,
      resolve: false,
    });
    expect(noted.status).toBe(200);
    expect(Object.keys(noted.data).sort()).toEqual(["id", "link", "number"]);
    const t = K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${id}`)).data);
    expect(t.messages.map((m) => [m.visibility, m.body])).toEqual([
      ["public", "Their export fails"],
      ["internal_note", "Follow-up from WhatsApp"],
    ]);
    const internal = await call(sam, "POST", `${S}/tickets`, {
      requester_email: null,
      workspace_id: null,
      internal: true,
      subject: "Lead from email",
      body: "No account yet",
    });
    expect([internal.status, Object.keys(internal.data).sort()]).toEqual([
      201,
      ["id", "link", "number"],
    ]);
  });

  test("a support_open key reads nothing and writes no public reply", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const sam = await openOnly();
    const tries = [
      await call(sam, "GET", `${S}/tickets`),
      await call(sam, "GET", `${S}/tickets/${t.id}`),
      await call(sam, "GET", `${S}/people?q=${requester.email}`),
      await call(sam, "PATCH", `${S}/tickets/${t.id}`, { category: "billing" }),
      await call(sam, "POST", `${S}/tickets/${t.id}/resolve`, {}),
      await call(sam, "POST", `${S}/tickets/${t.id}/messages`, {
        body: "Hi",
        note: false,
        resolve: false,
      }),
      await call(sam, "POST", `${S}/tickets/${t.id}/messages`, {
        body: "Hi",
        note: false,
        resolve: true,
      }),
    ];
    expect(tries.map(refused)).toEqual(Array(7).fill([403, "access.staff_only"]));
    const after = K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${t.id}`)).data);
    expect(after.messages).toHaveLength(1);
    expect(after.status).toBe("waiting_on_dembrane");
  });

  test("support_open calls are audited under their own permission", async () => {
    const sam = await openOnly();
    const opened = await call(sam, "POST", `${S}/tickets`, {
      requester_email: null,
      workspace_id: null,
      internal: true,
      subject: "Audit me",
      body: "Note follows",
    });
    await call(sam, "POST", `${S}/tickets/${opened.data.id}/messages`, {
      body: "A note",
      note: true,
      resolve: false,
    });
    const rows = await sql`select permission, action from staff_audit_event
      where staff_user_id = ${sam.directusUserId} order by created_at, action`;
    expect([...rows]).toEqual([
      { permission: "staff:support_open", action: "support.ticket.open" },
      { permission: "staff:support_open", action: "support.ticket.message" },
    ]);
  });

  const openFor = (as: Signed, email: string | null, workspaceId: string | null = null) =>
    call(as, "POST", `${S}/tickets`, {
      requester_email: email,
      workspace_id: workspaceId,
      internal: false,
      subject: "Hi",
      body: "Hello",
    });

  test("the key is answered the same whether or not the address has an account or reaches the workspace", async () => {
    const { ws, requester } = await team();
    const other = await team();
    const sam = await openOnly();
    const nobody = "nobody-at-all@example.test";
    const answers = [
      await openFor(sam, requester.email, ws),
      await openFor(sam, requester.email, other.ws),
      await openFor(sam, requester.email, newId()),
      await openFor(sam, nobody),
      await openFor(sam, nobody, ws),
      await openFor(sam, nobody, newId()),
    ];
    expect(answers.map((a) => [a.status, Object.keys(a.data).sort()])).toEqual(
      Array(6).fill([201, ["id", "link", "number"]]),
    );
    const read = async (a: { data: Record<string, unknown> }) =>
      K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${a.data.id}`)).data);
    expect(await read(answers[0] as (typeof answers)[number])).toMatchObject({
      scope: "workspace",
      workspace_id: ws,
    });
    for (const a of answers.slice(1, 3))
      expect(await read(a)).toMatchObject({ scope: "unplaced", workspace_id: null });
    for (const a of answers.slice(3)) {
      const t = await read(a);
      expect(t).toMatchObject({ scope: "internal", workspace_id: null });
      expect(t.messages[0]?.body).toBe(`For ${nobody}, who has no account.\n\nHello`);
    }
    expect(emails.filter((e) => e.to === nobody)).toEqual([]);
    // Staff themselves are still told.
    expect(refused(await openFor(staff, nobody))).toEqual([422, "support.requester_unknown"]);
    expect((await openFor(staff, requester.email, other.ws)).status).toBe(422);
    // No address at all says nothing about anyone.
    expect(refused(await openFor(sam, null))).toEqual([422, "support.requester_unknown"]);
  });

  test("the key opens at most 20 tickets an hour; staff are not counted", async () => {
    const { requester } = await team();
    const sam = await openOnly();
    for (let i = 0; i < 20; i++) expect((await openFor(sam, requester.email)).status).toBe(201);
    expect(refused(await openFor(sam, requester.email))).toEqual([429, "rate_limit.exceeded"]);
    expect(refused(await openFor(sam, "nobody-at-all@example.test"))).toEqual([
      429,
      "rate_limit.exceeded",
    ]);
    for (let i = 0; i < 21; i++) expect((await openFor(staff, requester.email)).status).toBe(201);
  });

  test("a custom role that manages settings sees the workspace's tickets and may offer access, like an admin", async () => {
    const { orgId, ws, requester } = await team();
    const holder = async (policies: string[]) => {
      const who = await person();
      const role = newId();
      await sql`insert into org_custom_role (id, org_id, name, policies)
        values (${role}, ${orgId}, ${`Role ${role}`}, ${JSON.stringify(policies)}::json)`;
      await sql`insert into org_membership (id, org_id, user_id, role)
        values (${newId()}, ${orgId}, ${who.appUserId}, 'member')`;
      await sql`insert into workspace_membership
        (id, workspace_id, user_id, role, source, custom_role_id, custom_role_standing)
        values (${newId()}, ${ws}, ${who.appUserId}, 'member', 'direct', ${role}, 'member')`;
      return { who, role };
    };
    const t = await raised(requester, ws);
    const manager = await holder([
      "settings:manage",
      "project:read",
      "conversation:read",
      "chat:use",
    ]);
    const chatter = await holder(["project:read", "conversation:read", "chat:use"]);

    expect((await call(manager.who, "GET", `${T}/${t.id}`)).status).toBe(200);
    const listed = (await call(manager.who, "GET", T)).data.tickets as { id: string }[];
    expect(listed.map((x) => x.id)).toContain(t.id);
    expect((await raise(manager.who, ws, { offer_access: true })).status).toBe(201);

    expect((await call(chatter.who, "GET", `${T}/${t.id}`)).status).toBe(404);
    expect(refused(await raise(chatter.who, ws, { offer_access: true }))).toEqual([
      403,
      "access.forbidden",
    ]);

    // A deleted role grants nothing.
    await sql`update org_custom_role set deleted_at = now() where id = ${manager.role}`;
    expect((await call(manager.who, "GET", `${T}/${t.id}`)).status).toBe(404);
  });

  const offerEvents = async (ws: string) => [
    ...(await sql`select event_code, actor_user_id, staff_user_id, params from support_access_event
      where workspace_id = ${ws} order by created_at`),
  ];
  const ticketsIn = async (ws: string) =>
    (await sql`select count(*)::int as n from support_ticket where workspace_id = ${ws}`)[0]?.n;
  const staffTicket = async (id: unknown) =>
    K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${id}`)).data);

  test("an admin's offer sets support_access_until to opened plus 24h and writes ticket_access_offered", async () => {
    const { ws, wsAdmin } = await team();
    const r = await raise(wsAdmin, ws, { offer_access: true });
    expect(r.status).toBe(201);
    const t = await staffTicket(r.data.id);
    expect(Date.parse(t.support_access_until ?? "")).toBe(
      Date.parse(t.created_at) + 24 * 3_600_000,
    );
    expect(await offerEvents(ws)).toEqual([
      {
        event_code: "ticket_access_offered",
        actor_user_id: wsAdmin.appUserId,
        staff_user_id: null,
        params: { ticket_id: t.id, number: t.number, until: t.support_access_until },
      },
    ]);
    await expectHidden(wsAdmin, r, "support_access_until");
  });

  test("only an admin offers; a member's offer is 403; ignored without a workspace", async () => {
    const { ws, requester, wsAdmin } = await team();
    const before = await ticketsIn(ws);
    expect(refused(await raise(requester, ws, { offer_access: true }))).toEqual([
      403,
      "access.forbidden",
    ]);
    expect(await ticketsIn(ws)).toBe(before);
    const plain = await raise(requester, ws);
    expect((await staffTicket(plain.data.id)).support_access_until).toBeNull();
    // Multipart, as the dashboard sends it.
    const byAdmin = await raiseWith(wsAdmin, ws, [], { offer_access: true });
    expect(byAdmin.status).toBe(201);
    expect((await staffTicket(byAdmin.data.id)).support_access_until).not.toBeNull();
    const nowhere = await raise(requester, null, { offer_access: true });
    expect(nowhere.status).toBe(201);
    expect((await staffTicket(nowhere.data.id)).support_access_until).toBeNull();
    expect((await offerEvents(ws)).map((e) => [e.event_code, e.actor_user_id])).toEqual([
      ["ticket_access_offered", wsAdmin.appUserId],
    ]);
  });

  test("resolving by either side takes the offer back, and reopening does not return it", async () => {
    const { ws, wsAdmin } = await team();
    const resolvers = [
      (id: unknown) => call(wsAdmin, "POST", `${T}/${id}/resolve`),
      (id: unknown) => call(staff, "POST", `${S}/tickets/${id}/resolve`, {}),
      (id: unknown) =>
        call(staff, "POST", `${S}/tickets/${id}/messages`, { body: "Fixed", resolve: true }),
    ];
    for (const resolve of resolvers) {
      const { id } = (await raise(wsAdmin, ws, { offer_access: true })).data;
      // A reply on the way leaves the offer open.
      await call(staff, "POST", `${S}/tickets/${id}/messages`, { body: "Looking" });
      expect((await staffTicket(id)).support_access_until).not.toBeNull();
      expect((await resolve(id)).status).toBeLessThan(300);
      expect((await staffTicket(id)).support_access_until).toBeNull();
      await call(wsAdmin, "POST", `${T}/${id}/messages`, { body: "Still broken" });
      const reopened = await staffTicket(id);
      expect(reopened.status).toBe("waiting_on_dembrane");
      expect(reopened.support_access_until).toBeNull();
    }
  });

  test("a staff support visit can raise but never offer, so it cannot renew itself", async () => {
    const { ws } = await team();
    const visitor = await person({ staff: true });
    const visit = newId();
    const until = new Date(Date.now() + 20 * 3_600_000).toISOString();
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source, expires_at)
      values (${visit}, ${ws}, ${visitor.appUserId}, 'admin', 'staff_support', ${until})`;
    await sql`insert into support_access_request (id, workspace_id, requested_by, status,
        created_at, expires_at, resolved_at, membership_id)
      values (${newId()}, ${ws}, ${visitor.appUserId}, 'approved', now(), now() + interval '1 day',
        now(), ${visit})`;
    expect((await raise(visitor, ws)).status).toBe(201);
    expect(refused(await raise(visitor, ws, { offer_access: true }))).toEqual([
      403,
      "access.forbidden",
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

  test("rows and the ticket carry waiting_since; Waiting on dembrane lists the longest wait first", async () => {
    const { ws, requester } = await team();
    const first = await raised(requester, ws);
    const second = await raised(requester, ws);
    const ids = new Set([first.id, second.id]);
    const rows = async (query: string) =>
      K.InboxList.parse((await call(staff, "GET", `${S}/tickets?${query}`)).data).tickets.filter(
        (r) => ids.has(r.id),
      );
    const read = async (id: unknown) =>
      K.StaffTicket.parse((await call(staff, "GET", `${S}/tickets/${id}`)).data);
    expect((await read(first.id)).waiting_since).toBe(first.created_at);
    // The first ticket's customer writes again: its wait restarts, so it now waits less.
    await call(staff, "POST", `${S}/tickets/${first.id}/messages`, { body: "Try again" });
    expect((await read(first.id)).waiting_since).toBeNull();
    await call(requester, "POST", `${T}/${first.id}/messages`, { body: "Still broken" });
    const again = await read(first.id);
    const said = again.messages.at(-1)?.created_at ?? "missing";
    expect(again.waiting_since).toBe(said);
    expect((await rows("queue=waiting_on_dembrane")).map((r) => [r.id, r.waiting_since])).toEqual([
      [second.id, second.created_at],
      [first.id, said],
    ]);
    expect((await rows("queue=all")).map((r) => r.id)).toEqual([first.id, second.id]);
    await call(staff, "POST", `${S}/tickets/${second.id}/messages`, {
      body: "Done",
      resolve: true,
    });
    expect((await rows("queue=answered")).map((r) => r.id)).toEqual([]);
    await call(staff, "POST", `${S}/tickets/${first.id}/messages`, { body: "Better?" });
    expect((await rows("queue=answered")).map((r) => [r.id, r.waiting_since])).toEqual([
      [first.id, null],
    ]);
  });

  test("the inbox filters by category or by none set; an unknown category is refused", async () => {
    const { orgId, ws, requester } = await team();
    const billed = await raised(requester, ws);
    await call(staff, "PATCH", `${S}/tickets/${billed.id}`, { category: "billing" });
    const unset = await raised(requester, ws);
    await call(staff, "PATCH", `${S}/tickets/${unset.id}`, { category: null });
    const listed = async (query: string) =>
      K.InboxList.parse((await call(staff, "GET", `${S}/tickets?${query}`)).data).tickets.map(
        (r) => r.id,
      );
    expect(await listed(`org=${orgId}&category=billing`)).toEqual([billed.id]);
    expect(await listed(`org=${orgId}&category=none`)).toEqual([unset.id]);
    expect(await listed(`org=${orgId}`)).toEqual([unset.id, billed.id]);
    expect(await listed(`queue=all&category=billing&q=%23${unset.number}`)).toEqual([]);
    expect((await listed("queue=all&category=billing")).includes(billed.id)).toBe(true);
    expect((await listed("queue=all&category=billing")).includes(unset.id)).toBe(false);
    for (const bad of ["nonsense", "", "NONE"])
      expect((await call(staff, "GET", `${S}/tickets?category=${bad}`)).status).toBe(422);
  });

  test("metrics count Answered and the oldest wait; internal tickets are in neither", async () => {
    const { ws, requester } = await team();
    const open = async () =>
      K.SupportMetrics.parse((await call(staff, "GET", `${S}/metrics`)).data).open;
    const before = await open();
    const internal = K.StaffTicket.parse(
      (
        await call(staff, "POST", `${S}/tickets`, {
          internal: true,
          subject: "Renewal risk",
          body: "They might leave",
        })
      ).data,
    );
    const seeded = [internal.id];
    try {
      expect([internal.status, internal.waiting_since]).toEqual(["waiting_on_customer", null]);
      expect(await open()).toMatchObject({ answered: before.answered, all: before.all + 1 });
      await sql`update support_ticket set status = 'waiting_on_dembrane', created_at = '2000-01-01'
        where id = ${internal.id}`;
      expect((await open()).oldest_waiting_since).toBe(before.oldest_waiting_since);
      const t = await raised(requester, ws);
      seeded.push(t.id);
      await call(staff, "POST", `${S}/tickets/${t.id}/messages`, { body: "Try this" });
      expect((await open()).answered).toBe(before.answered + 1);
      await sql`update support_ticket set status = 'waiting_on_dembrane', created_at = '2001-01-01'
        where id = ${t.id}`;
      await sql`delete from support_ticket_message where ticket_id = ${t.id}`;
      expect((await open()).oldest_waiting_since).toBe("2001-01-01T00:00:00.000Z");
    } finally {
      await sql`delete from support_ticket where id in ${sql(seeded)}`;
    }
  });

  test("metrics are staff only, audited, and count a new ticket in this month", async () => {
    const { ws, requester } = await team();
    const metrics = async () =>
      K.SupportMetrics.parse((await call(staff, "GET", `${S}/metrics`)).data);
    expect(refused(await call(requester, "GET", `${S}/metrics`))).toEqual([
      403,
      "access.staff_only",
    ]);
    const before = await metrics();
    expect(before.months.map((m) => m.month)).toEqual([
      "2026-11",
      "2026-10",
      "2026-09",
      "2026-08",
      "2026-07",
      "2026-06",
    ]);
    await raised(requester, ws);
    const after = await metrics();
    expect(after.months[0]?.opened).toBe((before.months[0]?.opened ?? 0) + 1);
    expect(after.open.all).toBe(before.open.all + 1);
    const two = K.SupportMetrics.parse((await call(staff, "GET", `${S}/metrics?months=2`)).data);
    expect(two.months).toHaveLength(2);
    for (const months of ["0", "25", "x"])
      expect((await call(staff, "GET", `${S}/metrics?months=${months}`)).status).toBe(422);
    const audited = await sql`select action from staff_audit_event
      where staff_user_id = ${staff.directusUserId} and action = 'support.metrics.read'`;
    expect(audited.length).toBeGreaterThanOrEqual(3);
    const asked = await sql`select 1 from staff_audit_event
      where staff_user_id = ${requester.directusUserId}`;
    expect(asked).toHaveLength(0);
  });
  const staffJson = async (as: Signed, id: string) =>
    (await call(as, "GET", `${S}/tickets/${id}`)).data;

  test("a staff tab that saw an older version is refused and writes nothing; every write moves the version", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    const colleague = await person({ staff: true });
    const version = async () => (await staffJson(staff, t.id)).version as number;
    const at = `${S}/tickets/${t.id}`;
    const seen = await version();
    expect(seen).toBe(0);
    const done = await call(colleague, "POST", `${at}/resolve`, { version: seen });
    expect([done.status, done.data.version]).toEqual([200, seen + 1]);
    const mailed = emails.length;
    expect(
      refused(await call(staff, "POST", `${at}/messages`, { body: "Try again", version: seen })),
    ).toEqual([409, "support.ticket_changed"]);
    expect(
      refused(
        await post(
          staff,
          `${at}/messages`,
          form({ body: "Try again", version: seen }, [png("a.png")]),
        ),
      ),
    ).toEqual([409, "support.ticket_changed"]);
    for (const [method, path, body] of [
      ["POST", `${at}/resolve`, { version: seen }],
      ["PATCH", at, { assignee: "me", version: seen }],
      ["PATCH", at, { category: "billing", version: seen }],
    ] as const)
      expect(refused(await call(staff, method, path, body))).toEqual([
        409,
        "support.ticket_changed",
      ]);
    const kept = K.StaffTicket.parse(await staffJson(staff, t.id));
    expect([kept.status, kept.messages.length, kept.assignee_user_id, kept.category]).toEqual([
      "resolved",
      1,
      null,
      "problem",
    ]);
    expect([await version(), emails.length, storedUnder(t.id)]).toEqual([seen + 1, mailed, []]);
    let v = seen + 1;
    for (const [method, path, body] of [
      ["POST", `${at}/messages`, { body: "Reopened" }],
      ["POST", `${at}/messages`, { body: "Checked the logs", note: true }],
      ["PATCH", at, { assignee: "me" }],
      ["PATCH", at, { category: "billing" }],
      ["POST", `${at}/resolve`, {}],
    ] as const) {
      const r = await call(staff, method, path, { ...body, version: v });
      expect([r.status, r.data.version]).toEqual([200, v + 1]);
      v++;
    }
    expect((await call(staff, "POST", `${at}/messages`, { body: "No version sent" })).status).toBe(
      200,
    );
    expect(
      (await call(requester, "POST", `${T}/${t.id}/messages`, { body: "Thanks" })).status,
    ).toBe(200);
    expect(await version()).toBe(v + 2);
  });

  test("placing a ticket another tab changed is refused", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, null);
    const at = `${S}/tickets/${t.id}`;
    await call(staff, "POST", `${at}/messages`, { body: "Which workspace?", note: true });
    expect(
      refused(await call(staff, "POST", `${at}/place`, { workspace_id: ws, version: 0 })),
    ).toEqual([409, "support.ticket_changed"]);
    expect((await staffJson(staff, t.id)).scope).toBe("unplaced");
    const placed = await call(staff, "POST", `${at}/place`, { workspace_id: ws, version: 1 });
    expect([placed.status, placed.data.scope, placed.data.version]).toEqual([200, "workspace", 2]);
  });

  test("a replayed raise or Give feedback writes nothing new and answers as the first call", async () => {
    const { ws, requester, wsAdmin } = await team();
    const id = newId();
    const first = await raise(requester, ws, { id });
    const again = await raise(requester, ws, { id });
    expect([first.status, again.status, first.data.id]).toEqual([201, 201, id]);
    expect(again.data).toEqual(first.data);
    expect(refused(await raise(wsAdmin, ws, { id }))).toEqual([409, "support.duplicate_id"]);
    for (const edit of [{ subject: "Export still fails" }, { body: "It spins, then stops" }])
      expect(refused(await raise(requester, ws, { id, ...edit }))).toEqual([
        409,
        "support.duplicate_id",
      ]);
    const fid = newId();
    const report = (who: Signed) =>
      post(who, F, form({ id: fid, message: "Export fails", workspace_id: ws }, [png("a.png")]));
    const f1 = await report(requester);
    const f2 = await report(requester);
    expect([f1.status, f2.status, f1.data.ticket_id]).toEqual([201, 201, fid]);
    expect(f2.data).toEqual(f1.data);
    expect(refused(await raise(requester, ws, { id: fid }))).toEqual([409, "support.duplicate_id"]);
    expect(refused(await report(wsAdmin))).toEqual([409, "support.duplicate_id"]);
    const edited = await call(requester, "POST", F, { id: fid, message: "Export fails twice" });
    expect(refused(edited)).toEqual([409, "support.duplicate_id"]);
    const rows = await sql`select id from support_ticket where id in ${sql([id, fid])}`;
    const messages =
      await sql`select ticket_id from support_ticket_message where ticket_id in ${sql([id, fid])}`;
    expect([rows.length, messages.length, storedUnder(fid).length]).toEqual([2, 2, 1]);
  });

  test("a replayed raise never answers with the team's internal notes", async () => {
    const { ws, requester } = await team();
    const id = newId();
    await raise(requester, ws, { id });
    const v = (await staffJson(staff, id)).version as number;
    const noted = await call(staff, "POST", `${S}/tickets/${id}/messages`, {
      body: "Team only: suspect the export worker",
      note: true,
      version: v,
    });
    expect(noted.status).toBe(200);
    const again = await raise(requester, ws, { id });
    expect(again.status).toBe(201);
    expect(JSON.stringify(again.data)).not.toContain("Team only");
  });

  test("a replayed reply or staff reply writes, uploads and emails nothing new", async () => {
    const { ws, requester, wsAdmin } = await team();
    const t = await raised(requester, ws);
    const other = await raised(requester, ws);
    const mid = newId();
    const reply = (who: Signed, ticket = t.id) =>
      call(who, "POST", `${T}/${ticket}/messages`, { id: mid, body: "Any news?" });
    const r1 = await reply(requester);
    const r2 = await reply(requester);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect(r2.data).toEqual(r1.data);
    expect(refused(await reply(wsAdmin))).toEqual([409, "support.duplicate_id"]);
    expect(refused(await reply(requester, other.id))).toEqual([409, "support.duplicate_id"]);
    const edit = await call(requester, "POST", `${T}/${t.id}/messages`, {
      id: mid,
      body: "Any news yet?",
    });
    expect(refused(edit)).toEqual([409, "support.duplicate_id"]);
    const v = (await staffJson(staff, t.id)).version as number;
    const sid = newId();
    const say = (as: Signed) =>
      post(
        as,
        `${S}/tickets/${t.id}/messages`,
        form({ id: sid, body: "Fixed", version: v }, [png("fix.png")]),
      );
    const mailed = emails.length;
    const s1 = await say(staff);
    const s2 = await say(staff);
    expect([s1.status, s2.status]).toEqual([200, 200]);
    expect(s2.data).toEqual(s1.data);
    expect(refused(await say(await person({ staff: true })))).toEqual([
      409,
      "support.duplicate_id",
    ]);
    const reworded = await call(staff, "POST", `${S}/tickets/${t.id}/messages`, {
      id: sid,
      body: "Fixed now",
    });
    expect(refused(reworded)).toEqual([409, "support.duplicate_id"]);
    const seen = K.StaffTicket.parse(await staffJson(staff, t.id));
    expect(seen.messages.map((m) => m.id).filter((id) => id === mid || id === sid)).toEqual([
      mid,
      sid,
    ]);
    expect([emails.length - mailed, storedUnder(t.id).filter((k) => k.startsWith(sid))]).toEqual([
      1,
      [`${sid}/0-fix.png`],
    ]);
  });

  test("a replayed staff open writes and emails nothing new and answers as the first call", async () => {
    const { ws, requester, wsAdmin } = await team();
    const id = newId();
    const open = (as: Signed, edit: Record<string, unknown> = {}) =>
      call(as, "POST", `${S}/tickets`, {
        id,
        requester_email: requester.email,
        workspace_id: ws,
        internal: false,
        subject: "We saw your export fail",
        body: "Want a hand?",
        ...edit,
      });
    const mailed = emails.length;
    const first = await open(staff);
    const again = await open(staff);
    expect([first.status, again.status, first.data.id]).toEqual([201, 201, id]);
    expect(again.data).toEqual(first.data);
    expect(refused(await open(await person({ staff: true })))).toEqual([
      409,
      "support.duplicate_id",
    ]);
    for (const edit of [
      { subject: "Export still fails" },
      { body: "Need a hand?" },
      { requester_email: wsAdmin.email },
      { workspace_id: null },
      { internal: true, requester_email: null, workspace_id: null },
    ])
      expect([edit, refused(await open(staff, edit))]).toEqual([
        edit,
        [409, "support.duplicate_id"],
      ]);
    expect((await sql`select id from support_ticket where id = ${id}`).length).toBe(1);
    expect(emails.length - mailed).toBe(1);
  });

  test("a reply whose images upload slowly lands after a reply sent meanwhile", async () => {
    const { ws, requester } = await team();
    const t = await raised(requester, ws);
    let release = () => {};
    uploadGate = new Promise((r) => {
      release = r;
    });
    const reached = new Promise<void>((r) => {
      uploading = r;
    });
    const slow = post(
      requester,
      `${T}/${t.id}/messages`,
      form({ body: "With a screenshot" }, [png("a.png")]),
    );
    await reached;
    const quick = await call(staff, "POST", `${S}/tickets/${t.id}/messages`, { body: "Meanwhile" });
    release();
    uploadGate = Promise.resolve();
    uploading = () => {};
    expect([quick.status, (await slow).status]).toEqual([200, 200]);
    expect((await thread(requester, t.id)).messages.map((m) => m.body)).toEqual([
      "It spins forever",
      "Meanwhile",
      "With a screenshot",
    ]);
  });

  test("a customer reply emails the ticket's assignee once, linking the staff thread", async () => {
    const { ws, requester, wsAdmin } = await team();
    const t = await raised(requester, ws);
    const kim = await person({ first: "Kim", staff: true });
    const told = () =>
      queued.filter(
        (j) => j.template === "support_requester_replied" && j.data.ticket_url?.endsWith(t.id),
      );
    await call(requester, "POST", `${T}/${t.id}/messages`, { body: "Any news?" });
    expect(told()).toEqual([]);
    await call(staff, "PATCH", `${S}/tickets/${t.id}`, { assignee: kim.directusUserId });
    const id = newId();
    for (let i = 0; i < 2; i++)
      await call(requester, "POST", `${T}/${t.id}/messages`, { id, body: "Still broken" });
    await call(kim, "POST", `${S}/tickets/${t.id}/messages`, { body: "On it" });
    await call(wsAdmin, "POST", `${T}/${t.id}/messages`, { body: "Same for me" });
    expect(told()).toEqual([
      {
        template: "support_requester_replied",
        workflowId: `support.requester_replied:${id}`,
        to: kim.email,
        data: {
          content: "full",
          ticket_number: String(t.number),
          ticket_url: `https://dash.test/en-US/admin/support/${t.id}`,
          resolved: "no",
          subject: "Export fails",
          message: "Still broken",
          first_name: "Kim",
          author_name: "Ada",
        },
      },
      expect.objectContaining({
        to: kim.email,
        data: expect.objectContaining({ message: "Same for me" }),
      }),
    ]);
  });

  test("staff Resolve emails the requester once; the requester marking it solved emails nobody", async () => {
    const { ws, requester } = await team();
    const told = (id: string) =>
      queued.filter((j) => j.template === "support_resolved" && j.data.ticket_url?.endsWith(id));
    const t = await raised(requester, ws);
    for (let i = 0; i < 2; i++) await call(staff, "POST", `${S}/tickets/${t.id}/resolve`);
    expect(told(t.id).map((j) => j.to)).toEqual([requester.email]);
    const own = await raised(requester, ws);
    await call(requester, "POST", `${T}/${own.id}/resolve`);
    expect(told(own.id)).toEqual([]);
  });

  test("the Support page and the inbox say when there are tickets past their cap", async () => {
    const few = await team();
    await raised(few.requester, few.ws);
    expect((await call(few.requester, "GET", T)).data.more).toBe(false);
    const many = await team();
    await sql`insert into support_ticket (id, kind, scope, org_id, workspace_id, subject, source, requester_user_id)
      select gen_random_uuid(), 'request', 'workspace', ${many.orgId}, ${many.ws}, 'Bulk', 'app',
        ${many.requester.directusUserId} from generate_series(1, 201)`;
    const mine = (await call(many.requester, "GET", T)).data;
    expect([(mine.tickets as unknown[]).length, mine.more]).toEqual([100, true]);
    const listed = async (orgId: string) => {
      const r = (await call(staff, "GET", `${S}/tickets?org=${orgId}`)).data;
      return [(r.tickets as unknown[]).length, r.more];
    };
    expect(await listed(many.orgId)).toEqual([200, true]);
    expect(await listed(few.orgId)).toEqual([1, false]);
    await settle(few.requester, many.requester);
  });

  test("the summary counts only the viewer's own tickets waiting on them, never internal ones", async () => {
    const { ws, requester, wsAdmin } = await team();
    const summary = async (who: Signed | null) => {
      const r = await call(who, "GET", "/api/v2/support/summary");
      return [r.status, r.data.waiting_on_you ?? r.data.code];
    };
    const answer = (id: string) =>
      call(staff, "POST", `${S}/tickets/${id}/messages`, { body: "Try this" });
    const [answered, unplaced, waiting, solved] = [
      await raised(requester, ws),
      await raised(requester, null),
      await raised(requester, ws),
      await raised(requester, ws),
    ];
    await answer(answered.id);
    await answer(unplaced.id);
    await call(staff, "POST", `${S}/tickets/${solved.id}/messages`, {
      body: "Done",
      resolve: true,
    });
    await answer((await raised(wsAdmin, ws)).id);
    await sql`insert into support_ticket (id, kind, scope, subject, source, status, requester_user_id)
      values (${newId()}, 'internal', 'internal', 'Ops', 'staff', 'waiting_on_customer', ${requester.directusUserId})`;
    expect(waiting.status).toBe("waiting_on_dembrane");
    expect(await summary(requester)).toEqual([200, 2]);
    expect(await summary(wsAdmin)).toEqual([200, 1]);
    expect(await summary(await person())).toEqual([200, 0]);
    expect(await summary(null)).toEqual([401, "auth.session_expired"]);
    await settle(requester, wsAdmin);
  });

  test("the summary counts an old release's question for its asker, not for the staff who opened one", async () => {
    const { orgId } = await team();
    const [asker, opener] = [await person(), await person({ staff: true })];
    const old = async (by: Who, fromStaff: boolean) => {
      const id = newId();
      await sql`insert into account_ticket (id, org_id, subject, status, opened_by, created_at, updated_at)
        values (${id}, ${orgId}, 'Invoices?', 'waiting_on_customer', ${by.directusUserId}, now(), now())`;
      await sql`insert into account_ticket_message (id, ticket_id, author_user_id, from_staff, body, created_at)
        values (${newId()}, ${id}, ${by.directusUserId}, ${fromStaff}, 'Quarterly?', now())`;
      return id;
    };
    const ids = [await old(asker, false), await old(opener, true)];
    const waiting = async (who: Signed) =>
      (await call(who, "GET", "/api/v2/support/summary")).data.waiting_on_you;
    expect([await waiting(asker), await waiting(opener)]).toEqual([1, 0]);
    await sql`update support_ticket set status = 'resolved' where id in ${sql(ids)}`;
  });

  test("page_url is kept only when the requester can open that page", async () => {
    const { ws, requester } = await team();
    const mine = await surveyIn(ws);
    const elsewhere = await team();
    const other = await surveyIn(elsewhere.ws);
    const page = (path: string) => `https://dashboard.example/en-US${path}`;
    const kept = await raised(requester, ws, { page_url: page(mine.talk) });
    const foreign = await raised(requester, ws, { page_url: page(other.talk) });
    const fed = await call(requester, "POST", F, {
      message: "Stuck",
      page_url: page(`${other.base}/home`),
    });
    expect((await staffSees(kept.id)).page_url).toBe(`/en-US${mine.talk}`);
    expect((await staffSees(foreign.id)).page_url).toBeNull();
    expect((await staffSees(fed.data.ticket_id)).page_url).toBeNull();
    const [row] = await sql`select context from support_ticket where id = ${foreign.id}`;
    expect(JSON.stringify(row?.context)).not.toContain(other.project);
    await settle(requester);
  });

  test("subjects lists only the caller's own non-internal tickets, newest first, at most 200", async () => {
    const SUBJECTS = "/api/v2/support/subjects";
    const { ws, requester, wsAdmin } = await team();
    const first = await raised(requester, ws, { subject: "Export fails" });
    const second = await raised(requester, null, { subject: "Seats for the team" });
    await raised(wsAdmin, ws, { subject: "Not hers" });
    await call(staff, "POST", `${S}/tickets/${first.id}/messages`, { body: "Done", resolve: true });
    await sql`insert into support_ticket (id, kind, scope, subject, source, status, requester_user_id)
      values (${newId()}, 'internal', 'internal', 'Ops', 'staff', 'waiting_on_customer', ${requester.directusUserId})`;
    const r = await call(requester, "GET", SUBJECTS);
    expect([r.status, K.OwnSubjects.parse(r.data).tickets]).toEqual([
      200,
      [
        {
          id: second.id,
          number: second.number,
          subject: "Seats for the team",
          status: "waiting_on_dembrane",
        },
        { id: first.id, number: first.number, subject: "Export fails", status: "resolved" },
      ],
    ]);
    const many = await person();
    await sql`insert into support_ticket (id, kind, scope, subject, source, status, requester_user_id, created_at)
      select gen_random_uuid(), 'request', 'unplaced', 'T' || g, 'app', 'waiting_on_dembrane',
        ${many.directusUserId}, now() - g * interval '1 minute'
      from generate_series(1, 205) g`;
    const capped = K.OwnSubjects.parse((await call(many, "GET", SUBJECTS)).data).tickets;
    expect([capped.length, capped[0]?.subject, capped.at(-1)?.subject]).toEqual([
      200,
      "T1",
      "T200",
    ]);
    expect((await call(null, "GET", SUBJECTS)).status).toBe(401);
    await settle(requester, wsAdmin, many);
  });

  const SUMMARY = "/api/v2/support/summary";

  test("unread marks a public dembrane message the requester has not opened; only the requester opening it clears it", async () => {
    const { ws, requester, wsAdmin } = await team();
    const t = await raised(requester, ws);
    const at = `${S}/tickets/${t.id}`;
    const unread = async (who: Signed) => {
      const list = K.CustomerTicketList.parse((await call(who, "GET", T)).data);
      const summary = K.SupportSummary.parse((await call(who, "GET", SUMMARY)).data);
      return [list.tickets.find((x) => x.id === t.id)?.unread, summary.unread];
    };
    expect(await unread(requester)).toEqual([false, 0]);
    await call(staff, "POST", `${at}/messages`, { body: "Checked the logs", note: true });
    expect(await unread(requester)).toEqual([false, 0]);
    await call(staff, "POST", `${at}/messages`, { body: "Try again now" });
    expect(await unread(requester)).toEqual([true, 1]);
    const before = await staffSees(t.id);
    expect((await thread(wsAdmin, t.id)).unread).toBe(false);
    expect(await unread(wsAdmin)).toEqual([false, 0]);
    expect(await unread(requester)).toEqual([true, 1]);
    expect((await thread(requester, t.id)).unread).toBe(false);
    expect(await unread(requester)).toEqual([false, 0]);
    const after = await staffSees(t.id);
    expect([after.version, after.updated_at]).toEqual([before.version, before.updated_at]);
    await call(requester, "POST", `${T}/${t.id}/messages`, { body: "Still broken" });
    expect(await unread(requester)).toEqual([false, 0]);
    await call(staff, "POST", `${at}/messages`, { body: "Fixed for good", resolve: true });
    expect((await thread(wsAdmin, t.id)).status).toBe("resolved");
    expect(await unread(requester)).toEqual([true, 1]);
    expect((await thread(requester, t.id)).unread).toBe(false);
    expect(await unread(requester)).toEqual([false, 0]);
  });

  test("a ticket staff open for someone is unread until they open it; one that lands while they read stays unread", async () => {
    const { orgId, ws, requester, wsAdmin } = await team();
    const unread = async (who: Signed) =>
      K.SupportSummary.parse((await call(who, "GET", SUMMARY)).data).unread;
    const opened = await call(staff, "POST", `${S}/tickets`, {
      requester_email: requester.email,
      subject: "Your export",
      body: "We saw it fail",
    });
    const id = opened.data.id as string;
    expect(await unread(requester)).toBe(1);
    expect([(await thread(requester, id)).unread, await unread(requester)]).toEqual([false, 0]);
    // Written before that read but committed after it, as a staff reply mid-send would be.
    await sql`insert into support_ticket_message (id, ticket_id, author_user_id, from_staff, body, created_at)
      select ${newId()}, ${id}, ${staff.directusUserId}, true, 'One more thing', max(created_at) + interval '1 millisecond'
      from support_ticket_message where ticket_id = ${id}`;
    expect(await unread(requester)).toBe(1);
    expect((await thread(requester, id)).unread).toBe(false);
    // Answered before 0063, which counts it as seen when it ran.
    const old = newId();
    await sql`insert into support_ticket (id, kind, scope, org_id, workspace_id, subject, source, status, requester_user_id, requester_seen_at)
      values (${old}, 'request', 'workspace', ${orgId}, ${ws}, 'Old', 'app', 'waiting_on_customer', ${requester.directusUserId}, now())`;
    await sql`insert into support_ticket_message (id, ticket_id, author_user_id, from_staff, body, created_at)
      values (${newId()}, ${old}, ${staff.directusUserId}, true, 'Long ago', now() - interval '1 day')`;
    const internal = newId();
    await sql`insert into support_ticket (id, kind, scope, subject, source, status, requester_user_id)
      values (${internal}, 'internal', 'internal', 'Ops', 'staff', 'waiting_on_customer', ${requester.directusUserId})`;
    await sql`insert into support_ticket_message (id, ticket_id, author_user_id, from_staff, body)
      values (${newId()}, ${internal}, ${staff.directusUserId}, true, 'Internal')`;
    const theirs = await raised(wsAdmin, ws);
    await call(staff, "POST", `${S}/tickets/${theirs.id}/messages`, { body: "For the admin" });
    expect([await unread(requester), await unread(wsAdmin)]).toEqual([0, 1]);
    expect(
      K.CustomerTicketList.parse((await call(requester, "GET", T)).data).tickets.find(
        (x) => x.id === old,
      )?.unread,
    ).toBe(false);
    await settle(requester, wsAdmin);
  });

  // Every page in turn, following `next` until it is null.
  const walk = async <P extends { more: boolean; next: string | null }>(
    who: Signed,
    path: string,
    parse: (data: unknown) => P,
    between?: (page: P) => Promise<void>,
  ) => {
    const pages: P[] = [];
    let before: string | null = null;
    do {
      const sep = path.includes("?") ? "&" : "?";
      const url: string = before ? `${path}${sep}before=${encodeURIComponent(before)}` : path;
      const page = parse((await call(who, "GET", url)).data);
      pages.push(page);
      await between?.(page);
      before = page.next;
    } while (before);
    return pages;
  };

  test("the Support page walks every ticket once, page by page, open ones first", async () => {
    const { orgId, ws, requester } = await team();
    // Ties of three on one microsecond-precise time, so the id decides between them.
    await sql`insert into support_ticket (id, kind, scope, org_id, workspace_id, subject, source, status, requester_user_id, updated_at)
      select gen_random_uuid(), 'request', 'workspace', ${orgId}, ${ws}, 'Bulk ' || i, 'app',
        case when i % 4 = 0 then 'resolved' else 'waiting_on_dembrane' end, ${requester.directusUserId},
        timestamptz '2026-10-01 00:00:00.000001+00' + (i / 3) * interval '1.000001 second'
      from generate_series(1, 230) i`;
    const expected = (
      await sql`select id from support_ticket where requester_user_id = ${requester.directusUserId}
        order by status = 'resolved', updated_at desc, id desc`
    ).map((r) => r.id as string);
    const pages = await walk(requester, T, (d) => K.CustomerTicketList.parse(d));
    expect(pages.map((p) => [p.tickets.length, p.more, p.next === null])).toEqual([
      [100, true, false],
      [100, true, false],
      [30, false, true],
    ]);
    expect(pages.flatMap((p) => p.tickets.map((x) => x.id))).toEqual(expected);
    const junk = Buffer.from(JSON.stringify([true, "yesterday", "x"])).toString("base64url");
    for (const bad of ["nonsense", "", junk])
      expect(refused(await call(requester, "GET", `${T}?before=${bad}`))).toEqual([
        422,
        "validation.invalid_input",
      ]);
    await settle(requester);
  });

  test("the inbox walks every ticket once, page by page, in each order; resolving some meanwhile skips none", async () => {
    const many = await team();
    // Waiting since their opening, in ties of three; internal ones have no wait and list last.
    await sql`insert into support_ticket (id, kind, scope, org_id, workspace_id, subject, source, status, requester_user_id, created_at, updated_at)
      select gen_random_uuid(), 'request', 'workspace', ${many.orgId}, ${many.ws}, 'Bulk ' || i, 'app',
        'waiting_on_dembrane', ${many.requester.directusUserId},
        timestamptz '2026-09-01 00:00:00.000001+00' + (i / 3) * interval '1.000001 second',
        timestamptz '2026-10-01 00:00:00.000001+00' + ((230 - i) / 3) * interval '1.000001 second'
      from generate_series(1, 230) i`;
    const internal = (
      await sql`insert into support_ticket (id, kind, scope, subject, source, status, opened_by)
        select gen_random_uuid(), 'internal', 'internal', 'Ops ' || i, 'staff', 'waiting_on_dembrane', ${staff.directusUserId}
        from generate_series(1, 20) i returning id`
    ).map((r) => r.id as string);
    const inbox = (d: unknown) => K.InboxList.parse(d);
    const ids = (pages: K.InboxList[]) => pages.flatMap((p) => p.tickets.map((r) => r.id));

    const byOrg = await walk(staff, `${S}/tickets?org=${many.orgId}`, inbox);
    expect(byOrg.map((p) => [p.tickets.length, p.more, p.next === null])).toEqual([
      [200, true, false],
      [30, false, true],
    ]);
    const newestFirst = (
      await sql`select id from support_ticket where org_id = ${many.orgId} and kind <> 'internal'
        order by updated_at desc, id desc`
    ).map((r) => r.id as string);
    expect(ids(byOrg)).toEqual(newestFirst);

    const waiting = await walk(staff, `${S}/tickets?queue=waiting_on_dembrane`, inbox);
    const rows = waiting.flatMap((p) => p.tickets);
    const [queued] =
      await sql`select count(*)::int as n from support_ticket where status in ('waiting_on_dembrane', 'open')`;
    expect([rows.length, new Set(rows.map((r) => r.id)).size]).toEqual([queued?.n, queued?.n]);
    expect(waiting.length).toBeGreaterThan(1);
    const key = (r: K.InboxListRow) => r.waiting_since ?? "9999";
    for (const [a, b] of rows.slice(1).map((r, i) => [rows[i] as K.InboxListRow, r] as const))
      expect(key(a) < key(b) || (key(a) === key(b) && a.updated_at >= b.updated_at)).toBe(true);
    expect(
      rows
        .slice(-internal.length)
        .map((r) => r.id)
        .sort(),
    ).toEqual([...internal].sort());

    // Staff resolve tickets from the first page before asking for the next.
    const all = await walk(staff, `${S}/tickets?queue=all`, inbox, async (page) => {
      if (page.next === null) return;
      const done = page.tickets.slice(0, 5).map((r) => r.id);
      await sql`update support_ticket set status = 'resolved', resolved_at = now(), updated_at = now()
        where id in ${sql(done)}`;
    });
    const open = (
      await sql`select id from support_ticket where status not in ('resolved', 'closed')`
    ).map((r) => r.id as string);
    const listed = ids(all);
    expect(listed.length).toBe(new Set(listed).size);
    expect(open.filter((x) => !listed.includes(x))).toEqual([]);
    await sql`update support_ticket set status = 'resolved' where id in ${sql(internal)}`;
    await settle(many.requester);
  });
});
