import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore, type Principal } from "@dembrane/access";
import { ForbiddenError, NotFoundError, newId, RateLimitedError } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import { createLogger } from "@dembrane/observability";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import postgres from "postgres";
import {
  limitedAgentTicket,
  myTicket,
  myTickets,
  openAgentTicket,
  openTicket,
  postMessage,
  raiseTicket,
  reportFeedback,
  requesterReply,
  requesterResolve,
  ticketOutbox,
  ticketPayload,
  viewerFacts,
} from "../src";

setDefaultTimeout(60_000);

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `support_customer_${process.pid}`;

const STAFF = newId();
const at = (h: number) => new Date(Date.UTC(2026, 10, 1, 9 + h)).toISOString();

run("support, customer side", () => {
  let database: ReturnType<typeof createDb>;
  let db: ReturnType<typeof createDb>["db"];
  let sql: postgres.Sql;
  let access: Access;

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
  });

  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const person = async (): Promise<Principal> => {
    const p = { directusUserId: newId(), appUserId: newId() };
    await sql`insert into directus_users (id) values (${p.directusUserId})`;
    await sql`insert into app_user (id, directus_user_id) values (${p.appUserId}, ${p.directusUserId})`;
    return p;
  };
  const newOrg = async () => {
    const id = newId();
    await sql`insert into org (id, name) values (${id}, 'Org')`;
    return id;
  };
  const join = (orgId: string, who: Principal, role: string) =>
    sql`insert into org_membership (id, org_id, user_id, role)
      values (${newId()}, ${orgId}, ${who.appUserId}, ${role})`;
  const newWorkspace = async (
    orgId: string,
    visibility = "open_to_organisation",
    settings: Record<string, boolean> = {},
  ) => {
    const id = newId();
    const billing = newId();
    await sql`insert into billing_account (id, org_id, tier) values (${billing}, ${orgId}, 'free')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id, visibility, settings)
      values (${id}, 'W', ${orgId}, ${billing}, ${visibility}, ${JSON.stringify(settings)}::json)`;
    return id;
  };
  const add = (
    workspaceId: string,
    who: Principal,
    role: string,
    row: { source?: string; expires_at?: string; deleted_at?: string } = {},
  ) =>
    sql`insert into workspace_membership (id, workspace_id, user_id, role, source, expires_at, deleted_at)
      values (${newId()}, ${workspaceId}, ${who.appUserId}, ${role}, ${row.source ?? "direct"},
        ${row.expires_at ?? null}, ${row.deleted_at ?? null})`;

  /** Org O, open workspace W that org members inherit. */
  const team = async () => {
    const orgId = await newOrg();
    const ws = await newWorkspace(orgId, "open_to_organisation", {
      inherit_organisation_members: true,
    });
    const [requester, wsAdmin, member, inherited, owner] = [
      await person(),
      await person(),
      await person(),
      await person(),
      await person(),
    ];
    for (const p of [requester, wsAdmin, member, inherited]) await join(orgId, p, "member");
    await join(orgId, owner, "owner");
    await add(ws, requester, "member");
    await add(ws, wsAdmin, "admin");
    await add(ws, member, "member");
    return { orgId, ws, requester, wsAdmin, member, inherited, owner };
  };

  const raise = (
    who: Principal,
    workspaceId: string | null,
    over: Partial<Parameters<typeof raiseTicket>[3]> = {},
  ) =>
    raiseTicket(db, access, who, {
      workspaceId,
      kind: "request",
      subject: "Export fails",
      body: "It spins forever",
      suggestedCategory: "problem",
      pageUrl: "https://dash.test/projects",
      now: at(0),
      ...over,
    });
  const newProject = async (workspaceId: string) => {
    const id = newId();
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed)
      values (${id}, 'Census', ${workspaceId}, true)`;
    return id;
  };
  const report = (
    who: Principal,
    workspaceId: string | null,
    over: Partial<Parameters<typeof reportFeedback>[3]> = {},
  ) =>
    reportFeedback(db, access, who, {
      category: "problem",
      message: "The export button does nothing",
      workspaceId,
      projectId: null,
      pageUrl: "https://dash.test/projects",
      client: null,
      now: at(0),
      ...over,
    });
  const as = (who: Principal) => viewerFacts(db, who);
  const seen = async (who: Principal) =>
    (await myTickets(db, await as(who))).tickets.map((t) => t.id);
  const staffSays = (ticketId: string, body: string, now: string, note = false) =>
    postMessage(db, {
      ticketId,
      authorUserId: STAFF,
      fromStaff: true,
      body,
      visibility: note ? "internal_note" : "public",
      now,
    });

  test("a workspace ticket reaches the workspace's admin and the org owner, not its other members", async () => {
    const { orgId, ws, requester, wsAdmin, member, inherited, owner } = await team();
    const t = await raise(requester, ws);
    expect(t).toMatchObject({
      scope: "workspace",
      orgId,
      workspaceId: ws,
      source: "app",
      kind: "request",
      suggestedCategory: "problem",
      requesterUserId: requester.directusUserId,
      status: "waiting_on_dembrane",
    });
    expect(await seen(requester)).toEqual([t.id]);
    expect(await seen(wsAdmin)).toEqual([t.id]);
    expect(await seen(owner)).toEqual([t.id]);
    expect(await seen(member)).toEqual([]);
    expect(await seen(inherited)).toEqual([]);
  });

  test("an org admin sees tickets of open workspaces, not of a private one they are not in", async () => {
    const { orgId, ws, requester } = await team();
    const closed = await newWorkspace(orgId, "private");
    const insider = await person();
    await add(closed, insider, "member");
    const orgAdmin = await person();
    await join(orgId, orgAdmin, "admin");
    const open = await raise(requester, ws);
    await raise(insider, closed);
    expect(await seen(orgAdmin)).toEqual([open.id]);
  });

  test("only live direct admin rows count: a workspace owner does; expired, removed and support rows do not", async () => {
    const { ws, requester } = await team();
    const [creator, expired, removed, support] = [
      await person(),
      await person(),
      await person(),
      await person(),
    ];
    await add(ws, creator, "owner");
    await add(ws, expired, "admin", { expires_at: "2020-01-01T00:00:00Z" });
    await add(ws, removed, "admin", { deleted_at: "2020-01-01T00:00:00Z" });
    await add(ws, support, "admin", { source: "staff_support" });
    const t = await raise(requester, ws);
    expect(await seen(creator)).toEqual([t.id]);
    for (const p of [expired, removed, support]) expect(await seen(p)).toEqual([]);
  });

  test("a live direct row decides over the org role; an expired one does not", async () => {
    const { orgId, ws, requester } = await team();
    const [orgAdmin, owner, session, lapsed] = [
      await person(),
      await person(),
      await person(),
      await person(),
    ];
    await join(orgId, orgAdmin, "admin");
    await join(orgId, owner, "owner");
    await join(orgId, session, "owner");
    await join(orgId, lapsed, "admin");
    await add(ws, orgAdmin, "member");
    await add(ws, owner, "member");
    await add(ws, session, "admin", { source: "staff_support" });
    await add(ws, lapsed, "member", { expires_at: "2020-01-01T00:00:00Z" });
    const t = await raise(requester, ws);
    for (const p of [orgAdmin, owner, session]) expect(await seen(p)).toEqual([]);
    expect(await seen(lapsed)).toEqual([t.id]);
  });

  test("someone with no memberships raises an unplaced ticket that waits on dembrane", async () => {
    const loner = await person();
    const t = await raise(loner, null, { kind: "feedback", suggestedCategory: "idea" });
    expect(t).toMatchObject({
      scope: "unplaced",
      orgId: null,
      workspaceId: null,
      kind: "feedback",
      suggestedCategory: "idea",
      source: "app",
      status: "waiting_on_dembrane",
    });
    const [row] = await sql`select forwarded_at, context from support_ticket where id = ${t.id}`;
    expect(row).toEqual({
      forwarded_at: null,
      context: { page_url: "https://dash.test/projects" },
    });
    expect(await seen(loner)).toEqual([t.id]);
    const notOnboarded = { directusUserId: newId(), appUserId: null };
    const early = await raise(notOnboarded, null);
    expect(await seen(notOnboarded)).toEqual([early.id]);
  });

  test("raising on a workspace the person cannot use is not found and writes nothing", async () => {
    const { ws } = await team();
    const stranger = await person();
    await expect(raise(stranger, ws)).rejects.toBeInstanceOf(NotFoundError);
    expect(await sql`select id from support_ticket where workspace_id = ${ws}`).toHaveLength(0);
  });

  test("Give feedback: a problem is a request and an idea is feedback, both on the reporter's workspace", async () => {
    const { orgId, ws, requester, wsAdmin } = await team();
    const projectId = await newProject(ws);
    const problem = await report(requester, ws, {
      message: "Export fails\nIt spins forever.",
      projectId,
      client: { locale: "nl-NL", browser: "Chrome 131 on Windows" },
    });
    expect(problem).toMatchObject({
      scope: "workspace",
      orgId,
      workspaceId: ws,
      source: "feedback",
      kind: "request",
      suggestedCategory: "problem",
      subject: "Export fails",
      requesterUserId: requester.directusUserId,
      openedBy: requester.directusUserId,
      status: "waiting_on_dembrane",
    });
    expect(problem.messages.map((m) => [m.body, m.fromStaff])).toEqual([
      ["Export fails\nIt spins forever.", false],
    ]);
    const [row] = await sql`select context from support_ticket where id = ${problem.id}`;
    expect(row?.context).toEqual({
      page_url: "https://dash.test/projects",
      project_id: projectId,
      client: { locale: "nl-NL", browser: "Chrome 131 on Windows" },
    });
    const idea = await report(requester, ws, { category: "idea", message: "Dark mode" });
    expect(idea).toMatchObject({ kind: "feedback", suggestedCategory: "idea", source: "feedback" });
    expect(await seen(wsAdmin)).toEqual([idea.id, problem.id]);
  });

  test("a feedback ticket keeps the project only when it lies in the ticket's workspace", async () => {
    const { orgId, ws, requester } = await team();
    const elsewhere = await newProject(await newWorkspace(orgId));
    const projectOf = async (workspaceId: string | null, projectId: string) => {
      const t = await report(requester, workspaceId, { projectId });
      const [row] = await sql`select context from support_ticket where id = ${t.id}`;
      return row?.context.project_id;
    };
    const here = await newProject(ws);
    expect(await projectOf(ws, here)).toBe(here);
    expect(await projectOf(ws, elsewhere)).toBeUndefined();
    expect(await projectOf(ws, newId())).toBeUndefined();
    expect(await projectOf(null, here)).toBeUndefined();
  });

  test("a failing workspace check costs the placement and logs a warning, never the report", async () => {
    const { ws, requester } = await team();
    const lines: string[] = [];
    const log = createLogger(
      { service: "t", release: "r", env: "test", level: "warn" },
      new Writable({
        write: (chunk, _e, cb) => {
          lines.push(String(chunk));
          cb();
        },
      }),
    );
    const down = {
      workspace: async () => {
        throw new Error("connection terminated");
      },
    } as unknown as Access;
    const t = await reportFeedback(db, down, requester, {
      category: "problem",
      message: "Still filed",
      workspaceId: ws,
      projectId: await newProject(ws),
      pageUrl: null,
      client: null,
      now: at(0),
      log,
    });
    expect(t).toMatchObject({ scope: "unplaced", workspaceId: null, subject: "Still filed" });
    const [row] = await sql`select context from support_ticket where id = ${t.id}`;
    expect(row?.context).toEqual({ page_url: null });
    expect(lines.map((l) => JSON.parse(l).signal)).toEqual(["support.feedback_unplaced"]);
  });

  test("Give feedback on a workspace the reporter cannot raise on lands unplaced, never refused", async () => {
    const { orgId, ws } = await team();
    const stranger = await person();
    const billing = await person();
    await join(orgId, billing, "member");
    await add(ws, billing, "billing");
    for (const who of [stranger, billing])
      expect(await report(who, ws)).toMatchObject({
        scope: "unplaced",
        orgId: null,
        workspaceId: null,
        source: "feedback",
      });
    expect((await report(stranger, null)).scope).toBe("unplaced");
  });

  test("a feedback subject is the message's first line, cut to 80 characters", async () => {
    const loner = await person();
    const long = `${"word ".repeat(30)}\nmore`;
    const t = await report(loner, null, { message: long });
    expect(t.subject).toBe(`${"word ".repeat(15)}wo...`);
    expect(t.subject.length).toBeLessThanOrEqual(80);
    const emoji = await report(loner, null, { message: "😀".repeat(81) });
    expect(emoji.subject).toBe(`${"😀".repeat(77)}...`);
    const exact = await report(loner, null, { message: "x".repeat(80) });
    expect(exact.subject).toBe("x".repeat(80));
  });

  const agent = (
    who: Principal,
    workspaceId: string | null,
    over: Partial<Parameters<typeof openAgentTicket>[1]> = {},
  ) =>
    openAgentTicket(db, {
      source: "assistant",
      requesterUserId: who.directusUserId,
      workspaceId,
      title: "How do I export the report?\nI tried the menu.",
      body: "How do I export the report?\nI tried the menu.",
      suggestedCategory: "question",
      context: { project_id: null },
      now: at(0),
      ...over,
    });

  test("the assistant files a request in the host's name on the workspace, which its admins see", async () => {
    const { orgId, ws, requester, wsAdmin, member } = await team();
    const context = {
      project_id: await newProject(ws),
      chat_id: newId(),
      message_id: "m-1",
      page_context: "On the Report page",
    };
    const t = await agent(requester, ws, { context });
    expect(t).toMatchObject({
      scope: "workspace",
      orgId,
      workspaceId: ws,
      source: "assistant",
      kind: "request",
      suggestedCategory: "question",
      subject: "How do I export the report?",
      requesterUserId: requester.directusUserId,
      openedBy: requester.directusUserId,
      status: "waiting_on_dembrane",
    });
    expect(t.messages.map((m) => [m.body, m.fromStaff, m.visibility])).toEqual([
      ["How do I export the report?\nI tried the menu.", false, "public"],
    ]);
    const [row] = await sql`select context, forwarded_at from support_ticket where id = ${t.id}`;
    expect(row).toEqual({ context, forwarded_at: null });
    const outboxed = (await ticketOutbox(db).unforwarded(1000)).find((r) => r.id === t.id);
    expect(outboxed).toMatchObject({
      projectId: context.project_id,
      chatId: context.chat_id,
      note: "On the Report page",
    });
    expect(await seen(requester)).toEqual([t.id]);
    expect(await seen(wsAdmin)).toEqual([t.id]);
    expect(await seen(member)).toEqual([]);
  });

  test("the trail and what it is about stay in the ticket; neither forward content carries them", async () => {
    const { ws, requester } = await team();
    const project = await newProject(ws);
    const conversation = newId();
    await sql`insert into conversation (id, project_id, title)
      values (${conversation}, ${project}, 'Wijkavond Noord')`;
    const talk = `/w/${ws}/projects/${project}/conversations/${conversation}`;
    const trail = {
      pages: [{ path: talk, at: at(0) }],
      errors: [{ code: "transcription.timeout", at: at(0), path: talk }],
    };
    const t = await raise(requester, ws, { trail, aboutPath: talk });
    const [row] = await sql`select context from support_ticket where id = ${t.id}`;
    expect(row?.context).toMatchObject({
      trail,
      about: { kind: "conversation", id: conversation, path: talk },
    });
    const outboxed = (await ticketOutbox(db).unforwarded(1000)).find((r) => r.id === t.id);
    if (!outboxed) throw new Error("not in the outbox");
    for (const content of ["full", "pointer"] as const) {
      const sent = JSON.stringify(ticketPayload(outboxed, "test", "https://dash.test", content));
      for (const leak of [conversation, "transcription.timeout", "Wijkavond", "trail", "about"])
        expect([content, sent.includes(leak)]).toEqual([content, false]);
    }
  });

  test("an MCP report is unplaced without a workspace, or when the workspace is gone, and waits for the outbox", async () => {
    const { ws, requester } = await team();
    const loose = await agent(requester, null, {
      source: "mcp",
      title: `Claude report: ${"x".repeat(90)}\nsecond line`,
      suggestedCategory: "problem",
    });
    expect(loose).toMatchObject({
      scope: "unplaced",
      orgId: null,
      workspaceId: null,
      source: "mcp",
      kind: "request",
      suggestedCategory: "problem",
      subject: `Claude report: ${"x".repeat(62)}...`,
    });
    expect(loose.subject.length).toBe(80);
    await sql`update workspace set deleted_at = now() where id = ${ws}`;
    const gone = await agent(requester, ws, {
      source: "mcp",
      title: "Claude report: hi",
      now: at(1),
    });
    expect(gone).toMatchObject({
      scope: "unplaced",
      workspaceId: null,
      subject: "Claude report: hi",
    });
    const pending = (await ticketOutbox(db).unforwarded(1000)).map((r) => r.id);
    expect(pending).toEqual(expect.arrayContaining([loose.id, gone.id]));
    expect(await seen(requester)).toEqual([gone.id, loose.id]);
  });

  test("the assistant and MCP open at most 10 tickets an hour per person", async () => {
    const [host, other] = [await person(), await person()];
    const open = limitedAgentTicket(db, new RateLimiter(new MemoryRateCounter()));
    const ticket = (who: Principal, source: "assistant" | "mcp") =>
      open({
        source,
        requesterUserId: who.directusUserId,
        workspaceId: null,
        title: "Stuck",
        body: "Stuck",
        suggestedCategory: null,
        context: {},
        now: at(0),
      });
    for (let k = 0; k < 10; k++) await ticket(host, k % 2 ? "mcp" : "assistant");
    const refused = await ticket(host, "mcp").catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(RateLimitedError);
    expect((refused as RateLimitedError).status).toBe(429);
    const [n] = await sql`select count(*)::int as n from support_ticket
      where requester_user_id = ${host.directusUserId}`;
    expect(n?.n).toBe(10);
    expect((await ticket(other, "assistant")).requesterUserId).toBe(other.directusUserId);
  });

  test("a retried assistant call for one message answers its first ticket, even at the hourly cap", async () => {
    const [host, other] = [await person(), await person()];
    const open = limitedAgentTicket(db, new RateLimiter(new MemoryRateCounter()));
    const ask = (who: Principal, messageId: string | null, body = "Stuck on export") =>
      open({
        source: "assistant",
        requesterUserId: who.directusUserId,
        workspaceId: null,
        title: body,
        body,
        suggestedCategory: "question",
        context: { message_id: messageId },
        messageId,
        now: at(0),
      });
    const first = await ask(host, "m-1");
    expect((await ask(host, "m-1")).id).toBe(first.id);
    // A second, different call in the same turn says something new.
    expect((await ask(host, "m-1", "Also the PDF")).id).not.toBe(first.id);
    expect((await ask(other, "m-1")).id).not.toBe(first.id);
    for (let k = 0; k < 8; k++) await ask(host, `m-${k + 2}`);
    expect((await ask(host, null).catch((e: unknown) => e)) instanceof RateLimitedError).toBe(true);
    expect((await ask(host, "m-1")).id).toBe(first.id);
    const [n] = await sql`select count(*)::int as n from support_ticket
      where requester_user_id = ${host.directusUserId}`;
    expect(n?.n).toBe(10);
  });

  test("an assistant ticket from a blank message still has a subject", async () => {
    const t = await agent(await person(), null, { title: "  \n ", body: "  \n " });
    expect(t.subject).toBe("Request from the assistant");
  });

  test("myTicket hides a ticket from a member who is not its admin, and every internal note", async () => {
    const { ws, requester, member } = await team();
    const t = await raise(requester, ws);
    const notFound = { code: "support.ticket_not_found", status: 404 };
    await expect(myTicket(db, await as(member), t.id)).rejects.toMatchObject(notFound);
    await expect(myTicket(db, await as(requester), "not-a-uuid")).rejects.toMatchObject(notFound);
    await expect(myTicket(db, await as(requester), newId())).rejects.toMatchObject(notFound);
    await staffSays(t.id, "Their SSO is off", at(1), true);
    const mine = await myTicket(db, await as(requester), t.id);
    expect(mine.messages.map((m) => m.body)).toEqual(["It spins forever"]);
  });

  test("a reply after dembrane's answer waits on dembrane again; only the requester resolves it", async () => {
    const { ws, requester, wsAdmin, member } = await team();
    const t = await raise(requester, ws);
    expect((await staffSays(t.id, "Try again", at(1))).status).toBe("waiting_on_customer");
    await staffSays(t.id, "Their export queue is stuck", at(2), true);
    const replied = await requesterReply(db, await as(requester), t.id, {
      body: "Still spinning",
      now: at(3),
    });
    expect(replied).toMatchObject({ status: "waiting_on_dembrane", resolvedAt: null });
    expect(replied.messages.map((m) => m.body)).toEqual([
      "It spins forever",
      "Try again",
      "Still spinning",
    ]);
    await expect(
      requesterReply(db, await as(member), t.id, { body: "Me too", now: at(4) }),
    ).rejects.toBeInstanceOf(NotFoundError);
    const byAdmin = requesterResolve(db, await as(wsAdmin), t.id, at(4));
    await expect(byAdmin).rejects.toBeInstanceOf(ForbiddenError);
    expect((await myTicket(db, await as(wsAdmin), t.id)).status).toBe("waiting_on_dembrane");
    const resolved = await requesterResolve(db, await as(requester), t.id, at(5));
    expect(resolved).toMatchObject({ status: "resolved", resolvedAt: at(5) });
    expect(resolved.messages.map((m) => m.body)).not.toContain("Their export queue is stuck");
  });

  test("account tickets reach the org's account roles, newest updated first; internal tickets reach no customer", async () => {
    const orgId = await newOrg();
    const [owner, billing, member] = [await person(), await person(), await person()];
    await join(orgId, owner, "owner");
    await join(orgId, billing, "billing");
    await join(orgId, member, "member");
    const account = { orgId, scope: "account", kind: "request" } as const;
    const asked = await openTicket(db, {
      ...account,
      source: "accounts",
      subject: "Invoice",
      body: "Where is it?",
      openedBy: owner.directusUserId,
      by: "requester",
      requesterUserId: owner.directusUserId,
      now: at(0),
    });
    const offered = await openTicket(db, {
      ...account,
      source: "staff",
      subject: "Renewal",
      body: "Shall we renew?",
      openedBy: STAFF,
      by: "staff",
      requesterUserId: null,
      now: at(1),
    });
    await openTicket(db, {
      orgId,
      scope: "internal",
      kind: "internal",
      source: "staff",
      subject: "Renewal risk",
      body: "They might leave",
      openedBy: STAFF,
      by: "staff",
      requesterUserId: null,
      now: at(2),
    });
    expect(await seen(billing)).toEqual([offered.id, asked.id]);
    await requesterReply(db, await as(owner), asked.id, { body: "Found it", now: at(3) });
    expect(await seen(billing)).toEqual([asked.id, offered.id]);
    expect(await seen(member)).toEqual([]);
  });

  test("the outbox holds every ticket but account-card ones, oldest first, until each is stamped once", async () => {
    const { orgId, ws, requester } = await team();
    await sql`update directus_users set email = 'host@example.org' where id = ${requester.directusUserId}`;
    const placed = await raise(requester, ws, { now: at(-2) });
    await staffSays(placed.id, "Their SSO is off", at(-1), true);
    const unplaced = await raise(requester, null, {
      subject: "Login",
      body: "No code",
      pageUrl: null,
      now: at(-3),
    });
    const accounts = await openTicket(db, {
      orgId,
      scope: "account",
      kind: "request",
      source: "accounts",
      subject: "Invoice",
      body: "Where is it?",
      openedBy: requester.directusUserId,
      by: "requester",
      requesterUserId: requester.directusUserId,
      now: at(-4),
    });
    const internal = await openTicket(db, {
      orgId: null,
      scope: "internal",
      kind: "internal",
      source: "staff",
      subject: "Renewal risk",
      body: "They might leave",
      openedBy: STAFF,
      by: "staff",
      requesterUserId: null,
      now: at(-5),
    });
    const feedback = await report(requester, null, {
      category: "idea",
      message: "Dark mode",
      pageUrl: null,
      client: { locale: "en-US" },
      now: at(-1),
    });
    const stamped = await sql`select forwarded_at = created_at as at_open from support_ticket
      where id = ${accounts.id}`;
    expect(stamped.map((r) => r.at_open)).toEqual([true]);
    const outbox = ticketOutbox(db);
    const mine = new Set([placed.id, unplaced.id, accounts.id, internal.id, feedback.id]);
    const pending = async () => (await outbox.unforwarded(1000)).filter((r) => mine.has(r.id));
    expect(await pending()).toEqual([
      {
        id: internal.id,
        number: internal.number,
        source: "staff",
        subject: "Renewal risk",
        body: "They might leave",
        createdAt: at(-5),
        workspaceId: null,
        orgId: null,
        requesterUserId: null,
        requesterEmail: null,
        assigneeEmail: null,
        pageUrl: null,
        projectId: null,
        chatId: null,
        note: null,
      },
      {
        id: unplaced.id,
        number: unplaced.number,
        source: "app",
        subject: "Login",
        body: "No code",
        createdAt: at(-3),
        workspaceId: null,
        orgId: null,
        requesterUserId: requester.directusUserId,
        requesterEmail: "host@example.org",
        assigneeEmail: null,
        pageUrl: null,
        projectId: null,
        chatId: null,
        note: null,
      },
      {
        id: placed.id,
        number: placed.number,
        source: "app",
        subject: "Export fails",
        body: "It spins forever",
        createdAt: at(-2),
        workspaceId: ws,
        orgId,
        requesterUserId: requester.directusUserId,
        requesterEmail: "host@example.org",
        assigneeEmail: null,
        pageUrl: "https://dash.test/projects",
        projectId: null,
        chatId: null,
        note: null,
      },
      {
        id: feedback.id,
        number: feedback.number,
        source: "feedback",
        subject: "Dark mode",
        body: "Dark mode",
        createdAt: at(-1),
        workspaceId: null,
        orgId: null,
        requesterUserId: requester.directusUserId,
        requesterEmail: "host@example.org",
        assigneeEmail: null,
        pageUrl: null,
        projectId: null,
        chatId: null,
        note: null,
      },
    ]);
    await outbox.markForwarded(unplaced.id, new Date(at(5)));
    await outbox.markForwarded(unplaced.id, new Date(at(6)));
    expect((await pending()).map((r) => r.id)).toEqual([internal.id, placed.id, feedback.id]);
    const [row] = await sql`select forwarded_at from support_ticket where id = ${unplaced.id}`;
    expect(new Date(row?.forwarded_at).toISOString()).toBe(at(5));
  });
});
