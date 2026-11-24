import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { assetPath } from "@dembrane/core";
import { readMigrationFiles } from "drizzle-orm/migrator";
import postgres from "postgres";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;

const id = (prefix: string, k: number) =>
  `${prefix}000000-0000-4000-8000-${String(k).padStart(12, "0")}`;
const ORG = id("0a", 1);
const U = id("a1", 1);
const STAFF = id("a1", 2);
const T_CUSTOMER = id("71", 1);
const T_STAFF = id("71", 2);
const T_LATE = id("71", 3);
const T_COMPAT = id("71", 4);
const T_DEFAULTS = id("71", 5);
const T_NOTED = id("71", 6);
const M = (k: number) => id("e1", k);
const at = (h: number) => new Date(Date.UTC(2026, 10, 1, 9 + h));

const dropDatabase = async (name: string) => {
  const a = postgres(admin as string, { max: 1, onnotice: () => {} });
  await a.unsafe(`drop database if exists ${name} with (force)`);
  await a.end();
};

const migrateUpTo = async (name: string, tag: string) => {
  const files = readMigrationFiles({ migrationsFolder: assetPath("db", "migrations") });
  const journal = readFileSync(assetPath("db", "migrations", "meta", "_journal.json"), "utf8");
  const tags = (JSON.parse(journal) as { entries: { tag: string }[] }).entries.map((e) => e.tag);
  const i = tags.indexOf(tag);
  if (i < 0) throw new Error(`${tag} is not in the journal`);
  await dropDatabase(name);
  const a = postgres(admin as string, { max: 1, onnotice: () => {} });
  await a.unsafe(`create database ${name}`);
  await a.end();
  const base = (admin as string).slice(0, (admin as string).lastIndexOf("/"));
  const sql = postgres(`${base}/${name}`, { max: 1, onnotice: () => {} });
  for (const m of files.slice(0, i)) for (const s of m.sql) await sql.unsafe(s);
  const applyTag = async (other = tag) => {
    const target = files[tags.indexOf(other)];
    if (!target) throw new Error(`${other} is not in the journal`);
    await sql.begin(async (tx) => {
      for (const s of target.sql) await tx.unsafe(s);
    });
  };
  return { sql, applyTag };
};

