import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { newId } from "@dembrane/core";
import { createDb, createTestDatabase } from "@dembrane/db";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { FilesystemStorage } from "@dembrane/storage";
import postgres from "postgres";
import { checkImages } from "../src/attachments";
import { limitedAgentTicket, raiseTicket, reportFeedback } from "../src/customer";
import { STAFF_VIEWER, type TicketScope, type ViewerFacts } from "../src/model";
import type { ReplyEmail } from "../src/reply-email";
import {
  getTicketUnchecked,
  openTicket,
  orgTickets,
  postMessage,
  resolveTicket,
} from "../src/service";
import { staffOpen } from "../src/staff";
import { grantSupport } from "./support-agent";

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
    const url = await createTestDatabase(admin as string, dbName);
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

  test("resolving ends the ticket's offer of workspace access, however it is resolved", async () => {
    const orgId = await newOrg();
    const ws = newId();
    const billing = newId();
    await sql`insert into billing_account (id) values (${billing})`;
    await sql`insert into workspace (id, org_id, billing_account_id, name)
      values (${ws}, ${orgId}, ${billing}, 'W')`;
    const offering = (subject: string) =>
      openTicket(db, {
        orgId,
        workspaceId: ws,
        scope: "workspace",
        kind: "request",
        source: "app",
        subject,
        body: `${subject}?`,
        openedBy: CUSTOMER,
        by: "requester",
        requesterUserId: CUSTOMER,
        offerAccess: true,
        now: at(0),
      });
    const a = await offering("Resolved");
    const b = await offering("Replied and resolved");
    expect(a.supportAccessUntil).not.toBeNull();
    expect((await resolveTicket(db, { ticketId: a.id, now: at(1) })).supportAccessUntil).toBeNull();
    const replied = await postMessage(db, {
      ticketId: b.id,
      authorUserId: STAFF,
      fromStaff: true,
      body: "Fixed",
      resolve: true,
      now: at(1),
    });
    expect(replied.supportAccessUntil).toBeNull();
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
    expect(replied).toMatchObject({ status: "waiting_on_customer", resolvedAt: null });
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

  test("orgTickets hides internal tickets from account roles", async () => {
    const orgId = await newOrg();
    await customerOpens(orgId, "Export", at(0));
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
    expect(await subjects(colleague(orgId))).toEqual(["Export"]);
    expect(await subjects(customer(orgId))).toEqual(["Export"]);
    expect(await subjects(staff)).toEqual(["Internal", "Export"]);
    expect(await subjects(staff, "account")).toEqual(["Export"]);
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
    expect(await replying).toMatchObject({ status: "waiting_on_customer", resolvedAt: null });
  });

  const refusal = (p: Promise<unknown>) =>
    p.then(
      () => "answered",
      (err: { code?: string }) => err.code,
    );
  const oneImage = () => ({
    storage: new FilesystemStorage(mkdtempSync(join(tmpdir(), "replay-")), "http://files.test"),
    images: checkImages([new File(["x"], "shot.png", { type: "image/png" })]),
  });

  test("a resend under one message id that changes what it does is refused, not answered with the first", async () => {
    const opened = await customerOpens(await newOrg(), "Replay", at(0));
    const id = newId();
    const note = {
      ticketId: opened.id,
      authorUserId: STAFF,
      fromStaff: true,
      body: "Same words",
      visibility: "internal_note" as const,
      id,
      now: at(1),
    };
    await postMessage(db, note);
    const changed = [{ visibility: "public" as const }, { resolve: true }, { attach: oneImage() }];
    for (const change of changed)
      expect([change, await refusal(postMessage(db, { ...note, ...change }))]).toEqual([
        change,
        "support.duplicate_id",
      ]);
    expect(await refusal(postMessage(db, note))).toBe("answered");
    const kept = await getTicketUnchecked(db, opened.id);
    expect(kept?.messages.map((m) => m.visibility)).toEqual(["public", "internal_note"]);
    expect(kept?.messages[1]?.id).toBe(id);
    expect(kept?.status).toBe("waiting_on_dembrane");
  });

  test("a resend asking to resolve matches once the ticket is resolved; one without never undoes it", async () => {
    const opened = await customerOpens(await newOrg(), "Resolve", at(0));
    const answer = {
      ticketId: opened.id,
      authorUserId: STAFF,
      fromStaff: true,
      body: "Done",
      id: newId(),
      now: at(1),
    };
    await postMessage(db, { ...answer, resolve: true });
    expect(await refusal(postMessage(db, { ...answer, resolve: true }))).toBe("answered");
    expect((await postMessage(db, answer)).status).toBe("resolved");
    const plain = { ...answer, id: newId(), body: "Also", now: at(2) };
    await postMessage(db, plain);
    await resolveTicket(db, { ticketId: opened.id, now: at(3) });
    expect(await refusal(postMessage(db, { ...plain, resolve: true }))).toBe("answered");
    expect((await getTicketUnchecked(db, opened.id))?.messages).toHaveLength(3);
  });

  test("a raise resent under one id with another place, kind, category or images is refused", async () => {
    const orgId = await newOrg();
    const [wsA, wsB, billing] = [newId(), newId(), newId()];
    await sql`insert into billing_account (id) values (${billing})`;
    await sql`insert into workspace (id, org_id, billing_account_id, name) values
      (${wsA}, ${orgId}, ${billing}, 'A'), (${wsB}, ${orgId}, ${billing}, 'B')`;
    const raise = {
      id: newId(),
      orgId,
      workspaceId: wsA,
      scope: "workspace" as const,
      kind: "request" as const,
      source: "app" as const,
      subject: "Export fails",
      body: "It spins",
      openedBy: CUSTOMER,
      by: "requester" as const,
      requesterUserId: CUSTOMER,
      suggestedCategory: "problem" as const,
      now: at(0),
    };
    const first = await openTicket(db, raise);
    const changed = [
      { workspaceId: wsB },
      { scope: "unplaced" as const, workspaceId: null },
      { kind: "feedback" as const },
      { suggestedCategory: "idea" as const },
      { attach: oneImage() },
    ];
    for (const change of changed)
      expect([change, await refusal(openTicket(db, { ...raise, ...change }))]).toEqual([
        change,
        "support.duplicate_id",
      ]);
    expect((await openTicket(db, raise)).messages).toEqual(first.messages);
    expect(await getTicketUnchecked(db, raise.id)).toMatchObject({
      workspaceId: wsA,
      kind: "request",
      suggestedCategory: "problem",
    });
  });

  /** A send under one client id held open in its transaction while a second send of it starts. */
  const racedSends = async (secondBody: string) => {
    const opened = await customerOpens(await newOrg(), "Images", at(0));
    const id = newId();
    const root = mkdtempSync(join(tmpdir(), "race-"));
    const files = new FilesystemStorage(root, "http://files.test");
    const send = (k: typeof db, body: string) =>
      postMessage(k, {
        ticketId: opened.id,
        authorUserId: CUSTOMER,
        fromStaff: false,
        body,
        now: at(1),
        id,
        attach: {
          storage: files,
          images: checkImages([new File([body], "shot.png", { type: "image/png" })]),
        },
      });
    const { promise: held, resolve: hold } = Promise.withResolvers<void>();
    const { promise: gate, resolve: commit } = Promise.withResolvers<void>();
    const first = db.transaction(async (tx) => {
      await send(tx as unknown as typeof db, "See the image");
      hold();
      await gate;
    });
    await held;
    const second = send(db, secondBody).catch((err: unknown) => err);
    while (!(await lockWaiters()).length) await Bun.sleep(10);
    commit();
    await first;
    const outcome = await second;
    const kept = (await getTicketUnchecked(db, opened.id))?.messages.find((m) => m.id === id);
    const stored = readdirSync(join(root, "support", opened.id, id), { recursive: true })
      .map(String)
      .filter((f) => f.endsWith(".png"));
    return { outcome, kept, files, stored };
  };

  test("an edited resend racing its first send leaves the first one's image in place", async () => {
    const { outcome, kept, files, stored } = await racedSends("Another text");
    expect((outcome as { code?: string }).code).toBe("support.duplicate_id");
    const key = kept?.attachments[0]?.key as string;
    expect(await (await files.get(key))?.text()).toBe("See the image");
    expect(stored).toHaveLength(1);
  });

  test("a resend that loses the race to its first send keeps none of its own uploads", async () => {
    const { outcome, kept, stored } = await racedSends("See the image");
    expect((outcome as { messages: { id: string }[] }).messages.at(-1)?.id).toBe(kept?.id);
    expect(stored).toHaveLength(1);
    expect(kept?.attachments).toHaveLength(1);
  });

  // The default assignee: a staff member by email, as the deployment names them.
  const notices = (email: string | null): ReplyEmail => ({
    jobs: { enqueue: async () => {} },
    dashboardUrl: "https://dash.test",
    content: "full",
    defaultAssigneeEmail: email,
  });
  const userWith = async (o: { email: string; staff?: boolean; status?: string }) => {
    const id = newId();
    const [role] = o.staff
      ? await sql`insert into directus_roles (id, name) values (${newId()}, 'Administrator')
          returning id`
      : [null];
    await sql`insert into directus_users (id, email, role, status)
      values (${id}, ${o.email}, ${role?.id ?? null}, ${o.status ?? "active"})`;
    if (o.staff) await grantSupport(sql, id);
    return id;
  };
  const tag = () => newId().slice(-12);
  const opensWith = async (n: ReplyEmail) =>
    (
      await openTicket(db, {
        orgId: await newOrg(),
        scope: "account",
        kind: "request",
        source: "accounts",
        subject: "Seats",
        body: "How many?",
        openedBy: CUSTOMER,
        by: "requester",
        requesterUserId: CUSTOMER,
        now: at(0),
        notices: n,
      })
    ).assigneeUserId;

  test("a ticket opened without an assignee goes to the active staff member with the default email", async () => {
    const t = tag();
    const anne = await userWith({ email: `Anne-${t}@Example.test`, staff: true });
    expect(await opensWith(notices(`anne-${t}@example.test`))).toBe(anne);
    expect(await opensWith(notices(null))).toBeNull();
  });

  test("an unknown, suspended or non-staff default email leaves it unassigned", async () => {
    const t = tag();
    await userWith({ email: `gone-${t}@example.test`, staff: true, status: "suspended" });
    await userWith({ email: `cust-${t}@example.test` });
    for (const email of [
      `nobody-${t}@example.test`,
      `gone-${t}@example.test`,
      `cust-${t}@example.test`,
    ])
      expect(await opensWith(notices(email))).toBeNull();
  });

  test("an administrator without a current support write grant cannot receive cases by default", async () => {
    const email = `limited-${tag()}@example.test`;
    const who = await userWith({ email, staff: true });
    const d = notices(email);
    await sql`update staff_policy_grant set revoked_at=now(),revoked_reason='removed'
      where app_user_id in (select id from app_user where directus_user_id=${who})`;
    expect(await opensWith(d)).toBeNull();
    await grantSupport(sql, who, "read");
    expect(await opensWith(d)).toBeNull();
  });

  test("the default applies to app, feedback, assistant, staff and accounts sources", async () => {
    const t = tag();
    const anne = await userWith({ email: `anne-${t}@example.test`, staff: true });
    const n = notices(`anne-${t}@example.test`);
    const customerEmail = `ada-${t}@example.test`;
    const ada = await userWith({ email: customerEmail });
    const who = { appUserId: null, directusUserId: ada };
    const access = new Access(new DrizzleAccessStore(db));
    const opened = [
      await raiseTicket(db, access, who, {
        workspaceId: null,
        kind: "request",
        subject: "Export fails",
        body: "It spins",
        suggestedCategory: null,
        pageUrl: null,
        now: at(1),
        notices: n,
      }),
      await reportFeedback(db, access, who, {
        category: "idea",
        message: "Dark mode",
        workspaceId: null,
        projectId: null,
        pageUrl: null,
        client: null,
        now: at(1),
        notices: n,
      }),
      await limitedAgentTicket(
        db,
        new RateLimiter(new MemoryRateCounter()),
        n,
      )({
        source: "assistant",
        requesterUserId: ada,
        workspaceId: null,
        title: "Help",
        body: "The assistant could not answer",
        suggestedCategory: null,
        context: {},
        now: at(1),
      }),
      await staffOpen(
        db,
        { appUserId: null, directusUserId: STAFF },
        {
          requesterEmail: customerEmail,
          workspaceId: null,
          internal: false,
          subject: "We saw it fail",
          body: "Want a hand?",
          now: at(1),
        },
        n,
      ),
    ];
    expect(opened.map((x) => [x.source, x.assigneeUserId])).toEqual([
      ["app", anne],
      ["feedback", anne],
      ["assistant", anne],
      ["staff", anne],
    ]);
    expect(await opensWith(n)).toBe(anne);
  });
});
