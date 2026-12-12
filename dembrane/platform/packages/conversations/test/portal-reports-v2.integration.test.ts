import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { newId } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import type { Env } from "@dembrane/http";
import { Hono } from "hono";
import postgres from "postgres";
import type { ConversationsDeps } from "../src/deps";
import { publicReportRoutes } from "../src/portal/reports";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `conv_portal_reports_v2_${process.pid}`;
const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${dbName}` : "";

run("portal public report routes with report_v2", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let database: ReturnType<typeof createDb>;
  let app: Hono<Env>;
  const project = newId();

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 2 });
    sql = postgres(url, { max: 1, onnotice: () => {} });

    await sql`insert into project (id, name, language, is_conversation_allowed, created_at, updated_at)
      values (${project}, 'Portal Coexist', 'en', true, now(), now())`;

    app = new Hono<Env>();
    app.onError((err, c) => {
      const status = (err as { status?: number }).status ?? 500;
      const code = (err as { code?: string }).code ?? "error";
      return c.json({ error: code }, status as never);
    });
    app.route(
      "/",
      publicReportRoutes({
        db: database.db,
        now: () => new Date(),
      } as unknown as ConversationsDeps),
    );
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("latest without kinds ignores report_v2, latest with kinds returns kind, detail ignores report_v2, metric/views accept report_v2", async () => {
    const [v1] =
      await sql`insert into project_report (project_id, status, language, kind, content, show_portal_link, date_created)
      values (${project}, 'published', 'en', 'report', '# V1', true, now() - interval '2 minutes') returning id::int`;
    const [v2] =
      await sql`insert into project_report (project_id, status, language, kind, content, show_portal_link, date_created)
      values (${project}, 'published', 'en', 'report_v2', '{}', true, now()) returning id::int`;

    const v1Id = v1?.id as number;
    const v2Id = v2?.id as number;

    // 1. Default latest (no ?kinds) returns v1 unchanged with NO `kind` property.
    const resDefault = await app.request(`/api/participant/${project}/report/latest`);
    expect(resDefault.status).toBe(200);
    const bodyDefault = (await resDefault.json()) as Record<string, unknown>;
    expect(bodyDefault).toEqual({
      id: v1Id,
      status: "published",
      project_id: project,
      show_portal_link: true,
    });
    expect("kind" in bodyDefault).toBe(false);

    // 2. ?kinds=report,report_v2 returns the newer published v2 row WITH `kind: "report_v2"`.
    const resBoth = await app.request(
      `/api/participant/${project}/report/latest?kinds=report,report_v2`,
    );
    expect(resBoth.status).toBe(200);
    expect(await resBoth.json()).toEqual({
      id: v2Id,
      kind: "report_v2",
      status: "published",
      project_id: project,
      show_portal_link: true,
    });

    // 3. v1 detail route refuses report_v2 with 404.
    const resV1Detail = await app.request(`/api/participant/${project}/report/${v2Id}/detail`);
    expect(resV1Detail.status).toBe(404);

    // 4. metric accepts a published v2 id and views counts it.
    const resMetric = await app.request(`/api/participant/${project}/report/metric`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ project_report_id: v2Id, type: "view" }),
    });
    expect(resMetric.status).toBe(200);

    const resViews = await app.request(`/api/participant/${project}/report/views`);
    expect(resViews.status).toBe(200);
    expect(await resViews.json()).toEqual({ recent: 1 });
  });
});