run("0058 expand support_ticket", () => {
  setDefaultTimeout(60_000);
  const dbName = `support_migration_${process.pid}`;
  let sql: postgres.Sql;
  let apply58: () => Promise<void>;

  beforeAll(async () => {
    ({ sql, applyTag: apply58 } = await migrateUpTo(dbName, "0058_expand_support_ticket"));

    await sql`insert into org (id, name) values (${ORG}, 'Org')`;
    await sql`insert into account_ticket (id, org_id, subject, status, opened_by, created_at, updated_at) values
      (${T_CUSTOMER}, ${ORG}, 'Customer asks', 'waiting_on_customer', ${U}, ${at(0)}, ${at(2)}),
      (${T_STAFF}, ${ORG}, 'Staff opens', 'waiting_on_customer', ${STAFF}, ${at(0)}, ${at(0)}),
      (${T_LATE}, ${ORG}, 'Staff opens, customer answers', 'waiting_on_customer', ${STAFF}, ${at(0)}, ${at(5)})`;
    await sql`insert into account_ticket_message (id, ticket_id, author_user_id, from_staff, body, created_at) values
      (${M(1)}, ${T_CUSTOMER}, ${U}, false, 'help', ${at(0)}),
      (${M(2)}, ${T_CUSTOMER}, ${STAFF}, true, 'here', ${at(2)}),
      (${M(3)}, ${T_CUSTOMER}, ${STAFF}, true, 'more', ${at(3)}),
      (${M(4)}, ${T_STAFF}, ${STAFF}, true, 'hello', ${at(0)}),
      (${M(5)}, ${T_LATE}, ${STAFF}, true, 'hello', ${at(0)}),
      (${M(6)}, ${T_LATE}, ${U}, false, 'question', ${at(3)}),
      (${M(7)}, ${T_LATE}, ${STAFF}, true, 'answer', ${at(5)})`;
    await apply58();
  });

  afterAll(async () => {
    await sql?.end();
    await dropDatabase(dbName);
  });

  const tickets = () =>
    sql`select id, requester_user_id, source, first_response_at, kind, scope, number, status, resolved_at
        from support_ticket where id in (${T_CUSTOMER}, ${T_STAFF}, ${T_LATE}, ${T_NOTED}) order by id`;

  test("backfill sets requester, source and first response", async () => {
    const byId = new Map((await tickets()).map((r) => [r.id, r]));
    expect(byId.get(T_CUSTOMER)).toMatchObject({
      requester_user_id: U,
      source: "accounts",
      first_response_at: at(2),
    });
    expect(byId.get(T_STAFF)).toMatchObject({
      requester_user_id: null,
      source: "staff",
      first_response_at: null,
    });
    expect(byId.get(T_LATE)).toMatchObject({
      requester_user_id: null,
      source: "staff",
      first_response_at: at(5),
    });
    for (const r of byId.values()) {
      expect(r).toMatchObject({ kind: "request", scope: "account" });
      expect(r.number).toBeGreaterThan(0);
    }
  });

  test("running 0058 again changes nothing", async () => {
    const before = await tickets();
    await apply58();
    expect(await tickets()).toEqual(before);
  });

  test("a rerun does not count an internal note as the first response", async () => {
    await sql`insert into support_ticket (id, org_id, subject, status, opened_by, requester_user_id, created_at, updated_at)
      values (${T_NOTED}, ${ORG}, 'Noted', 'waiting_on_dembrane', ${U}, ${U}, ${at(0)}, ${at(1)})`;
    await sql`insert into support_ticket_message (id, ticket_id, author_user_id, from_staff, visibility, body, created_at) values
      (${M(20)}, ${T_NOTED}, ${U}, false, 'public', 'help', ${at(0)}),
      (${M(21)}, ${T_NOTED}, ${STAFF}, true, 'internal_note', 'free tier', ${at(1)})`;
    const before = await tickets();
    await apply58();
    expect(await tickets()).toEqual(before);
    const [row] = await sql`select first_response_at from support_ticket where id = ${T_NOTED}`;
    expect(row?.first_response_at).toBeNull();
  });

  test("compat views accept the old release's writes", async () => {
    await sql`insert into account_ticket (id, org_id, subject, status, opened_by, created_at, updated_at) values (${T_COMPAT}, ${ORG}, 'Q', 'waiting_on_dembrane', ${U}, now(), now())`;
    await sql`insert into account_ticket_message (id, ticket_id, author_user_id, from_staff, body, created_at) values (${M(10)}, ${T_COMPAT}, ${U}, false, 'hi', now())`;
    await sql`update account_ticket set status = 'closed', closed_at = now() where id = ${T_COMPAT}`;
    const [row] =
      await sql`select kind, scope, source, number, status, resolved_at from support_ticket where id = ${T_COMPAT}`;
    expect(row).toMatchObject({
      kind: "request",
      scope: "account",
      source: "accounts",
      status: "closed",
    });
    expect(row?.number).toBeGreaterThan(0);
    expect(row?.resolved_at).not.toBeNull();
    const [old] = await sql`select closed_at from account_ticket where id = ${T_COMPAT}`;
    expect(old?.closed_at).toEqual(row?.resolved_at);
    const [msg] =
      await sql`select visibility, attachments from support_ticket_message where id = ${M(10)}`;
    expect(msg).toMatchObject({ visibility: "public", attachments: [] });
  });

  test("compat view takes the old release's default-keyword insert", async () => {
    const [row] =
      await sql`insert into account_ticket (id, org_id, subject, status, opened_by, closed_at, created_at, updated_at)
      values (${T_DEFAULTS}, ${ORG}, 'Q', default, ${U}, default, default, default) returning *`;
    expect(row).toMatchObject({ id: T_DEFAULTS, status: "waiting_on_dembrane", closed_at: null });
    expect(row?.created_at).toBeInstanceOf(Date);
    expect(row?.updated_at).toBeInstanceOf(Date);
  });

  test("support_ticket has no private column", async () => {
    const cols =
      await sql`select column_name from information_schema.columns where table_name = 'support_ticket'`;
    expect(cols.map((c) => c.column_name)).not.toContain("private");
  });

  test("checks hold", async () => {
    const error = (q: PromiseLike<unknown>) =>
      Promise.resolve(q).then(
        () => "inserted",
        (e: Error) => e.message,
      );
    expect(
      await error(sql`insert into support_ticket (id, subject) values (${id("72", 1)}, 'x')`),
    ).toContain("support_ticket_org_scope_check");
    expect(
      await error(
        sql`insert into support_ticket (id, org_id, subject, category) values (${id("72", 3)}, ${ORG}, 'x', 'nope')`,
      ),
    ).toContain("support_ticket_category_check");
    expect(
      await error(
        sql`insert into support_ticket (id, org_id, subject, source) values (${id("72", 5)}, ${ORG}, 'x', 'nope')`,
      ),
    ).toContain("support_ticket_source_check");
    expect(
      await error(
        sql`insert into support_ticket (id, subject, scope, kind, source) values (${id("72", 4)}, 'x', 'internal', 'internal', 'staff')`,
      ),
    ).toBe("inserted");
  });
});

