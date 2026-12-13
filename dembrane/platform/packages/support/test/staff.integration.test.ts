import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore, type Principal } from "@dembrane/access";
import { ConflictError, NotFoundError, newId, ValidationError } from "@dembrane/core";
import { createDb, createTestDatabase } from "@dembrane/db";
import postgres from "postgres";
import {
  assign,
  inbox,
  myTicket,
  myTickets,
  placeTicket,
  type Queue,
  type ReplyEmail,
  raiseTicket,
  requesterReply,
  searchPeople,
  setCategory,
  staffMessage,
  staffOpen,
  staffResolve,
  staffTicket,
  viewerFacts,
  workspacesOf,
} from "../src";
import { grantSupport } from "./support-agent";

setDefaultTimeout(60_000);

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `support_staff_${process.pid}`;

const STAFF_ROLE = newId();
const at = (h: number) => new Date(Date.UTC(2026, 10, 1, 9 + h)).toISOString();
const wordToken = () => `q${newId().slice(-12)}`;

run("support, staff side", () => {
  let database: ReturnType<typeof createDb>;
  let db: ReturnType<typeof createDb>["db"];
  let sql: postgres.Sql;
  let access: Access;

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, dbName);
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

  type Person = Principal & { appUserId: string; email: string };
  const person = async (email = `${wordToken()}@example.test`): Promise<Person> => {
    const p = { directusUserId: newId(), appUserId: newId(), email };
    await sql`insert into directus_users (id, email) values (${p.directusUserId}, ${email})`;
    await sql`insert into app_user (id, directus_user_id) values (${p.appUserId}, ${p.directusUserId})`;
    return p;
  };
  /** A staff member with support write access, so tickets assigned to them count as assigned. */
  const staffPerson = async () => {
    const p = await person();
    await sql`insert into directus_roles (id, name) values (${STAFF_ROLE}, 'Administrator')
      on conflict do nothing`;
    await sql`update directus_users set role = ${STAFF_ROLE} where id = ${p.directusUserId}`;
    await grantSupport(sql, p.directusUserId);
    return p;
  };
  const newOrg = async (name = "Org") => {
    const id = newId();
    await sql`insert into org (id, name) values (${id}, ${name})`;
    return id;
  };
  const join = (orgId: string, who: Person, role: string) =>
    sql`insert into org_membership (id, org_id, user_id, role)
      values (${newId()}, ${orgId}, ${who.appUserId}, ${role})`;
  const newWorkspace = async (
    orgId: string,
    name = "W",
    visibility = "open_to_organisation",
    settings: Record<string, boolean> = {},
  ) => {
    const id = newId();
    const billing = newId();
    await sql`insert into billing_account (id, org_id, tier) values (${billing}, ${orgId}, 'free')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id, visibility, settings)
      values (${id}, ${name}, ${orgId}, ${billing}, ${visibility}, ${JSON.stringify(settings)}::json)`;
    return id;
  };
  const add = (workspaceId: string, who: Person, role: string, source = "direct") =>
    sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${newId()}, ${workspaceId}, ${who.appUserId}, ${role}, ${source})`;
  const removeWorkspace = (id: string) =>
    sql`update workspace set deleted_at = now() where id = ${id}`;

  const team = async (orgName = "Acme") => {
    const orgId = await newOrg(orgName);
    const ws = await newWorkspace(orgId, "Research");
    const [requester, wsAdmin] = [await person(), await person()];
    await join(orgId, requester, "member");
    await join(orgId, wsAdmin, "member");
    await add(ws, requester, "member");
    await add(ws, wsAdmin, "admin");
    return { orgId, ws, requester, wsAdmin };
  };

  const raise = (
    who: Person,
    workspaceId: string | null,
    over: Partial<Parameters<typeof raiseTicket>[3]> = {},
  ) =>
    raiseTicket(db, access, who, {
      workspaceId,
      kind: "request",
      subject: "Export fails",
      body: "It spins forever",
      suggestedCategory: "problem",
      pageUrl: null,
      now: at(0),
      ...over,
    });
  const seen = async (who: Person) =>
    (await myTickets(db, await viewerFacts(db, who))).tickets.map((t) => t.id);
  const noEmail: ReplyEmail = {
    jobs: { enqueue: async () => null },
    dashboardUrl: "https://dash.test",
    content: "full",
  };
  const say = (who: Person, id: string, body: string, now: string, more = {}) =>
    staffMessage(db, who, id, { body, note: false, resolve: false, now, ...more }, noEmail);
  const notFound = { code: "support.ticket_not_found", status: 404 };
  const opening = {
    requesterEmail: null,
    workspaceId: null,
    internal: false,
    subject: "We saw your export fail",
    body: "We are looking into it",
    now: at(0),
  };

  test("each queue holds exactly its tickets, newest updated first", async () => {
    const [me, other, requester] = [await staffPerson(), await staffPerson(), await person()];
    const open = await raise(requester, null, { now: at(0) });
    const answered = await raise(requester, null, { now: at(1) });
    await assign(db, answered.id, me.directusUserId);
    await say(me, answered.id, "Try this", at(10));
    const theirs = await raise(requester, null, { now: at(2) });
    await assign(db, theirs.id, other.directusUserId);
    const done = await raise(requester, null, { now: at(3) });
    expect(await staffResolve(db, done.id, at(11))).toMatchObject({
      status: "resolved",
      resolvedAt: at(11),
    });
    const doneMine = await raise(requester, null, { now: at(4) });
    await assign(db, doneMine.id, me.directusUserId);
    await staffResolve(db, doneMine.id, at(12));
    const seeded = new Set([open.id, answered.id, theirs.id, done.id, doneMine.id]);
    const queue = async (q: Queue) =>
      (await inbox(db, me.directusUserId, q, null)).rows
        .map((r) => r.id)
        .filter((id) => seeded.has(id));
    expect(await queue("unassigned")).toEqual([open.id]);
    expect(await queue("mine")).toEqual([answered.id]);
    expect(await queue("waiting_on_dembrane")).toEqual([open.id, theirs.id]);
    expect(await queue("answered")).toEqual([answered.id]);
    expect(await queue("all")).toEqual([answered.id, theirs.id, open.id]);
    expect(await queue("resolved")).toEqual([doneMine.id, done.id]);
  });

  test("waiting since is the requester's first public message after our last public one, while it waits on dembrane, else null", async () => {
    const [staff, requester] = [await person(), await person()];
    const v = await viewerFacts(db, requester);
    const t = await raise(requester, null, { now: at(0) });
    const since = async () => {
      const row = (await inbox(db, staff.directusUserId, "all", `#${t.number}`)).rows[0];
      const read = await staffTicket(db, t.id);
      expect(read.waitingSince).toBe(row?.waitingSince ?? null);
      return read.waitingSince;
    };
    expect(await since()).toBe(at(0));
    await say(staff, t.id, "Try again", at(1));
    expect(await since()).toBeNull();
    await requesterReply(db, v, t.id, { body: "Still broken", now: at(3) });
    expect(await since()).toBe(at(3));
    // Chasing ("any news?") does not restart the wait.
    await requesterReply(db, v, t.id, { body: "Any news?", now: at(4) });
    expect(await since()).toBe(at(3));
    // A note does not restart or stop the wait.
    await say(staff, t.id, "Checking logs", at(5), { note: true });
    expect(await since()).toBe(at(3));
    await staffResolve(db, t.id, at(6));
    expect(await since()).toBeNull();
    // With no message from the requester, the wait starts when the ticket opened.
    const bare = newId();
    await sql`insert into support_ticket (id, subject, scope, kind, status, source, created_at, updated_at)
      values (${bare}, 'Phoned in', 'unplaced', 'request', 'open', 'staff', ${at(2)}, ${at(6)})`;
    expect((await staffTicket(db, bare)).waitingSince).toBe(at(2));
  });

  test("Waiting on dembrane lists the longest wait first; other queues the newest activity", async () => {
    const [staff, requester] = [await person(), await person()];
    const v = await viewerFacts(db, requester);
    const late = await raise(requester, null, { now: at(0) });
    const early = await raise(requester, null, { now: at(1) });
    const middle = await raise(requester, null, { now: at(3) });
    await say(staff, late.id, "Try again", at(2));
    await requesterReply(db, v, late.id, { body: "Still broken", now: at(6) });
    const internal = await staffOpen(db, staff, { ...opening, internal: true }, noEmail);
    await sql`update support_ticket set status = 'waiting_on_dembrane', updated_at = ${at(7)}
      where id = ${internal.id}`;
    const seeded = new Set([late.id, early.id, middle.id, internal.id]);
    const queue = async (q: Queue) =>
      (await inbox(db, staff.directusUserId, q, null)).rows.filter((r) => seeded.has(r.id));
    const waiting = await queue("waiting_on_dembrane");
    expect(waiting.map((r) => [r.id, r.waitingSince])).toEqual([
      [early.id, at(1)],
      [middle.id, at(3)],
      [late.id, at(6)],
      [internal.id, null],
    ]);
    expect((await queue("all")).map((r) => r.id)).toEqual([
      internal.id,
      late.id,
      middle.id,
      early.id,
    ]);
  });

  test("an internal ticket opens waiting on dembrane, has no wait clock and is never answered", async () => {
    const staff = await person();
    const t = await staffOpen(db, staff, { ...opening, internal: true }, noEmail);
    // No customer to wait for: it is dembrane's to pick up, so the inbox and Triage show it.
    expect(t).toMatchObject({ status: "waiting_on_dembrane", waitingSince: null });
    const ids = async (q: Queue) =>
      (await inbox(db, staff.directusUserId, q, null)).rows
        .map((r) => r.id)
        .filter((id) => id === t.id);
    expect(await ids("waiting_on_dembrane")).toEqual([t.id]);
    expect(await ids("answered")).toEqual([]);
    expect(await ids("all")).toEqual([t.id]);
    // Answered, it still is in no customer's queue.
    await sql`update support_ticket set status = 'waiting_on_customer' where id = ${t.id}`;
    expect(await ids("answered")).toEqual([]);
    expect((await staffTicket(db, t.id)).waitingSince).toBeNull();
  });

  test("the category filter narrows the queue, search and org: one category or none set", async () => {
    const staff = await person();
    const { orgId, ws, requester } = await team(`Acme ${wordToken()}`);
    const billing = await raise(requester, ws, { now: at(0) });
    await setCategory(db, billing.id, "billing");
    const problem = await raise(requester, ws, { now: at(1) });
    await setCategory(db, problem.id, "problem");
    const unset = await raise(requester, ws, { now: at(2) });
    await setCategory(db, unset.id, null);
    const doneBilling = await raise(requester, ws, { now: at(3) });
    await setCategory(db, doneBilling.id, "billing");
    await staffResolve(db, doneBilling.id, at(4));
    const elsewhere = await raise(await person(), null, { now: at(5) });
    await setCategory(db, elsewhere.id, "billing");
    const seeded = new Set([billing.id, problem.id, unset.id, doneBilling.id, elsewhere.id]);
    const listed = async (
      queue: Queue,
      category: Parameters<typeof inbox>[5],
      o: { q?: string; org?: string } = {},
    ) =>
      (await inbox(db, staff.directusUserId, queue, o.q ?? null, o.org ?? null, category)).rows
        .map((r) => r.id)
        .filter((id) => seeded.has(id));
    expect(await listed("all", "billing")).toEqual([elsewhere.id, billing.id]);
    expect(await listed("resolved", "billing")).toEqual([doneBilling.id]);
    expect(await listed("all", "none")).toEqual([unset.id]);
    expect(await listed("all", null)).toEqual([elsewhere.id, unset.id, problem.id, billing.id]);
    expect(await listed("all", "billing", { org: orgId })).toEqual([doneBilling.id, billing.id]);
    expect(await listed("all", "problem", { q: `#${problem.number}` })).toEqual([problem.id]);
    expect(await listed("all", "billing", { q: `#${problem.number}` })).toEqual([]);
  });

  test("legacy statuses sort as their new ones: open waits on dembrane, closed is resolved", async () => {
    const [me, requester] = [await person(), await person()];
    const [waiting, closed] = [await raise(requester, null), await raise(requester, null)];
    await sql`update support_ticket set status = 'open' where id = ${waiting.id}`;
    await sql`update support_ticket set status = 'closed' where id = ${closed.id}`;
    const ids = new Set([waiting.id, closed.id]);
    const queue = async (q: Queue) =>
      (await inbox(db, me.directusUserId, q, null)).rows.filter((r) => ids.has(r.id));
    const [row] = await queue("waiting_on_dembrane");
    expect(row).toMatchObject({ id: waiting.id, status: "waiting_on_dembrane" });
    expect((await queue("all")).map((r) => r.id)).toEqual([waiting.id]);
    expect(await queue("resolved")).toEqual([expect.objectContaining({ id: closed.id })]);
  });

  test("someone with no org raises a ticket and staff find it unplaced in Unassigned", async () => {
    const [staff, loner] = [await person(), await person()];
    const t = await raise(loner, null);
    const row = (await inbox(db, staff.directusUserId, "unassigned", null)).rows.find(
      (r) => r.id === t.id,
    );
    expect(row).toMatchObject({
      number: t.number,
      subject: "Export fails",
      status: "waiting_on_dembrane",
      kind: "request",
      scope: "unplaced",
      category: "problem",
      suggestedCategory: "problem",
      source: "app",
      orgId: null,
      orgName: null,
      workspaceId: null,
      workspaceName: null,
      requesterUserId: loner.directusUserId,
      requesterEmail: loner.email,
      assigneeUserId: null,
      createdAt: at(0),
      updatedAt: at(0),
      firstResponseAt: null,
      resolvedAt: null,
    });
  });

  test("a note changes neither status nor first response; the first public reply stamps it once", async () => {
    const [staff, requester] = [await person(), await person()];
    const t = await raise(requester, null);
    const noted = await say(staff, t.id, "Their SSO is off", at(1), { note: true });
    expect(noted).toMatchObject({
      status: "waiting_on_dembrane",
      firstResponseAt: null,
      updatedAt: t.updatedAt,
    });
    expect(noted.messages.at(-1)).toMatchObject({
      body: "Their SSO is off",
      visibility: "internal_note",
      fromStaff: true,
      authorUserId: staff.directusUserId,
    });
    const replied = await say(staff, t.id, "Try again", at(2));
    expect(replied).toMatchObject({ status: "waiting_on_customer", firstResponseAt: at(2) });
    await requesterReply(db, await viewerFacts(db, requester), t.id, {
      body: "Still broken",
      now: at(3),
    });
    const again = await say(staff, t.id, "Fixed now", at(4), { resolve: true });
    expect(again).toMatchObject({
      status: "resolved",
      firstResponseAt: at(2),
      resolvedAt: at(4),
    });
  });

  test("a staff reply reopens a resolved ticket for the customer; reply and resolve and a note keep it resolved", async () => {
    const [staff, requester] = [await person(), await person()];
    const v = await viewerFacts(db, requester);
    const status = async (id: string) => (await myTicket(db, v, id)).status;
    const t = await raise(requester, null);
    await say(staff, t.id, "Try again", at(1));
    await staffResolve(db, t.id, at(2));
    const noted = await say(staff, t.id, "Asked twice", at(3), { note: true });
    expect(noted).toMatchObject({ status: "resolved", resolvedAt: at(2), updatedAt: at(2) });
    const reopened = await say(staff, t.id, "One more thing", at(4));
    expect(reopened).toMatchObject({
      status: "waiting_on_customer",
      resolvedAt: null,
      firstResponseAt: at(1),
    });
    expect(await status(t.id)).toBe("waiting_on_customer");
    await staffResolve(db, t.id, at(5));
    const closing = await say(staff, t.id, "Closing note", at(6), { resolve: true });
    expect(closing).toMatchObject({
      status: "resolved",
      firstResponseAt: at(1),
      resolvedAt: at(5),
    });
    expect(await status(t.id)).toBe("resolved");
  });

  test("staff read every message, notes included, with org, workspace and requester email", async () => {
    const { orgId, ws, requester } = await team();
    const staff = await person();
    const t = await raise(requester, ws);
    await say(staff, t.id, "Their export queue is stuck", at(1), { note: true });
    const read = await staffTicket(db, t.id);
    expect(read).toMatchObject({
      orgId,
      orgName: "Acme",
      workspaceId: ws,
      workspaceName: "Research",
      requesterEmail: requester.email,
    });
    expect(read.messages.map((m) => [m.body, m.visibility])).toEqual([
      ["It spins forever", "public"],
      ["Their export queue is stuck", "internal_note"],
    ]);
    await expect(staffTicket(db, newId())).rejects.toMatchObject(notFound);
    await expect(staffTicket(db, "not-a-uuid")).rejects.toMatchObject(notFound);
    await expect(say(staff, newId(), "Hello", at(2))).rejects.toMatchObject(notFound);
  });

  test("assigning to me moves a ticket from Unassigned to Mine without changing status or order", async () => {
    const [me, requester] = [await staffPerson(), await person()];
    const t = await raise(requester, null);
    const ids = async (q: Queue) =>
      (await inbox(db, me.directusUserId, q, null)).rows
        .map((r) => r.id)
        .filter((id) => id === t.id);
    expect(await ids("unassigned")).toEqual([t.id]);
    const mine = await assign(db, t.id, me.directusUserId);
    expect(mine).toMatchObject({
      assigneeUserId: me.directusUserId,
      status: "waiting_on_dembrane",
      updatedAt: t.updatedAt,
    });
    expect(await ids("unassigned")).toEqual([]);
    expect(await ids("mine")).toEqual([t.id]);
    await assign(db, t.id, null);
    expect(await ids("mine")).toEqual([]);
    expect(await ids("unassigned")).toEqual([t.id]);
  });

  test("the staff category sits next to the requester's suggestion and is not activity", async () => {
    const requester = await person();
    const t = await raise(requester, null, { suggestedCategory: "problem" });
    expect(await setCategory(db, t.id, "billing")).toMatchObject({
      category: "billing",
      suggestedCategory: "problem",
      status: "waiting_on_dembrane",
      updatedAt: t.updatedAt,
    });
    expect((await setCategory(db, t.id, null)).category).toBeNull();
    await expect(setCategory(db, newId(), "idea")).rejects.toMatchObject(notFound);
  });

  test("an internal ticket has no requester or org and reaches no customer", async () => {
    const staff = await person();
    const t = await staffOpen(
      db,
      staff,
      {
        ...opening,
        internal: true,
        subject: "Renewal risk",
        body: "They might leave",
      },
      noEmail,
    );
    expect(t).toMatchObject({
      kind: "internal",
      scope: "internal",
      orgId: null,
      workspaceId: null,
      requesterUserId: null,
      requesterEmail: null,
      openedBy: staff.directusUserId,
      source: "staff",
      status: "waiting_on_dembrane",
      firstResponseAt: null,
    });
    const all = (await inbox(db, staff.directusUserId, "all", null)).rows;
    expect(all.map((r) => r.id)).toContain(t.id);
    // Even naming an org and a requester, an internal ticket stays with staff.
    const orgId = await newOrg();
    const owner = await person();
    await join(orgId, owner, "owner");
    await sql`update support_ticket set org_id = ${orgId}, requester_user_id = ${owner.directusUserId}
      where id = ${t.id}`;
    expect(await seen(owner)).not.toContain(t.id);
    await expect(myTicket(db, await viewerFacts(db, owner), t.id)).rejects.toMatchObject(notFound);
  });

  test("opening on someone's behalf finds them by email and waits on them", async () => {
    const { orgId, ws, requester, wsAdmin } = await team();
    const staff = await person();
    const t = await staffOpen(
      db,
      staff,
      {
        ...opening,
        requesterEmail: requester.email.toUpperCase(),
        workspaceId: ws,
      },
      noEmail,
    );
    expect(t).toMatchObject({
      kind: "request",
      scope: "workspace",
      orgId,
      workspaceId: ws,
      workspaceName: "Research",
      requesterUserId: requester.directusUserId,
      requesterEmail: requester.email,
      openedBy: staff.directusUserId,
      source: "staff",
      status: "waiting_on_customer",
      firstResponseAt: null,
    });
    expect(t.messages).toEqual([
      expect.objectContaining({ fromStaff: true, visibility: "public" }),
    ]);
    expect(await seen(requester)).toContain(t.id);
    expect(await seen(wsAdmin)).toContain(t.id);
    const unplaced = await staffOpen(
      db,
      staff,
      { ...opening, requesterEmail: requester.email },
      noEmail,
    );
    expect(unplaced).toMatchObject({ scope: "unplaced", orgId: null, workspaceId: null });
  });

  test("opening for an unknown person or a removed workspace throws and writes nothing", async () => {
    const { orgId, requester } = await team();
    const staff = await person();
    const subject = `Nobody ${wordToken()}`;
    for (const requesterEmail of ["nobody@example.test", null]) {
      const opened = staffOpen(db, staff, { ...opening, subject, requesterEmail }, noEmail);
      await expect(opened).rejects.toBeInstanceOf(ValidationError);
      await expect(opened).rejects.toMatchObject({ code: "support.requester_unknown" });
    }
    const gone = await newWorkspace(orgId, "Gone");
    await removeWorkspace(gone);
    const intoGone = staffOpen(
      db,
      staff,
      {
        ...opening,
        subject,
        requesterEmail: requester.email,
        workspaceId: gone,
      },
      noEmail,
    );
    await expect(intoGone).rejects.toBeInstanceOf(NotFoundError);
    await expect(intoGone).rejects.toMatchObject({ code: "workspace.not_found" });
    expect(await sql`select id from support_ticket where subject = ${subject}`).toHaveLength(0);
  });

  test("placing an unplaced ticket makes it a workspace ticket the workspace admin now sees", async () => {
    const { orgId, ws, wsAdmin, requester: loner } = await team();
    const t = await raise(loner, null);
    expect(await seen(wsAdmin)).not.toContain(t.id);
    const placed = await placeTicket(db, t.id, ws);
    expect(placed).toMatchObject({
      scope: "workspace",
      workspaceId: ws,
      workspaceName: "Research",
      orgId,
      orgName: "Acme",
      status: "waiting_on_dembrane",
      updatedAt: t.updatedAt,
    });
    expect(await seen(wsAdmin)).toContain(t.id);
    expect(await seen(loner)).toContain(t.id);
    const again = placeTicket(db, t.id, ws);
    await expect(again).rejects.toBeInstanceOf(ConflictError);
    await expect(again).rejects.toMatchObject({ code: "support.only_unplaced" });
    const other = await raise(loner, null);
    const gone = await newWorkspace(orgId, "Gone");
    await removeWorkspace(gone);
    await expect(placeTicket(db, other.id, gone)).rejects.toMatchObject({
      code: "workspace.not_found",
    });
    expect((await staffTicket(db, other.id)).scope).toBe("unplaced");
    const second = await newWorkspace(orgId, "Second");
    await add(second, loner, "member");
    const raced = await Promise.allSettled([
      placeTicket(db, other.id, ws),
      placeTicket(db, other.id, second),
    ]);
    expect(raced.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(raced.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "support.only_unplaced" },
    });
  });

  test("opening on behalf or placing into a workspace the requester cannot reach is refused and writes nothing", async () => {
    const { requester } = await team();
    const elsewhere = await newWorkspace(await newOrg("Elsewhere"), "Theirs");
    const staff = await person();
    const subject = `Stray ${wordToken()}`;
    const refused = { code: "validation.invalid_input", status: 422 };
    const opened = staffOpen(
      db,
      staff,
      {
        ...opening,
        subject,
        requesterEmail: requester.email,
        workspaceId: elsewhere,
      },
      noEmail,
    );
    await expect(opened).rejects.toBeInstanceOf(ValidationError);
    await expect(opened).rejects.toMatchObject(refused);
    expect(await sql`select id from support_ticket where subject = ${subject}`).toHaveLength(0);
    const t = await raise(requester, null);
    await expect(placeTicket(db, t.id, elsewhere)).rejects.toMatchObject(refused);
    expect((await staffTicket(db, t.id)).scope).toBe("unplaced");
  });

  test("search finds a ticket by #number, number, subject, org name or requester email", async () => {
    const staff = await person();
    const [inSubject, inOrg, inEmail] = [wordToken(), wordToken(), wordToken()];
    const { ws, requester } = await team(`Acme ${inOrg}`);
    const bySubject = await raise(await person(), null, { subject: `Export ${inSubject} fails` });
    const byOrg = await raise(requester, ws);
    const byEmail = await raise(await person(`${inEmail}@example.test`), null);
    const mentions = await raise(requester, null, {
      subject: `Same as #${byOrg.number}`,
      now: at(1),
    });
    const hits = async (q: string, queue: Queue = "all") =>
      (await inbox(db, staff.directusUserId, queue, q)).rows.map((r) => r.id);
    expect(await hits(`#${byOrg.number}`)).toEqual([byOrg.id]);
    expect(await hits(` ${byOrg.number} `)).toEqual(
      expect.arrayContaining([mentions.id, byOrg.id]),
    );
    expect(await hits(`EXPORT ${inSubject.toUpperCase()}`)).toEqual([bySubject.id]);
    expect(await hits(inOrg)).toEqual([byOrg.id]);
    expect(await hits(inEmail)).toEqual([byEmail.id]);
    expect(await hits("%")).toEqual([]);
    expect(await hits("_")).toEqual([]);
    const everything = (await inbox(db, staff.directusUserId, "all", null)).rows;
    expect((await inbox(db, staff.directusUserId, "all", "   ")).rows).toEqual(everything);
  });

  test("a search looks through every ticket, open or resolved, whatever the queue", async () => {
    const [me, colleague, requester] = [await person(), await person(), await person()];
    const theirs = await raise(requester, null);
    await assign(db, theirs.id, colleague.directusUserId);
    const done = await raise(requester, null);
    await staffResolve(db, done.id, at(1));
    for (const queue of [
      "unassigned",
      "mine",
      "waiting_on_dembrane",
      "answered",
      "all",
      "resolved",
    ] as const)
      for (const t of [theirs, done])
        expect(
          (await inbox(db, me.directusUserId, queue, `#${t.number}`)).rows.map((r) => r.id),
        ).toEqual([t.id]);
  });

  test("the org filter lists exactly that org's tickets, open and resolved, whatever the queue", async () => {
    const staff = await person();
    const { orgId, ws, requester } = await team(`Acme ${wordToken()}`);
    const { ws: labsWs, requester: labs } = await team(`Acme Labs ${wordToken()}`);
    const open = await raise(requester, ws);
    const done = await raise(requester, ws, { now: at(1) });
    await staffResolve(db, done.id, at(2));
    const unplaced = newId();
    await sql`insert into support_ticket (id, subject, scope, kind, status, source, org_id, created_at, updated_at)
      values (${unplaced}, 'Old report', 'unplaced', 'request', 'resolved', 'staff', ${orgId}, ${at(3)}, ${at(3)})`;
    await raise(labs, labsWs, { subject: "Acme export" });
    await raise(await person(), null, { subject: `Acme ${orgId}` });
    const listed = async (queue: Queue, q: string | null = null) =>
      (await inbox(db, staff.directusUserId, queue, q, orgId)).rows.map((r) => r.id);
    for (const queue of ["unassigned", "mine", "resolved"] as const)
      expect(await listed(queue)).toEqual([unplaced, done.id, open.id]);
    expect(await listed("all", `#${open.number}`)).toEqual([open.id]);
    const [n] = await sql`select count(*)::int as n from support_ticket
      where org_id = ${orgId} and kind <> 'internal'`;
    expect(await listed("all")).toHaveLength(n?.n);
  });

  test("a queue lists at most 200 tickets", async () => {
    const staff = await person();
    const tag = wordToken();
    await sql`insert into support_ticket (id, subject, scope, kind, status, source)
      select gen_random_uuid(), ${`Bulk ${tag}`}, 'unplaced', 'request', 'waiting_on_dembrane', 'app'
      from generate_series(1, 201)`;
    expect(await inbox(db, staff.directusUserId, "all", tag)).toMatchObject({ more: true });
    expect((await inbox(db, staff.directusUserId, "all", tag)).rows).toHaveLength(200);
    await sql`delete from support_ticket where subject = ${`Bulk ${tag}`}`;
  });

  test("the place picker lists the workspaces a person reaches; search finds them by org", async () => {
    const orgId = await newOrg("Acme");
    const p = await person();
    await join(orgId, p, "member");
    const direct = await newWorkspace(orgId, "Direct", "private");
    await add(direct, p, "member");
    const inherited = await newWorkspace(orgId, "Inherited", "open_to_organisation", {
      inherit_organisation_members: true,
    });
    await newWorkspace(orgId, "Closed", "private");
    const support = await newWorkspace(await newOrg("Elsewhere"), "Support");
    await add(support, p, "admin", "staff_support");
    const gone = await newWorkspace(orgId, "Gone", "private");
    await add(gone, p, "admin");
    await removeWorkspace(gone);
    const reached = [
      { id: direct, name: "Direct", orgId, orgName: "Acme" },
      { id: inherited, name: "Inherited", orgId, orgName: "Acme" },
    ];
    expect(await workspacesOf(db, p.directusUserId)).toEqual(reached);
    expect(await searchPeople(db, p.email.toUpperCase())).toEqual({
      people: [
        {
          userId: p.directusUserId,
          email: p.email,
          name: null,
          orgs: [
            {
              id: orgId,
              name: "Acme",
              workspaces: [
                { id: direct, name: "Direct" },
                { id: inherited, name: "Inherited" },
              ],
            },
          ],
        },
      ],
      more: false,
    });
    expect(await searchPeople(db, "nobody@example.test")).toEqual({ people: [], more: false });
    const notOnboarded = newId();
    await sql`insert into directus_users (id, email) values (${notOnboarded}, 'early@example.test')`;
    expect((await searchPeople(db, "early@example.test")).people).toEqual([
      { userId: notOnboarded, email: "early@example.test", name: null, orgs: [] },
    ]);
  });

  test("a workspace name finds only the people who reach that workspace", async () => {
    const name = `Engine ${wordToken()}`;
    const orgId = await newOrg("Acme");
    const ws = await newWorkspace(orgId, name, "private");
    const [inside, owner, outside] = [await person(), await person(), await person()];
    await join(orgId, inside, "member");
    await add(ws, inside, "member");
    await join(orgId, owner, "owner");
    await join(orgId, outside, "member");
    const found = (await searchPeople(db, name.toLowerCase())).people.map((p) => p.email);
    expect(found.sort()).toEqual([inside.email, owner.email].sort());
  });
});
