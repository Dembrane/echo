import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { render, sendEmail } from "@dembrane/account";
import { newId } from "@dembrane/core";
import { createDb, createTestDatabase } from "@dembrane/db";
import { createLogger, initTracing } from "@dembrane/observability";
import { installQueueSchema, Queue } from "@dembrane/queue";
import postgres from "postgres";
import {
  inbox,
  openTicket,
  postMessage,
  type ReplyEmail,
  type ReplyJobs,
  raiseTicket,
  requesterReply,
  requesterResolve,
  type SamNote,
  type StaffTicket,
  staffMessage,
  staffOpen,
  staffResolve,
  supportMetrics,
  viewerFacts,
} from "../src";
import { grantSupport } from "./support-agent";

setDefaultTimeout(60_000);

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `support_reply_email_${process.pid}`;
const STAFF_ROLE = newId();
const at = (h: number) => new Date(Date.UTC(2026, 10, 1, 9 + h)).toISOString();

type Queued = { name: string; payload: Record<string, unknown>; workflowId: string };

/** Fake queue that records enqueued jobs. */
class Recorder implements ReplyJobs {
  readonly queued: Queued[] = [];
  async enqueue(
    def: typeof sendEmail,
    payload: Parameters<ReplyJobs["enqueue"]>[1],
    o: { workflowId: string },
  ) {
    this.queued.push({
      name: def.name,
      payload: def.schema.parse(payload) as Record<string, unknown>,
      workflowId: o.workflowId,
    });
  }
}

