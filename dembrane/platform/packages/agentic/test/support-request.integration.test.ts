import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { ForbiddenError, NotFoundError, newId, PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { createLogger } from "@dembrane/observability";
import { Hono } from "hono";
import type postgres from "postgres";
import { canvasRoutes } from "../src/canvas/routes";
import type { DataDeps, OpenTicket } from "../src/data/deps";
import { supportRequest } from "../src/data/insights";
import { dataRoutes } from "../src/data/routes";
import type { AgenticRoutesDeps } from "../src/routes";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `agentic_support_${process.pid}`;
const quiet = createLogger(
  { service: "t", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);
const NOW = new Date("2026-11-24T10:00:00.000Z");

run("the assistant's support request", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  let d: DataDeps;
  const opened: Parameters<OpenTicket>[0][] = [];
  let host: Signed;
  let ws: string;
  let project: string;
  let chat: string;

  const person = async (): Promise<Signed> => {
    const p = { appUserId: newId(), directusUserId: newId(), isStaff: false };
    await sql`insert into directus_users (id) values (${p.directusUserId})`;
    await sql`insert into app_user (id, directus_user_id) values (${p.appUserId}, ${p.directusUserId})`;
    return p;
  };

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    sql = connect(url, { max: 2, onnotice: () => {} });
    d = {
      db: database.db,
      access: new Access(new DrizzleAccessStore(database.db)),
      logger: quiet,
      now: () => NOW,
      openTicket: async (t) => {
        opened.push(t);
        return { id: "ticket-1", number: 31 };
      },
    };
    host = await person();
    const org = newId();
    await sql`insert into org (id, name) values (${org}, 'Org')`;
    const ba = newId();
    await sql`insert into billing_account (id, tier, org_id) values (${ba}, 'pioneer', ${org})`;
    ws = newId();
    await sql`insert into workspace (id, name, org_id, billing_account_id) values (${ws}, 'W', ${org}, ${ba})`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role)
      values (${newId()}, ${ws}, ${host.appUserId}, 'member')`;
    project = newId();
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed)
      values (${project}, 'P', ${ws}, true)`;
    chat = newId();
    await sql`insert into project_chat (id, project_id) values (${chat}, ${project})`;
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("opens a question ticket on the project's workspace, with the chat for staff", async () => {
    opened.length = 0;
    const message = "Can I export the report as PDF?\nThe menu shows Word only.";
    const r = await supportRequest(d, host, project, {
      message,
      page_context: "On the Report page",
      chat_id: chat,
      message_id: "42",
    });
    expect(r).toEqual({ id: "ticket-1", number: 31 });
    expect(opened).toEqual([
      {
        source: "assistant",
        requesterUserId: host.directusUserId,
        workspaceId: ws,
        title: message,
        body: message,
        suggestedCategory: "question",
        context: {
          project_id: project,
          chat_id: chat,
          message_id: "42",
          page_context: "On the Report page",
        },
        messageId: "42",
        now: NOW.toISOString(),
      },
    ]);
  });

  test("a message and note past 4000 characters are clipped, as an MCP report is", async () => {
    opened.length = 0;
    await supportRequest(d, host, project, {
      message: `Export fails\n${"x".repeat(4100)}`,
      page_context: "y".repeat(4100),
    });
    const [t] = opened;
    expect(Array.from(t?.body ?? "")).toHaveLength(4000);
    expect(t?.body.endsWith("…")).toBe(true);
    expect(t?.title).toBe(t?.body);
    expect(Array.from(String(t?.context.page_context))).toHaveLength(4000);
  });

  test("without chat:use on the workspace itself the ticket stays unplaced", async () => {
    opened.length = 0;
    const access = Object.assign(Object.create(d.access), {
      workspace: async () => {
        throw new ForbiddenError("access.forbidden");
      },
    });
    await supportRequest({ ...d, access }, host, project, { message: "Hi" });
    expect(opened.map((t) => [t.workspaceId, t.context.project_id])).toEqual([[null, project]]);
  });

  test("someone outside the project, or a chat of another project, opens nothing", async () => {
    opened.length = 0;
    await expect(
      supportRequest(d, await person(), project, { message: "Hi" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    const other = newId();
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed)
      values (${other}, 'Other', ${ws}, true)`;
    const theirs = newId();
    await sql`insert into project_chat (id, project_id) values (${theirs}, ${other})`;
    await expect(
      supportRequest(d, host, project, { message: "Hi", chat_id: theirs }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(opened).toEqual([]);
  });

  test("a message id past 255 characters or a body past 256 KB is refused before anything is written", async () => {
    const app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("principal", host);
      await next();
    });
    const deps = { ...d, config: { canvas: { enabled: true } } } as unknown as AgenticRoutesDeps;
    app.route("/", dataRoutes(deps));
    app.route("/", canvasRoutes(deps));
    app.onError((err, c) =>
      c.json(
        { code: (err as { code?: string }).code },
        err instanceof PlatformError ? (err.status as 400) : 500,
      ),
    );
    const send = (path: string, body: unknown) =>
      app.request(`/api/agentic/projects/${project}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    opened.length = 0;
    const id = (n: number) => "m".repeat(n);
    expect((await send("support-request", { message: "Hi", message_id: id(256) })).status).toBe(
      422,
    );
    expect(
      (await send("insight", { kind: "wish", content: "More", message_id: id(256) })).status,
    ).toBe(422);
    await sql`update project set is_canvas_enabled = true where id = ${project}`;
    const item = await send("canvases/7/host-items", { text: "Night buses", message_id: id(256) });
    expect(item.status).toBe(422);
    const big = await send("support-request", { message: "x".repeat(300 * 1024) });
    expect([big.status, ((await big.json()) as { code: string }).code]).toEqual([
      413,
      "request.too_large",
    ]);
    expect(opened).toEqual([]);
    expect((await send("support-request", { message: "Hi", message_id: id(255) })).status).toBe(
      201,
    );
    expect(opened.map((t) => t.context.message_id)).toEqual([id(255)]);
  });
});
