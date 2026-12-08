import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { newId } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import postgres from "postgres";
import {
  assignStaff,
  openTicket,
  postMessage,
  type ReplyEmail,
  type ReplyJobs,
  raiseTicket,
  staffMessage,
  staffOpen,
  staffResolve,
} from "../src";

setDefaultTimeout(60_000);

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `support_notices_${process.pid}`;
const at = (h: number) => new Date(Date.UTC(2026, 10, 1, 9 + h)).toISOString();

type Sent = { template: string; to: string; workflowId: string };

class Recorder implements ReplyJobs {
  readonly sent: Sent[] = [];
  async enqueue(_def: unknown, p: Parameters<ReplyJobs["enqueue"]>[1], o: { workflowId: string }) {
    this.sent.push({ template: p.template, to: p.to, workflowId: o.workflowId });
  }
}

run("ticket notices: bell rows and emails", () => {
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

  type Person = { directusUserId: string; appUserId: string; email: string };
  const person = async (first: string, staff = false): Promise<Person> => {
    const p = { directusUserId: newId(), appUserId: newId(), email: `${newId()}@example.test` };
    const [role] = staff
      ? await sql`insert into directus_roles (id, name) values (${newId()}, 'Administrator') returning id`
      : [null];
    await sql`insert into directus_users (id, email, first_name, role, status)
      values (${p.directusUserId}, ${p.email}, ${first}, ${role?.id ?? null}, 'active')`;
    await sql`insert into app_user (id, directus_user_id) values (${p.appUserId}, ${p.directusUserId})`;
    return p;
  };
  const notices = (o: Partial<ReplyEmail> = {}) => {
    const jobs = new Recorder();
    const d: ReplyEmail = { jobs, dashboardUrl: "https://dash.test", content: "full", ...o };
    return { jobs, d };
  };
  const bell = async (p: Person) =>
    [
      ...(await sql`select event_code, title from notification
        where audience_user_id = ${p.appUserId} order by created_at, id`),
    ].map((r) => [r.event_code, r.title]);
  const raise = (d: ReplyEmail, who: Person, subject = "Export fails") =>
    raiseTicket(db, new Access(new DrizzleAccessStore(db)), who, {
      workspaceId: null,
      kind: "request",
      subject,
      body: "It spins forever",
      suggestedCategory: null,
      pageUrl: null,
      now: at(0),
      notices: d,
    });
  const customerSays = (d: ReplyEmail, who: Person, ticketId: string, h = 2) =>
    postMessage(db, {
      ticketId,
      authorUserId: who.directusUserId,
      fromStaff: false,
      body: "Still broken",
      now: at(h),
      replyEmail: d,
    });
  const staffSays = (
    d: ReplyEmail,
    who: Person,
    ticketId: string,
    o: { note?: boolean; resolve?: boolean; h?: number } = {},
  ) =>
    staffMessage(
      db,
      who,
      ticketId,
      { body: "On it", note: o.note ?? false, resolve: o.resolve ?? false, now: at(o.h ?? 1) },
      d,
    );
  const assignTo = (d: ReplyEmail, who: Person, ticketId: string, to: "me" | string | null) =>
    assignStaff(db, who, ticketId, to, undefined, d);

  test("raising tells the requester: SUPPORT_TICKET_RECEIVED and support_received", async () => {
    const ada = await person("Ada");
    const { jobs, d } = notices();
    const t = await raise(d, ada);
    expect(await bell(ada)).toEqual([
      ["SUPPORT_TICKET_RECEIVED", `We got your ticket #${t.number}`],
    ]);
    expect(jobs.sent).toEqual([
      {
        template: "support_received",
        to: ada.email,
        workflowId: `support.received:${t.messages[0]?.id}`,
      },
    ]);
  });

  test("staff opening for someone: SUPPORT_TICKET_OPENED plus support_opened", async () => {
    const [ada, sam] = [await person("Ada"), await person("Sam", true)];
    const { jobs, d } = notices();
    const t = await staffOpen(
      db,
      sam,
      {
        requesterEmail: ada.email,
        workspaceId: null,
        internal: false,
        subject: "We saw your export fail",
        body: "Looking into it",
        now: at(0),
      },
      d,
    );
    expect(await bell(ada)).toEqual([
      ["SUPPORT_TICKET_OPENED", `dembrane opened ticket #${t.number} for you`],
    ]);
    expect(await bell(sam)).toEqual([]);
    expect(jobs.sent.map((s) => [s.template, s.to])).toEqual([["support_opened", ada.email]]);
  });

  test("a staff reply is REPLIED; reply and resolve, or resolve alone, is RESOLVED", async () => {
    const [ada, sam] = [await person("Ada"), await person("Sam", true)];
    const { jobs, d } = notices();
    const t = await raise(d, ada);
    jobs.sent.length = 0;
    await staffSays(d, sam, t.id, { h: 1 });
    await staffSays(d, sam, t.id, { resolve: true, h: 2 });
    await customerSays(d, ada, t.id, 3);
    await staffResolve(db, t.id, at(4), undefined, { email: d, by: sam.directusUserId });
    expect((await bell(ada)).map(([code]) => code)).toEqual([
      "SUPPORT_TICKET_RECEIVED",
      "SUPPORT_TICKET_REPLIED",
      "SUPPORT_TICKET_RESOLVED",
      "SUPPORT_TICKET_RESOLVED",
    ]);
    expect((await bell(ada))[1]).toEqual([
      "SUPPORT_TICKET_REPLIED",
      `dembrane replied on ticket #${t.number}`,
    ]);
    expect((await bell(ada))[3]).toEqual([
      "SUPPORT_TICKET_RESOLVED",
      `Ticket #${t.number} is resolved`,
    ]);
    expect(jobs.sent.map((s) => s.template)).toEqual([
      "support_reply",
      "support_reply",
      "support_resolved",
    ]);
  });

  test("a customer reply tells the assignee CUSTOMER_REPLIED; on a resolved ticket REOPENED with support_reopened instead", async () => {
    const [ada, kim] = [await person("Ada"), await person("Kim", true)];
    const { jobs, d } = notices({ defaultAssigneeEmail: kim.email });
    const t = await raise(d, ada);
    expect(t.assigneeUserId).toBe(kim.directusUserId);
    jobs.sent.length = 0;
    const replied = await customerSays(d, ada, t.id, 1);
    await staffSays(d, kim, t.id, { resolve: true, h: 2 });
    const reopened = await customerSays(d, ada, t.id, 3);
    expect(await bell(kim)).toEqual([
      ["SUPPORT_TICKET_ASSIGNED", `New ticket #${t.number} is assigned to you`],
      ["SUPPORT_TICKET_CUSTOMER_REPLIED", `Ada replied on ticket #${t.number}`],
      ["SUPPORT_TICKET_REOPENED", `Ada reopened ticket #${t.number}`],
    ]);
    expect(jobs.sent).toEqual([
      {
        template: "support_requester_replied",
        to: kim.email,
        workflowId: `support.requester_replied:${replied.messages.at(-1)?.id}`,
      },
      expect.objectContaining({ template: "support_reply", to: ada.email }),
      {
        template: "support_reopened",
        to: kim.email,
        workflowId: `support.reopened:${reopened.messages.at(-1)?.id}`,
      },
    ]);
  });

  test("assigning someone else tells them ASSIGNED and support_assigned; self-assign tells nobody; the default assignee gets a bell only", async () => {
    const [ada, kim, anne] = [
      await person("Ada"),
      await person("Kim", true),
      await person("Anne", true),
    ];
    const { jobs, d } = notices({ defaultAssigneeEmail: anne.email });
    const t = await raise(d, ada);
    expect(t.assigneeUserId).toBe(anne.directusUserId);
    await assignTo(d, anne, t.id, "me");
    await assignTo(d, kim, t.id, anne.directusUserId);
    // The new ticket's bell, once; no email for it.
    expect(await bell(anne)).toEqual([
      ["SUPPORT_TICKET_ASSIGNED", `New ticket #${t.number} is assigned to you`],
    ]);
    const moved = await assignTo(d, anne, t.id, kim.directusUserId);
    await assignTo(d, kim, t.id, "me");
    expect(await bell(kim)).toEqual([
      ["SUPPORT_TICKET_ASSIGNED", `Anne assigned ticket #${t.number} to you`],
    ]);
    expect(jobs.sent.filter((s) => s.template === "support_assigned")).toEqual([
      {
        template: "support_assigned",
        to: kim.email,
        workflowId: `support.assigned:${t.id}:${moved.version}`,
      },
    ]);
  });

  test("no row for notes, own messages, internal tickets' customer side, or unassigned tickets", async () => {
    const [ada, kim] = [await person("Ada"), await person("Kim", true)];
    const { d } = notices();
    const loose = await raise(d, ada);
    await customerSays(d, ada, loose.id);
    await staffSays(d, kim, loose.id, { note: true });
    const own = await raise(notices({ defaultAssigneeEmail: kim.email }).d, kim);
    await customerSays(d, kim, own.id);
    await staffSays(d, kim, own.id);
    const internal = await staffOpen(
      db,
      kim,
      {
        requesterEmail: null,
        workspaceId: null,
        internal: true,
        subject: "Ops",
        body: "Keys",
        now: at(0),
      },
      d,
    );
    await staffSays(d, kim, internal.id);
    expect(await bell(ada)).toEqual([
      ["SUPPORT_TICKET_RECEIVED", `We got your ticket #${loose.number}`],
    ]);
    expect(await bell(kim)).toEqual([
      ["SUPPORT_TICKET_RECEIVED", `We got your ticket #${own.number}`],
    ]);
  });

  test("rows are action_required, NAVIGATE_SUPPORT_TICKET, params ticket_id and staff, audience is the app_user", async () => {
    const [ada, kim] = [await person("Ada"), await person("Kim", true)];
    const org = newId();
    await sql`insert into org (id, name) values (${org}, 'Anna Co')`;
    const { d } = notices({ defaultAssigneeEmail: kim.email });
    const t = await openTicket(db, {
      orgId: org,
      scope: "account",
      kind: "request",
      source: "accounts",
      subject: "Invoice",
      body: "Where is it?",
      openedBy: ada.directusUserId,
      by: "requester",
      requesterUserId: ada.directusUserId,
      now: at(0),
      notices: d,
    });
    await customerSays(d, ada, t.id);
    const rows = await sql`select audience_user_id, actor_user_id, event_code, severity, action,
        params, scope, message from notification where params->>'ticket_id' = ${t.id}
      order by created_at, id`;
    expect([...rows]).toEqual([
      {
        audience_user_id: ada.appUserId,
        actor_user_id: null,
        event_code: "SUPPORT_TICKET_RECEIVED",
        severity: "action_required",
        action: "NAVIGATE_SUPPORT_TICKET",
        params: { ticket_id: t.id, staff: false },
        scope: "Anna Co",
        message: "Invoice",
      },
      {
        audience_user_id: kim.appUserId,
        actor_user_id: ada.appUserId,
        event_code: "SUPPORT_TICKET_ASSIGNED",
        severity: "action_required",
        action: "NAVIGATE_SUPPORT_TICKET",
        params: { ticket_id: t.id, staff: true },
        scope: "Anna Co",
        message: "Invoice",
      },
      {
        audience_user_id: kim.appUserId,
        actor_user_id: ada.appUserId,
        event_code: "SUPPORT_TICKET_CUSTOMER_REPLIED",
        severity: "action_required",
        action: "NAVIGATE_SUPPORT_TICKET",
        params: { ticket_id: t.id, staff: true },
        scope: "Anna Co",
        message: "Invoice",
      },
    ]);
  });
});