run("reply emails to the requester", () => {
  let database: ReturnType<typeof createDb>;
  let db: ReturnType<typeof createDb>["db"];
  let sql: postgres.Sql;
  let queue: Queue;

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, dbName);
    await installQueueSchema(url);
    database = createDb({ url, poolMax: 4 });
    db = database.db;
    sql = database.client;
    queue = new Queue(
      url,
      createLogger(
        { service: "t", release: "r", env: "test", level: "error" },
        new Writable({ write: (_c, _e, cb) => cb() }),
      ),
      initTracing({ service: "t", release: "r", env: "test", sampleRatio: 0 }).tracer,
    );
    await queue.start([sendEmail]);
  });

  afterAll(async () => {
    await queue?.stop();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  type Person = { directusUserId: string; appUserId: string; email: string | null };
  const person = async (
    o: { first?: string; language?: string; email?: string | null } = {},
  ): Promise<Person> => {
    const p = {
      directusUserId: newId(),
      appUserId: newId(),
      email: o.email === undefined ? `${newId()}@example.test` : o.email,
    };
    await sql`insert into directus_users (id, email, first_name, language)
      values (${p.directusUserId}, ${p.email}, ${o.first ?? null}, ${o.language ?? null})`;
    await sql`insert into app_user (id, directus_user_id) values (${p.appUserId}, ${p.directusUserId})`;
    return p;
  };

  const mailer = (content: "full" | "pointer" = "full") => {
    const jobs = new Recorder();
    const email: ReplyEmail = { jobs, dashboardUrl: "https://dash.test/", content };
    return { jobs, email };
  };
  const raise = async (who: Person, subject = "Export fails", body = "It spins forever") =>
    raiseTicket(db, new Access(new DrizzleAccessStore(db)), who, {
      workspaceId: null,
      kind: "request",
      subject,
      body,
      suggestedCategory: null,
      pageUrl: null,
      now: at(0),
    });
  const say = (
    email: ReplyEmail,
    who: Person,
    id: string,
    body: string,
    more: { note?: boolean; resolve?: boolean } = {},
  ) =>
    staffMessage(
      db,
      who,
      id,
      { body, note: more.note ?? false, resolve: more.resolve ?? false, now: at(1) },
      email,
    );
  const lastMessageId = (t: StaffTicket) => t.messages.at(-1)?.id as string;
  const onBehalf = {
    workspaceId: null,
    internal: false,
    subject: "We saw your export fail",
    body: "We are looking into it",
    now: at(0),
  };

  test("a staff reply emails the requester once, in their language, with a link to the thread", async () => {
    const [requester, staff] = [
      await person({ first: "Ada", language: "nl" }),
      await person({ first: "Sam" }),
    ];
    const t = await raise(requester);
    const { jobs, email } = mailer();
    const replied = await say(email, staff, t.id, "Try again\nwith <b>care</b>");
    const messageId = lastMessageId(replied);
    expect(jobs.queued).toEqual([
      {
        name: "account.send-email",
        workflowId: `support.replied:${messageId}`,
        payload: {
          to: requester.email,
          subject: `We hebben gereageerd op je ticket #${t.number}: Export fails`,
          template: "support_reply",
          language: "nl-NL",
          context: `support reply ${messageId}`,
          data: {
            content: "full",
            ticket_number: String(t.number),
            ticket_url: `https://dash.test/nl-NL/support/${t.id}`,
            resolved: "no",
            subject: "Export fails",
            message: "Try again\nwith <b>care</b>",
            first_name: "Ada",
            author_name: "Sam",
          },
        },
      },
    ]);
  });

  test("reply and resolve says the ticket is solved; nameless people get the plain greeting", async () => {
    const [requester, staff] = [await person(), await person()];
    const t = await raise(requester);
    const { jobs, email } = mailer();
    await say(email, staff, t.id, "Fixed it", { resolve: true });
    expect(jobs.queued).toHaveLength(1);
    const p = jobs.queued[0]?.payload as { language: string; data: Record<string, string> };
    expect(p.language).toBe("en-US");
    expect(p.data).toEqual({
      content: "full",
      ticket_number: String(t.number),
      ticket_url: `https://dash.test/en-US/support/${t.id}`,
      resolved: "yes",
      subject: "Export fails",
      message: "Fixed it",
    });
  });

  test("notes, internal tickets, missing requesters and the requester's own messages send nothing", async () => {
    const [requester, staff] = [await person({ first: "Ada" }), await person({ first: "Sam" })];
    const { jobs, email } = mailer();
    const t = await raise(requester);
    await say(email, staff, t.id, "Internal: check the logs", { note: true });
    await requesterReply(db, await viewerFacts(db, requester), t.id, {
      body: "Any news?",
      now: at(2),
    });

    const internal = await staffOpen(
      db,
      staff,
      {
        requesterEmail: null,
        workspaceId: null,
        internal: true,
        subject: "Ops",
        body: "Rotate keys",
        now: at(0),
      },
      email,
    );
    await say(email, staff, internal.id, "Done");

    const orphan = await openTicket(db, {
      orgId: null,
      scope: "unplaced",
      kind: "request",
      source: "staff",
      subject: "Gone",
      body: "Hello",
      openedBy: staff.directusUserId,
      by: "staff",
      requesterUserId: null,
      now: at(0),
    });
    await say(email, staff, orphan.id, "Anyone?");

    const own = await raise(staff);
    await say(email, staff, own.id, "Note to self");
    await staffOpen(db, staff, { ...onBehalf, requesterEmail: staff.email }, email);

    const gone = await openTicket(db, {
      orgId: null,
      scope: "unplaced",
      kind: "request",
      source: "staff",
      subject: "Erased",
      body: "Hello",
      openedBy: staff.directusUserId,
      by: "staff",
      requesterUserId: newId(),
      now: at(0),
    });
    await say(email, staff, gone.id, "Still there?");

    const silent = await person({ email: null });
    await say(email, staff, (await raise(silent)).id, "Hi");

    expect(jobs.queued).toEqual([]);
  });

  test("a talk to us ticket on an account emails its requester too", async () => {
    const [requester, staff] = [await person({ first: "Ada" }), await person()];
    const orgId = newId();
    await sql`insert into org (id, name) values (${orgId}, 'Acme')`;
    const t = await openTicket(db, {
      orgId,
      scope: "account",
      kind: "request",
      source: "accounts",
      subject: "Invoices?",
      body: "Quarterly?",
      openedBy: requester.directusUserId,
      by: "requester",
      requesterUserId: requester.directusUserId,
      now: at(0),
    });
    const { jobs, email } = mailer();
    await db.transaction((tx) =>
      postMessage(tx, {
        ticketId: t.id,
        authorUserId: staff.directusUserId,
        fromStaff: true,
        body: "Yes",
        now: at(1),
        replyEmail: email,
      }),
    );
    expect(jobs.queued.map((j) => j.payload.to)).toEqual([requester.email]);
  });

  // The previous release writes questions through account_ticket with no requester until 0060 runs again.
  test("an old release's question emails its asker on a staff reply and resolve; one staff opened emails nobody", async () => {
    const [asker, staff] = [await person({ first: "Ada" }), await person({ first: "Sam" })];
    const orgId = newId();
    await sql`insert into org (id, name) values (${orgId}, 'Acme')`;
    const old = async (by: Person, fromStaff: boolean) => {
      const [id, messageId] = [newId(), newId()];
      await sql`insert into account_ticket (id, org_id, subject, status, opened_by, created_at, updated_at)
        values (${id}, ${orgId}, 'Invoices?', 'open', ${by.directusUserId}, now(), now())`;
      await sql`insert into account_ticket_message (id, ticket_id, author_user_id, from_staff, body, created_at)
        values (${messageId}, ${id}, ${by.directusUserId}, ${fromStaff}, 'Quarterly?', now())`;
      return id;
    };
    const asked = await old(asker, false);
    const offered = await old(staff, true);
    const { jobs, email } = mailer();
    await say(email, staff, asked, "Yes");
    await resolve(email, staff, asked, 2);
    await say(email, await person(), offered, "Still there?");
    await resolve(email, await person(), offered, 2);
    expect(jobs.queued.map((j) => [j.payload.template, j.payload.to])).toEqual([
      ["support_reply", asker.email],
      ["support_resolved", asker.email],
    ]);
  });

  test("a ticket staff open for a customer emails them what staff wrote", async () => {
    const [requester, staff] = [await person({ first: "Ada" }), await person({ first: "Sam" })];
    const { jobs, email } = mailer();
    const t = await staffOpen(db, staff, { ...onBehalf, requesterEmail: requester.email }, email);
    const messageId = t.messages[0]?.id;
    expect(jobs.queued).toEqual([
      {
        name: "account.send-email",
        workflowId: `support.opened:${messageId}`,
        payload: {
          to: requester.email,
          subject: `We opened ticket #${t.number} for you: We saw your export fail`,
          template: "support_opened",
          language: "en-US",
          context: `support opened ${messageId}`,
          data: {
            content: "full",
            ticket_number: String(t.number),
            ticket_url: `https://dash.test/en-US/support/${t.id}`,
            resolved: "no",
            subject: "We saw your export fail",
            message: "We are looking into it",
            first_name: "Ada",
            author_name: "Sam",
          },
        },
      },
    ]);
  });

  test("in pointer mode the email carries no ticket text", async () => {
    const [requester, staff] = [await person({ first: "Ada" }), await person({ first: "Sam" })];
    const t = await raise(requester, "Secret subject", "Secret question");
    const { jobs, email } = mailer("pointer");
    await say(email, staff, t.id, "Secret answer", { resolve: true });
    const p = jobs.queued[0]?.payload as {
      subject: string;
      template: string;
      data: Record<string, string>;
    };
    expect(p.subject).toBe(`You have a reply on your ticket #${t.number}`);
    expect(p.data).toEqual({
      content: "pointer",
      ticket_number: String(t.number),
      ticket_url: `https://dash.test/en-US/support/${t.id}`,
      resolved: "yes",
      first_name: "Ada",
    });
    const { html, text } = render({ template: "support_reply", data: p.data as never });
    for (const part of [html, text, p.subject])
      for (const secret of ["Secret subject", "Secret question", "Secret answer", "Sam"])
        expect(part).not.toContain(secret);
    expect(text).toContain(`You have a new reply from dembrane on ticket #${t.number}.`);

    const secret = { ...onBehalf, subject: "Secret subject", body: "Secret question" };
    const o = await staffOpen(db, staff, { ...secret, requesterEmail: requester.email }, email);
    const q = jobs.queued[1]?.payload as { subject: string; data: Record<string, string> };
    expect(q.subject).toBe(`dembrane opened a ticket for you: #${o.number}`);
    expect(q.data).toEqual({
      content: "pointer",
      ticket_number: String(o.number),
      ticket_url: `https://dash.test/en-US/support/${o.id}`,
      resolved: "no",
      first_name: "Ada",
    });
    const shown = render({ template: "support_opened", data: q.data as never });
    for (const part of [shown.html, shown.text])
      for (const word of ["Secret subject", "Secret question", "Sam"])
        expect(part).not.toContain(word);
  });

  /** Assigns the ticket to `assignee`, made active staff. */
  const assigned = async (assignee: Person, requester: Person) => {
    const t = await raise(requester, "Secret subject", "Secret question");
    await sql`insert into directus_roles (id, name) values (${STAFF_ROLE}, 'Administrator')
      on conflict do nothing`;
    await sql`update directus_users set role = ${STAFF_ROLE} where id = ${assignee.directusUserId}`;
    await grantSupport(sql, assignee.directusUserId);
    await sql`update support_ticket set assignee_user_id = ${assignee.directusUserId} where id = ${t.id}`;
    return t;
  };
  const customerSays = (email: ReplyEmail, who: Person, id: string, body: string) =>
    postMessage(db, {
      ticketId: id,
      authorUserId: who.directusUserId,
      fromStaff: false,
      body,
      now: at(2),
      replyEmail: email,
    });

  test("even in full mode assignees receive a localised link without customer content", async () => {
    const [requester, kim] = [
      await person({ first: "Ada" }),
      await person({ first: "Kim", language: "nl" }),
    ];
    const t = await assigned(kim, requester);
    const { jobs, email } = mailer();
    const replied = await customerSays(email, requester, t.id, "Still broken");
    const messageId = replied.messages.at(-1)?.id;
    expect(jobs.queued).toEqual([
      {
        name: "account.send-email",
        workflowId: `support.requester_replied:${messageId}`,
        payload: {
          to: kim.email,
          subject: `Reactie van de klant op ticket #${t.number}`,
          template: "support_requester_replied",
          language: "nl-NL",
          context: `support requester replied ${messageId}`,
          data: {
            content: "pointer",
            ticket_number: String(t.number),
            ticket_url: `https://dash.test/nl-NL/admin/support/${t.id}`,
            resolved: "no",
            first_name: "Kim",
          },
        },
      },
    ]);
  });

  test("in pointer mode the assignee's email carries no ticket text", async () => {
    const [requester, kim] = [await person({ first: "Ada" }), await person({ first: "Kim" })];
    const t = await assigned(kim, requester);
    const { jobs, email } = mailer("pointer");
    await customerSays(email, requester, t.id, "Secret answer");
    const p = jobs.queued[0]?.payload as { subject: string; data: Record<string, string> };
    expect(p.subject).toBe(`Customer reply on ticket #${t.number}`);
    expect(p.data).toEqual({
      content: "pointer",
      ticket_number: String(t.number),
      ticket_url: `https://dash.test/en-US/admin/support/${t.id}`,
      resolved: "no",
      first_name: "Kim",
    });
    const { html, text } = render({ template: "support_requester_replied", data: p.data as never });
    for (const part of [html, text, p.subject])
      for (const secret of ["Secret subject", "Secret question", "Secret answer", "Ada"])
        expect(part).not.toContain(secret);
  });

  test("no assignee email when unassigned, on the assignee's own reply, on staff messages or internal tickets", async () => {
    const [requester, kim] = [await person({ first: "Ada" }), await person({ first: "Kim" })];
    const { jobs, email } = mailer();
    await customerSays(email, requester, (await raise(requester)).id, "Unassigned");
    const mine = await raise(kim);
    await sql`update support_ticket set assignee_user_id = ${kim.directusUserId} where id = ${mine.id}`;
    await customerSays(email, kim, mine.id, "My own");
    const t = await assigned(kim, requester);
    await say(email, kim, t.id, "Staff reply goes to the requester only");
    await say(email, await person(), t.id, "A colleague's note", { note: true });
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
      email,
    );
    await sql`update support_ticket set assignee_user_id = ${kim.directusUserId} where id = ${internal.id}`;
    await customerSays(email, requester, internal.id, "Should not reach anyone");
    expect(jobs.queued.map((j) => [j.payload.template, j.payload.to])).toEqual([
      ["support_reply", requester.email],
    ]);
  });

  const resolve = (email: ReplyEmail, who: Person, id: string, h: number) =>
    staffResolve(db, id, at(h), undefined, { email, by: who.directusUserId });

  test("a staff resolve without a message emails the requester once per resolve, in their language", async () => {
    const [requester, staff] = [
      await person({ first: "Ada", language: "nl" }),
      await person({ first: "Sam" }),
    ];
    const t = await raise(requester);
    const { jobs, email } = mailer();
    const first = await resolve(email, staff, t.id, 1);
    await resolve(email, staff, t.id, 2);
    expect(jobs.queued).toEqual([
      {
        name: "account.send-email",
        workflowId: `support.resolved:${t.id}:${first.version}`,
        payload: {
          to: requester.email,
          subject: `Je ticket #${t.number} is opgelost: Export fails`,
          template: "support_resolved",
          language: "nl-NL",
          context: `support resolved ${t.id}`,
          data: {
            content: "full",
            ticket_number: String(t.number),
            ticket_url: `https://dash.test/nl-NL/support/${t.id}`,
            subject: "Export fails",
            first_name: "Ada",
          },
        },
      },
    ]);
    await requesterReply(db, await viewerFacts(db, requester), t.id, {
      body: "It broke again",
      now: at(3),
    });
    const again = await resolve(email, staff, t.id, 4);
    expect(jobs.queued.map((j) => j.workflowId)).toEqual([
      `support.resolved:${t.id}:${first.version}`,
      `support.resolved:${t.id}:${again.version}`,
    ]);
  });

  test("no resolved email for internal tickets, the requester's own resolve or a staff member's own ticket", async () => {
    const [requester, staff] = [await person({ first: "Ada" }), await person({ first: "Sam" })];
    const { jobs, email } = mailer();
    const own = await raise(requester);
    await requesterResolve(db, await viewerFacts(db, requester), own.id, at(1));
    const internal = await staffOpen(
      db,
      staff,
      {
        requesterEmail: null,
        workspaceId: null,
        internal: true,
        subject: "Ops",
        body: "Keys",
        now: at(0),
      },
      email,
    );
    await resolve(email, staff, internal.id, 1);
    await resolve(email, staff, (await raise(staff)).id, 1);
    expect(jobs.queued).toEqual([]);
  });

  test("in pointer mode the resolved email carries no ticket text", async () => {
    const [requester, staff] = [await person({ first: "Ada" }), await person({ first: "Sam" })];
    const t = await raise(requester, "Secret subject", "Secret question");
    const { jobs, email } = mailer("pointer");
    await resolve(email, staff, t.id, 1);
    const p = jobs.queued[0]?.payload as { subject: string; data: Record<string, string> };
    expect(p.subject).toBe(`Your ticket #${t.number} is solved`);
    expect(p.data).toEqual({
      content: "pointer",
      ticket_number: String(t.number),
      ticket_url: `https://dash.test/en-US/support/${t.id}`,
      first_name: "Ada",
    });
    const { html, text } = render({ template: "support_resolved", data: p.data as never });
    for (const part of [html, text, p.subject])
      for (const secret of ["Secret subject", "Secret question", "Sam"])
        expect(part).not.toContain(secret);
  });

  const toSam = (content: "full" | "pointer" = "full") => {
    const m = mailer(content);
    const notes: SamNote[] = [];
    const email: ReplyEmail = { ...m.email, toSam: async (_tx, n) => void notes.push(n) };
    return { ...m, email, notes };
  };
  const reply = (email: ReplyEmail, who: Person, ticketId: string, id: string, now = at(2)) =>
    postMessage(db, {
      ticketId,
      authorUserId: who.directusUserId,
      fromStaff: false,
      body: "Secret answer",
      now,
      id,
      replyEmail: email,
    });

  test("a customer reply on an unassigned ticket queues echo_support_unassigned_reply_v1 once; subject in full only", async () => {
    const requester = await person({ first: "Ada" });
    const t = await raise(requester, "Secret subject", "Secret question");
    const { jobs, email, notes } = toSam();
    const id = newId();
    await reply(email, requester, t.id, id);
    await reply(email, requester, t.id, id);
    expect(jobs.queued).toEqual([]);
    const link = `https://dash.test/en-US/admin/support/${t.id}`;
    expect(notes).toEqual([
      {
        code: "echo_support_unassigned_reply_v1",
        id,
        json: {
          id,
          ticket_id: t.id,
          number: t.number,
          message: `Ticket #${t.number}: Secret subject`,
          read_link: link,
          created_at: at(2),
          subject: "Secret subject",
        },
      },
    ]);
    const pointer = toSam("pointer");
    const second = newId();
    await reply(pointer.email, requester, t.id, second, at(3));
    expect(pointer.notes.map((n) => n.json)).toEqual([
      {
        id: second,
        ticket_id: t.id,
        number: t.number,
        message: `Ticket #${t.number}`,
        read_link: link,
        created_at: at(3),
      },
    ]);
  });

  test("no Slack note for an assigned ticket, a staff reply, a note, an internal or an account-card ticket", async () => {
    const [requester, kim] = [await person({ first: "Ada" }), await person({ first: "Kim" })];
    const { email, notes } = toSam();
    await reply(email, requester, (await assigned(kim, requester)).id, newId());
    const loose = await raise(requester);
    await say(email, kim, loose.id, "Staff reply");
    await say(email, kim, loose.id, "A note", { note: true });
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
      email,
    );
    await reply(email, kim, internal.id, newId());
    const org = newId();
    await sql`insert into org (id, name) values (${org}, 'Card Co')`;
    const card = await openTicket(db, {
      orgId: org,
      scope: "account",
      kind: "request",
      source: "accounts",
      subject: "Invoice",
      body: "Where is it?",
      openedBy: requester.directusUserId,
      by: "requester",
      requesterUserId: requester.directusUserId,
      now: at(0),
    });
    await reply(email, requester, card.id, newId());
    expect(notes).toEqual([]);
  });

  test("an assignee who is no longer active staff counts as none: sam hears the reply, the ticket is Unassigned", async () => {
    const requester = await person({ first: "Ada" });
    const agents = [
      await person({ first: "Kim" }),
      await person({ first: "Lou" }),
      await person({ first: "Max" }),
      await person({ first: "Lee" }),
      await person({ first: "Jo" }),
      await person({ first: "Jay" }),
    ] as const;
    const [kim, lou, max, lee, jo, jay] = agents;
    const gone = await Promise.all(agents.map((agent) => assigned(agent, requester)));
    await sql`update directus_users set status = 'suspended' where id = ${kim.directusUserId}`;
    await sql`update directus_users set status = 'archived' where id = ${lou.directusUserId}`;
    await sql`update directus_users set role = null where id = ${max.directusUserId}`;
    await sql`update staff_policy_grant set revoked_at=now(),revoked_reason='changed teams'
      where app_user_id in ${sql([lee.appUserId, jo.appUserId, jay.appUserId])}`;
    await grantSupport(sql, jo.directusUserId, "read");
    await grantSupport(sql, jay.directusUserId, "write", "2021-01-01");
    const { jobs, email, notes } = toSam();
    const ids = gone.map(() => newId());
    for (const [i, t] of gone.entries()) await reply(email, requester, t.id, ids[i] as string);
    expect(notes.map((n) => [n.code, n.id])).toEqual(
      ids.map((id) => ["echo_support_unassigned_reply_v1", id]),
    );
    expect(jobs.queued).toEqual([]);
    const bells =
      await sql`select n.id from notification n join app_user u on u.id = n.audience_user_id
      where u.directus_user_id in ${sql(agents.map((a) => a.directusUserId))}`;
    expect([...bells]).toEqual([]);
    const unassigned = (await inbox(db, newId(), "unassigned", null)).rows.map((r) => r.id);
    for (const t of gone) expect(unassigned).toContain(t.id);
    const listed = (await inbox(db, newId(), "unassigned", null)).rows.find(
      (r) => r.id === gone[0]?.id,
    );
    expect([listed?.assigneeUserId, listed?.assigneeName]).toEqual([null, null]);
    const counts = await supportMetrics(db, { now: at(3), months: 1, staffUserId: newId() });
    expect(counts.open.unassigned).toBe(unassigned.length);
  });

  test("a reply that reopens an unassigned ticket queues it too", async () => {
    const [requester, staff] = [await person({ first: "Ada" }), await person({ first: "Sam" })];
    const t = await raise(requester);
    const { email, notes } = toSam();
    await resolve(email, staff, t.id, 1);
    const id = newId();
    const reopened = await reply(email, requester, t.id, id);
    expect(reopened.status).toBe("waiting_on_dembrane");
    expect(notes.map((n) => [n.code, n.id])).toEqual([["echo_support_unassigned_reply_v1", id]]);
  });

  describe("on the real queue", () => {
    const real = (): ReplyEmail => ({
      dashboardUrl: "https://dash.test",
      content: "full",
      jobs: {
        enqueue: (def, payload, o) =>
          queue.enqueue(def, payload, {
            tx: (o.tx as unknown as { session: { client: postgres.TransactionSql } }).session
              .client,
            workflowId: o.workflowId,
          }),
      },
    });
    const queuedFor = (workflowId: string) =>
      sql`select status from dbos.workflow_status where workflow_uuid = ${workflowId}`;

    test("a committed reply queues its email under the message's id", async () => {
      const [requester, staff] = [await person(), await person()];
      const t = await raise(requester);
      const replied = await say(real(), staff, t.id, "Committed");
      expect(await queuedFor(`support.replied:${lastMessageId(replied)}`)).toHaveLength(1);
    });

    test("a reply committed inside an outer transaction queues its email", async () => {
      const [requester, staff] = [await person(), await person()];
      const t = await raise(requester);
      const replied = await db.transaction((tx) =>
        postMessage(tx, {
          ticketId: t.id,
          authorUserId: staff.directusUserId,
          fromStaff: true,
          body: "Nested",
          now: at(1),
          replyEmail: real(),
        }),
      );
      const id = replied.messages.at(-1)?.id;
      expect(await queuedFor(`support.replied:${id}`)).toHaveLength(1);
    });

    test("a rolled-back reply queues nothing", async () => {
      const [requester, staff] = [await person(), await person()];
      const t = await raise(requester);
      const before = await sql`select count(*)::int as n from dbos.workflow_status
        where workflow_uuid like 'support.replied:%'`;
      const failed = await db
        .transaction(async (tx) => {
          await postMessage(tx, {
            ticketId: t.id,
            authorUserId: staff.directusUserId,
            fromStaff: true,
            body: "Rolled back",
            now: at(1),
            replyEmail: real(),
          });
          throw new Error("rollback");
        })
        .catch((err: unknown) => err);
      expect((failed as Error).message).toBe("rollback");
      const after = await sql`select count(*)::int as n from dbos.workflow_status
        where workflow_uuid like 'support.replied:%'`;
      expect(after[0]?.n).toBe(before[0]?.n);
      const messages = await sql`select 1 from support_ticket_message where body = 'Rolled back'`;
      expect(messages).toHaveLength(0);
    });
  });
});
