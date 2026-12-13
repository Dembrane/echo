import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Writable } from "node:stream";
import { newId } from "@dembrane/core";
import { createDb, createTestDatabase } from "@dembrane/db";
import { createLogger } from "@dembrane/observability";
import postgres from "postgres";
import { openTicket, runForwardTickets, type TicketForwarder, ticketOutbox } from "../src";
import { grantSupport } from "./support-agent";

setDefaultTimeout(60_000);

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `support_forward_${process.pid}`;
const NOW = new Date("2026-11-24T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

run("the ticket outbox on Postgres", () => {
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  const logged: Record<string, unknown>[] = [];
  const logger = createLogger(
    { service: "t", release: "r", env: "test", level: "info" },
    new Writable({
      write: (chunk, _e, cb) => {
        for (const line of String(chunk).split("\n").filter(Boolean)) logged.push(JSON.parse(line));
        cb();
      },
    }),
  );

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, dbName);
    database = createDb({ url, poolMax: 4 });
    sql = database.client;
  });

  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  const forward = (refuse: (id: string) => boolean) => {
    const sent: string[] = [];
    const forwarder: TicketForwarder = {
      async post(p) {
        const id = String(p.id);
        sent.push(id);
        return refuse(id) ? { status: 422, text: "unknown source" } : { status: 202, text: "" };
      },
    };
    const deps = {
      outbox: ticketOutbox(database.db),
      forwarder,
      environment: "echo-next",
      dashboardUrl: "https://dash.test",
      content: "full" as const,
      logger,
      clock: () => NOW,
    };
    return { sent, run: () => runForwardTickets(deps) };
  };
  const ticket = async (createdAt: Date) => {
    const id = newId();
    await sql`insert into support_ticket (id, scope, subject, source, forwarded_at, created_at, updated_at)
      values (${id}, 'unplaced', 'Hi', 'app', null, ${createdAt.toISOString()}, ${createdAt.toISOString()})`;
    await sql`insert into support_ticket_message (id, ticket_id, body, created_at)
      values (${newId()}, ${id}, 'Hello', ${createdAt.toISOString()})`;
    return id;
  };
  const forwardedAt = async (table: "support_ticket" | "support_request", id: string) => {
    const at = (await sql`select forwarded_at from ${sql(table)} where id = ${id}`)[0]
      ?.forwarded_at;
    return at ? new Date(at) : null;
  };

  test("a ticket the receiver refuses is stamped and logged, so it never blocks newer tickets", async () => {
    const refused = new Set<string>();
    for (let i = 0; i < 51; i++) refused.add(await ticket(hoursAgo(10 - i / 100)));
    const good = await ticket(hoursAgo(1));
    const { sent, run } = forward((id) => refused.has(id));
    logged.length = 0;
    await run();
    await run();
    expect(sent.filter((id) => id === good)).toEqual([good]);
    expect(await forwardedAt("support_ticket", good)).not.toBeNull();
    for (const id of refused) expect(await forwardedAt("support_ticket", id)).not.toBeNull();
    expect(new Set(sent.filter((id) => refused.has(id)))).toEqual(refused);
    expect(sent).toHaveLength(52);
    const rejections = logged.filter((l) => l.signal === "support.ticket_forward_rejected");
    expect(rejections.map((l) => l.id).sort()).toEqual([...refused].sort());
    // The runbook alerts on this signal at ERROR, with the receiver's status beside it.
    expect(new Set(rejections.map((l) => [l.severity, l.status].join(" ")))).toEqual(
      new Set(["ERROR 422"]),
    );
  });

  test("support requests the previous release wrote during the rollout become tickets and reach sam once", async () => {
    await sql`update support_ticket set forwarded_at = now() where forwarded_at is null`;
    const org = newId();
    const billing = newId();
    const [live, gone] = [newId(), newId()];
    await sql`insert into org (id, name) values (${org}, 'Acme')`;
    await sql`insert into billing_account (id, org_id, tier) values (${billing}, ${org}, 'free')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id) values
      (${live}, 'Live', ${org}, ${billing})`;
    await sql`insert into workspace (id, name, org_id, billing_account_id, deleted_at) values
      (${gone}, 'Gone', ${org}, ${billing}, now())`;
    const host = newId();
    const [project, chat] = [newId(), newId()];
    const request = async (o: {
      hours: number;
      source: string;
      message: string | null;
      workspace?: string | null;
      user?: string | null;
      status?: string;
      forwarded?: boolean;
    }) => {
      const id = newId();
      await sql`insert into support_request (id, created_at, source, directus_user_id, workspace_id,
          project_id, chat_id, page_context, message, status, forwarded_at)
        values (${id}, ${hoursAgo(o.hours).toISOString()}, ${o.source}, ${o.user === undefined ? host : o.user},
          ${o.workspace ?? null}, ${project}, ${chat}, 'On the Report page', ${o.message},
          ${o.status ?? "new"}, ${o.forwarded ? NOW.toISOString() : null})`;
      return id;
    };
    const dashboard = await request({
      hours: 2,
      source: "dashboard",
      workspace: live,
      message: "Issue report from the dashboard\n\nMessage:\nExport fails",
    });
    const assistant = await request({
      hours: 1,
      source: "assistant",
      workspace: gone,
      user: "not-a-user-id",
      message: "Can I export the report as PDF?",
    });
    const old = await request({ hours: 30, source: "dashboard", message: "Old" });
    const sent = await request({ hours: 1, source: "dashboard", message: "Sent", forwarded: true });
    const handled = await request({
      hours: 1,
      source: "dashboard",
      message: "Done",
      status: "done",
    });

    const { sent: posted, run } = forward(() => false);
    await run();
    await run();

    expect(posted.sort()).toEqual([dashboard, assistant].sort());
    const tickets =
      await sql`select t.id, t.kind, t.scope, t.source, t.status, t.org_id, t.workspace_id,
        t.requester_user_id, t.subject, t.context, t.created_at, m.body, m.author_user_id
      from support_ticket t join support_ticket_message m on m.ticket_id = t.id
      where t.id in ${sql([dashboard, assistant, old, sent, handled])} order by t.created_at`;
    expect(tickets.map((t) => ({ ...t, created_at: new Date(t.created_at) }) as unknown)).toEqual([
      {
        id: dashboard,
        kind: "request",
        scope: "workspace",
        source: "feedback",
        status: "waiting_on_dembrane",
        org_id: org,
        workspace_id: live,
        requester_user_id: host,
        subject: "Issue report from the dashboard",
        context: { project_id: project, chat_id: chat, page_context: "On the Report page" },
        created_at: hoursAgo(2),
        body: "Issue report from the dashboard\n\nMessage:\nExport fails",
        author_user_id: host,
      },
      {
        id: assistant,
        kind: "request",
        scope: "unplaced",
        source: "assistant",
        status: "waiting_on_dembrane",
        org_id: null,
        workspace_id: null,
        requester_user_id: null,
        subject: "Can I export the report as PDF?",
        context: { project_id: project, chat_id: chat, page_context: "On the Report page" },
        created_at: hoursAgo(1),
        body: "Can I export the report as PDF?",
        author_user_id: null,
      },
    ]);
    for (const id of [dashboard, assistant])
      expect(await forwardedAt("support_request", id)).toEqual(NOW);
    expect(await forwardedAt("support_request", old)).toBeNull();
    expect(await forwardedAt("support_request", handled)).toBeNull();
  });

  test("staff and internal tickets wait for forwarding; account-card tickets are stamped at open", async () => {
    const org = newId();
    await sql`insert into org (id, name) values (${org}, 'Card Org')`;
    const anne = newId();
    const role = newId();
    await sql`insert into directus_roles(id,name) values(${role}, 'Administrator')`;
    await sql`insert into directus_users (id, email,role,status) values (${anne}, 'anne@dembrane.com',${role},'active')`;
    await grantSupport(sql, anne);
    const open = (
      source: "staff" | "accounts",
      scope: "workspace" | "internal" | "account" | "unplaced",
    ) =>
      openTicket(database.db, {
        orgId: scope === "internal" || scope === "unplaced" ? null : org,
        scope,
        kind: scope === "internal" ? "internal" : "request",
        source,
        subject: `${source} ${scope}`,
        body: "Hello",
        openedBy: anne,
        by: source === "staff" ? "staff" : "requester",
        requesterUserId: null,
        now: NOW.toISOString(),
      });
    const staff = await open("staff", "unplaced");
    const internal = await open("staff", "internal");
    const staffCard = await open("staff", "account");
    const customerCard = await open("accounts", "account");
    const publicId = await ticket(hoursAgo(4));
    await sql`update support_ticket set assignee_user_id = ${anne} where id in (${staff.id},${publicId})`;
    expect(await forwardedAt("support_ticket", staff.id)).toBeNull();
    expect(await forwardedAt("support_ticket", internal.id)).toBeNull();
    expect(await forwardedAt("support_ticket", staffCard.id)).toEqual(NOW);
    expect(await forwardedAt("support_ticket", customerCard.id)).toEqual(NOW);
    // An old writer or a missing stamp must not forward account records.
    await sql`update support_ticket set forwarded_at=null where id in (${staffCard.id},${customerCard.id})`;
    const pending = (await ticketOutbox(database.db).unforwarded(1000)).filter((r) =>
      [staff.id, internal.id, staffCard.id, customerCard.id].includes(r.id),
    );
    const rows = pending.map((r) => [r.id, r.source, r.assigneeEmail]);
    expect(rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual(
      [
        [staff.id, "staff", null],
        [internal.id, "staff", null],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    const outbox = ticketOutbox(database.db);
    const assigned = (await outbox.unforwarded(1000, "full")).find((r) => r.id === publicId);
    expect(assigned).toMatchObject({
      subject: "Hi",
      body: "Hello",
      assigneeEmail: "anne@dembrane.com",
    });
    const pointer = (await outbox.unforwarded(1000, "pointer")).find((r) => r.id === publicId);
    expect(pointer).toMatchObject({ subject: "", body: "", assigneeEmail: null });
    await sql`update staff_policy_grant set revoked_at=now(),revoked_reason='left support'
      where app_user_id in (select id from app_user where directus_user_id=${anne})`;
    const again = (await ticketOutbox(database.db).unforwarded(1000)).find(
      (r) => r.id === publicId,
    );
    expect(again?.assigneeEmail).toBeNull();
  });

  test("an erased opening message is never replaced with an internal note or a later reply", async () => {
    const id = await ticket(hoursAgo(6));
    await sql`update support_ticket_message set body='private', visibility='internal_note' where ticket_id=${id}`;
    await sql`insert into support_ticket_message(id,ticket_id,body,created_at)
      values(${newId()},${id},'subsequent customer reply',${hoursAgo(5).toISOString()})`;
    const row = (await ticketOutbox(database.db).unforwarded(1000)).find((t) => t.id === id);
    expect(row?.body).toBe("");
  });

  test("one run adopts at most 50 support requests; the next run takes the rest", async () => {
    const ids = Array.from({ length: 51 }, () => newId());
    for (const [i, id] of ids.entries())
      await sql`insert into support_request (id, created_at, source, message, status)
        values (${id}, ${new Date(hoursAgo(2).getTime() + i * 1000).toISOString()}, 'dashboard', 'Stuck', 'new')`;
    const outbox = ticketOutbox(database.db);
    expect(await outbox.adoptRequests(NOW)).toBe(50);
    expect(await outbox.adoptRequests(NOW)).toBe(1);
    const adopted = await sql`select id from support_ticket where id in ${sql(ids)}`;
    expect(adopted).toHaveLength(51);
  });
});
