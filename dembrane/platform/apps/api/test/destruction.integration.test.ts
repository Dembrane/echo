import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { type ConversationsDeps, conversationRoutes } from "@dembrane/conversations";
import { newId, PlatformError } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import {
  type DestructionDeps,
  type DestructionMode,
  destructionEngine,
  destructionRoutes,
  destructionWorker,
  dueItems,
  runDue,
} from "@dembrane/destruction";
import type { Env, Signed } from "@dembrane/http";
import { createLogger, initTracing } from "@dembrane/observability";
import { projectRoutes, projectsStorage } from "@dembrane/projects";
import { installQueueSchema, type JobDefinition, Queue } from "@dembrane/queue";
import type { ObjectStorage } from "@dembrane/storage";
import {
  MemoryJobSink,
  queueSink,
  tellOwnersOf,
  tenancyApiJobs,
  tenancyRoutes,
} from "@dembrane/tenancy";
import { Hono } from "hono";
import { PDFDocument } from "pdf-lib";
import postgres from "postgres";
import {
  ago,
  conversation,
  derived,
  type Org,
  objectsNaming,
  organisation,
  type Person,
  person,
  project,
  projectExtras,
  type Sql,
  stores,
  tablesNaming,
} from "./destruction-fixture";

// Permanent deletion end to end: the delete routes, the admin routes and the engine, against
// real tables and a real directory standing in for the bucket.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const DB = `destruction_${process.pid}`;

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

/** The fields of the API's answers these tests read. */
interface Reply {
  readonly code: string;
  readonly total: number;
  readonly restored: number;
  readonly deleted: number;
  readonly batch_id: string;
  readonly grace_days: number;
  readonly conversations: number;
  readonly records: { object_id: string; object_type: string; batch_id: string }[];
  readonly items: {
    id: string;
    deleted_at: string;
    destroy_after: string;
    destroying: boolean;
    with_reports?: boolean;
  }[];
  readonly projects: { id: string }[];
  readonly tags: { id: string }[];
}

