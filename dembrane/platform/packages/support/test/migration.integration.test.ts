import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { assetPath } from "@dembrane/core";
import { readMigrationFiles } from "drizzle-orm/migrator";
import postgres from "postgres";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `support_migration_${process.pid}`;
const TAG = "0058_expand_support_ticket";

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

const chain = () => {
  const files = readMigrationFiles({ migrationsFolder: assetPath("db", "migrations") });
  const journal = readFileSync(assetPath("db", "migrations", "meta", "_journal.json"), "utf8");
  const tags = (JSON.parse(journal) as { entries: { tag: string }[] }).entries.map((e) => e.tag);
  const at58 = tags.indexOf(TAG);
  if (at58 < 0) throw new Error(`${TAG} is not in the journal`);
  return { before: files.slice(0, at58), m58: files[at58] as (typeof files)[number] };
};

run("0058 expand support_ticket", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let apply58: () => Promise<void>;

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    sql = postgres(`${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`, {
      max: 1,
      onnotice: () => {},
    });
    const { before, m58 } = chain();
    for (const m of before) for (const s of m.sql) await sql.unsafe(s);
    apply58 = async () => {
      await sql.begin(async (tx) => {
        for (const s of m58.sql) await tx.unsafe(s);
      });
    };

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
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const tickets = () =>
    sql`select id, requester_user_id, source, first_response_at, kind, scope, private, number, status, resolved_at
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
      expect(r).toMatchObject({ kind: "request", scope: "account", private: false });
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
      await sql`select kind, scope, source, private, number, status, resolved_at from support_ticket where id = ${T_COMPAT}`;
    expect(row).toMatchObject({
      kind: "request",
      scope: "account",
      source: "accounts",
      private: false,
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
        sql`insert into support_ticket (id, org_id, subject, private) values (${id("72", 2)}, ${ORG}, 'x', true)`,
      ),
    ).toContain("support_ticket_private_check");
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
