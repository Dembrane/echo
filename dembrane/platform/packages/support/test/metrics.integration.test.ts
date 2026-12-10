import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { newId } from "@dembrane/core";
import { createDb, createTestDatabase } from "@dembrane/db";
import { sql as q } from "drizzle-orm";
import postgres from "postgres";
import { inbox, type Queue, supportMetrics } from "../src";

setDefaultTimeout(60_000);

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `support_metrics_${process.pid}`;

const min = (iso: string, minutes: number) =>
  new Date(Date.parse(iso) + minutes * 60_000).toISOString();

run("support metrics", () => {
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  let orgId: string;
  const me = newId();
  const other = newId();

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, dbName);
    database = createDb({ url, poolMax: 2 });
    sql = database.client;
    orgId = newId();
    await sql`insert into org (id, name) values (${orgId}, 'Acme')`;
    // Assignees are active staff, or their tickets count as unassigned.
    const role = newId();
    await sql`insert into directus_roles (id, name) values (${role}, 'Administrator')`;
    await sql`insert into directus_users (id, email, role)
      values (${me}, 'me@dembrane.test', ${role}), (${other}, 'other@dembrane.test', ${role})`;
    await seed({
      created: "2026-11-02T10:00:00Z",
      category: "billing",
      firstResponse: 60,
      resolved: 1440,
    });
    await seed({ created: "2026-11-04T00:00:00Z", firstResponse: 30, resolved: 120 });
    // Feedback counts as opened and resolved but never in a median.
    await seed({
      created: "2026-11-05T00:00:00Z",
      kind: "feedback",
      category: "idea",
      firstResponse: 5,
      resolved: 10,
    });
    // Staff-opened: in no median.
    await seed({
      created: "2026-11-07T00:00:00Z",
      source: "staff",
      category: "problem",
      firstResponse: 1,
      resolved: 600,
    });
    await seed({
      created: "2026-11-06T00:00:00Z",
      kind: "internal",
      category: "billing",
      firstResponse: 1,
      status: "waiting_on_customer",
    });
    await seed({
      created: "2026-11-06T00:00:00Z",
      kind: "internal",
      category: "billing",
      resolved: 1,
    });
    await seed({ created: "2026-11-01T00:00:00Z", category: "question" });
    await seed({ created: "2026-11-09T00:00:00Z", category: "account_access", assignee: me });
    // Month edges: the last second of October is October's.
    await seed({
      created: "2026-10-31T23:59:59Z",
      firstResponse: 10,
      status: "waiting_on_customer",
    });
    // Legacy closed is resolved: two days.
    await seed({
      created: "2026-09-10T00:00:00Z",
      source: "accounts",
      status: "closed",
      resolved: 2880,
    });
    // Reopened after an answer: answered, not resolved.
    await seed({ created: "2026-07-03T00:00:00Z", firstResponse: 90 });
    // First second of June is in the window.
    await seed({ created: "2026-06-01T00:00:00Z", status: "open" });
    await seed({ created: "2026-05-31T23:59:59Z", assignee: other });
    await seed({ created: "2026-12-01T00:00:00Z", firstResponse: 50, resolved: 2000 });
    await seed({ created: "2026-12-02T00:00:00Z", firstResponse: 25, resolved: 1001 });
  });

  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  type Seed = {
    created: string;
    kind?: string;
    source?: string;
    status?: string;
    category?: string | null;
    firstResponse?: number;
    resolved?: number;
    assignee?: string;
  };
  const seed = async (s: Seed) => {
    const internal = s.kind === "internal";
    const resolvedAt = s.resolved === undefined ? null : min(s.created, s.resolved);
    await sql`insert into support_ticket (id, kind, scope, org_id, subject, status, category,
        source, assignee_user_id, first_response_at, resolved_at, created_at, updated_at)
      values (${newId()}, ${s.kind ?? "request"}, ${internal ? "internal" : "account"}, ${orgId},
        'Seeded', ${s.status ?? (resolvedAt ? "resolved" : "waiting_on_dembrane")},
        ${s.category ?? null}, ${s.source ?? (internal ? "staff" : "app")}, ${s.assignee ?? null},
        ${s.firstResponse === undefined ? null : min(s.created, s.firstResponse)}, ${resolvedAt},
        ${s.created}, ${s.created})`;
  };

  test("monthly counts and medians per UTC month, newest first, with every exclusion", async () => {
    const m = await supportMetrics(database.db, {
      now: "2026-11-15T12:00:00Z",
      months: 6,
      staffUserId: me,
    });
    const none = { firstResponseMinutes: null, resolveMinutes: null, topCategories: [] };
    expect(m.months).toEqual([
      {
        month: "2026-11",
        opened: 6,
        resolved: 4,
        firstResponseMinutes: 30,
        resolveMinutes: 780,
        topCategories: [
          { category: "account_access", count: 1 },
          { category: "billing", count: 1 },
          { category: "idea", count: 1 },
          { category: "problem", count: 1 },
          { category: "question", count: 1 },
        ],
      },
      {
        ...none,
        month: "2026-10",
        opened: 1,
        resolved: 0,
        topCategories: [{ category: null, count: 1 }],
      },
      {
        ...none,
        month: "2026-09",
        opened: 1,
        resolved: 1,
        resolveMinutes: 2880,
        topCategories: [{ category: null, count: 1 }],
      },
      { ...none, month: "2026-08", opened: 0, resolved: 0 },
      {
        ...none,
        month: "2026-07",
        opened: 1,
        resolved: 0,
        firstResponseMinutes: 90,
        topCategories: [{ category: null, count: 1 }],
      },
      {
        ...none,
        month: "2026-06",
        opened: 1,
        resolved: 0,
        topCategories: [{ category: null, count: 1 }],
      },
    ]);
  });

  test("open now counts what each inbox queue lists, internal tickets included", async () => {
    const m = await supportMetrics(database.db, {
      now: "2026-11-15T12:00:00Z",
      months: 6,
      staffUserId: me,
    });
    // The oldest wait is the earliest opened waiting ticket: none of them has a message.
    expect(m.open).toEqual({
      unassigned: 5,
      mine: 1,
      waitingOnDembrane: 5,
      answered: 1,
      all: 7,
      oldestWaitingSince: "2026-05-31T23:59:59.000Z",
    });
    const listed = async (queue: Queue) => (await inbox(database.db, me, queue, null)).rows.length;
    expect({
      unassigned: await listed("unassigned"),
      mine: await listed("mine"),
      waitingOnDembrane: await listed("waiting_on_dembrane"),
      answered: await listed("answered"),
      all: await listed("all"),
      oldestWaitingSince: m.open.oldestWaitingSince,
    }).toEqual(m.open);
  });

  test("the oldest wait counts from the requester's first message since our last reply, never an internal ticket", async () => {
    const extra: string[] = [];
    const ticket = async (o: { created: string; scope?: string; status?: string }) => {
      const id = newId();
      extra.push(id);
      await sql`insert into support_ticket (id, kind, scope, subject, status, source, created_at, updated_at)
        values (${id}, ${o.scope === "internal" ? "internal" : "request"}, ${o.scope ?? "unplaced"},
          'Seeded', ${o.status ?? "waiting_on_dembrane"}, 'app', ${o.created}, ${o.created})`;
      return id;
    };
    const say = (ticketId: string, at: string, o: { staff?: boolean; note?: boolean } = {}) =>
      sql`insert into support_ticket_message (id, ticket_id, from_staff, visibility, body, created_at)
        values (${newId()}, ${ticketId}, ${o.staff ?? false},
          ${o.note ? "internal_note" : "public"}, 'Hi', ${at})`;
    const open = async () =>
      (
        await supportMetrics(database.db, {
          now: "2026-11-15T12:00:00Z",
          months: 1,
          staffUserId: me,
        })
      ).open;
    try {
      await ticket({ created: "2025-01-01T00:00:00Z", scope: "internal" });
      await ticket({
        created: "2025-01-02T00:00:00Z",
        scope: "internal",
        status: "waiting_on_customer",
      });
      await ticket({ created: "2025-06-01T00:00:00Z", status: "waiting_on_customer" });
      const replied = await ticket({ created: "2026-01-01T00:00:00Z" });
      await say(replied, "2026-01-01T00:00:00Z");
      await say(replied, "2026-03-01T00:00:00Z", { staff: true });
      await say(replied, "2026-05-01T00:00:00Z");
      // Chasing and our notes do not restart the wait.
      await say(replied, "2026-05-10T00:00:00Z");
      await say(replied, "2026-05-20T00:00:00Z", { note: true, staff: true });
      expect(await open()).toMatchObject({
        answered: 2,
        oldestWaitingSince: "2026-05-01T00:00:00.000Z",
      });
    } finally {
      await sql`delete from support_ticket where id in ${sql(extra)}`;
    }
    expect(await open()).toMatchObject({
      answered: 1,
      oldestWaitingSince: "2026-05-31T23:59:59.000Z",
    });
  });

  test("the median of an even count is the mean of the middle two, rounded half up", async () => {
    const m = await supportMetrics(database.db, {
      now: "2026-12-31T23:59:59Z",
      months: 1,
      staffUserId: me,
    });
    expect(m.months).toEqual([
      {
        month: "2026-12",
        opened: 2,
        resolved: 2,
        firstResponseMinutes: 38,
        resolveMinutes: 1501,
        topCategories: [{ category: null, count: 2 }],
      },
    ]);
  });

  test("months start at the month of now", async () => {
    const m = await supportMetrics(database.db, {
      now: "2026-12-01T00:00:00Z",
      months: 2,
      staffUserId: me,
    });
    expect(m.months.map((x) => [x.month, x.opened])).toEqual([
      ["2026-12", 2],
      ["2026-11", 6],
    ]);
  });

  test("the session time zone does not move month edges", async () => {
    const at = { now: "2026-11-15T12:00:00Z", months: 6, staffUserId: me };
    const utc = await supportMetrics(database.db, at);
    const shifted = await database.db.transaction(async (tx) => {
      await tx.execute(q`set local timezone = 'Pacific/Kiritimati'`);
      return supportMetrics(tx, at);
    });
    expect(shifted).toEqual(utc);
    expect(utc.months[1]?.opened).toBe(1);
  });

  // The same seed, read across objects. now is 15 November 2026 with six months asked for, so
  // the period is 1 June to the end of November: December's tickets and May's are outside it.
  const acrossObjects = () =>
    supportMetrics(database.db, { now: "2026-11-15T12:00:00Z", months: 6, staffUserId: me });

  test("per staff member: resolved in the period, open now and the mean first reply; internal tickets left out", async () => {
    await sql`insert into directus_users (id, email, first_name, last_name)
      values (${me}, 'noor@dembrane.test', 'Noor', 'van Dijk')`;
    try {
      expect((await acrossObjects()).byStaff).toEqual([
        // Four resolved in November and the legacy closed one of September; four open. The
        // mean is of customers' requests only: 60, 30, 10 and 90 minutes, never feedback, a
        // ticket staff opened, or December's.
        {
          staffUserId: null,
          staffName: "Unassigned",
          resolvedCount: 5,
          openCount: 4,
          avgFirstReplyMinutes: 48,
        },
        {
          staffUserId: me,
          staffName: "Noor van Dijk",
          resolvedCount: 0,
          openCount: 1,
          avgFirstReplyMinutes: null,
        },
        // Assigned before the period and still open: it counts as open. With the same counts
        // a person whose user row is gone lists after the ones with a name.
        {
          staffUserId: other,
          staffName: "Former staff",
          resolvedCount: 0,
          openCount: 1,
          avgFirstReplyMinutes: null,
        },
      ]);
    } finally {
      await sql`delete from directus_users where id = ${me}`;
    }
  });

  test("per organisation: tickets of the period or still open, and requests past the 24 hour first reply", async () => {
    // Ten opened in the period and May's that is still open. Six are open. Five are past the
    // deadline: four never answered and the closed one, resolved unanswered after two days.
    expect((await acrossObjects()).byOrg).toEqual([
      { orgId, orgName: "Acme", totalTickets: 11, openTickets: 6, breachedSla: 5 },
    ]);
    const none = newId();
    await sql`insert into support_ticket (id, kind, scope, subject, status, source, created_at, updated_at)
      values (${none}, 'request', 'unplaced', 'Seeded', 'waiting_on_dembrane', 'app',
        '2026-11-15T11:00:00Z', '2026-11-15T11:00:00Z')`;
    try {
      // Opened an hour ago: counted, and not past the deadline yet.
      expect((await acrossObjects()).byOrg[1]).toEqual({
        orgId: null,
        orgName: "No organisation",
        totalTickets: 1,
        openTickets: 1,
        breachedSla: 0,
      });
    } finally {
      await sql`delete from support_ticket where id = ${none}`;
    }
  });

  test("the first-reply deadline per month, oldest first, beside what was opened and resolved", async () => {
    const m = await acrossObjects();
    expect(m.slaTrend).toEqual([
      { month: "2026-06", met: 0, breached: 1, opened: 1, resolved: 0 },
      { month: "2026-07", met: 1, breached: 0, opened: 1, resolved: 0 },
      { month: "2026-08", met: 0, breached: 0, opened: 0, resolved: 0 },
      { month: "2026-09", met: 0, breached: 1, opened: 1, resolved: 1 },
      { month: "2026-10", met: 1, breached: 0, opened: 1, resolved: 0 },
      // Two requests answered within the day, two still unanswered; feedback and the ticket
      // staff opened have no deadline.
      { month: "2026-11", met: 2, breached: 2, opened: 6, resolved: 4 },
    ]);
    // The same months the monthly counts report, read the other way round.
    expect(m.slaTrend.map((x) => [x.month, x.opened, x.resolved]).reverse()).toEqual(
      m.months.map((x) => [x.month, x.opened, x.resolved]),
    );
  });
});