run("permanent deletion", () => {
  setDefaultTimeout(120_000);
  let url = "";
  let database: ReturnType<typeof createDb>;
  let sql: Sql;
  const s = stores();
  let anne: Person;
  let mo: Person;
  let olga: Person;
  let town: Org;
  let other: Org;
  let otherProject: string;
  const queued: { name: string; payload: Record<string, unknown> }[] = [];
  const seats: string[] = [];
  const byId = new Map<string, Signed>();
  const now = () => new Date();
  /** DESTRUCTION_SINCE: the day permanent deletion was switched on, long ago unless a test says. */
  let since: Date | null = new Date(0);

  const engine = (mode: DestructionMode = "execute", audio = s.audio) =>
    destructionEngine({
      db: database.db,
      audio,
      files: s.files,
      audioPaths: s.audioPaths,
      logger,
      mode,
      backupRetentionDays: 7,
      now,
    });
  const daily = (mode: DestructionMode = "execute") =>
    runDue({ db: database.db, engine: engine(mode), logger, now, since });

  /** What the owners hear about a shorter window; silent unless a test listens. */
  let graceNotice: DestructionDeps["onGraceShortened"] = async () => {};

  const app = (mode: DestructionMode = "execute") => {
    const access = new Access(new DrizzleAccessStore(database.db));
    const jobs = {
      enqueue: async (def: JobDefinition, payload: Record<string, unknown>) => {
        queued.push({ name: def.name, payload });
        return newId();
      },
    };
    const h = new Hono<Env>();
    h.use(async (c, next) => {
      c.set("requestId", "test");
      c.set("principal", byId.get(c.req.header("x-as") ?? "") ?? null);
      // Signed in just now: the guard on permanent deletion has its own tests
      // (risky-guard.integration.test.ts).
      c.set("session", { createdAt: new Date() } as never);
      await next();
    });
    h.onError((err, c) => {
      if (err instanceof PlatformError)
        return c.json({ code: err.code, detail: err.message }, err.status as 400);
      throw err;
    });
    h.route(
      "/",
      destructionRoutes({
        onDestroyedByHand: async () => {},
        onGraceShortened: (tx, org, days, by) => graceNotice(tx, org, days, by),
        db: database.db,
        access,
        accessStore: new DrizzleAccessStore(database.db),
        jobs: jobs as never,
        mode,
        since,
        backupRetentionDays: 7,
        onWorkspaceRestored: async (id) => {
          seats.push(id);
        },
        now,
        dashboardUrl: "http://dashboard.test",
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
    h.route(
      "/",
      projectRoutes({
        db: database.db,
        store: projectsStorage(database.db),
        access,
        jobs,
        logger,
        now,
      } as never),
    );
    h.route(
      "/",
      tenancyRoutes({
        db: database.db,
        accessStore: new DrizzleAccessStore(database.db),
        jobs: new MemoryJobSink(),
        dashboardUrl: "http://dashboard.test",
        inviteSecret: "test-invite-secret-0000",
        now,
      } as never),
    );
    return h;
  };

  const call = async (
    who: Person | null,
    method: string,
    path: string,
    body?: unknown,
    mode: DestructionMode = "execute",
  ) => {
    const res = await app(mode).request(path, {
      method,
      headers: {
        ...(who && { "x-as": who.directusUserId }),
        "content-type": "application/json",
        origin: "http://dashboard.test",
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const type = res.headers.get("content-type") ?? "";
    return {
      status: res.status,
      data: (type.includes("json") ? await res.json() : null) as Reply,
      bytes: type.includes("json") ? null : new Uint8Array(await res.clone().arrayBuffer()),
    };
  };
  const base = () => `/api/v2/workspaces/${town.workspace}/deletion`;
  const orgBase = () => `/api/v2/orgs/${town.org}/deletion`;
  const record = async (id: string) =>
    (await sql`select * from destruction_record where object_id = ${id}`)[0];
  const exists = async (table: string, id: string) =>
    (await sql`select 1 from ${sql(table)} where id = ${id}`).length > 0;
  /** Deletes through the product's own route, then dates the deletion `days` back. */
  const deleteConversation = async (id: string, days = 0, who = anne) => {
    const res = await call(who, "DELETE", `/api/conversations/${id}`);
    expect(res.status).toBe(200);
    if (days) await backdate("conversation", id, days);
  };
  const backdate = async (table: string, id: string, days: number) => {
    await sql`update ${sql(table)} set deleted_at = ${ago(days)} where id = ${id}`;
    await sql`update destruction_record set requested_at = ${ago(days)} where object_id = ${id}`;
  };

  /** A project with a conversation to destroy, one that stays, and everything derived. */
  const seeded = async (name = "Kade") => {
    const projectId = await project(sql, town.workspace, anne, name);
    const c = await conversation(sql, s, projectId);
    const keep = await conversation(sql, s, projectId, { title: "Over fietsen" });
    const d = await derived(sql, { org: town, projectId, owner: anne, c, other: keep });
    return { projectId, c, keep, d };
  };

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.unsafe(`create database ${DB}`);
    await a.end();
    url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${DB}`;
    await migrate(url, { appEnv: "test" });
    await installQueueSchema(url);
    database = createDb({ url, poolMax: 6 });
    sql = database.client as unknown as Sql;
    anne = await person(sql, "Anne Admin");
    mo = await person(sql, "Mo Member");
    olga = await person(sql, "Olga Elders");
    for (const p of [anne, mo, olga]) byId.set(p.directusUserId, p);
    town = await organisation(sql, s, "Gemeente Voorbeeldstad", [
      [anne, "owner"],
      [mo, "member"],
    ]);
    other = await organisation(sql, s, "Stichting Elders", [[olga, "owner"]]);
    otherProject = await project(sql, other.workspace, olga, "Elders");
    await conversation(sql, s, otherProject);
  });

  afterAll(async () => {
    await database.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.end();
  });

  test("a delete books who asked, and a restore inside the window brings it back", async () => {
    const { c } = await seeded();
    await deleteConversation(c.id);
    expect(await record(c.id)).toMatchObject({
      status: "scheduled",
      object_type: "conversation",
      aggregation_level: "record",
      requested_by: anne.appUserId,
      workspace_id: town.workspace,
      org_id: town.org,
    });
    const list = await call(anne, "GET", `${base()}/recently-deleted`);
    const item = list.data.items.find((i) => i.id === c.id);
    expect(item).toMatchObject({ type: "conversation", deleted_by_name: "Anne Admin" });
    expect(Date.parse(item?.destroy_after ?? "") - Date.parse(item?.deleted_at ?? "")).toBe(
      7 * 86_400_000,
    );

    const restored = await call(anne, "POST", `${base()}/restore`, {
      type: "conversation",
      id: c.id,
    });
    expect(restored.status).toBe(200);
    const [row] = await sql`select deleted_at from conversation where id = ${c.id}`;
    expect(row?.deleted_at).toBeNull();
    expect(await record(c.id)).toBeUndefined();
  });

  test("a restore after the window is refused, and so is destroy now", async () => {
    const { c } = await seeded();
    await deleteConversation(c.id, 8);
    for (const action of ["restore", "destroy"]) {
      const res = await call(anne, "POST", `${base()}/${action}`, {
        type: "conversation",
        id: c.id,
      });
      expect(res.status).toBe(409);
      expect(res.data.code).toBe("destruction.window_closed");
    }
    const list = await call(anne, "GET", `${base()}/recently-deleted`);
    expect(list.data.items.map((i) => i.id)).not.toContain(c.id);
  });

  test("report mode changes nothing and refuses destroy now", async () => {
    const { c, d } = await seeded();
    await deleteConversation(c.id, 8);
    const before = await tablesNaming(sql, [c.id]);
    const objects = await objectsNaming(s.audio, [c.id]);
    const [records] = await sql`select json_agg(r order by r.id)::text as v
      from destruction_record r`;
    logs.length = 0;
    const out = await daily("report");
    expect(out.due).toBeGreaterThan(0);
    expect(logs.some((l) => l.signal === "destruction.report")).toBe(true);
    expect(await engine("report").destroy({ type: "conversation", id: c.id })).toMatchObject({
      status: "reported",
    });
    expect(await tablesNaming(sql, [c.id])).toEqual(before);
    expect(await objectsNaming(s.audio, [c.id])).toEqual(objects);
    expect(await exists("project_chat", d.chatOnly)).toBe(true);
    const [after] = await sql`select json_agg(r order by r.id)::text as v
      from destruction_record r`;
    expect(after?.v).toBe(records?.v);

    await sql`update conversation set deleted_at = ${ago(0)} where id = ${c.id}`;
    const res = await call(
      anne,
      "POST",
      `${base()}/destroy`,
      { type: "conversation", id: c.id },
      "report",
    );
    expect(res.data.code).toBe("destruction.disabled");
    await sql`update conversation set deleted_at = ${ago(8)} where id = ${c.id}`;
  });

  test("in report mode a deleted item is listed and restorable however long ago", async () => {
    const { c } = await seeded();
    await deleteConversation(c.id, 40);
    const list = await call(anne, "GET", `${base()}/recently-deleted`, undefined, "report");
    expect(list.data.items.find((i) => i.id === c.id)).toMatchObject({ destroy_after: null });
    const preview = await call(
      anne,
      "GET",
      `${orgBase()}/settings/preview?grace_days=0`,
      undefined,
      "report",
    );
    expect(preview.data).toMatchObject({ items: 0 });
    const res = await call(
      anne,
      "POST",
      `${base()}/restore`,
      { type: "conversation", id: c.id },
      "report",
    );
    expect(res.status).toBe(200);
  });

  test("what was deleted before the start date is never destroyed by the run, and stays restorable", async () => {
    const before = await seeded();
    const after = await seeded();
    await deleteConversation(before.c.id, 40);
    await deleteConversation(after.c.id, 10);
    since = new Date(Date.now() - 20 * 86_400_000);
    try {
      const list = await call(anne, "GET", `${base()}/recently-deleted`);
      const listed = list.data.items.map((i) => i.id);
      expect(listed).toContain(before.c.id);
      expect(listed).not.toContain(after.c.id);
      expect(list.data.items.find((i) => i.id === before.c.id)).toMatchObject({
        destroy_after: null,
      });
      await daily();
      expect(await exists("conversation", before.c.id)).toBe(true);
      expect(await exists("conversation", after.c.id)).toBe(false);
      const res = await call(anne, "POST", `${base()}/restore`, {
        type: "conversation",
        id: before.c.id,
      });
      expect(res.status).toBe(200);
    } finally {
      since = new Date(0);
    }
  });

  test("without a start date the run destroys nothing", async () => {
    const { c } = await seeded();
    await deleteConversation(c.id, 8);
    since = null;
    try {
      await expect(daily()).rejects.toThrow("DESTRUCTION_SINCE");
      expect(await exists("conversation", c.id)).toBe(true);
    } finally {
      since = new Date(0);
    }
  });

  /** A member whose custom role lets them delete projects, beside one private project not theirs. */
  const roleHolder = async (name: string) => {
    const rita = await person(sql, name);
    byId.set(rita.directusUserId, rita);
    const role = newId();
    await sql`insert into org_custom_role (id, org_id, name, policies)
      values (${role}, ${town.org}, ${name}, '["project:delete"]'::json)`;
    await sql`insert into org_membership (id, org_id, user_id, role)
      values (${newId()}, ${town.org}, ${rita.appUserId}, 'member')`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source,
        custom_role_id)
      values (${newId()}, ${town.workspace}, ${rita.appUserId}, 'member', 'direct', ${role})`;
    const open = await seeded(`Open ${name}`);
    const shared = await seeded(`Shared ${name}`);
    const closed = await seeded(`Closed ${name}`);
    for (const { projectId } of [shared, closed])
      await sql`update project set visibility = 'private' where id = ${projectId}`;
    await sql`insert into project_membership (id, project_id, user_id)
      values (${newId()}, ${shared.projectId}, ${rita.appUserId})`;
    return { rita, open, shared, closed };
  };
  const inProjects = (rows: Reply["items"]) => rows.map((i) => i.id);

  test("a custom role that deletes projects lists, restores and bulk deletes only what it can open", async () => {
    const { rita, open, shared, closed } = await roleHolder("Rita Rol");
    for (const p of [open, shared, closed]) await deleteConversation(p.c.id);
    const listed = async (who: Person) =>
      inProjects((await call(who, "GET", `${base()}/recently-deleted`)).data.items);
    expect(await listed(anne)).toEqual(expect.arrayContaining([closed.c.id]));
    const seen = await listed(rita);
    expect(seen).toEqual(expect.arrayContaining([open.c.id, shared.c.id]));
    expect(seen).not.toContain(closed.c.id);
    for (const action of ["restore", "destroy"]) {
      const res = await call(rita, "POST", `${base()}/${action}`, {
        type: "conversation",
        id: closed.c.id,
      });
      expect([action, res.status]).toEqual([action, 404]);
    }

    const options = await call(rita, "GET", `${base()}/bulk/options`);
    const projects = options.data.projects.map((p) => p.id);
    expect(projects).toContain(shared.projectId);
    expect(projects).not.toContain(closed.projectId);
    const filter = { project_ids: [closed.projectId] };
    const preview = await call(rita, "POST", `${base()}/bulk/preview`, filter);
    expect(preview.data).toMatchObject({ conversations: 0 });
    expect((await call(anne, "POST", `${base()}/bulk/preview`, filter)).data).toMatchObject({
      conversations: 1,
    });
    const bulk = await call(anne, "POST", `${base()}/bulk`, { ...filter, confirm_count: 1 });
    const batch = bulk.data.batch_id;
    const undone = await call(rita, "POST", `${base()}/restore-batch`, { batch_id: batch });
    expect(undone.status).toBe(409);
    const [kept] = await sql`select deleted_at from conversation where id = ${closed.keep.id}`;
    expect(kept?.deleted_at).not.toBeNull();
  });

  test("a custom role reads the deletion log and statement of what it can open only", async () => {
    const { rita, open, closed } = await roleHolder("Riet Rol");
    await call(anne, "PATCH", `${base()}/settings`, { metadata_on_destruction: "keep" });
    try {
      for (const p of [open, closed]) await deleteConversation(p.c.id, 8);
      await daily();
    } finally {
      await call(anne, "PATCH", `${base()}/settings`, { metadata_on_destruction: "delete" });
    }
    const logOf = async (who: Person) => {
      const res = await call(who, "GET", `${base()}/log`);
      return res.data.records;
    };
    const all = await logOf(anne);
    expect(all.map((r) => r.object_id)).toEqual(expect.arrayContaining([open.c.id, closed.c.id]));
    const seen = (await logOf(rita)).map((r) => r.object_id);
    expect(seen).toContain(open.c.id);
    expect(seen).not.toContain(closed.c.id);
    const csv = await call(rita, "GET", `${base()}/log.csv`);
    const text = new TextDecoder().decode(csv.bytes ?? new Uint8Array());
    expect(text).toContain(open.c.id);
    expect(text).not.toContain(closed.c.id);
  });

  test("after destroying a conversation nothing holds its id, and nothing else is lost", async () => {
    const { projectId, c, keep, d } = await seeded();
    // A retranscription: its own conversation, playing the original's merged audio.
    const clone = newId();
    const cloneChunk = newId();
    const shared = s.audioPaths.fileUrl(c.merged);
    await sql`insert into conversation (id, project_id, source, merged_audio_path, created_at)
      values (${clone}, ${projectId}, 'CLONE', ${shared}, ${ago(20)})`;
    await sql`insert into conversation_chunk (id, conversation_id, timestamp, path)
      values (${cloneChunk}, ${clone}, ${ago(20)}, ${shared})`;
    await sql`insert into conversation_link (source_conversation_id, target_conversation_id,
      link_type) values (${c.id}, ${clone}, 'CLONE')`;

    const ids = [c.id, ...c.chunks];
    const before = await tablesNaming(sql, ids);
    // The fixture is only a proof if the id really was everywhere.
    for (const place of [
      "conversation.id",
      "conversation_chunk.conversation_id",
      "project_chat_message.text",
      "project_agentic_run_event.payload",
      "agent_loop.popcorn_state",
      "analysis_object_revision.payload",
      "analysis_run.input_manifest",
      "directus_revisions.data",
      "notification.params",
      "platform_presence.key",
      "staff_audit_event.target_id",
      "support_request.page_context",
      "workflow_status.inputs",
    ])
      expect(before).toContain(place);

    await deleteConversation(c.id, 8);
    expect((await daily()).failed).toBe(0);

    expect(await tablesNaming(sql, ids)).toEqual([]);
    expect(await objectsNaming(s.audio, ids)).toEqual([]);
    const [outputs] = await sql`select count(*)::int as n from dbos.operation_outputs
      where workflow_uuid like ${`%${c.id}%`}`;
    expect(outputs?.n).toBe(0);

    // The clone plays its own copy of the audio.
    const [cloned] = await sql`select k.path, v.merged_audio_path from conversation_chunk k
      join conversation v on v.id = k.conversation_id where k.id = ${cloneChunk}`;
    expect(cloned?.path).toContain(`conversation/${clone}/retained/`);
    expect(cloned?.merged_audio_path).toBe(cloned?.path as string);
    const copy = await s.audio.get(s.audioPaths.keyOf(cloned?.path as string));
    expect(await copy?.text()).toBe(`audio ${c.merged}`);

    // Made from it alone: gone. Drawing on others: kept without it.
    expect(await exists("project_chat", d.chatOnly)).toBe(false);
    expect(await exists("project_chat", d.chatBoth)).toBe(true);
    const messages = await sql`select text from project_chat_message
      where project_chat_id = ${d.chatBoth}`;
    expect(messages.map((m) => m.text)).toEqual([`Bron: [conversation_id:${keep.id}] bomen`]);
    // Reports stay, without their links to it, and say they were built on deleted data.
    const [report] = await sql`select content from project_report where id = ${d.report}`;
    expect(report?.content).toBe("# Rapport\nBewoners willen bomen en fietsen. ");
    expect(await exists("project_report", d.draft)).toBe(true);
    expect(await exists("project_report", d.early)).toBe(true);
    const [loop] = await sql`select popcorn_state from agent_loop where id = ${d.popcornLoop}`;
    const state = loop?.popcorn_state as { order: string[]; quotes: unknown[] };
    expect(state.order).toEqual([keep.id]);
    expect(state.quotes).toHaveLength(1);

    // Analysis stays, without its quotes and links.
    const [finding] = await sql`select payload from analysis_object_revision
      where id = ${d.tensionRevision}`;
    expect(finding?.payload).toEqual({
      knot: "Groen of ruimte",
      quotes: [{ text: "fietsen", conversationId: keep.id, pole: "B" }],
      evidence: [{ conversationId: keep.id, quotes: ["fietsen"] }],
    });
    const [run] = await sql`select input_manifest from analysis_run where id = ${d.run}`;
    expect(run?.input_manifest).toEqual({ sources: [{ conversationId: keep.id }] });
    const [map] = await sql`select manifest from map_result where id = ${d.mapResult}`;
    expect(map?.manifest).toEqual({ nodes: [{ conversationId: keep.id }] });
    expect(await exists("analysis_scope", d.scope)).toBe(true);
    expect(await exists("map_embedding", d.embedding)).toBe(true);
    // What read it alone is gone, and nothing lists it any more.
    expect(await exists("analysis_scope", d.ownScope)).toBe(false);
    expect(await exists("analysis_object", d.ownObject)).toBe(false);
    expect(await exists("map_embedding", d.ownEmbedding)).toBe(false);
    const [shown] = await sql`select manifest from analysis_snapshot where id = ${d.snapshot}`;
    expect(shown?.manifest).toMatchObject({
      producers: [{ recipeId: "tensions" }],
      objects: [{ revisionId: d.tensionRevision }],
    });
    // The guard that keeps published analysis immutable holds for everything else.
    await expect(
      (async () => {
        await sql`update analysis_object_revision set payload = '{}'
          where id = ${d.tensionRevision}`;
      })(),
    ).rejects.toThrow("immutable");

    const notices = await call(anne, "GET", `/api/v2/projects/${projectId}/deletion-notices`);
    expect(notices.data as unknown).toEqual({ report_ids: [Number(d.report)], analysis: true });
    expect(
      (await call(olga, "GET", `/api/v2/projects/${projectId}/deletion-notices`)).status,
    ).toBeGreaterThanOrEqual(403);
    const listed = (await record(c.id))?.derived as { type: string; id: string; effect: string }[];
    for (const item of [
      { type: "report", id: d.report, effect: "changed" },
      { type: "chat", id: d.chatOnly, effect: "destroyed" },
      { type: "chat", id: d.chatBoth, effect: "changed" },
      { type: "map", id: d.mapResult, effect: "changed" },
      { type: "analysis", id: d.run, effect: "changed" },
      { type: "analysis", id: d.ownObject, effect: "destroyed" },
    ])
      expect(listed).toContainEqual(item);
    expect(listed.map((i) => i.id)).not.toContain(d.early);
    expect(await exists("conversation", keep.id)).toBe(true);
    expect((await objectsNaming(s.audio, [keep.id])).length).toBe(keep.keys.length - 1);

    const r = await record(c.id);
    expect(r).toMatchObject({
      status: "destroyed",
      executor: "schedule",
      requested_by: anne.appUserId,
      metadata: null,
    });
    expect(Date.parse(r?.backup_expires_at as string) - Date.parse(r?.executed_at as string)).toBe(
      7 * 86_400_000,
    );

    // Running it again changes nothing.
    expect(await engine().destroy({ type: "conversation", id: c.id })).toEqual({
      status: "done",
    });
    expect((await record(c.id))?.executed_at).toBe(r?.executed_at as string);
  });

  test("a conversation without words takes no report or analysis with it", async () => {
    const { projectId, d } = await seeded();
    const empty = newId();
    await sql`insert into conversation (id, project_id, created_at, deleted_at)
      values (${empty}, ${projectId}, ${ago(45)}, ${ago(9)})`;
    await daily();
    expect(await exists("conversation", empty)).toBe(false);
    expect((await sql`select 1 from project_report where id = ${d.report}`).length).toBe(1);
    expect(await exists("analysis_scope", d.scope)).toBe(true);
    expect(await exists("project_chat", d.chatOnly)).toBe(true);
  });

  test("a destroyed conversation's file stays while another one plays it, link or not", async () => {
    const { c } = await seeded();
    const elsewhere = await project(sql, other.workspace, anne, "Plein");
    const copy = newId();
    const path = s.audioPaths.fileUrl(c.merged);
    await sql`insert into conversation (id, project_id, source, created_at)
      values (${copy}, ${elsewhere}, 'CLONE', now())`;
    await sql`insert into conversation_chunk (id, conversation_id, timestamp, path, source,
        created_at)
      values (${newId()}, ${copy}, now(), ${path}, 'CLONE', now())`;
    await deleteConversation(c.id, 8);
    expect((await daily()).failed).toBe(0);
    expect((await record(c.id))?.status).toBe("destroyed");
    expect(await s.audio.exists(c.merged)).toBe(true);
    expect(await objectsNaming(s.audio, [c.id])).toEqual([c.merged]);
  });

  test("a run that stops halfway is finished by the next one, and cannot be undone", async () => {
    const { c } = await seeded();
    await deleteConversation(c.id, 8);
    // The bucket refuses the third delete.
    let deletes = 0;
    const flaky = Object.assign(Object.create(s.audio) as typeof s.audio, {
      delete: async (key: string) => {
        if (++deletes === 3) throw new Error("bucket unavailable");
        await (s.audio as ObjectStorage).delete(key);
      },
    });
    await expect(
      engine("execute", flaky).destroy({ type: "conversation", id: c.id }),
    ).rejects.toThrow("bucket unavailable");
    expect((await record(c.id))?.status).toBe("destroying");
    expect(await exists("conversation", c.id)).toBe(true);
    await sql`update conversation set deleted_at = ${ago(0)} where id = ${c.id}`;
    const res = await call(anne, "POST", `${base()}/restore`, { type: "conversation", id: c.id });
    expect(res.data.code).toBe("destruction.in_progress");

    expect((await daily()).failed).toBe(0);
    expect((await record(c.id))?.status).toBe("destroyed");
    expect(await tablesNaming(sql, [c.id])).toEqual([]);
    expect(await objectsNaming(s.audio, [c.id])).toEqual([]);
  });

  test("a run that stops after the rows are gone still finishes", async () => {
    const { c } = await seeded();
    await deleteConversation(c.id, 8);
    let lists = 0;
    // The sweep after the rows fails: its second pass over the first prefix.
    const flaky = Object.assign(Object.create(s.audio) as typeof s.audio, {
      list: (prefix: string) => {
        if (prefix === `conversation/${c.id}/` && ++lists === 2)
          throw new Error("listing unavailable");
        return s.audio.list(prefix);
      },
    });
    await expect(
      engine("execute", flaky).destroy({ type: "conversation", id: c.id }),
    ).rejects.toThrow("listing unavailable");
    expect(await exists("conversation", c.id)).toBe(false);
    expect((await record(c.id))?.status).toBe("destroying");
    await daily();
    expect((await record(c.id))?.status).toBe("destroyed");
  });

  test("destroying a project leaves nothing of it or its conversations", async () => {
    await call(anne, "PATCH", `${base()}/settings`, { metadata_on_destruction: "anonymise" });
    const { projectId, c, keep } = await seeded("Oude haven");
    const elsewhere = await project(sql, town.workspace, anne, "Blijft");
    await projectExtras(sql, { org: town, projectId, owner: anne, elsewhere });
    // Deleted on its own earlier: destroyed as part of the project, in its own batch.
    await deleteConversation(c.id);
    const ownBatch = (await record(c.id))?.batch_id as string;
    expect((await call(anne, "DELETE", `/api/projects/${projectId}`)).status).toBe(200);
    expect((await record(projectId))?.requested_by).toBe(anne.appUserId);
    await backdate("project", projectId, 8);
    expect((await daily()).failed).toBe(0);

    const ids = [projectId, c.id, keep.id, ...c.chunks, ...keep.chunks];
    expect(await tablesNaming(sql, ids)).toEqual([]);
    expect(await objectsNaming(s.audio, ids)).toEqual([]);
    expect(await exists("project", elsewhere)).toBe(true);
    expect(
      await exists(
        "conversation",
        (
          await sql`select id from conversation
      where project_id = ${otherProject}`
        )[0]?.id as string,
      ),
    ).toBe(true);

    const p = await record(projectId);
    expect(p).toMatchObject({
      status: "destroyed",
      aggregation_level: "file",
      metadata: { language: "nl", project_id: projectId },
    });
    expect(p?.metadata).not.toHaveProperty("title");
    const k = await record(keep.id);
    expect(k).toMatchObject({ status: "destroyed", parent_id: p?.id, batch_id: p?.batch_id });
    expect(k?.metadata).toMatchObject({ duration_seconds: 95, language: "nl" });
    expect(k?.metadata).not.toHaveProperty("title");
    expect((await record(c.id))?.batch_id).toBe(ownBatch);

    // The project's statement lists the conversation deleted before it too.
    const log = await call(anne, "GET", `${base()}/log?batch_id=${p?.batch_id}`);
    expect(log.data.records.map((r) => r.object_id).sort()).toEqual(
      [projectId, c.id, keep.id].sort(),
    );
    await call(anne, "PATCH", `${base()}/settings`, { metadata_on_destruction: "delete" });
  });

  test("destroy now removes it through the queued job, and restore is refused at once", async () => {
    const { c } = await seeded();
    await deleteConversation(c.id);
    queued.length = 0;
    const res = await call(anne, "POST", `${base()}/destroy`, {
      type: "conversation",
      id: c.id,
      confirm: "Over de nieuwe kade",
    });
    expect(res.status).toBe(202);
    expect(queued.map((q) => q.name)).toEqual(["destruction.now"]);
    expect(JSON.stringify(queued)).not.toContain(c.id);
    const again = await call(anne, "POST", `${base()}/restore`, {
      type: "conversation",
      id: c.id,
    });
    expect(again.data.code).toBe("destruction.in_progress");
    const list = await call(anne, "GET", `${base()}/recently-deleted`);
    expect(list.data.items.find((i) => i.id === c.id)?.destroying).toBe(true);

    await engine().destroyRecorded(queued[0]?.payload.recordId as string);
    expect(await record(c.id)).toMatchObject({
      status: "destroyed",
      executor: "user",
      executed_by: anne.appUserId,
    });
    expect(await tablesNaming(sql, [c.id])).toEqual([]);
  });

  /** The trail's entries for a batch, once there are at least `n`. */
  const batchEntries = async (batchId: string, n: number) => {
    const read = () => sql`select actor_kind, actor_user_id, actor_email, org_id, workspace_id,
        action, object_type, object_id, item_count, result
      from audit_event where object_id = ${batchId} order by seq`;
    let rows = await read();
    for (let i = 0; i < 200 && rows.length < n; i++) {
      await Bun.sleep(100);
      rows = await read();
    }
    return rows;
  };

  test("the owners' email is queued in the change's own transaction, or not at all", async () => {
    const queue = new Queue(
      url,
      logger,
      initTracing({ service: "t", release: "r", env: "test", sampleRatio: 0 }).tracer,
    );
    await queue.start([...tenancyApiJobs]);
    const emails = async () =>
      (
        await sql`select count(*)::int as n from dbos.workflow_status where name = 'tenancy.email'`
      )[0]?.n as number;
    const days = async () => (await call(anne, "GET", `${orgBase()}/settings`)).data.grace_days;
    const shorten = (grace_days: number) =>
      call(anne, "PATCH", `${orgBase()}/settings`, {
        grace_days,
        confirm: "Gemeente Voorbeeldstad",
      });
    const tell: DestructionDeps["onGraceShortened"] = (tx, org, n, by) =>
      tellOwnersOf(tx, queueSink(queue), org, { what: "grace", days: n }, by);
    try {
      const before = await emails();
      // The email is enqueued and then the change fails: neither is kept.
      graceNotice = async (...args) => {
        await tell(...args);
        throw new Error("after the email was queued");
      };
      await expect(shorten(3)).rejects.toThrow("after the email was queued");
      expect([await days(), await emails()]).toEqual([7, before]);
      graceNotice = tell;
      expect((await shorten(3)).status).toBe(200);
      expect([await days(), await emails()]).toEqual([3, before + 1]);
    } finally {
      graceNotice = async () => {};
      await call(anne, "PATCH", `${orgBase()}/settings`, { grace_days: 7 });
      await queue.stop();
    }
  });

  test("on the real queue both jobs run, keep no id in it and put each batch on the trail", async () => {
    const { c } = await seeded();
    await deleteConversation(c.id);
    const queue = new Queue(
      url,
      logger,
      initTracing({ service: "t", release: "r", env: "test", sampleRatio: 0 }).tracer,
      { pollingIntervalMs: 50 },
    );
    const worker = destructionWorker({
      db: database.db,
      audio: s.audio,
      files: s.files,
      audioPaths: s.audioPaths,
      logger,
      mode: "execute",
      since: new Date(0),
      backupRetentionDays: 7,
    });
    await queue.start(worker.jobs);
    await worker.register(queue);
    await queue.run();
    try {
      const res = await app().request(`${base()}/destroy`, {
        method: "POST",
        headers: {
          "x-as": anne.directusUserId,
          "content-type": "application/json",
          origin: "http://dashboard.test",
        },
        body: JSON.stringify({ type: "conversation", id: c.id, confirm: "Over de nieuwe kade" }),
      });
      expect(res.status).toBe(202);
      const job = queued.at(-1) as unknown as { payload: { recordId: string } };
      await queue.enqueue(worker.jobs[1] as never, job.payload as never);
      for (let i = 0; i < 200 && (await record(c.id))?.status !== "destroyed"; i++)
        await Bun.sleep(100);
      expect((await record(c.id))?.status).toBe("destroyed");
      expect(await tablesNaming(sql, [c.id])).toEqual([]);
      expect(await batchEntries((await record(c.id))?.batch_id as string, 1)).toMatchObject([
        { actor_kind: "system", org_id: town.org, workspace_id: town.workspace, item_count: 1 },
      ]);

      // The daily run: a bulk delete of two and one deleted alone are two batches.
      const projectId = await project(sql, town.workspace, anne, "Spoor");
      const [a, b] = [await conversation(sql, s, projectId), await conversation(sql, s, projectId)];
      const bulk = await call(anne, "POST", `${base()}/bulk`, {
        project_ids: [projectId],
        confirm_count: 2,
      });
      const together = bulk.data.batch_id;
      const alone = await seeded("Los");
      await deleteConversation(alone.c.id, 8);
      for (const c of [a, b]) await backdate("conversation", c.id, 8);
      const own = (await record(alone.c.id))?.batch_id as string;

      await queue.enqueue(worker.jobs[0] as never, {} as never);
      const entry = {
        action: "deletion.destroy",
        actor_kind: "system",
        actor_user_id: null,
        actor_email: null,
        org_id: town.org,
        workspace_id: town.workspace,
        object_type: "deletion_batch",
        result: "ok",
      };
      expect(await batchEntries(together, 1)).toEqual([
        { ...entry, object_id: together, item_count: 2 },
      ] as never);
      expect(await batchEntries(own, 1)).toEqual([
        { ...entry, object_id: own, item_count: 1 },
      ] as never);
    } finally {
      await queue.stop();
    }
  });

  test("bulk delete takes exactly what the filters select, after the typed count", async () => {
    const one = await project(sql, town.workspace, anne, "Bulk een");
    const two = await project(sql, town.workspace, anne, "Bulk twee");
    const make = async (projectId: string, days: number) => {
      const id = newId();
      await sql`insert into conversation (id, project_id, created_at)
        values (${id}, ${projectId}, ${ago(days)})`;
      return id;
    };
    const oldA = await make(one, 100);
    const newA = await make(one, 1);
    const oldB = await make(two, 100);
    // Created long ago but still recorded into last week: it ended recently.
    const long = await make(one, 100);
    await sql`insert into conversation_chunk (id, conversation_id, timestamp)
      values (${newId()}, ${long}, ${ago(3)})`;
    const tag = newId();
    await sql`insert into project_tag (id, project_id, text) values (${tag}, ${one}, 'Weg')`;
    for (const id of [oldA, newA])
      await sql`insert into conversation_project_tag (conversation_id, project_tag_id)
        values (${id}, ${tag})`;
    const alive = async () =>
      (
        await sql`select id from conversation where project_id in (${one}, ${two})
          and deleted_at is null order by id`
      ).map((r) => r.id);
    const preview = async (body: unknown): Promise<unknown> =>
      (await call(anne, "POST", `${base()}/bulk/preview`, body)).data;

    const options = await call(anne, "GET", `${base()}/bulk/options`);
    expect(options.data.projects.map((p) => p.id)).toContain(one);
    expect(options.data.projects.map((p) => p.id)).not.toContain(otherProject);
    expect(options.data.tags.map((t) => t.id)).toContain(tag);
    expect(await preview({ project_ids: [one] })).toEqual({ conversations: 3 });
    expect(await preview({ project_ids: [one, two] })).toEqual({ conversations: 4 });
    expect(await preview({ tag_ids: [tag] })).toEqual({ conversations: 2 });
    expect(await preview({ project_ids: [one, two], ended_before: ago(30) })).toEqual({
      conversations: 2,
    });
    expect(await preview({})).toMatchObject({ code: "destruction.filter_required" });
    // Another workspace's project selects nothing here.
    expect(await preview({ project_ids: [otherProject] })).toEqual({ conversations: 0 });

    const filters = { project_ids: [one], tag_ids: [tag], ended_before: ago(30) };
    const wrong = await call(anne, "POST", `${base()}/bulk`, { ...filters, confirm_count: 2 });
    expect(wrong.data.code).toBe("destruction.selection_changed");
    expect(await alive()).toHaveLength(4);
    const done = await call(anne, "POST", `${base()}/bulk`, { ...filters, confirm_count: 1 });
    expect(done.data).toMatchObject({ deleted: 1 });
    expect(await alive()).toEqual([newA, oldB, long].sort());
    expect(await record(oldA)).toMatchObject({ trigger: "bulk", batch_id: done.data.batch_id });

    const rest = await call(anne, "POST", `${base()}/bulk`, {
      project_ids: [one, two],
      confirm_count: 3,
    });
    const back = await call(anne, "POST", `${base()}/restore-batch`, {
      batch_id: rest.data.batch_id,
    });
    expect(back.data).toMatchObject({ restored: 3 });
    expect(await alive()).toEqual([newA, oldB, long].sort());
  });

  test("bulk delete has no limit of its own: it works through batches", async () => {
    const big = await project(sql, town.workspace, anne, "Groot");
    await sql`insert into conversation (id, project_id, created_at)
      select gen_random_uuid(), ${big}, ${ago(50)} from generate_series(1, 2100)`;
    const res = await call(anne, "POST", `${base()}/bulk`, {
      project_ids: [big],
      confirm_count: 2100,
    });
    expect(res.data.deleted).toBe(2100);
    const batch = res.data.batch_id as string;
    const [n] = await sql`select count(*)::int as n from destruction_record
      where batch_id = ${batch}`;
    expect(n?.n).toBe(2100);
    await sql`update conversation set deleted_at = ${ago(8)} where project_id = ${big}`;
    expect((await daily()).failed).toBe(0);
    const [left] = await sql`select count(*)::int as n from conversation where project_id = ${big}`;
    expect(left?.n).toBe(0);
    const [destroyed] = await sql`select count(*)::int as n from destruction_record
      where batch_id = ${batch} and status = 'destroyed'`;
    expect(destroyed?.n).toBe(2100);
  });

  test("only admins of the organisation reach any of it", async () => {
    const { c, projectId } = await seeded();
    await deleteConversation(c.id, 0, mo);
    const target = { type: "conversation", id: c.id };
    const batch = (await record(c.id))?.batch_id as string;
    const workspaceCalls = [
      ["GET", "recently-deleted"],
      ["POST", "restore", target],
      ["POST", "restore-batch", { batch_id: batch }],
      ["POST", "destroy", target],
      ["GET", "bulk/options"],
      ["POST", "bulk/preview", { project_ids: [projectId] }],
      ["POST", "bulk", { project_ids: [projectId], confirm_count: 1 }],
      ["GET", "log"],
      ["GET", "log.csv"],
      ["GET", `batches/${batch}/statement.pdf`],
      ["PATCH", "settings", { metadata_on_destruction: "keep" }],
    ] as const;
    for (const [method, path, body] of workspaceCalls) {
      const member = await call(mo, method, `${base()}/${path}`, body);
      expect(`${path} ${member.status}`).toBe(`${path} 403`);
      const stranger = await call(olga, method, `${base()}/${path}`, body);
      expect([403, 404]).toContain(stranger.status);
      expect((await call(null, method, `${base()}/${path}`, body)).status).toBe(401);
    }
    for (const [method, path, body] of [
      ["GET", "settings"],
      ["PATCH", "settings", { grace_days: 1 }],
      ["GET", "workspaces"],
      ["GET", "log"],
      ["GET", "log.csv"],
      ["GET", `batches/${batch}/statement.pdf`],
      ["POST", `workspaces/${town.workspace}/restore`],
      ["POST", `workspaces/${town.workspace}/destroy`],
    ] as const) {
      expect((await call(mo, method, `${orgBase()}/${path}`, body)).status).toBe(403);
      expect((await call(olga, method, `${orgBase()}/${path}`, body)).status).toBe(404);
    }
    // An admin of their own organisation cannot reach this one's items through theirs.
    const through = `/api/v2/workspaces/${other.workspace}/deletion`;
    expect((await call(olga, "POST", `${through}/restore`, target)).status).toBe(404);
    expect((await call(olga, "GET", `${through}/log?batch_id=${batch}`)).data.records).toEqual([]);
    expect((await call(olga, "GET", `${through}/batches/${batch}/statement.pdf`)).status).toBe(404);
    // A member may read how long a delete can be undone, which the delete dialogs say.
    expect((await call(mo, "GET", `${base()}/settings`)).data.grace_days).toBe(7);
  });

  test("the organisation sets the undo window, 0 to 30 days", async () => {
    for (const bad of [-1, 31, 2.5])
      expect((await call(anne, "PATCH", `${orgBase()}/settings`, { grace_days: bad })).status).toBe(
        422,
      );
    const { c } = await seeded();
    await deleteConversation(c.id, 8);
    await call(anne, "PATCH", `${orgBase()}/settings`, { grace_days: 30 });
    expect((await dueItems(sql, now().toISOString())).map((i) => i.id)).not.toContain(c.id);
    expect(
      (await call(anne, "POST", `${base()}/restore`, { type: "conversation", id: c.id })).status,
    ).toBe(200);
    // Shortening is guarded (risky-guard.integration.test.ts), so the name goes with it.
    const confirm = "Gemeente Voorbeeldstad";
    await call(anne, "PATCH", `${orgBase()}/settings`, { grace_days: 0, confirm });
    await deleteConversation(c.id);
    const res = await call(anne, "POST", `${base()}/restore`, { type: "conversation", id: c.id });
    expect(res.data.code).toBe("destruction.window_closed");
    expect((await dueItems(sql, now().toISOString())).map((i) => i.id)).toContain(c.id);
    await call(anne, "PATCH", `${orgBase()}/settings`, { grace_days: 7 });
  });

  test("sample copies and transcription meter rows are never scheduled", async () => {
    const sample = await project(sql, town.workspace, anne, "Voorbeeld");
    await sql`update project set is_sample = true, deleted_at = ${ago(60)} where id = ${sample}`;
    const meter = newId();
    const live = await project(sql, town.workspace, anne, "Meter");
    await sql`insert into conversation (id, project_id, source, duration, deleted_at)
      values (${meter}, ${live}, 'STATELESS_TRANSCRIPTION', 12, ${ago(60)})`;
    const due = (await dueItems(sql, now().toISOString())).map((i) => i.id);
    expect(due).not.toContain(sample);
    expect(due).not.toContain(meter);
  });

  test("the log, the CSV and the statement in English and Dutch", async () => {
    await call(anne, "PATCH", `${base()}/settings`, { metadata_on_destruction: "keep" });
    const { c } = await seeded();
    await sql`update conversation set title = '=Kade, "noord"' where id = ${c.id}`;
    await deleteConversation(c.id);
    const batch = (await record(c.id))?.batch_id as string;
    const early = await call(anne, "GET", `${base()}/batches/${batch}/statement.pdf`);
    expect(early.data.code).toBe("destruction.statement_not_ready");
    await backdate("conversation", c.id, 8);
    await daily();

    const log = await call(anne, "GET", `${base()}/log?batch_id=${batch}&type=conversation`);
    expect(log.data.total).toBe(1);
    expect(log.data.records[0]).toMatchObject({
      object_id: c.id,
      requested_by_name: "Anne Admin",
      metadata: { title: '=Kade, "noord"' },
    });
    const none = await call(anne, "GET", `${base()}/log?from=${ago(-2)}`);
    expect(none.data.total).toBe(0);
    const csv = new TextDecoder().decode(
      (await call(anne, "GET", `${base()}/log.csv?batch_id=${batch}`)).bytes as Uint8Array,
    );
    expect(csv.split("\r\n")[0]).toContain("record_id,batch_id,object_type");
    expect(csv).toContain(c.id);
    expect(csv).toContain(`"'=Kade, ""noord"""`);
    for (const lang of ["en", "nl"]) {
      const res = await call(anne, "GET", `${base()}/batches/${batch}/statement.pdf?lang=${lang}`);
      expect(res.status).toBe(200);
      const pdf = await PDFDocument.load(res.bytes as Uint8Array);
      expect(pdf.getPageCount()).toBeGreaterThan(0);
      if (process.env.DESTRUCTION_PDF_DIR)
        await Bun.write(
          `${process.env.DESTRUCTION_PDF_DIR}/statement-${lang}.pdf`,
          res.bytes as Uint8Array,
        );
    }
    await call(anne, "PATCH", `${base()}/settings`, { metadata_on_destruction: "delete" });
  });

  test("a deleted workspace is restored or destroyed by its organisation's admins", async () => {
    const gone = await organisation(sql, s, "Gemeente Proefdorp", [[anne, "owner"]]);
    const ws = `/api/v2/workspaces/${gone.workspace}`;
    const org = `/api/v2/orgs/${gone.org}/deletion`;
    await sql`insert into workspace_destruction_setting (workspace_id, metadata_mode, updated_at)
      values (${gone.workspace}, 'keep', ${ago(0)})`;
    const projectId = await project(sql, gone.workspace, anne, "Plein");
    const c = await conversation(sql, s, projectId);
    const keep = await conversation(sql, s, projectId);
    await derived(sql, { org: gone, projectId, owner: anne, c, other: keep });
    await projectExtras(sql, { org: gone, projectId, owner: anne, elsewhere: otherProject });

    // A workspace that still has a project cannot be deleted, nor destroyed.
    expect((await call(anne, "DELETE", ws)).status).toBe(409);
    await sql`update workspace set deleted_at = ${ago(8)} where id = ${gone.workspace}`;
    await daily();
    expect(await exists("workspace", gone.workspace)).toBe(true);
    await sql`update workspace set deleted_at = null where id = ${gone.workspace}`;

    expect((await call(anne, "DELETE", `/api/projects/${projectId}`)).status).toBe(200);
    expect((await call(anne, "DELETE", ws)).status).toBe(200);
    const list = await call(anne, "GET", `${org}/workspaces`);
    expect(list.data.items.map((i) => i.id)).toEqual([gone.workspace]);
    seats.length = 0;
    expect((await call(anne, "POST", `${org}/workspaces/${gone.workspace}/restore`)).status).toBe(
      200,
    );
    expect(seats).toEqual([gone.billing]);

    expect((await call(anne, "DELETE", ws)).status).toBe(200);
    await backdate("workspace", gone.workspace, 8);
    expect((await daily()).failed).toBe(0);
    const ids = [gone.workspace, projectId, c.id, keep.id, ...c.chunks, ...keep.chunks];
    expect(await tablesNaming(sql, [...ids, gone.logo])).toEqual([]);
    // Nothing paid for it, so its billing account went too; model costs keep their ledger.
    expect(await exists("billing_account", gone.billing)).toBe(false);
    expect(await objectsNaming(s.audio, ids)).toEqual([]);
    expect(await objectsNaming(s.files, [gone.logo])).toEqual([]);
    expect(await exists("workspace", other.workspace)).toBe(true);
    expect((await objectsNaming(s.files, [other.logo])).length).toBe(1);

    const log = await call(anne, "GET", `${org}/log`);
    expect(log.data.total).toBe(4);
    const top = log.data.records.find((r) => r.object_type === "workspace");
    expect(top).toMatchObject({
      aggregation_level: "series",
      metadata: { title: "Gemeente Proefdorp team" },
    });
    const pdf = await call(anne, "GET", `${org}/batches/${top?.batch_id}/statement.pdf?lang=nl`);
    expect(pdf.status).toBe(200);
  });

  test("billing records with payment history stay, detached from the destroyed workspace", async () => {
    const paid = await organisation(sql, s, "Gemeente Betaaldorp", [[anne, "owner"]]);
    await sql`update billing_account set mollie_customer_id = 'cst_test'
      where id = ${paid.billing}`;
    await sql`update workspace set deleted_at = ${ago(8)} where id = ${paid.workspace}`;
    await daily();
    expect(await exists("workspace", paid.workspace)).toBe(false);
    const [account] = await sql`select workspace_id from billing_account
      where id = ${paid.billing}`;
    expect(account).toEqual({ workspace_id: null });
  });

  /** An entry as the API writes one for a request: ids, and nothing of what they name. */
  const audited = (at: Org, projectId: string | null, type: string, id: string) =>
    sql`insert into audit_event (id, event_id, occurred_at, org_id, workspace_id, project_id,
        actor_user_id, actor_kind, action, object_type, object_id, status, result, host,
        application)
      values (${newId()}, ${newId()}, ${ago(9)}, ${at.org}, ${at.workspace}, ${projectId},
        ${anne.appUserId}, 'user', ${`${type}.delete`}, ${type}, ${id}, 200, 'ok', 'api.test',
        'api')`;
  const trail = async () =>
    (await sql`select to_jsonb(a)::text as v from audit_event a order by seq`).map((r) => r.v);

  test("audit entries naming a conversation, project and workspace stay when each is destroyed", async () => {
    const gone = await organisation(sql, s, "Gemeente Logdorp", [[anne, "owner"]]);
    const projectId = await project(sql, gone.workspace, anne, "Markt");
    const c = await conversation(sql, s, projectId);
    const keep = await conversation(sql, s, projectId);
    await audited(gone, projectId, "conversation", c.id);
    await audited(gone, projectId, "conversation", keep.id);
    await audited(gone, projectId, "project", projectId);
    await audited(gone, null, "workspace", gone.workspace);
    const before = await trail();

    await deleteConversation(c.id, 8);
    expect((await daily()).failed).toBe(0);
    expect(await exists("conversation", c.id)).toBe(false);

    expect((await call(anne, "DELETE", `/api/projects/${projectId}`)).status).toBe(200);
    await backdate("project", projectId, 8);
    expect((await daily()).failed).toBe(0);
    expect(await exists("project", projectId)).toBe(false);

    expect((await call(anne, "DELETE", `/api/v2/workspaces/${gone.workspace}`)).status).toBe(200);
    await backdate("workspace", gone.workspace, 8);
    expect((await daily()).failed).toBe(0);
    expect(await exists("workspace", gone.workspace)).toBe(false);

    for (const id of [c.id, keep.id, projectId, gone.workspace])
      expect((await record(id))?.status).toBe("destroyed");
    expect(await trail()).toEqual(before);
  });

  const reportsLeft = async (projectId: string) =>
    (
      await sql`select id::text as id from project_report
        where project_id = ${projectId} and kind = 'report' order by id`
    ).map((r) => r.id as string);

  const report = async (projectId: string, createdDaysAgo: number, updatedDaysAgo = 0) => {
    const [r] = await sql`insert into project_report (project_id, kind, content, status,
        date_created, date_updated)
      values (${projectId}, 'report', 'Tekst', 'published', ${ago(createdDaysAgo)},
        ${ago(updatedDaysAgo)}) returning id::text as id`;
    return r?.id as string;
  };

  test("reports that used a conversation go only when its delete asked for it", async () => {
    const { projectId, c, d } = await seeded();
    // Generated after the delete: it never read the conversation.
    const later = await report(projectId, 2);
    // Written before the conversation existed, with a link to it added by hand since.
    await sql`update project_report set content = ${`Zie [conversation_id:${c.id}]`}
      where id = ${d.early}`;
    const res = await call(anne, "DELETE", `/api/conversations/${c.id}?delete_reports=true`);
    expect(res.status).toBe(200);
    // The permanent delete confirmation says the reports go too.
    const listed = await call(anne, "GET", `${base()}/recently-deleted`);
    expect(listed.data.items.find((i) => i.id === c.id)?.with_reports).toBe(true);
    await backdate("conversation", c.id, 8);
    expect((await record(c.id))?.with_reports).toBe(true);
    // Asking again cannot change the choice.
    expect((await call(anne, "DELETE", `/api/conversations/${c.id}`)).status).toBe(404);
    const batch = (await record(c.id))?.batch_id as string;
    expect((await daily()).failed).toBe(0);

    expect(await reportsLeft(projectId)).toEqual([d.draft, d.early, later].sort());
    expect(await record(c.id)).toMatchObject({ status: "destroyed", with_reports: true });
    expect((await record(c.id))?.derived).toContainEqual({
      type: "report",
      id: d.report,
      effect: "destroyed",
    });
    const csv = new TextDecoder().decode(
      (await call(anne, "GET", `${base()}/log.csv?batch_id=${batch}`)).bytes as Uint8Array,
    );
    expect(csv.split("\r\n")[0]).toContain("derived_destroyed,derived_changed");
    expect(csv).toContain(`report:${d.report}`);
    // Analysis stays all the same.
    expect(await exists("analysis_scope", d.scope)).toBe(true);
  });

  test("the choice is fixed at the delete: destroy now and bulk delete keep it", async () => {
    const one = await seeded();
    await deleteConversation(one.c.id);
    queued.length = 0;
    await call(anne, "POST", `${base()}/destroy`, {
      type: "conversation",
      id: one.c.id,
      confirm: "Over de nieuwe kade",
    });
    await engine().destroyRecorded(queued[0]?.payload.recordId as string);
    expect(await exists("project_report", one.d.report)).toBe(true);

    const two = await seeded("Bulk met rapporten");
    const bulk = await call(anne, "POST", `${base()}/bulk`, {
      project_ids: [two.projectId],
      confirm_count: 2,
      delete_reports: true,
    });
    expect(bulk.data.deleted).toBe(2);
    await sql`update conversation set deleted_at = ${ago(8)}
      where project_id = ${two.projectId}`;
    await daily();
    expect(await exists("project_report", two.d.report)).toBe(false);
    expect(await exists("project_report", two.d.early)).toBe(true);
  });

  test("a conversation deleted before deletion records existed takes no report", async () => {
    const { c, d, projectId } = await seeded();
    await sql`update conversation set deleted_at = ${ago(20)} where id = ${c.id}`;
    await daily();
    expect(await exists("conversation", c.id)).toBe(false);
    expect(await exists("project_report", d.report)).toBe(true);
    expect(await record(c.id)).toMatchObject({ status: "destroyed", with_reports: false });
    const notices = await call(anne, "GET", `/api/v2/projects/${projectId}/deletion-notices`);
    expect(notices.data as unknown).toMatchObject({ report_ids: [Number(d.report)] });
  });

  test("report mode counts what executing then destroys and changes", async () => {
    const { c, d } = await seeded("Telling");
    await call(anne, "DELETE", `/api/conversations/${c.id}?delete_reports=true`);
    await backdate("conversation", c.id, 8);
    logs.length = 0;
    await daily("report");
    const line = logs.find((l) => l.signal === "destruction.report" && l.id === c.id);
    expect(line).toMatchObject({
      type: "conversation",
      reports_destroyed: 1,
      reports_changed: 0,
      chats_destroyed: 1,
      chats_changed: 1,
      objects_destroyed: c.keys.length,
      objects_changed: 0,
    });
    expect(line?.analysis_rows_destroyed as number).toBeGreaterThan(0);
    expect(line?.analysis_rows_changed as number).toBeGreaterThan(0);
    const total = logs.find((l) => l.signal === "destruction.report.total");
    expect(total?.reports_destroyed as number).toBeGreaterThanOrEqual(1);
    expect(total?.objects_destroyed as number).toBeGreaterThanOrEqual(c.keys.length);

    const before = await sql`select count(*)::int as n from analysis_object_revision`;
    await engine().destroy({ type: "conversation", id: c.id });
    const after = await sql`select count(*)::int as n from analysis_object_revision`;
    expect(await exists("project_report", d.report)).toBe(false);
    expect((before[0]?.n as number) - (after[0]?.n as number)).toBe(1);
  });

  test("an undo of a bulk delete cannot restore what destroy now already took", async () => {
    const { c, keep, projectId } = await seeded("Race");
    const bulk = await call(anne, "POST", `${base()}/bulk`, {
      project_ids: [projectId],
      confirm_count: 2,
    });
    // A destroy now of one of them, held open just before it commits.
    const other = postgres(url, { max: 1, onnotice: () => {} });
    let commit = () => {};
    const held = new Promise<void>((done) => {
      commit = done;
    });
    let locked = () => {};
    const ready = new Promise<void>((done) => {
      locked = done;
    });
    const destroyNow = other.begin(async (tx) => {
      await tx`select id from conversation where id = ${c.id} for update`;
      await tx`update destruction_record set status = 'destroying'
        where object_id = ${c.id}`;
      locked();
      await held;
    });
    await ready;
    const undo = call(anne, "POST", `${base()}/restore-batch`, { batch_id: bulk.data.batch_id });
    // The undo is waiting on the lock.
    for (let i = 0; i < 100; i++) {
      const [w] = await sql`select count(*)::int as n from pg_stat_activity
        where datname = ${DB} and wait_event_type = 'Lock'`;
      if (w?.n) break;
      await Bun.sleep(50);
    }
    commit();
    await destroyNow;
    await other.end();

    expect((await undo).data).toMatchObject({ restored: 1 });
    const rows = await sql`select id, deleted_at from conversation
      where project_id = ${projectId}`;
    expect(rows.find((r) => r.id === c.id)?.deleted_at).not.toBeNull();
    expect(rows.find((r) => r.id === keep.id)?.deleted_at).toBeNull();
    expect((await record(c.id))?.status).toBe("destroying");
    await daily();
  });

  test("a record that no longer says destroying keeps its conversation untouched", async () => {
    const first = await seeded("Eerste");
    const second = await seeded("Tweede");
    for (const { c } of [first, second]) await deleteConversation(c.id, 8);
    // The second is taken back while the first slice's audio is being erased.
    let taken = false;
    const meanwhile = Object.assign(Object.create(s.audio) as typeof s.audio, {
      delete: async (key: string) => {
        if (!taken && key.includes(first.c.id)) {
          taken = true;
          await sql`update destruction_record set status = 'scheduled'
            where object_id = ${second.c.id}`;
          await sql`update conversation set deleted_at = null where id = ${second.c.id}`;
        }
        await (s.audio as ObjectStorage).delete(key);
      },
    });
    const ids = [second.c.id, ...second.c.chunks];
    const before = await tablesNaming(sql, ids);
    const objects = await objectsNaming(s.audio, [second.c.id]);
    const out = await engine("execute", meanwhile).destroyConversations([
      { ids: [first.c.id] },
      { ids: [second.c.id] },
    ]);
    expect(out).toMatchObject({ destroyed: 1, failed: [] });
    expect(await exists("conversation", first.c.id)).toBe(false);
    expect(await exists("conversation", second.c.id)).toBe(true);
    expect(await objectsNaming(s.audio, [second.c.id])).toEqual(objects);
    // Its rows are all there. (Queued work went when the run began, while its record still
    // said destroying.)
    const rows = (places: string[]) =>
      places.filter((p) => !/^(workflow|operation_outputs)/.test(p));
    expect(rows(await tablesNaming(sql, ids))).toEqual(rows(before));
  });

  test("a run reads the buckets' shared folders once, and times each batch", async () => {
    const projectId = await project(sql, town.workspace, anne, "Veel");
    await sql`insert into conversation (id, project_id, created_at, deleted_at)
      select gen_random_uuid(), ${projectId}, ${ago(50)}, ${ago(9)}
      from generate_series(1, 230)`;
    await sql`insert into conversation_chunk (id, conversation_id, timestamp)
      select gen_random_uuid(), id, ${ago(50)} from conversation
      where project_id = ${projectId}`;
    let listings = 0;
    const counted = Object.assign(Object.create(s.audio) as typeof s.audio, {
      list: (prefix: string) => {
        if (prefix === "retry/chunk-") listings++;
        return s.audio.list(prefix);
      },
    });
    logs.length = 0;
    const out = await runDue({
      db: database.db,
      engine: engine("execute", counted),
      logger,
      now,
      since,
    });
    expect(out.failed).toBe(0);
    expect(listings).toBe(1);
    expect(logs.filter((l) => l.signal === "destruction.scans")).toHaveLength(1);
    const timed = logs.filter((l) => l.signal === "destruction.batch");
    expect(timed.length).toBeGreaterThanOrEqual(3);
    expect(timed.every((l) => typeof l.ms === "number")).toBe(true);
  });

  test("a conversation restored just before the run is left alone", async () => {
    const { c } = await seeded();
    await deleteConversation(c.id, 8);
    await sql`update conversation set deleted_at = null where id = ${c.id}`;
    expect(await engine().destroy({ type: "conversation", id: c.id })).toEqual({
      status: "skipped",
      reason: "not_deleted",
    });
    expect(await exists("conversation", c.id)).toBe(true);
  });

  // Last, because it takes the table away from the rest of the file.
  test("deletion with chats still finishes once the old support table is dropped", async () => {
    const one = await seeded("Na het contract");
    const whole = await seeded("Hele project");
    await deleteConversation(one.c.id, 8);
    expect((await call(anne, "DELETE", `/api/projects/${whole.projectId}`)).status).toBe(200);
    await backdate("project", whole.projectId, 8);
    await sql`drop table support_request`;
    expect((await daily()).failed).toBe(0);
    expect(await exists("conversation", one.c.id)).toBe(false);
    expect(await exists("project_chat", one.d.chatOnly)).toBe(false);
    expect(await exists("project", whole.projectId)).toBe(false);
  });
});
