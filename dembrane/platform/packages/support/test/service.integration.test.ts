import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { newId } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import postgres from "postgres";
import { STAFF_VIEWER, type TicketScope, type ViewerFacts } from "../src/model";
import {
  getTicketUnchecked,
  openTicket,
  orgTickets,
  postMessage,
  resolveTicket,
} from "../src/service";

setDefaultTimeout(60_000);

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `support_service_${process.pid}`;

const CUSTOMER = newId();
const COLLEAGUE = newId();
const STAFF = newId();
const at = (h: number) => new Date(Date.UTC(2026, 10, 1, 9 + h)).toISOString();
const accountRole =
  (userId: string) =>
  (orgId: string): ViewerFacts => ({
    userId,
    staff: false,
    accountOrgIds: new Set([orgId]),
    adminWorkspaceIds: new Set(),
  });
const customer = accountRole(CUSTOMER);
const colleague = accountRole(COLLEAGUE);
const staff = STAFF_VIEWER(STAFF);

run("support service", () => {
  let database: ReturnType<typeof createDb>;
  let db: ReturnType<typeof createDb>["db"];
  let sql: postgres.Sql;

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
  });

  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const newOrg = async () => {
    const id = newId();
    await sql`insert into org (id, name) values (${id}, 'Org')`;
    return id;
  };
  const lockWaiters = () =>
    sql`select l.pid from pg_locks l join pg_stat_activity a using (pid)
      where not l.granted and a.datname = current_database()`;
  const customerOpens = (orgId: string, subject: string, now: string, who = CUSTOMER) =>
    openTicket(db, {
      orgId,
      scope: "account",
      kind: "request",
      source: "accounts",
      subject,
      body: `${subject}?`,
      openedBy: who,
      by: "requester",
      requesterUserId: who,
      now,
    });

  test("customer open, staff reply, customer reply, staff resolve walks the statuses and stamps times", async () => {
    const opened = await customerOpens(await newOrg(), "Invoice", at(0));
    expect(opened).toMatchObject({
      status: "waiting_on_dembrane",
      firstResponseAt: null,
      resolvedAt: null,
    });
    const answered = await postMessage(db, {
      ticketId: opened.id,
      authorUserId: STAFF,
      fromStaff: true,
      body: "Sent it",
      now: at(1),
    });
    expect(answered).toMatchObject({
      status: "waiting_on_customer",
      firstResponseAt: at(1),
      resolvedAt: null,
    });
    const asked = await postMessage(db, {
      ticketId: opened.id,
      authorUserId: CUSTOMER,
      fromStaff: false,
      body: "And the next one?",
      now: at(2),
    });
    expect(asked).toMatchObject({
      status: "waiting_on_dembrane",
      firstResponseAt: at(1),
      resolvedAt: null,
    });
    const resolved = await resolveTicket(db, { ticketId: opened.id, now: at(3) });
    expect(resolved).toMatchObject({
      status: "resolved",
      firstResponseAt: at(1),
      resolvedAt: at(3),
      updatedAt: at(3),
    });
    expect(resolved.messages.map((m) => [m.fromStaff, m.body])).toEqual([
      [false, "Invoice?"],
      [true, "Sent it"],
      [false, "And the next one?"],
    ]);
    expect(await getTicketUnchecked(db, opened.id)).toEqual(resolved);
  });

  test("resolving a resolved ticket changes nothing, its update time included", async () => {
    const opened = await customerOpens(await newOrg(), "Twice", at(0));
    const resolved = await resolveTicket(db, { ticketId: opened.id, now: at(1) });
    expect(await resolveTicket(db, { ticketId: opened.id, now: at(2) })).toEqual(resolved);
  });

  test("only staff write internal notes", async () => {
    const opened = await customerOpens(await newOrg(), "Note", at(0));
    await expect(
      postMessage(db, {
        ticketId: opened.id,
        authorUserId: CUSTOMER,
        fromStaff: false,
        body: "Hidden",
        visibility: "internal_note",
        now: at(1),
      }),
    ).rejects.toThrow();
    expect(await getTicketUnchecked(db, opened.id)).toEqual(opened);
  });

  test("staff-opened ticket gets its first response only after the customer writes", async () => {
    const opened = await openTicket(db, {
      orgId: await newOrg(),
      scope: "account",
      kind: "request",
      source: "staff",
      subject: "Your renewal",
      body: "Shall we renew?",
      openedBy: STAFF,
      by: "staff",
      requesterUserId: null,
      now: at(0),
    });
    expect(opened.status).toBe("waiting_on_customer");
    const reminder = { ticketId: opened.id, authorUserId: STAFF, fromStaff: true, body: "Ping" };
    expect((await postMessage(db, { ...reminder, now: at(1) })).firstResponseAt).toBeNull();
    await postMessage(db, {
      ticketId: opened.id,
      authorUserId: CUSTOMER,
      fromStaff: false,
      body: "Yes",
      now: at(2),
    });
    expect((await postMessage(db, { ...reminder, now: at(3) })).firstResponseAt).toBe(at(3));
  });

  test("legacy closed reads as resolved", async () => {
    const orgId = await newOrg();
    const id = newId();
    await sql`insert into support_ticket (id, org_id, subject, status, resolved_at, created_at, updated_at)
      values (${id}, ${orgId}, 'Old', 'closed', ${at(5)}, ${at(4)}, ${at(5)})`;
    expect(await getTicketUnchecked(db, id)).toMatchObject({
      status: "resolved",
      resolvedAt: at(5),
    });
    expect((await orgTickets(db, orgId, staff)).map((t) => t.status)).toEqual(["resolved"]);
    const replied = await postMessage(db, {
      ticketId: id,
      authorUserId: STAFF,
      fromStaff: true,
      body: "One more thing",
      now: at(6),
    });
    expect(replied).toMatchObject({ status: "resolved", resolvedAt: at(5) });
  });

  test("an org with a legacy open row still lists", async () => {
    const orgId = await newOrg();
    await customerOpens(orgId, "New", at(0));
    await sql`insert into support_ticket (id, org_id, subject, status, created_at, updated_at)
      values (${newId()}, ${orgId}, 'Old', 'open', ${at(1)}, ${at(1)})`;
    expect((await orgTickets(db, orgId, staff)).map((t) => [t.subject, t.status])).toEqual([
      ["Old", "waiting_on_dembrane"],
      ["New", "waiting_on_dembrane"],
    ]);
  });

  test("orgTickets hides internal tickets and other people's private tickets from account roles", async () => {
    const orgId = await newOrg();
    await customerOpens(orgId, "Shared", at(0));
    const mine = await customerOpens(orgId, "Private", at(1));
    await sql`update support_ticket set private = true where id = ${mine.id}`;
    await openTicket(db, {
      orgId,
      scope: "internal",
      kind: "internal",
      source: "staff",
      subject: "Internal",
      body: "Renewal risk",
      openedBy: STAFF,
      by: "staff",
      requesterUserId: null,
      now: at(2),
    });
    const subjects = async (v: ViewerFacts, scope?: TicketScope) =>
      (await orgTickets(db, orgId, v, scope)).map((t) => t.subject);
    expect(await subjects(colleague(orgId))).toEqual(["Shared"]);
    expect(await subjects(customer(orgId))).toEqual(["Private", "Shared"]);
    expect(await subjects(staff)).toEqual(["Internal", "Private", "Shared"]);
    expect(await subjects(staff, "account")).toEqual(["Private", "Shared"]);
  });

  test("internal notes never reach a non-staff viewer", async () => {
    const orgId = await newOrg();
    const opened = await customerOpens(orgId, "Login", at(0));
    const noted = await postMessage(db, {
      ticketId: opened.id,
      authorUserId: STAFF,
      fromStaff: true,
      body: "Their SSO is misconfigured",
      visibility: "internal_note",
      now: at(1),
    });
    expect(noted).toMatchObject({
      status: "waiting_on_dembrane",
      firstResponseAt: null,
      updatedAt: at(0),
    });
    const bodies = async (v: ViewerFacts) =>
      (await orgTickets(db, orgId, v)).flatMap((t) => t.messages.map((m) => m.body));
    expect(await bodies(customer(orgId))).toEqual(["Login?"]);
    expect(await bodies(colleague(orgId))).toEqual(["Login?"]);
    expect(await bodies(staff)).toEqual(["Login?", "Their SSO is misconfigured"]);
  });

  test("a ticket opened with an id keeps it", async () => {
    const id = newId();
    const opened = await openTicket(db, {
      id,
      orgId: await newOrg(),
      scope: "account",
      kind: "request",
      source: "staff",
      subject: "Seeded",
      body: "Hello",
      openedBy: STAFF,
      by: "staff",
      requesterUserId: null,
      now: at(0),
    });
    expect(opened.id).toBe(id);
  });

  test("number increases per ticket", async () => {
    const orgId = await newOrg();
    const first = await customerOpens(orgId, "First", at(0));
    const second = await customerOpens(orgId, "Second", at(1));
    expect(first.number).toBeGreaterThan(0);
    expect(second.number).toBeGreaterThan(first.number);
  });

  test("a staff reply waits for a resolve in flight", async () => {
    const opened = await customerOpens(await newOrg(), "Race", at(0));
    const { promise: held, resolve: hold } = Promise.withResolvers<void>();
    const { promise: gate, resolve: commit } = Promise.withResolvers<void>();
    const resolving = db.transaction(async (tx) => {
      await resolveTicket(tx, { ticketId: opened.id, now: at(1) });
      hold();
      await gate;
    });
    await held;
    const replying = postMessage(db, {
      ticketId: opened.id,
      authorUserId: STAFF,
      fromStaff: true,
      body: "Also this",
      now: at(2),
    });
    while (!(await lockWaiters()).length) await Bun.sleep(10);
    commit();
    await resolving;
    expect(await replying).toMatchObject({ status: "resolved", resolvedAt: at(1) });
  });
});