run("0059 support_ticket forwarded_at", () => {
  setDefaultTimeout(60_000);
  const dbName = `support_migration_59_${process.pid}`;
  const T_OLD = id("73", 1);
  const T_OLD_VIA_VIEW = id("73", 2);
  const T_NEW = id("73", 3);
  const T_PREVIOUS_RELEASE = id("73", 4);
  const T_RERUN = id("73", 5);
  const T_RAW = id("73", 6);
  let sql: postgres.Sql;
  let apply59: () => Promise<void>;

  const forwardedAt = async (ticket: string) => {
    const [row] = await sql`select forwarded_at from support_ticket where id = ${ticket}`;
    if (!row) throw new Error(`no ticket ${ticket}`);
    return row.forwarded_at as Date | null;
  };

  beforeAll(async () => {
    ({ sql, applyTag: apply59 } = await migrateUpTo(
      dbName,
      "0059_expand_support_ticket_forwarded_at",
    ));
    await sql`insert into org (id, name) values (${ORG}, 'Org')`;
    await sql`insert into support_ticket (id, org_id, subject, source, requester_user_id, created_at, updated_at)
      values (${T_OLD}, ${ORG}, 'Old', 'app', ${U}, ${at(0)}, ${at(4)})`;
    await sql`insert into account_ticket (id, org_id, subject, status, opened_by, created_at, updated_at)
      values (${T_OLD_VIA_VIEW}, ${ORG}, 'Old, previous release', 'waiting_on_dembrane', ${U}, ${at(1)}, ${at(3)})`;
    await apply59();
  });

  afterAll(async () => {
    await sql?.end();
    await dropDatabase(dbName);
  });

  test("tickets from before 0059 count as forwarded when they were opened", async () => {
    expect(await forwardedAt(T_OLD)).toEqual(at(0));
    expect(await forwardedAt(T_OLD_VIA_VIEW)).toEqual(at(1));
  });

  test("after 0059 a ticket counts as forwarded on insert unless its writer leaves it waiting", async () => {
    await sql`insert into support_ticket (id, org_id, subject, source, requester_user_id, forwarded_at)
      values (${T_NEW}, ${ORG}, 'New', 'app', ${U}, null)`;
    expect(await forwardedAt(T_NEW)).toBeNull();
    const [raw] = await sql`insert into support_ticket (id, org_id, subject, requester_user_id)
      values (${T_RAW}, ${ORG}, 'Raw', ${U}) returning created_at, forwarded_at`;
    expect(raw?.forwarded_at).toEqual(raw?.created_at);
  });

  test("the previous release still opens tickets through account_ticket, never for sam", async () => {
    const [row] =
      await sql`insert into account_ticket (id, org_id, subject, status, opened_by, closed_at, created_at, updated_at)
      values (${T_PREVIOUS_RELEASE}, ${ORG}, 'Q', default, ${U}, default, default, default) returning *`;
    expect(row).toMatchObject({ id: T_PREVIOUS_RELEASE, status: "waiting_on_dembrane" });
    expect(await forwardedAt(T_PREVIOUS_RELEASE)).toEqual(row?.created_at);
  });

  test("the outbox index holds every ticket waiting to be forwarded", async () => {
    const [ix] =
      await sql`select indexdef from pg_indexes where indexname = 'support_ticket_unforwarded_index'`;
    expect(ix?.indexdef).toEndWith("WHERE (forwarded_at IS NULL)");
  });

  test("running 0059 again leaves waiting tickets waiting", async () => {
    await sql`insert into support_ticket (id, org_id, subject, source, requester_user_id, forwarded_at)
      values (${T_RERUN}, ${ORG}, 'Waiting', 'app', ${U}, null)`;
    await apply59();
    expect(await forwardedAt(T_RERUN)).toBeNull();
    expect(await forwardedAt(T_OLD)).toEqual(at(0));
  });
});

