import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore, MemoryStaffAudit } from "@dembrane/access";
import {
  type ConversationsDeps,
  conversationRoutes,
  mergeConversationAudio,
} from "@dembrane/conversations";
import { newId, PlatformError } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import {
  type AudioInactivityDeps,
  type AudioInactivityMode,
  addDays,
  amsterdamDay,
  audioInactivityDue,
  audioInactivityRoutes,
  audioInactivityWorker,
  lastActivity,
  runAudioInactivity,
  sendNotice,
} from "@dembrane/destruction";
import type { Env, Signed } from "@dembrane/http";
import { type MailMessage, MemoryMailer, withRecipientAllowlist } from "@dembrane/mail";
import { createLogger, initTracing } from "@dembrane/observability";
import { installQueueSchema, Queue } from "@dembrane/queue";
import { Hono } from "hono";
import postgres from "postgres";
import { createChunk } from "../../../packages/conversations/src/chunks";
import { currentChunkHash, planFinal } from "../../../packages/conversations/src/pipeline/final";
import { recipientList } from "../../../packages/destruction/src/audio/recipients";
import { unfinished } from "../../../packages/destruction/src/schedule";
import {
  ago,
  type Conversation,
  conversation,
  type Org,
  organisation,
  type Person,
  person,
  project,
  type Sql,
  stores,
} from "./destruction-fixture";

// Audio deletion after inactivity end to end: the daily run, the email, keeping and the API,
// against real tables and a real directory standing in for the bucket.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const DB = `audio_inactivity_${process.pid}`;

const logs: Record<string, unknown>[] = [];
const logger = createLogger(
  { service: "t", release: "r", env: "test", level: "info" },
  new Writable({
    write: (chunk, _e, cb) => {
      logs.push(JSON.parse(String(chunk)));
      cb();
    },
  }),
);

interface Sent {
  readonly orgId: string;
  readonly userId: string;
}

