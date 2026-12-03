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
const T_WORKSPACE = id("71", 7);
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

run("0060 expand support_ticket", () => {
  setDefaultTimeout(60_000);
  const dbName = `support_migration_${process.pid}`;
  let sql: postgres.Sql;
  let apply60: () => Promise<void>;

  beforeAll(async () => {
    ({ sql, applyTag: apply60 } = await migrateUpTo(dbName, "0060_expand_support_ticket"));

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
    await apply60();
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

  test("running 0060 again changes nothing", async () => {
    const before = await tickets();
    await apply60();
    expect(await tickets()).toEqual(before);
  });

  test("a rerun does not count an internal note as the first response", async () => {
    await sql`insert into support_ticket (id, org_id, subject, status, opened_by, requester_user_id, created_at, updated_at)
      values (${T_NOTED}, ${ORG}, 'Noted', 'waiting_on_dembrane', ${U}, ${U}, ${at(0)}, ${at(1)})`;
    await sql`insert into support_ticket_message (id, ticket_id, author_user_id, from_staff, visibility, body, created_at) values
      (${M(20)}, ${T_NOTED}, ${U}, false, 'public', 'help', ${at(0)}),
      (${M(21)}, ${T_NOTED}, ${STAFF}, true, 'internal_note', 'free tier', ${at(1)})`;
    const before = await tickets();
    await apply60();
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

  test("an old release's question has no requester until 0060 runs again, then its asker", async () => {
    const requester = async () =>
      (await sql`select requester_user_id from support_ticket where id = ${T_COMPAT}`)[0]
        ?.requester_user_id;
    expect(await requester()).toBeNull();
    await apply60();
    expect(await requester()).toBe(U);
  });

  test("compat views show the old release only account tickets and public messages", async () => {
    await sql`insert into support_ticket (id, org_id, scope, subject, status, opened_by, created_at, updated_at)
      values (${T_WORKSPACE}, ${ORG}, 'workspace', 'W', 'waiting_on_dembrane', ${U}, now(), now())`;
    await sql`insert into support_ticket_message (id, ticket_id, author_user_id, from_staff, visibility, body, created_at) values
      (${M(30)}, ${T_WORKSPACE}, ${U}, false, 'public', 'mine', now()),
      (${M(31)}, ${T_NOTED}, ${STAFF}, true, 'internal_note', 'staff only', now())`;
    expect(await sql`select id from account_ticket where id = ${T_WORKSPACE}`).toHaveLength(0);
    const ids = (await sql`select id from account_ticket_message`).map((m) => m.id);
    expect(ids).not.toContain(M(30));
    expect(ids).not.toContain(M(31));
    expect(ids).not.toContain(M(21));
    expect(ids).toContain(M(10));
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

run("0061 support_ticket forwarded_at", () => {
  setDefaultTimeout(60_000);
  const dbName = `support_migration_59_${process.pid}`;
  const T_OLD = id("73", 1);
  const T_OLD_VIA_VIEW = id("73", 2);
  const T_NEW = id("73", 3);
  const T_PREVIOUS_RELEASE = id("73", 4);
  const T_RERUN = id("73", 5);
  const T_RAW = id("73", 6);
  let sql: postgres.Sql;
  let apply61: () => Promise<void>;

  const forwardedAt = async (ticket: string) => {
    const [row] = await sql`select forwarded_at from support_ticket where id = ${ticket}`;
    if (!row) throw new Error(`no ticket ${ticket}`);
    return row.forwarded_at as Date | null;
  };

  beforeAll(async () => {
    ({ sql, applyTag: apply61 } = await migrateUpTo(
      dbName,
      "0061_expand_support_ticket_forwarded_at",
    ));
    await sql`insert into org (id, name) values (${ORG}, 'Org')`;
    await sql`insert into support_ticket (id, org_id, subject, source, requester_user_id, created_at, updated_at)
      values (${T_OLD}, ${ORG}, 'Old', 'app', ${U}, ${at(0)}, ${at(4)})`;
    await sql`insert into account_ticket (id, org_id, subject, status, opened_by, created_at, updated_at)
      values (${T_OLD_VIA_VIEW}, ${ORG}, 'Old, previous release', 'waiting_on_dembrane', ${U}, ${at(1)}, ${at(3)})`;
    await apply61();
  });

  afterAll(async () => {
    await sql?.end();
    await dropDatabase(dbName);
  });

  test("tickets from before 0061 count as forwarded when they were opened", async () => {
    expect(await forwardedAt(T_OLD)).toEqual(at(0));
    expect(await forwardedAt(T_OLD_VIA_VIEW)).toEqual(at(1));
  });

  test("after 0061 a ticket counts as forwarded on insert unless its writer leaves it waiting", async () => {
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

  test("running 0061 again leaves waiting tickets waiting", async () => {
    await sql`insert into support_ticket (id, org_id, subject, source, requester_user_id, forwarded_at)
      values (${T_RERUN}, ${ORG}, 'Waiting', 'app', ${U}, null)`;
    await apply61();
    expect(await forwardedAt(T_RERUN)).toBeNull();
    expect(await forwardedAt(T_OLD)).toEqual(at(0));
  });
});

run("0062 support_ticket version and list indexes", () => {
  setDefaultTimeout(60_000);
  const dbName = `support_migration_62_${process.pid}`;
  const T_BEFORE = id("74", 1);
  const T_PREVIOUS_RELEASE = id("74", 2);
  let sql: postgres.Sql;
  let apply62: () => Promise<void>;
  const versionOf = async (ticket: string) => {
    const [row] = await sql`select version from support_ticket where id = ${ticket}`;
    return row?.version as number | undefined;
  };

  beforeAll(async () => {
    ({ sql, applyTag: apply62 } = await migrateUpTo(dbName, "0062_expand_support_ticket_version"));
    await sql`insert into org (id, name) values (${ORG}, 'Org')`;
    await sql`insert into support_ticket (id, org_id, subject, source, requester_user_id)
      values (${T_BEFORE}, ${ORG}, 'Before', 'app', ${U})`;
    await apply62();
  });

  afterAll(async () => {
    await sql?.end();
    await dropDatabase(dbName);
  });

  test("existing tickets and the previous release's inserts start at version 0", async () => {
    expect(await versionOf(T_BEFORE)).toBe(0);
    await sql`insert into account_ticket (id, org_id, subject, status, opened_by)
      values (${T_PREVIOUS_RELEASE}, ${ORG}, 'Q', default, ${U})`;
    expect(await versionOf(T_PREVIOUS_RELEASE)).toBe(0);
  });

  test("the list queries have their indexes, and a rerun changes nothing", async () => {
    await apply62();
    const names = (
      await sql`select indexname from pg_indexes where tablename = 'support_ticket'`
    ).map((r) => r.indexname as string);
    expect(names).toEqual(
      expect.arrayContaining([
        "support_ticket_requester_user_id_index",
        "support_ticket_workspace_id_index",
        "support_ticket_assignee_user_id_index",
        "support_ticket_status_updated_at_index",
        "support_ticket_updated_at_index",
        "support_ticket_created_at_index",
        "support_ticket_resolved_at_index",
        "support_ticket_first_response_at_index",
      ]),
    );
    expect(await versionOf(T_BEFORE)).toBe(0);
  });

  // The runbook's rollback step, verbatim: the previous release knows resolved as closed.
  const ROLLBACK = `UPDATE support_ticket SET status = 'closed' WHERE status = 'resolved' AND scope = 'account';`;
  // Back on this release: the 0060 backfill again, for questions the previous release opened meanwhile.
  const REFORWARD = () => {
    const file = readMigrationFiles({ migrationsFolder: assetPath("db", "migrations") }).find((m) =>
      m.sql.some((x) => x.includes('RENAME TO "support_ticket"')),
    );
    return (file?.sql ?? []).filter((x) => x.trim().startsWith("UPDATE"));
  };

  test("after the rollback step the previous release reads every account question; forward again restores them", async () => {
    const [resolved, open, elsewhere, meanwhile] = [
      id("75", 1),
      id("75", 2),
      id("75", 3),
      id("75", 4),
    ];
    await sql`insert into support_ticket (id, org_id, scope, subject, status, resolved_at, requester_user_id, opened_by) values
      (${resolved}, ${ORG}, 'account', 'Done', 'resolved', now(), ${U}, ${U}),
      (${open}, ${ORG}, 'account', 'Open', 'waiting_on_customer', null, ${U}, ${U}),
      (${elsewhere}, ${ORG}, 'workspace', 'W', 'resolved', now(), ${U}, ${U})`;
    await sql.unsafe(ROLLBACK);
    const seen =
      await sql`select id, status, closed_at from account_ticket where id in ${sql([resolved, open, elsewhere])}`;
    const old = new Set(["open", "waiting_on_customer", "waiting_on_dembrane", "closed"]);
    expect(seen.every((r) => old.has(r.status as string))).toBe(true);
    expect(seen.find((r) => r.id === resolved)).toMatchObject({ status: "closed" });
    expect(seen.find((r) => r.id === resolved)?.closed_at).toBeInstanceOf(Date);
    const [kept] = await sql`select status from support_ticket where id = ${elsewhere}`;
    expect(kept?.status).toBe("resolved");

    // The previous release opens a question through its view, then this release is back.
    await sql`insert into account_ticket (id, org_id, subject, status, opened_by) values
      (${meanwhile}, ${ORG}, 'While rolled back', default, ${U})`;
    await sql`insert into account_ticket_message (id, ticket_id, author_user_id, from_staff, body) values
      (${id("e5", 1)}, ${meanwhile}, ${U}, false, 'Hello')`;
    const steps = REFORWARD();
    expect(steps).toHaveLength(3);
    for (const step of steps) await sql.unsafe(step);
    const [back] =
      await sql`select requester_user_id, source from support_ticket where id = ${meanwhile}`;
    expect(back).toEqual({ requester_user_id: U, source: "accounts" });
  });
});

run("0063 support_ticket requester_seen_at", () => {
  setDefaultTimeout(60_000);
  const dbName = `support_migration_63_${process.pid}`;
  const T_BEFORE = id("76", 1);
  const T_AFTER = id("76", 2);
  const T_PREVIOUS_RELEASE = id("76", 3);
  let sql: postgres.Sql;
  let apply63: () => Promise<void>;
  let ranAt: Date;
  const seenAt = async (ticket: string) => {
    const [row] = await sql`select requester_seen_at from support_ticket where id = ${ticket}`;
    if (!row) throw new Error(`no ticket ${ticket}`);
    return row.requester_seen_at as Date | null;
  };

  beforeAll(async () => {
    ({ sql, applyTag: apply63 } = await migrateUpTo(
      dbName,
      "0063_expand_support_ticket_requester_seen_at",
    ));
    await sql`insert into org (id, name) values (${ORG}, 'Org')`;
    await sql`insert into support_ticket (id, org_id, subject, source, requester_user_id, created_at, updated_at)
      values (${T_BEFORE}, ${ORG}, 'Answered long ago', 'app', ${U}, ${at(0)}, ${at(2)})`;
    await sql`insert into support_ticket_message (id, ticket_id, author_user_id, from_staff, body, created_at)
      values (${M(40)}, ${T_BEFORE}, ${STAFF}, true, 'Fixed', ${at(2)})`;
    ranAt = new Date();
    await apply63();
  });

  afterAll(async () => {
    await sql?.end();
    await dropDatabase(dbName);
  });

  test("tickets from before 0063 count as seen when it ran, so no old answer reads as unread", async () => {
    const seen = await seenAt(T_BEFORE);
    expect(seen).toBeInstanceOf(Date);
    expect((seen as Date).getTime()).toBeGreaterThanOrEqual(ranAt.getTime() - 1000);
    const [precise] =
      await sql`select requester_seen_at = date_trunc('milliseconds', requester_seen_at) as ms from support_ticket where id = ${T_BEFORE}`;
    expect(precise?.ms).toBe(true);
  });

  test("tickets opened after 0063, the previous release's too, start unseen", async () => {
    await sql`insert into support_ticket (id, org_id, subject, source, requester_user_id)
      values (${T_AFTER}, ${ORG}, 'New', 'app', ${U})`;
    await sql`insert into account_ticket (id, org_id, subject, status, opened_by)
      values (${T_PREVIOUS_RELEASE}, ${ORG}, 'Q', default, ${U})`;
    expect([await seenAt(T_AFTER), await seenAt(T_PREVIOUS_RELEASE)]).toEqual([null, null]);
  });

  test("running 0063 again changes nothing", async () => {
    const before = await seenAt(T_BEFORE);
    await apply63();
    expect([await seenAt(T_BEFORE), await seenAt(T_AFTER)]).toEqual([before, null]);
  });
});

run("0067 support access offer", () => {
  setDefaultTimeout(60_000);
  const dbName = `support_migration_67_${process.pid}`;
  const WS = id("0b", 1);
  const BILLING = id("0c", 1);
  const T = id("77", 1);
  let sql: postgres.Sql;
  let apply67: () => Promise<void>;

  beforeAll(async () => {
    ({ sql, applyTag: apply67 } = await migrateUpTo(dbName, "0067_expand_support_access_offer"));
    await sql`insert into org (id, name) values (${ORG}, 'Org')`;
    await sql`insert into billing_account (id, org_id, tier) values (${BILLING}, ${ORG}, 'free')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id) values (${WS}, 'Main', ${ORG}, ${BILLING})`;
    await sql`insert into support_ticket (id, org_id, subject, source, requester_user_id)
      values (${T}, ${ORG}, 'Before', 'app', ${U})`;
    await apply67();
  });

  afterAll(async () => {
    await sql?.end();
    await dropDatabase(dbName);
  });

  test("0067 adds both columns and runs twice", async () => {
    const read = async () => [
      ...(await sql`select members_can_offer_support as v from workspace where id = ${WS}`),
      ...(await sql`select support_access_until as v from support_ticket where id = ${T}`),
    ];
    expect(await read()).toEqual([{ v: true }, { v: null }]);
    await apply67();
    expect(await read()).toEqual([{ v: true }, { v: null }]);
  });
});
