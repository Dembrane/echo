import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { BadRequestError, ForbiddenError, newId } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import postgres from "postgres";
import type { ProjectDeps } from "../src/projects";
import { latestReport, listReports, updateReport } from "../src/reports";
import { projectsStorage } from "../src/storage";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `projects_report_v2_coexist_${process.pid}`;
const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${dbName}` : "";

const edit = { status: null, show_portal_link: null, content: null, scheduled_at: null };

run("Report v2 coexistence in projects", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let database: ReturnType<typeof createDb>;
  let d: ProjectDeps;
  const owner: Signed = {
    appUserId: newId(),
    directusUserId: newId(),
    isStaff: false,
  };
  const project = newId();
  const enqueued: { name: string; payload: unknown }[] = [];

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 2 });
    sql = postgres(url, { max: 1, onnotice: () => {} });

    const [org, ws, billing] = [newId(), newId(), newId()];
    await sql`insert into app_user (id, email) values (${owner.appUserId}, 'owner@example.com')`;
    await sql`insert into org (id, name) values (${org}, 'Org')`;
    await sql`insert into billing_account (id, org_id) values (${billing}, ${org})`;
    await sql`insert into workspace (id, name, org_id, billing_account_id) values (${ws}, 'W', ${org}, ${billing})`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role) values (${newId()}, ${ws}, ${owner.appUserId}, 'owner')`;
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed) values (${project}, 'P', ${ws}, true)`;

    d = {
      db: database.db,
      store: projectsStorage(database.db),
      access: new Access(new DrizzleAccessStore(database.db)),
      jobs: {
        async enqueue(def, payload) {
          enqueued.push({ name: def.name, payload });
          return "job";
        },
      },
      now: () => new Date(),
    };
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("draft or error report_v2 cannot be published and refuses content or schedule edits", async () => {
    const [draft] =
      await sql`insert into project_report (project_id, status, language, kind, content, date_created)
      values (${project}, 'draft', 'en', 'report_v2', '', now()) returning id::int`;
    const [failed] =
      await sql`insert into project_report (project_id, status, language, kind, content, date_created)
      values (${project}, 'error', 'en', 'report_v2', '', now()) returning id::int`;
    const [archived] =
      await sql`insert into project_report (project_id, status, language, kind, content, date_created)
      values (${project}, 'archived', 'en', 'report_v2', '{}', now()) returning id::int`;

    const expectNotEditable = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        throw new Error("expected BadRequestError");
      } catch (err) {
        expect(err).toBeInstanceOf(BadRequestError);
        expect((err as BadRequestError).code).toBe("report.v2_not_editable");
      }
    };

    await expectNotEditable(() =>
      updateReport(d, owner, project, draft?.id as number, { ...edit, status: "published" }),
    );
    await expectNotEditable(() =>
      updateReport(d, owner, project, failed?.id as number, { ...edit, status: "published" }),
    );
    await expectNotEditable(() =>
      updateReport(d, owner, project, archived?.id as number, { ...edit, content: "tampered" }),
    );
    await expectNotEditable(() =>
      updateReport(d, owner, project, archived?.id as number, {
        ...edit,
        scheduled_at: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    );
  });

  test("publishing report_v2 archives published v1 report and keeps v1 list/latest unchanged", async () => {
    const [v1] =
      await sql`insert into project_report (project_id, status, language, kind, content, date_created)
      values (${project}, 'published', 'en', 'report', '# V1 Report', now() - interval '1 minute') returning id::int`;
    const [v2] =
      await sql`insert into project_report (project_id, status, language, kind, content, date_created)
      values (${project}, 'archived', 'en', 'report_v2', '{}', now()) returning id::int`;

    enqueued.length = 0;
    const published = await updateReport(d, owner, project, v2?.id as number, {
      ...edit,
      status: "published",
    });
    expect(published.status).toBe("published");
    // The reused v1 PATCH serializes bigint IDs as decimal strings.
    expect(published.id).toBe(String(v2?.id));
    expect(enqueued).toEqual([
      {
        name: "reports.notify-subscribers",
        payload: { projectId: project, reportId: v2?.id as number },
      },
    ]);

    // v1 report was archived because only one report (v1 or v2) is published at a time.
    const [v1After] = await sql`select status from project_report where id = ${v1?.id as number}`;
    expect(v1After?.status).toBe("archived");

    // v1 listReports and latestReport ignore report_v2 rows.
    const list = await listReports(d, owner, project);
    expect(list.map((r) => Number(r.id))).toEqual([v1?.id as number]);
    const latest = await latestReport(d, owner, project);
    expect(latest?.title).toBe("V1 Report");
    expect(Number((latest as Record<string, unknown> | null)?.id)).toBe(v1?.id as number);

    // Unpublishing v2 back to archived works.
    const unpublished = await updateReport(d, owner, project, v2?.id as number, {
      ...edit,
      status: "archived",
    });
    expect(unpublished.status).toBe("archived");
  });

  test("a project editor can withdraw a map and change the portal link but cannot publish a draft", async () => {
    const author: Signed = { appUserId: newId(), directusUserId: newId(), isStaff: false };
    await sql`insert into app_user(id,email) values (${author.appUserId},'author@example.com')`;
    await sql`insert into workspace_membership(id,workspace_id,user_id,role)
              select ${newId()},workspace_id,${author.appUserId},'external' from project where id=${project}`;
    const [row] =
      await sql`insert into project_report(project_id,status,language,kind,content,show_portal_link,date_created)
       values (${project},'published','en','report_v2','{}',false,now()) returning id::int`;
    const id = Number(row!.id);
    await d.access.project(author, project, "report:generate");
    await updateReport(d, author, project, id, { ...edit, show_portal_link: true });
    await updateReport(d, author, project, id, { ...edit, status: "archived" });
    await expect(
      updateReport(d, author, project, id, { ...edit, status: "published" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const [current] = await sql`select status,show_portal_link from project_report where id=${id}`;
    expect(current).toMatchObject({ status: "archived", show_portal_link: true });
  });

  test("two publishers selecting different versions leave only one public copy", async () => {
    const rows =
      await sql`insert into project_report(project_id,status,language,kind,content,date_created)
        values (${project},'archived','en','report_v2','{}',now()),(${project},'archived','en','report_v2','{}',now()) returning id::int`;
    await Promise.all(
      rows.map((row, i) =>
        updateReport(d, owner, i ? project.toUpperCase() : project, row.id, {
          ...edit,
          status: "published",
        }),
      ),
    );
    const publicRows =
      await sql`select id from project_report where project_id=${project} and status='published'`;
    expect(publicRows).toHaveLength(1);
  });

  test("a report_v2 map of several projects cannot be published (decision B)", async () => {
    const spec = JSON.stringify({
      version: 2,
      projects: [
        { id: "aaaaaaaaaaaa", code: "P1", name: "Library" },
        { id: "bbbbbbbbbbbb", code: "P2", name: "Park" },
      ],
    });
    const [multi] =
      await sql`insert into project_report (project_id, status, language, kind, content, date_created)
      values (${project}, 'archived', 'en', 'report_v2', ${spec}, now()) returning id::int`;
    try {
      await updateReport(d, owner, project, multi?.id as number, { ...edit, status: "published" });
      throw new Error("expected BadRequestError");
    } catch (err) {
      expect(err).toBeInstanceOf(BadRequestError);
      expect((err as BadRequestError).code).toBe("report.v2_multi_project_not_shareable");
    }
    const [after] = await sql`select status from project_report where id = ${multi?.id as number}`;
    expect(after?.status).toBe("archived");
  });
});