run("audio deletion after inactivity", () => {
  setDefaultTimeout(120_000);
  let url = "";
  let database: ReturnType<typeof createDb>;
  let sql: Sql;
  const s = stores();
  let anne: Person;
  let bram: Person;
  let mo: Person;
  let sam: Person & { isStaff: false };
  let town: Org;
  const byId = new Map<string, Signed>();
  const staffAudit = new MemoryStaffAudit();
  let mailer = new MemoryMailer();
  let queued: Sent[] = [];
  /** Moved forward by a test that waits for a date. */
  let clock: Date | null = null;
  const now = () => clock ?? new Date();
  const today = () => amsterdamDay(now());

  const deps = (over: Partial<AudioInactivityDeps> = {}): AudioInactivityDeps => ({
    db: database.db,
    audio: s.audio,
    audioPaths: s.audioPaths,
    logger,
    mode: "execute",
    since: "2000-01-01",
    backupRetentionDays: 7,
    now,
    ...over,
  });
  const daily = (over: Partial<AudioInactivityDeps> = {}) =>
    runAudioInactivity(deps(over), async (_tx, p) => {
      queued.push(p);
    });
  const sender = () => ({ mailer, dashboardUrl: "http://dashboard.test" });
  /** What the queue would do with the emails queued so far. */
  const deliver = async (over: Partial<AudioInactivityDeps> = {}) => {
    for (const p of queued) await sendNotice(deps(over), sender(), p);
  };
  const noticeAndEmail = async () => {
    await daily();
    await deliver();
  };

  const app = (mode: AudioInactivityMode = "execute") => {
    const access = new Access(new DrizzleAccessStore(database.db));
    const h = new Hono<Env>();
    h.use(async (c, next) => {
      c.set("requestId", "test");
      c.set("principal", byId.get(c.req.header("x-as") ?? "") ?? null);
      await next();
    });
    h.onError((err, c) => {
      if (err instanceof PlatformError)
        return c.json({ code: err.code, detail: err.message }, err.status as 400);
      throw err;
    });
    h.route(
      "/",
      audioInactivityRoutes({
        db: database.db,
        access,
        accessStore: new DrizzleAccessStore(database.db),
        staffAudit,
        mode,
        since: "2000-01-01",
        now,
      }),
    );
    h.route(
      "/",
      conversationRoutes({
        db: database.db,
        access,
        logger,
        now,
        settings: {},
      } as unknown as ConversationsDeps),
    );
    return h;
  };
  const call = async (who: Person, method: string, path: string, mode?: AudioInactivityMode) => {
    const res = await app(mode).request(path, {
      method,
      headers: { "x-as": who.directusUserId, "content-type": "application/json" },
      ...(method === "POST" &&
        path.endsWith("/retranscribe") && {
          body: JSON.stringify({ new_conversation_name: "Opnieuw" }),
        }),
    });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  };

  /** A project whose last activity was `days` ago, with one recorded conversation. */
  const idleProject = async (name: string, days = 40, workspace = town.workspace) => {
    const id = await project(sql, workspace, anne, name);
    const c = await conversation(sql, s, id, { recordedDaysAgo: days });
    await dateProject(id, days);
    return { id, c };
  };
  const dateProject = async (id: string, days: number) => {
    await sql`update project set created_at = ${ago(days)}, updated_at = ${ago(days)}
      where id = ${id}`;
    await sql`update project_tag set created_at = ${ago(days)}, updated_at = ${ago(days)}
      where project_id = ${id}`;
  };
  interface Row {
    readonly status: string;
    readonly cancel_reason: string | null;
    readonly delete_on: string;
    readonly emailed_at: string | null;
  }
  const notices = async (projectId: string): Promise<Row[]> => [
    ...(await sql<Row[]>`select status, cancel_reason, delete_on::text as delete_on, emailed_at
      from audio_inactivity_notice where project_id = ${projectId} order by noticed_at, id`),
  ];
  const open = async (projectId: string) =>
    (await notices(projectId)).filter((n) => n.status === "noticed" || n.status === "deleting");

  const keysOf = async (id: string) => {
    const out: string[] = [];
    for await (const o of s.audio.list("")) if (o.key.includes(id)) out.push(o.key);
    return out;
  };
  const allKeys = async () => {
    const out: string[] = [];
    for await (const o of s.audio.list("")) out.push(o.key);
    return out.sort();
  };
  const paths = async (id: string) =>
    (
      await sql<{ path: string | null }[]>`
        select path from conversation_chunk where conversation_id = ${id}
        union all select merged_audio_path from conversation where id = ${id}`
    ).filter((r) => r.path);
  const gone = async (c: Conversation) => {
    expect(await keysOf(c.id)).toEqual([]);
    expect(await paths(c.id)).toEqual([]);
  };
  const intact = async (c: Conversation) => {
    expect((await keysOf(c.id)).length).toBeGreaterThan(0);
    expect((await paths(c.id)).length).toBeGreaterThan(0);
  };
  /** Sets the clock to a moment on that Amsterdam day. */
  const onDay = (day: string) => {
    clock = new Date(`${day}T13:00:00Z`);
  };
  const state = async () =>
    JSON.stringify([
      await sql`select json_agg(p order by p.id) as v from project p`,
      await sql`select json_agg(c order by c.id) as v from conversation c`,
      await sql`select json_agg(k order by k.id) as v from conversation_chunk k`,
      await sql`select count(*) from audio_inactivity_notice`,
      await sql`select count(*) from audio_inactivity_copy`,
      await sql`select count(*) from audio_inactivity_state`,
      await sql`select count(*) from destruction_record`,
      await sql`select count(*) from audit_event`,
      await allKeys(),
    ]);

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.unsafe(`create database ${DB}`);
    await a.end();
    url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${DB}`;
    await migrate(url, { appEnv: "test" });
    await installQueueSchema(url);
    database = createDb({ url, poolMax: 8 });
    sql = database.client as unknown as Sql;
    // Notices wait until the audit trail is 30 days old.
    await sql`insert into audit_event (id, event_id, occurred_at, actor_kind, action, result,
        status, host, application)
      values (${newId()}, ${newId()}, ${ago(200)}, 'system', 'audit.purge', 'ok', 200, 'api',
        'echo')`;
    anne = await person(sql, "Anne Admin");
    bram = await person(sql, "Bram Beheer");
    mo = await person(sql, "Mo Member");
    sam = await person(sql, "Sam Staff");
    await sql`update directus_users set language = 'nl-NL' where id = ${bram.directusUserId}`;
    for (const p of [anne, bram, mo]) byId.set(p.directusUserId, p);
    byId.set(sam.directusUserId, { ...sam, isStaff: true } as Signed);
  });

  // Each test has an organisation of its own and nothing else open.
  beforeEach(async () => {
    clock = null;
    queued = [];
    mailer = new MemoryMailer();
    logs.length = 0;
    const ours = await sql<{ tablename: string }[]>`select tablename from pg_tables
      where schemaname = 'public' and tablename like 'audio\_%'`;
    await sql.unsafe(`truncate ${ours.map((t) => t.tablename).join(", ")} cascade`);
    await sql`update project set deleted_at = now() where deleted_at is null`;
    town = await organisation(sql, s, "Gemeente Voorbeeldstad", [
      [anne, "owner"],
      [bram, "admin"],
      [mo, "member"],
    ]);
  });

  afterAll(async () => {
    await database.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.end();
  });

  test("report mode changes nothing in the database, the bucket or the mail", async () => {
    const { id } = await idleProject("Kade");
    const before = await state();
    const out = await daily({ mode: "report" });
    expect(out).toMatchObject({ found: 1, noticed: 0, deleted: 0 });
    expect(await daily({ mode: "off" })).toMatchObject({ found: 0 });
    await deliver({ mode: "report" });
    expect(await state()).toBe(before);
    expect(queued).toEqual([]);
    expect(mailer.sent).toEqual([]);
    const line = logs.find((l) => l.signal === "audio.inactivity.report");
    expect(line).toMatchObject({ orgId: town.org, projects: 1, projectIds: [id] });
    expect(JSON.stringify(logs)).not.toContain("Kade");
  });

  test("nothing is noticed or deleted before the start day", async () => {
    const { id, c } = await idleProject("Kade");
    await daily({ since: addDays(today(), 1) });
    expect(await notices(id)).toEqual([]);

    // A notice from before the start day was moved: closed, never acted on.
    await noticeAndEmail();
    const [first] = await open(id);
    onDay(first?.delete_on as string);
    // A moved start day starts every notice again.
    await daily({ since: today() });
    expect((await notices(id))[0]).toMatchObject({
      status: "cancelled",
      cancel_reason: "restarted",
    });
    await intact(c);
  });

  test("one email an organisation to its owners and admins, in their language", async () => {
    const a = await idleProject("Kade");
    const b = await idleProject("Plein");
    const fresh = await idleProject("Markt", 29);
    await daily();
    await daily();
    expect(queued.map((q) => q.userId).sort()).toEqual([anne.appUserId, bram.appUserId].sort());
    await deliver();
    await deliver();
    expect(mailer.sent).toHaveLength(2);
    const to = (p: string) => mailer.sent.find((m) => String(m.to).startsWith(p)) as MailMessage;
    const [n] = await open(a.id);
    expect(n?.delete_on).toBe(addDays(today(), 31));
    for (const m of mailer.sent) {
      expect(m.text).toContain("Kade");
      expect(m.text).toContain("Plein");
      expect(m.text).not.toContain("Markt");
      expect(m.text).toContain(`/audio/${b.id}`);
      expect(m.replyTo?.email).toBe("support@dembrane.com");
    }
    expect(to("anne").subject).toStartWith("We will delete the audio");
    expect(to("anne").text).toContain("Hi Anne,");
    expect(to("bram").subject).toStartWith("We verwijderen de audio");
    expect(to("bram").text).toContain("Hoi Bram,");
    expect(await notices(fresh.id)).toEqual([]);
  });

  test("deletes on the day and not before; the text stays and it is recorded", async () => {
    const { id, c } = await idleProject("Kade");
    await noticeAndEmail();
    const [n] = await open(id);
    const [before] = await sql`select updated_at, summary, merged_transcript from conversation
      where id = ${c.id}`;

    onDay(addDays(n?.delete_on as string, -1));
    expect(await daily()).toMatchObject({ deleted: 0 });
    await intact(c);

    onDay(n?.delete_on as string);
    expect(await daily()).toMatchObject({ deleted: 1, noticed: 0 });
    await gone(c);
    const [after] = await sql`select updated_at, summary, merged_transcript from conversation
      where id = ${c.id}`;
    expect(after).toEqual(before as never);
    const [text] = await sql`select count(*)::int as n from conversation_chunk
      where conversation_id = ${c.id} and transcript is not null`;
    expect(text?.n).toBe(2);
    const [record] = await sql`select * from destruction_record where object_id = ${c.id}`;
    expect(record).toMatchObject({
      object_type: "audio",
      status: "destroyed",
      org_id: town.org,
      workspace_id: town.workspace,
      executor: "schedule",
    });
    const [audit] = await sql`select item_count from audit_event
      where action = 'deletion.destroy' and org_id = ${town.org}`;
    expect(audit?.item_count).toBe(1);
    expect(await notices(id)).toMatchObject([{ status: "deleted" }]);
    expect(await daily()).toMatchObject({ deleted: 0, noticed: 0 });

    const status = await call(anne, "GET", `/api/v2/projects/${id}/audio`);
    expect(status.data).toMatchObject({ state: "deleted", deleted_on: today() });
    const content = await call(anne, "GET", `/api/conversations/${c.id}/content`);
    expect(content.status).toBe(404);
    expect(content.data).toMatchObject({
      code: "conversation.audio_deleted",
      detail: `The audio was deleted on ${today()}`,
    });
    const part = await call(
      anne,
      "GET",
      `/api/conversations/${c.id}/chunks/${c.chunks[0]}/content`,
    );
    expect(part.data.code).toBe("conversation.audio_deleted");
    const again = await call(anne, "POST", `/api/conversations/${c.id}/retranscribe`);
    expect(JSON.stringify(again.data)).toContain("The audio was deleted on");
    const view = await call(anne, "GET", `/api/v2/bff/conversations/${c.id}`);
    expect(view.data.retranscribe_blocked).toBe("audio_deleted");
    expect(view.data.audio_deleted_at).toBeTruthy();
  });

  test("activity on the day before deletion keeps the audio and starts the clock again", async () => {
    const { id, c } = await idleProject("Kade");
    await noticeAndEmail();
    const [n] = await open(id);
    const eve = addDays(n?.delete_on as string, -1);
    onDay(eve);
    const chat = newId();
    await sql`insert into project_chat (id, project_id, name) values (${chat}, ${id}, 'Vraag')`;
    await sql`insert into project_chat_message (id, project_chat_id, message_from, text,
        date_created)
      values (${newId()}, ${chat}, 'user', 'Wat zei men over de kade?', ${now().toISOString()})`;

    onDay(n?.delete_on as string);
    queued = [];
    expect(await daily()).toMatchObject({ deleted: 0, cancelled: 1, noticed: 0 });
    expect(await notices(id)).toMatchObject([{ status: "cancelled", cancel_reason: "activity" }]);
    await intact(c);

    onDay(addDays(eve, 30));
    expect(await daily()).toMatchObject({ noticed: 0 });
    onDay(addDays(eve, 31));
    expect(await daily()).toMatchObject({ noticed: 1 });
    expect((await open(id))[0]?.delete_on).toBe(addDays(eve, 62));
  });

  test("activity found while an email waits keeps the project out of it", async () => {
    const a = await idleProject("Kade");
    const b = await idleProject("Plein");
    await daily();
    await sql`update project set updated_at = now() where id = ${a.id}`;
    await deliver();
    expect(mailer.sent[0]?.text).not.toContain("Kade");
    expect(mailer.sent[0]?.text).toContain("Plein");
    expect(await notices(a.id)).toMatchObject([{ cancel_reason: "activity" }]);
    expect(await open(b.id)).toHaveLength(1);
  });

  test("background work does not count as activity, and a person's work does", async () => {
    const { id, c } = await idleProject("Kade");
    const day = async () => (await lastActivity(sql, [id])).get(id) as Date;
    const before = await day();
    const audit = (kind: string, action: string) =>
      sql`insert into audit_event (id, event_id, occurred_at, actor_kind, action, result, status,
          host, application, project_id)
        values (${newId()}, ${newId()}, now(), ${kind}, ${action}, 'ok', 200, 'api', 'echo', ${id})`;
    // The trail begins: from here an edit counts by who did it, not by the row's date.
    await sql`insert into audit_event (id, event_id, occurred_at, actor_kind, action, result,
        status, host, application)
      values (${newId()}, ${newId()}, ${ago(200)}, 'system', 'audit.purge', 'ok', 200, 'api',
        'echo')`;
    // A job rewrites the conversation, retries a transcript and reports on itself.
    await sql`update conversation set updated_at = now(), summary = 'Nieuw' where id = ${c.id}`;
    await sql`insert into processing_status (conversation_id, event, timestamp)
      values (${c.id}, 'summarised', now())`;
    await audit("system", "conversation.summarize");
    await audit("user", "conversation.summary_view");
    await audit("user", "project.audio_keep_undo");
    await audit("participant", "conversation.update");
    expect(await day()).toEqual(before);

    await audit("user", "conversation.update");
    expect((await day()).getTime()).toBeGreaterThan(before.getTime());
  });

  test("an objection keeps the audio, and undoing it starts a new notice", async () => {
    const { id, c } = await idleProject("Kade");
    await noticeAndEmail();
    const [n] = await open(id);
    const path = `/api/v2/projects/${id}/audio`;
    expect((await call(mo, "GET", path)).data).toMatchObject({
      state: "scheduled",
      delete_on: n?.delete_on,
      can_keep: false,
    });
    expect((await call(mo, "POST", `${path}/keep`)).status).toBe(403);
    expect((await call(bram, "POST", `${path}/keep`)).data).toMatchObject({
      state: "kept",
      can_keep: true,
    });
    onDay(n?.delete_on as string);
    expect(await daily()).toMatchObject({ deleted: 0, noticed: 0 });
    await intact(c);

    queued = [];
    expect((await call(anne, "DELETE", `${path}/keep`)).data).toMatchObject({ state: "automatic" });
    expect(await daily()).toMatchObject({ deleted: 0, noticed: 1 });
    expect((await open(id))[0]?.delete_on).toBe(addDays(today(), 31));
    await intact(c);
  });

  test("staff keep on someone's behalf and exempt a whole organisation", async () => {
    const a = await idleProject("Kade");
    const b = await idleProject("Plein");
    await noticeAndEmail();
    staffAudit.entries.length = 0;
    expect((await call(anne, "PUT", `/api/v2/admin/orgs/${town.org}/audio-exemption`)).status).toBe(
      403,
    );
    expect((await call(sam, "POST", `/api/v2/admin/projects/${a.id}/audio/keep`)).status).toBe(200);
    expect((await call(sam, "PUT", `/api/v2/admin/orgs/${town.org}/audio-exemption`)).status).toBe(
      200,
    );
    expect(staffAudit.entries.map((e) => e.action)).toEqual([
      "project.audio_keep",
      "org.audio_exemption_set",
    ]);
    expect(await notices(a.id)).toMatchObject([{ cancel_reason: "kept" }]);
    expect(await notices(b.id)).toMatchObject([{ cancel_reason: "exempt" }]);
    expect((await call(anne, "GET", `/api/v2/projects/${b.id}/audio`)).data.state).toBe("off");
    onDay(addDays(today(), 40));
    expect(await daily()).toMatchObject({ deleted: 0, noticed: 0 });
    await intact(a.c);
    await intact(b.c);
  });

  test("a failed email never starts the 30 days", async () => {
    const { id, c } = await idleProject("Kade");
    await daily();
    const broken = {
      mailer: {
        send: async () => {
          throw new Error("mail is down");
        },
      },
      dashboardUrl: "http://dashboard.test",
    };
    for (const p of queued) await expect(sendNotice(deps(), broken, p)).rejects.toThrow("down");
    expect((await open(id))[0]?.emailed_at).toBeNull();
    const first = today();

    // The same email is queued again each day, without a new notice.
    queued = [];
    onDay(addDays(first, 40));
    expect(await daily()).toMatchObject({ deleted: 0, cancelled: 0, noticed: 0 });
    expect(queued).toHaveLength(2);
    await intact(c);

    // Sent late: the 30 days count from the day it went.
    onDay(addDays(first, 42));
    await deliver();
    expect((await open(id))[0]?.delete_on).toBe(addDays(first, 73));
  });

  test("an email that cannot be queued leaves no notice", async () => {
    const { id } = await idleProject("Kade");
    await expect(
      runAudioInactivity(deps(), async () => {
        throw new Error("the queue is down");
      }),
    ).rejects.toThrow("queue is down");
    expect(await notices(id)).toEqual([]);
  });

  test("a deletion stopped halfway is finished by the next run, once", async () => {
    const { id, c } = await idleProject("Kade");
    const second = await conversation(sql, s, id, { recordedDaysAgo: 40 });
    await dateProject(id, 40);
    await noticeAndEmail();
    const [n] = await open(id);
    onDay(n?.delete_on as string);
    let deletes = 0;
    const failing = new Proxy(s.audio, {
      get(target, key) {
        if (key === "delete")
          return async (k: string) => {
            if (++deletes > 6) throw new Error("the bucket went away");
            return target.delete(k);
          };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    expect(await daily({ audio: failing })).toMatchObject({ deleted: 0, failed: 1 });
    expect(await notices(id)).toMatchObject([{ status: "deleting" }]);
    expect((await keysOf(c.id)).length + (await keysOf(second.id)).length).toBeGreaterThan(0);

    expect(await daily()).toMatchObject({ deleted: 1, failed: 0, noticed: 0 });
    await gone(c);
    await gone(second);
    const records = await sql`select object_id from destruction_record
      where object_type = 'audio' and object_id in (${c.id}, ${second.id})`;
    expect(records).toHaveLength(2);
    expect(queued).toHaveLength(2);
  });

  test("two workers at once notice, email and delete once", async () => {
    const { id, c } = await idleProject("Kade");
    await Promise.all([daily(), daily()]);
    expect(await notices(id)).toHaveLength(1);
    expect(queued).toHaveLength(2);
    await Promise.all(queued.flatMap((p) => [0, 1].map(() => sendNotice(deps(), sender(), p))));
    expect(mailer.sent).toHaveLength(2);
    const [n] = await open(id);
    onDay(n?.delete_on as string);
    await Promise.all([daily(), daily()]);
    await gone(c);
    expect(await notices(id)).toMatchObject([{ status: "deleted" }]);
    const records = await sql`select 1 from destruction_record where object_id = ${c.id}`;
    expect(records).toHaveLength(1);
  });

  test("the date turns at midnight in Amsterdam", async () => {
    const { id, c } = await idleProject("Kade");
    await noticeAndEmail();
    const [n] = await open(id);
    const day = n?.delete_on as string;
    const midnight = [1, 2]
      .map((h) => new Date(Date.parse(`${day}T00:00:00Z`) - h * 3_600_000))
      .find(
        (d) => amsterdamDay(d) === day && amsterdamDay(new Date(d.getTime() - 1000)) !== day,
      ) as Date;
    clock = new Date(midnight.getTime() - 60_000);
    expect(await daily()).toMatchObject({ deleted: 0 });
    await intact(c);
    clock = new Date(midnight.getTime() + 60_000);
    expect(await daily()).toMatchObject({ deleted: 1 });
    await gone(c);
  });

  test("the recipient list gives metadata only, also without the notice tables", async () => {
    const { id } = await idleProject("Kade");
    await idleProject("Markt", 10);
    const list = await recipientList(sql, new Date());
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      organisation: "Gemeente Voorbeeldstad",
      projects: [{ project_id: id, name: "Kade", recordings: 1 }],
    });
    expect(list[0]?.emails.map((e) => e.name).sort()).toEqual(["Anne Admin", "Bram Beheer"]);
    expect(JSON.stringify(list)).not.toContain("bomen");

    // The list is run on a database that does not have these tables yet. Rolled back.
    const rollback = new Error("rollback");
    let before: unknown;
    await sql
      .begin(async (tx) => {
        await tx`drop table audio_inactivity_notice, audio_inactivity_copy,
          audio_inactivity_file, audio_inactivity_state, audio_keep,
          audio_exemption, audit_event cascade`;
        before = await recipientList(tx as unknown as Sql, new Date());
        throw rollback;
      })
      .catch((err) => {
        if (err !== rollback) throw err;
      });
    expect(before).toEqual(list);
  });

  test("the queue carries the notice email from the daily job to the mail", async () => {
    await idleProject("Kade");
    const tracer = initTracing({ service: "t", release: "r", env: "test", sampleRatio: 0 }).tracer;
    const queue = new Queue(url, logger, tracer, { pollingIntervalMs: 50 });
    const worker = audioInactivityWorker({ ...deps(), ...sender() });
    await queue.start(worker.jobs);
    try {
      await worker.register(queue);
      await queue.run();
      await queue.enqueue(audioInactivityDue, {});
      for (let i = 0; i < 300 && mailer.sent.length < 2; i++) await Bun.sleep(100);
      expect(mailer.sent).toHaveLength(2);
    } finally {
      await queue.stop();
    }
  });

  // ── what the run must survive ─────────────────────────────────────

  /** The bucket, running `act` once at the first call of `method`: the run is then midway. */
  const midway = (method: "delete" | "list", act: () => Promise<void>) => {
    let done = false;
    const once = async () => {
      if (done) return;
      done = true;
      await act();
    };
    return new Proxy(s.audio, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (typeof value !== "function") return value;
        if (key !== method) return value.bind(target);
        if (method === "delete")
          return async (k: string) => {
            await once();
            return target.delete(k);
          };
        return (prefix: string) =>
          (async function* () {
            if (prefix.startsWith("conversation/")) await once();
            yield* target.list(prefix);
          })();
      },
    });
  };
  /** Returns when `work` is over, or stands waiting for a lock. */
  const overOrWaiting = async (work: Promise<unknown>) => {
    let over = false;
    work.then(
      () => {
        over = true;
      },
      () => {
        over = true;
      },
    );
    for (;;) {
      const [waiting] = await sql`select 1 from pg_stat_activity
        where datname = ${DB} and wait_event_type = 'Lock'`;
      if (over || waiting) return;
      await Bun.sleep(5);
    }
  };
  /** Notice, email, and the clock on the day of deletion. */
  const ready = async (projectId: string) => {
    await noticeAndEmail();
    const [n] = await open(projectId);
    onDay(n?.delete_on as string);
    queued = [];
  };
  const upload = (conversationId: string, chunkId: string, key: string) =>
    createChunk(
      { db: database.db, jobs: { enqueue: async () => {} }, now } as never,
      {
        conversationId,
        fileUrl: s.audioPaths.fileUrl(key),
        timestamp: now(),
        source: "PORTAL_AUDIO",
        transcript: "Nieuw stuk.",
      },
      { chunkId },
    );
  const media = (merge: () => Promise<void> = async () => {}) => ({
    merge: async () => {
      await merge();
      return { duration: 10, skipped: [] };
    },
    silences: async () => ({ duration: 10, silences: [] }),
  });
  const merging = (m: ReturnType<typeof media>) =>
    ({ db: database.db, audio: s.audio, audioUrls: s.audioPaths, media: m, now }) as never;
  const joins = async (name: string, role = "admin") => {
    const p = await person(sql, name);
    await sql`insert into org_membership (id, org_id, user_id, role)
      values (${newId()}, ${town.org}, ${p.appUserId}, ${role})`;
    byId.set(p.directusUserId, p);
    return p;
  };
  const records = async (id: string) => [
    ...(await sql<{ status: string }[]>`select status from destruction_record
      where object_type = 'audio' and object_id = ${id}`),
  ];
  const sendTo = async (userId: string, over: Partial<AudioInactivityDeps> = {}) => {
    for (const p of queued.filter((q) => q.userId === userId))
      await sendNotice(deps(over), sender(), p);
  };

  test("new audio after a deletion adds to the old text and length, never over them", async () => {
    const { id, c } = await idleProject("Kade");
    await sql`update conversation set is_finished = true, is_all_chunks_transcribed = true
      where id = ${c.id}`;
    await ready(id);
    expect(await daily()).toMatchObject({ deleted: 1 });

    const part = newId();
    const key = `conversation/${c.id}/chunks/${part}-later.webm`;
    await s.audio.put(key, "later");
    await upload(c.id, part, key);
    const row = async () =>
      (await sql`select duration, merged_transcript from conversation where id = ${c.id}`)[0] as {
        duration: number;
        merged_transcript: string;
      };
    expect(await row()).toMatchObject({
      duration: 95,
      merged_transcript: "Ik wil bomen op de kade.",
    });
    await mergeConversationAudio(merging(media()), c.id, "later");
    expect((await row()).duration).toBe(105);

    const hash = await currentChunkHash({ db: database.db }, c.id);
    const pipeline = { ...(merging(media()) as object), logger } as never;
    expect(await planFinal(pipeline, c.id, hash, {} as never)).toBeNull();

    const view = await call(anne, "GET", `/api/v2/bff/conversations/${c.id}`);
    expect(view.data.audio_deleted_at).toBeTruthy();
    expect(view.data.retranscribe_blocked).toBe("audio_deleted");
    const old = await call(anne, "GET", `/api/conversations/${c.id}/chunks/${c.chunks[0]}/content`);
    expect(old.data.code).toBe("conversation.audio_deleted");
  });

  test("an upload saved while its conversation is being deleted is left whole", async () => {
    const { id, c } = await idleProject("Kade");
    await ready(id);
    const part = newId();
    const key = `conversation/${c.id}/chunks/${part}-later.webm`;
    let saved: Promise<unknown> = Promise.resolve();
    const audio = midway("list", async () => {
      await s.audio.put(key, "later");
      saved = upload(c.id, part, key);
      await overOrWaiting(saved);
    });
    await daily({ audio });
    await saved;
    expect(await s.audio.exists(key)).toBe(true);
    const [chunk] = await sql`select path from conversation_chunk where id = ${part}`;
    expect(chunk?.path).toBe(s.audioPaths.fileUrl(key));
  });

  test("a conversation moved to a project in use during the run keeps its audio", async () => {
    const { id, c } = await idleProject("Kade");
    const second = await conversation(sql, s, id, { recordedDaysAgo: 40 });
    await dateProject(id, 40);
    const busy = await project(sql, town.workspace, anne, "Plein");
    const [first, later] = c.id < second.id ? [c, second] : [second, c];
    await ready(id);
    const audio = midway("delete", async () => {
      await sql`update conversation set project_id = ${busy} where id = ${later.id}`;
    });
    await daily({ audio });
    await gone(first);
    await intact(later);
  });

  test("an email that was dropped never starts the 30 days", async () => {
    const { id, c } = await idleProject("Kade");
    await daily();
    const nobody = {
      mailer: withRecipientAllowlist(mailer, ["nobody.example"]),
      dashboardUrl: "http://dashboard.test",
    };
    for (const p of queued) await sendNotice(deps(), nobody, p).catch(() => {});
    expect((await open(id))[0]?.emailed_at).toBeNull();
    onDay(addDays(today(), 40));
    expect(await daily()).toMatchObject({ deleted: 0 });
    await intact(c);
  });

  test("audio without a transcript stays, and is counted", async () => {
    const { id, c } = await idleProject("Kade");
    const waiting = await conversation(sql, s, id, { recordedDaysAgo: 40 });
    const refused = await conversation(sql, s, id, { recordedDaysAgo: 40 });
    await sql`update conversation_chunk set transcript = null where id = ${waiting.chunks[0] as string}`;
    await sql`update conversation_chunk set error = 'FREE_LIMIT_SKIPPED'
      where id = ${refused.chunks[0] as string}`;
    await dateProject(id, 40);
    const only = await idleProject("Plein");
    await sql`update conversation_chunk set transcript = null
      where conversation_id = ${only.c.id}`;
    await ready(id);
    expect(await notices(only.id)).toEqual([]);
    expect(await daily()).toMatchObject({ deleted: 1 });
    await gone(c);
    await intact(waiting);
    await intact(refused);
    await intact(only.c);
    const line = logs.find((l) => l.signal === "audio.inactivity.deleted");
    expect(line).toMatchObject({ untranscribed: 2 });
  });

  test("an admin whose copy went later gets their own 30 full days", async () => {
    const { id, c } = await idleProject("Kade");
    const start = today();
    await daily();
    await sendTo(anne.appUserId);
    onDay(addDays(start, 31));
    expect(await daily()).toMatchObject({ deleted: 0 });
    await intact(c);
    await sendTo(bram.appUserId);
    const status = await call(anne, "GET", `/api/v2/projects/${id}/audio`);
    expect(status.data.delete_on).toBe(addDays(start, 62));
    onDay(addDays(start, 61));
    expect(await daily()).toMatchObject({ deleted: 0 });
    onDay(addDays(start, 62));
    expect(await daily()).toMatchObject({ deleted: 1 });
  });

  test("an admin who joined after the email is told before anything goes", async () => {
    const { id, c } = await idleProject("Kade");
    const start = today();
    await ready(id);
    const carla = await joins("Carla Later");
    expect(await daily()).toMatchObject({ deleted: 0 });
    await intact(c);
    expect(queued.map((q) => q.userId)).toEqual([carla.appUserId]);
    await deliver();
    onDay(addDays(start, 62));
    expect(await daily()).toMatchObject({ deleted: 1 });
  });

  test("an organisation that has nobody left to email is never deleted from", async () => {
    const { id, c } = await idleProject("Kade");
    await ready(id);
    await sql`update org_membership set deleted_at = now()
      where org_id = ${town.org} and role in ('owner', 'admin')`;
    expect(await daily()).toMatchObject({ deleted: 0 });
    await intact(c);
  });

  test("a file another conversation plays is never deleted, link or not", async () => {
    const { id, c } = await idleProject("Kade");
    const busy = await project(sql, town.workspace, anne, "Plein");
    const elsewhere = await conversation(sql, s, busy);
    const play = async (projectId: string, path: string) => {
      const copy = newId();
      await sql`insert into conversation (id, project_id, source, created_at, updated_at)
        values (${copy}, ${projectId}, 'CLONE', ${ago(40)}, ${ago(40)})`;
      await sql`insert into conversation_chunk (id, conversation_id, timestamp, path, source,
          transcript, created_at)
        values (${newId()}, ${copy}, ${ago(40)}, ${path}, 'CLONE', 'Opnieuw gelezen.', ${ago(40)})`;
      return copy;
    };
    // One in use plays this conversation's file; one of this project plays a file in use.
    const theirs = await play(busy, s.audioPaths.fileUrl(c.merged));
    const ours = await play(id, s.audioPaths.fileUrl(elsewhere.merged));
    await dateProject(id, 40);
    await ready(id);
    await sql`update project set updated_at = ${now().toISOString()} where id = ${busy}`;
    expect(await daily()).toMatchObject({ deleted: 1 });
    expect(await keysOf(c.id)).toEqual([c.merged]);
    expect(await paths(c.id)).toEqual([]);
    expect(await paths(theirs)).toEqual([{ path: s.audioPaths.fileUrl(c.merged) }]);
    expect(await s.audio.exists(elsewhere.merged)).toBe(true);
    await intact(elsewhere);
    // Nothing was deleted for the copy, so nothing says it was.
    expect(await records(ours)).toEqual([]);
    expect(await records(c.id)).toEqual([{ status: "destroyed" }]);
  });

  test("finishing, approving, listening and any report are activity", async () => {
    const day = async (id: string) => (await lastActivity(sql, [id])).get(id)?.getTime() ?? 0;
    const audit = (id: string, kind: string, action: string) =>
      sql`insert into audit_event (id, event_id, occurred_at, actor_kind, action, result, status,
          host, application, project_id)
        values (${newId()}, ${newId()}, now(), ${kind}, ${action}, 'ok', 200, 'api', 'echo', ${id})`;
    const cases: Record<string, (id: string, c: Conversation) => Promise<unknown>> = {
      finished: (id) => audit(id, "participant", "conversation.finish"),
      listened: (id) => audit(id, "user", "audio.download"),
      approved: (_id, c) =>
        sql`update conversation_artifact set approved_at = now() where conversation_id = ${c.id}`,
      reported: (id) => sql`insert into project_report (project_id, date_created, status)
        values (${id}, now(), 'published')`,
    };
    for (const [name, act] of Object.entries(cases)) {
      const { id, c } = await idleProject(name);
      const before = await day(id);
      await act(id, c);
      expect([name, (await day(id)) > before]).toEqual([name, true]);
    }
  });

  test("no notices while the audit trail is younger than 30 days", async () => {
    const { id } = await idleProject("Kade");
    const now_ = new Date();
    await sql.begin(async (tx) => {
      await tx.unsafe("set local session_replication_role = replica");
      await tx`update audit_event set occurred_at = ${now_.toISOString()}`;
    });
    try {
      expect(await daily()).toMatchObject({ noticed: 0 });
      expect(await notices(id)).toEqual([]);
    } finally {
      await sql.begin(async (tx) => {
        await tx.unsafe("set local session_replication_role = replica");
        await tx`update audit_event set occurred_at = ${ago(200)}`;
      });
    }
  });

  test("keeping during a deletion waits for the step and says part is gone", async () => {
    const { id, c } = await idleProject("Kade");
    const second = await conversation(sql, s, id, { recordedDaysAgo: 40 });
    await dateProject(id, 40);
    const [first, later] = c.id < second.id ? [c, second] : [second, c];
    await ready(id);
    let answer: Promise<{ data: Record<string, unknown> }> | null = null;
    const audio = midway("delete", async () => {
      answer = call(anne, "POST", `/api/v2/projects/${id}/audio/keep`);
      await overOrWaiting(answer);
    });
    await daily({ audio });
    expect((await (answer as unknown as Promise<{ data: unknown }>)).data).toMatchObject({
      state: "kept",
      deleted_on: today(),
    });
    await gone(first);
    await intact(later);
  });

  test("a bucket that fails halfway leaves a record, and no path to a file that is gone", async () => {
    const { id, c } = await idleProject("Kade");
    await ready(id);
    let deletes = 0;
    const failing = new Proxy(s.audio, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (key === "delete")
          return async (k: string) => {
            if (++deletes > 2) throw new Error("the bucket went away");
            return target.delete(k);
          };
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    expect(await daily({ audio: failing })).toMatchObject({ deleted: 0, failed: 1 });
    expect(await records(c.id)).toEqual([{ status: "destroying" }]);
    // The destruction job leaves this one to the run that made it.
    expect((await unfinished(sql)).filter((i) => i.id === c.id)).toEqual([]);
    expect((await call(anne, "POST", `/api/v2/projects/${id}/audio/keep`)).data.state).toBe("kept");
    await daily();
    expect(await records(c.id)).toEqual([{ status: "destroyed" }]);
    const left = await paths(c.id);
    expect(left.length).toBeGreaterThan(0);
    for (const r of left)
      expect(await s.audio.exists(s.audioPaths.keyOf(r.path as string))).toBe(true);
  });

  test("after report or off, deleting waits for a new start day and a new email", async () => {
    const { id, c } = await idleProject("Kade");
    const since = today();
    await daily({ since });
    for (const p of queued) await sendNotice(deps({ since }), sender(), p);
    const [n] = await open(id);
    await daily({ mode: "report", since });
    onDay(n?.delete_on as string);
    queued = [];
    expect(await daily({ since })).toMatchObject({ deleted: 0, noticed: 0 });
    await intact(c);
    expect(logs.some((l) => l.signal === "audio.inactivity.new_start_day")).toBe(true);
    expect(await daily({ since: today() })).toMatchObject({ deleted: 0, noticed: 1 });
    expect((await notices(id)).map((x) => x.cancel_reason)).toEqual(["restarted", null]);
    expect(queued).toHaveLength(2);
    await intact(c);
  });

  test("no row is locked while the email is being sent", async () => {
    await idleProject("Kade");
    await daily();
    const probing = {
      mailer: {
        send: async () => {
          await sql.begin(async (tx) => {
            await tx`select 1 from audio_inactivity_notice for update nowait`;
          });
        },
      },
      dashboardUrl: "http://dashboard.test",
    };
    for (const p of queued) await sendNotice(deps(), probing, p);
  });

  test("an organisation admin outside an invite-only workspace opens the link", async () => {
    const { id } = await idleProject("Kade");
    await sql`update workspace set visibility = 'invite_only' where id = ${town.workspace}`;
    const carla = await joins("Carla Buiten");
    const out = await call(carla, "GET", `/api/v2/projects/${id}/audio`);
    expect(out.status).toBe(200);
    expect(out.data).toMatchObject({ project_name: "Kade", can_keep: true });
  });

  test("a merge that a deletion overtook is thrown away", async () => {
    const { id, c } = await idleProject("Kade");
    await ready(id);
    const late = media(async () => {
      expect(await daily()).toMatchObject({ deleted: 1 });
    });
    await mergeConversationAudio(merging(late), c.id, "late").catch(() => {});
    expect(await paths(c.id)).toEqual([]);
  });

  test("a bounced copy counts as not sent", async () => {
    const { id, c } = await idleProject("Kade");
    const start = today();
    let sends = 0;
    const receipts = new Map<string, string>();
    const provider = {
      mailer: {
        send: async (m: MailMessage) => {
          const messageId = `mail-${++sends}`;
          receipts.set(messageId, String(m.to));
          return { sent: true, id: messageId };
        },
      },
      dashboardUrl: "http://dashboard.test",
    };
    let bouncing = "bram";
    const delivery = async (messageId: string) =>
      receipts.get(messageId)?.startsWith(bouncing) ? ("bounced" as const) : ("delivered" as const);
    await daily({ delivery });
    for (const p of queued) await sendNotice(deps({ delivery }), provider, p);
    queued = [];
    onDay(addDays(start, 31));
    expect(await daily({ delivery })).toMatchObject({ deleted: 0 });
    await intact(c);
    expect(queued.map((q) => q.userId)).toEqual([bram.appUserId]);
    bouncing = "nobody";
    for (const p of queued) await sendNotice(deps({ delivery }), provider, p);
    onDay(addDays(start, 62));
    expect(await daily({ delivery })).toMatchObject({ deleted: 1 });
    expect(await open(id)).toEqual([]);
  });

  test("an organisation gets at most one notice email a week", async () => {
    await idleProject("Kade");
    const start = today();
    await noticeAndEmail();
    const later = await idleProject("Plein", 29);
    queued = [];
    onDay(addDays(start, 3));
    await daily();
    expect(queued).toEqual([]);
    onDay(addDays(start, 7));
    await daily();
    expect(queued).toHaveLength(2);
    mailer = new MemoryMailer();
    await deliver();
    expect(mailer.sent[0]?.text).toContain("Plein");
    expect(mailer.sent[0]?.text).not.toContain("Kade");
    expect(await open(later.id)).toHaveLength(1);
  });

  test("projects idle before the start get the first email, with the apology", async () => {
    await idleProject("Kade");
    const since = today();
    await daily({ since });
    for (const p of queued) await sendNotice(deps({ since }), sender(), p);
    expect(mailer.sent.map((m) => m.text).join()).toContain("Sorry");
  });
});
