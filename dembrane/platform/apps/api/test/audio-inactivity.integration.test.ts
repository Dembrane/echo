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
import { type ConversationsDeps, conversationRoutes } from "@dembrane/conversations";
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
import { type MailMessage, MemoryMailer } from "@dembrane/mail";
import { createLogger, initTracing } from "@dembrane/observability";
import { installQueueSchema, Queue } from "@dembrane/queue";
import { Hono } from "hono";
import postgres from "postgres";
import { recipientList } from "../../../packages/destruction/src/audio/recipients";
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
  readonly batchId: string;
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
      await sql`select count(*) from audio_inactivity_email`,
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
    await sql`truncate audio_inactivity_notice, audio_inactivity_email, audio_keep,
      audio_exemption`;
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
    const later = addDays(today(), 0);
    await daily({ since: later });
    expect((await notices(id))[0]).toMatchObject({
      status: "cancelled",
      cancel_reason: "before_start",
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
    expect(n?.delete_on).toBe(addDays(today(), 30));
    for (const m of mailer.sent) {
      expect(m.text).toContain("Kade");
      expect(m.text).toContain("Plein");
      expect(m.text).not.toContain("Markt");
      expect(m.text).toContain(`/w/${town.workspace}/projects/${b.id}/advanced`);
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
    expect((await open(id))[0]?.delete_on).toBe(addDays(eve, 61));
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
    await sql`insert into project_report (project_id, date_created, status)
      values (${id}, now(), 'published')`;
    await audit("system", "conversation.summarize");
    await audit("user", "conversation.summary_view");
    await audit("user", "project.audio_keep_undo");
    await audit("participant", "conversation.start");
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
    expect((await open(id))[0]?.delete_on).toBe(addDays(today(), 30));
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

    onDay(addDays(first, 6));
    expect(await daily()).toMatchObject({ deleted: 0, cancelled: 0 });
    queued = [];
    onDay(addDays(first, 40));
    expect(await daily()).toMatchObject({ deleted: 0, cancelled: 1, noticed: 1 });
    expect((await notices(id)).map((n) => n.cancel_reason)).toEqual(["email_not_sent", null]);
    await intact(c);

    // Sent late: the 30 days count from the day it went.
    onDay(addDays(first, 42));
    await deliver();
    expect((await open(id))[0]?.delete_on).toBe(addDays(first, 72));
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

  test("a retranscription in an active project keeps its own copy of shared audio", async () => {
    const { id, c } = await idleProject("Kade");
    const busy = await project(sql, town.workspace, anne, "Plein");
    const copy = newId();
    const shared = s.audioPaths.fileUrl(c.merged);
    await sql`insert into conversation (id, project_id, merged_audio_path, source, created_at)
      values (${copy}, ${busy}, ${shared}, 'CLONE', now())`;
    await sql`insert into conversation_chunk (id, conversation_id, timestamp, path, source,
        created_at)
      values (${newId()}, ${copy}, now(), ${shared}, 'CLONE', now())`;
    await sql`insert into conversation_link (source_conversation_id, target_conversation_id,
        link_type) values (${c.id}, ${copy}, 'CLONE')`;
    await noticeAndEmail();
    const [n] = await open(id);
    onDay(n?.delete_on as string);
    // The copy stays active right up to the day.
    await sql`update project set updated_at = ${now().toISOString()} where id = ${busy}`;
    expect(await daily()).toMatchObject({ deleted: 1 });
    await gone(c);
    const kept = await paths(copy);
    expect(kept).toHaveLength(2);
    for (const r of kept) {
      expect(r.path).not.toContain(c.id);
      expect(await s.audio.exists(s.audioPaths.keyOf(r.path as string))).toBe(true);
    }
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
        await tx`drop table audio_inactivity_notice, audio_inactivity_email, audio_keep,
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
});
