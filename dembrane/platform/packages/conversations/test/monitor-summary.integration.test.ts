import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { ForbiddenError, newId, PlatformError } from "@dembrane/core";
import { createDb, createTestDatabase } from "@dembrane/db";
import type { Env } from "@dembrane/http";
import { Hono } from "hono";
import type { ConversationsDeps } from "../src/deps";
import { liveRoutes } from "../src/live/routes";
import { admin, PROJECT, quiet, seed } from "./pipeline-harness";

(admin ? describe : describe.skip)("Monitor counts for session help", () => {
  setDefaultTimeout(30_000);
  let database: ReturnType<typeof createDb>;
  const person = newId();
  const path = "/api/v2/bff/conversations/monitor";
  const request = (url: string, enabled = true, signedIn = true) => {
    const d = {
      db: database.db,
      logger: quiet,
      access: {
        project: async (_who: unknown, id: string, policy: string) => {
          if (id !== PROJECT || policy !== "conversation:read")
            throw new ForbiddenError("access.forbidden");
          return { project: { workspaceId: null }, tier: "innovator" };
        },
      },
      settings: { monitorEnabled: enabled },
      now: () => new Date(),
    } as unknown as ConversationsDeps;
    const app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set(
        "principal",
        signedIn ? { appUserId: person, directusUserId: person, isStaff: false } : null,
      );
      await next();
    });
    app.onError((e, c) => c.json({}, e instanceof PlatformError ? (e.status as 400) : 500));
    app.route("/", liveRoutes(d));
    return app.request(url);
  };

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, `monitor_summary_${process.pid}`);
    database = createDb({ url, poolMax: 2 });
    const sql = database.client;
    const id = newId();
    await seed(sql, id);
    await sql`insert into conversation_chunk (id, conversation_id, timestamp, source, transcript)
      values (${newId()}, ${id}, now(), 'PORTAL_AUDIO', 'Private text')`;
  });
  afterAll(() => database.close());

  const help = `${path}/summary?project_id=${PROJECT}`;
  test("returns exactly the current counts and no roster, passages or visitor data", async () => {
    const full = (await (await request(`${path}?project_id=${PROJECT}`)).json()) as {
      summary: Record<string, number>;
    };
    expect(full.summary.total).toBe(1);
    const response = await request(help);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(await response.json()).toEqual({ summary: full.summary });
    expect(Object.values(full.summary).every(Number.isFinite)).toBe(true);
  });

  test("requires a signed-in reader for the requested project, even with Monitor off", async () => {
    expect((await request(help, true, false)).status).toBe(401);
    expect((await request(help.replace(PROJECT, newId()))).status).toBe(403);
    expect((await request(help.replace(PROJECT, newId()), false)).status).toBe(403);
    expect(await (await request(help, false)).json()).toEqual({ summary: null });
  });
});