run("0060 import support_request, 0061 drop it", () => {
  setDefaultTimeout(60_000);
  const dbName = `support_migration_60_${process.pid}`;
  const IMPORT = "0060_expand_support_import";
  const DROP = "0061_contract_support_request";
  const [ORG_A, ORG_B, ORG_DELETED] = [id("0b", 1), id("0b", 2), id("0b", 3)];
  const [WS, WS_GONE] = [id("0c", 1), id("0c", 2)];
  const [BILL_A, BILL_B] = [id("0d", 1), id("0d", 2)];
  const HOST = { id: id("a2", 1), app: id("a3", 1) };
  const SOLO = { id: id("a2", 2), app: id("a3", 2) };
  const MANY = { id: id("a2", 3), app: id("a3", 3) };
  const APP_ONLY = { id: id("a2", 4), app: id("a3", 4) };
  // One live org after a left membership and a deleted org.
  const LEFT = { id: id("a2", 5), app: id("a3", 5) };
  const GONE = id("a2", 9);
  const PROJECT = id("0e", 1);
  const CHAT = id("0f", 1);
  const CONVERSATION = id("0f", 2);
  const OLD_CHAT = id("0f", 3);
  const REPLAY = "https://eu.posthog.com/project/1/replay/abc";
  const REPORT = id("bb", 1);
  const OTHER_REPORT = id("bb", 2);
  const R = (k: number) => id("5e", k);
  let sql: postgres.Sql;
  let apply: (tag?: string) => Promise<void>;

  const dashboard = (said: string, links: readonly string[] = []) =>
    [
      "Issue report from the dashboard",
      "",
      "Reporter: Hana Host (hana@example.test)",
      ...(links.length
        ? [
            "Attachments:",
            ...links.flatMap((f) => [
              `- http://localhost:8080/_local-storage/feedback/${REPORT}/${f}?expires=1791294131`,
              `  staff link, no expiry: http://localhost:8000/api/v2/feedback/attachments/${REPORT}/${f}`,
            ]),
            "Previews expire after 7 days; staff links keep working.",
            `Session replay: ${REPLAY}`,
          ]
        : []),
      "",
      "Message:",
      said,
    ].join("\n");
  const PAGE = "Page: http://localhost:5173/en-US/w/x | Locale: en-US | Browser: Firefox";
  const LONG = `Exports ${"take forever ".repeat(10)}`.trim();
  const R1_MESSAGE = dashboard(
    `\n  The export button spins\nand never finishes. See feedback/${OTHER_REPORT}/0-theirs.png`,
    ["0-spinner.png", "1-after.JPG"],
  );

  type Seeded = {
    id: string;
    source: string | null;
    user?: string | null;
    appUser?: string | null;
    workspace?: string | null;
    message: string | null;
    pageContext?: string | null;
    forwardedAt?: Date | null;
    createdAt: Date;
    project?: string | null;
    chat?: string | null;
    projectChat?: string | null;
    status?: string | null;
  };
  const request = (r: Seeded) =>
    sql`insert into support_request (id, source, directus_user_id, app_user_id, workspace_id,
        project_id, chat_id, project_chat_id, message, page_context, status, forwarded_at, created_at)
      values (${r.id}, ${r.source}, ${r.user ?? null}, ${r.appUser ?? null}, ${r.workspace ?? null},
        ${r.project ?? null}, ${r.chat ?? null}, ${r.projectChat ?? null}, ${r.message},
        ${r.pageContext ?? null}, ${r.status === undefined ? "new" : r.status},
        ${r.forwardedAt ?? null}, ${r.createdAt})`;

  type Imported = {
    id: string;
    subject: string;
    scope: string;
    org_id: string | null;
    workspace_id: string | null;
    requester_user_id: string | null;
    opened_by: string | null;
    status: string;
    resolved_at: Date | null;
    updated_at: Date;
    context: Record<string, string>;
  };
  const ticketOf = async (requestId: string) => {
    const [t] = await sql<Imported[]>`select * from support_ticket
      where context->>'import_id' = ${requestId}`;
    if (!t) throw new Error(`no ticket for ${requestId}`);
    const messages = await sql`select * from support_ticket_message where ticket_id = ${t.id}
      order by created_at, id`;
    return { ...t, messages };
  };

  beforeAll(async () => {
    ({ sql, applyTag: apply } = await migrateUpTo(dbName, IMPORT));
    await sql`insert into org (id, name, deleted_at) values (${ORG_A}, 'Org A', null),
      (${ORG_B}, 'Org B', null), (${ORG_DELETED}, 'Gone Org', ${at(0)})`;
    await sql`insert into billing_account (id, tier) values (${BILL_A}, 'free'), (${BILL_B}, 'free')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id, deleted_at) values
      (${WS}, 'Live', ${ORG_A}, ${BILL_A}, null),
      (${WS_GONE}, 'Deleted', ${ORG_B}, ${BILL_B}, ${at(0)})`;
    for (const p of [HOST, SOLO, MANY, APP_ONLY, LEFT]) {
      await sql`insert into directus_users (id, email) values (${p.id}, ${`${p.id}@example.test`})`;
      await sql`insert into app_user (id, directus_user_id) values (${p.app}, ${p.id})`;
    }
    await sql`insert into org_membership (id, org_id, user_id, role) values
      (${id("0a", 11)}, ${ORG_A}, ${HOST.app}, 'member'),
      (${id("0a", 12)}, ${ORG_B}, ${SOLO.app}, 'member'),
      (${id("0a", 13)}, ${ORG_A}, ${MANY.app}, 'member'),
      (${id("0a", 14)}, ${ORG_B}, ${MANY.app}, 'member')`;
    await sql`insert into org_membership (id, org_id, user_id, role, deleted_at) values
      (${id("0a", 15)}, ${ORG_A}, ${LEFT.app}, 'member', null),
      (${id("0a", 16)}, ${ORG_B}, ${LEFT.app}, 'member', ${at(0)}),
      (${id("0a", 17)}, ${ORG_DELETED}, ${LEFT.app}, 'member', null)`;
    await request({
      id: R(1),
      source: "dashboard",
      user: HOST.id,
      workspace: WS,
      project: PROJECT,
      message: R1_MESSAGE,
      pageContext: PAGE,
      forwardedAt: at(2),
      createdAt: at(1),
    });
    await request({
      id: R(2),
      source: "assistant",
      user: HOST.id,
      workspace: WS,
      project: PROJECT,
      chat: CHAT,
      message: `\n\n${LONG}\nSecond line`,
      pageContext: "chat page",
      createdAt: at(3),
    });
    await request({
      id: R(3),
      source: "agent_mcp",
      user: SOLO.id,
      message: `[Claude via MCP] Cannot read transcripts\nThey are empty\nConversation: ${CONVERSATION}`,
      pageContext: "{'source': 'agent_mcp', 'client_name': 'Claude'}",
      createdAt: at(4),
    });
    await request({
      id: R(4),
      source: "dashboard",
      user: GONE,
      workspace: WS,
      message: dashboard("Where did my project go?"),
      forwardedAt: at(6),
      createdAt: at(5),
    });
    await request({
      id: R(5),
      source: "dashboard",
      user: MANY.id,
      workspace: WS_GONE,
      message: dashboard("Deleted workspace question"),
      createdAt: at(6),
    });
    await request({
      id: R(6),
      source: null,
      user: "not-a-uuid",
      workspace: "also-not-a-uuid",
      message: null,
      createdAt: at(7),
    });
    await request({
      id: R(7),
      source: "assistant",
      appUser: APP_ONLY.app,
      message: "Help from the app id only",
      createdAt: at(8),
    });
    await request({
      id: R(9),
      source: "assistant",
      user: HOST.id,
      workspace: WS,
      project: PROJECT,
      projectChat: OLD_CHAT,
      message: "From the old chat column",
      status: "resolved",
      createdAt: at(9),
    });
    await request({
      id: R(10),
      source: "dashboard",
      user: LEFT.id,
      message: dashboard("I left Org B"),
      status: null,
      createdAt: at(10),
    });
    await apply();
  });

  afterAll(async () => {
    await sql?.end();
    await dropDatabase(dbName);
  });

  test("every row becomes an import request ticket, opened and requested by its reporter", async () => {
    const [n] = await sql`select count(*)::int as n from support_ticket where source = 'import'`;
    expect(n?.n).toBe(9);
    const t = await ticketOf(R(1));
    expect(t).toMatchObject({
      kind: "request",
      source: "import",
      requester_user_id: HOST.id,
      opened_by: HOST.id,
      category: null,
      suggested_category: null,
      first_response_at: null,
      created_at: at(1),
    });
    expect(t.context).toEqual({ import_id: R(1), project_id: PROJECT });
  });

  test("the subject is the first non-empty line of the reporter's own words, at most 80 characters", async () => {
    expect((await ticketOf(R(1))).subject).toBe("The export button spins");
    const long = await ticketOf(R(2));
    expect(long.subject).toBe(`${LONG.slice(0, 77).trimEnd()}...`);
    expect([...long.subject].length).toBeLessThanOrEqual(80);
    expect((await ticketOf(R(3))).subject).toBe("Cannot read transcripts");
    expect((await ticketOf(R(6))).subject).toBe("Imported request");
  });

  test("the first message is the reporter's own words in public; the stored row is a staff note", async () => {
    const t = await ticketOf(R(1));
    expect(t.messages.map((m) => [m.visibility, m.from_staff, m.author_user_id])).toEqual([
      ["public", false, HOST.id],
      ["internal_note", true, null],
    ]);
    expect(t.messages[0]?.body).toBe(
      `The export button spins\nand never finishes. See feedback/${OTHER_REPORT}/0-theirs.png`,
    );
    expect(t.messages[0]?.created_at).toEqual(at(1));
    expect(t.messages[0]?.body).not.toContain(REPLAY);
    const note = t.messages[1]?.body as string;
    expect(note).toContain(R1_MESSAGE);
    expect(note).toContain(PAGE);
    const mcp = await ticketOf(R(3));
    expect(mcp.messages[0]?.body).toBe("Cannot read transcripts\nThey are empty");
    expect(mcp.context).toEqual({ import_id: R(3), conversation_id: CONVERSATION });
    expect(mcp.messages[1]?.body).toContain("[Claude via MCP] Cannot read transcripts");
    expect(mcp.messages[1]?.body).toContain("'client_name': 'Claude'");
    expect((await ticketOf(R(6))).messages[0]?.body).toBe("(empty message)");
  });

  test("feedback images in the report's own header become the first message's attachments", async () => {
    const t = await ticketOf(R(1));
    expect(t.messages[0]?.attachments).toEqual([
      {
        key: `feedback/${REPORT}/0-spinner.png`,
        filename: "spinner.png",
        content_type: "image/png",
        size: 0,
      },
      {
        key: `feedback/${REPORT}/1-after.JPG`,
        filename: "after.JPG",
        content_type: "image/jpeg",
        size: 0,
      },
    ]);
    expect(JSON.stringify(t.messages)).not.toContain(`"key":"feedback/${OTHER_REPORT}`);
    expect(t.messages[1]?.attachments).toEqual([]);
  });

  test("placement: a live workspace, else the reporter's only org, else unplaced", async () => {
    const place = async (r: string) => {
      const t = await ticketOf(r);
      return [t.scope, t.org_id, t.workspace_id, t.requester_user_id];
    };
    expect(await place(R(1))).toEqual(["workspace", ORG_A, WS, HOST.id]);
    expect(await place(R(2))).toEqual(["workspace", ORG_A, WS, HOST.id]);
    expect((await ticketOf(R(2))).context).toEqual({
      import_id: R(2),
      project_id: PROJECT,
      chat_id: CHAT,
    });
    expect(await place(R(3))).toEqual(["unplaced", ORG_B, null, SOLO.id]);
    expect(await place(R(4))).toEqual(["unplaced", ORG_A, null, null]);
    expect((await ticketOf(R(4))).opened_by).toBeNull();
    expect(await place(R(5))).toEqual(["unplaced", null, null, MANY.id]);
    expect(await place(R(6))).toEqual(["unplaced", null, null, null]);
    expect(await place(R(7))).toEqual(["unplaced", null, null, APP_ONLY.id]);
    expect(await place(R(10))).toEqual(["unplaced", ORG_A, null, LEFT.id]);
    expect((await ticketOf(R(9))).context).toEqual({
      import_id: R(9),
      project_id: PROJECT,
      chat_id: OLD_CHAT,
    });
  });

  test("forwarded rows land resolved, the rest wait on dembrane, and none is forwarded again", async () => {
    const clock = async (r: string) => {
      const t = await ticketOf(r);
      return [t.status, t.resolved_at, t.updated_at];
    };
    expect(await clock(R(1))).toEqual(["resolved", at(2), at(2)]);
    expect(await clock(R(4))).toEqual(["resolved", at(6), at(6)]);
    expect(await clock(R(2))).toEqual(["waiting_on_dembrane", null, at(3)]);
    // Handled in the old inbox though never forwarded.
    expect(await clock(R(9))).toEqual(["resolved", at(9), at(9)]);
    // A null status counts as new.
    expect(await clock(R(10))).toEqual(["waiting_on_dembrane", null, at(10)]);
    const [n] = await sql`select count(*)::int as n from support_ticket where forwarded_at is null`;
    expect(n?.n).toBe(0);
  });

  test("running the import again imports nothing twice", async () => {
    const count = async () =>
      (
        await sql`select (select count(*) from support_ticket)::int as t,
        (select count(*) from support_ticket_message)::int as m`
      )[0];
    const before = await count();
    await apply();
    expect(await count()).toEqual(before);
  });

  test("a ticket erased after the import does not come back when 0061 imports again", async () => {
    const t = await ticketOf(R(1));
    await sql`delete from support_ticket where id = ${t.id}`;
    await apply();
    const [n] = await sql`select count(*)::int as n from support_ticket
      where context->>'import_id' = ${R(1)}`;
    expect(n?.n).toBe(0);
  });

  test("the contract imports rows written since, then drops support_request and the import", async () => {
    await request({
      id: R(8),
      source: "assistant",
      user: HOST.id,
      workspace: WS,
      message: "Written by the previous release during rollout",
      createdAt: at(9),
    });
    await apply(DROP);
    expect((await ticketOf(R(8))).subject).toBe("Written by the previous release during rollout");
    const [n] = await sql`select count(*)::int as n from support_ticket where source = 'import'`;
    const [r1] = await sql`select count(*)::int as n from support_ticket
      where context->>'import_id' = ${R(1)}`;
    expect([n?.n, r1?.n]).toEqual([9, 0]);
    const [gone] = await sql`select to_regclass('public.support_request') is null as table,
      to_regprocedure('public.support_import_requests()') is null as fn`;
    expect(gone).toEqual({ table: true, fn: true });
  });
});
