import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { newId } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import postgres from "postgres";
import type { ProjectDeps } from "../src/projects";
import { deleteReport, updateReport } from "../src/reports";
import { projectsStorage } from "../src/storage";

// Which report changes are accepted. Needs a scratch Postgres (TEST_DATABASE_ADMIN_URL).
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const DB = `projects_report_status_${process.pid}`;

run("report status changes", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let url: string;
  let sql: postgres.Sql;
  let d: ProjectDeps;
  const enqueued: string[] = [];
  const owner: Signed = { appUserId: newId(), directusUserId: newId(), isStaff: false };
  const project = newId();
  const edit = { status: null, show_portal_link: null, content: null, scheduled_at: null };

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.unsafe(`create database ${DB}`);
    await a.end();
    url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${DB}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 3 });
    sql = postgres(url, { max: 1, onnotice: () => {} });
    const [org, ws, billing] = [newId(), newId(), newId()];
    await sql`insert into app_user (id, directus_user_id) values (${owner.appUserId}, ${owner.directusUserId})`;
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
        async enqueue(def) {
          enqueued.push(def.name);
          return "job";
        },
      },
      now: () => new Date(),
    };
  });
  afterAll(async () => {
    await sql.end();
    await database.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.end();
  });

  const report = async (status: string) => {
    const [r] =
      await sql`insert into project_report (project_id, status, language, kind, content, date_created)
      values (${project}, ${status}, 'en', 'report', '# Done', now()) returning id::int`;
    return r?.id as number;
  };
  const row = async (id: number) => {
    const [r] = await sql`select status, deleted_at from project_report where id = ${id}`;
    return r;
  };

  test("a deleted report cannot be published, and the live one stays public", async () => {
    const live = await report("published");
    const gone = await report("archived");
    await deleteReport(d, owner, project, gone);
    enqueued.length = 0;
    await expect(
      updateReport(d, owner, project, gone, { ...edit, status: "published" }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await row(gone))?.status).toBe("archived");
    expect((await row(live))?.status).toBe("published");
    expect(enqueued).toEqual([]);
  });

  test("a publish arriving while the report is being deleted waits and is refused", async () => {
    const rid = await report("archived");
    const other = postgres(url, { max: 1, onnotice: () => {} });
    enqueued.length = 0;
    try {
      let publishing: Promise<unknown> = Promise.resolve();
      await other.begin(async (tx) => {
        await tx`update project_report set deleted_at = now() where id = ${rid}`;
        publishing = updateReport(d, owner, project, rid, { ...edit, status: "published" }).catch(
          (e: unknown) => e,
        );
        // Commit once the publish is waiting on the row the delete holds.
        for (let i = 0; ; i++) {
          const [w] = await sql`select count(*)::int as n from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`;
          if (w?.n) break;
          if (i > 1000) throw new Error("the publish never waited");
          await Bun.sleep(5);
        }
      });
      expect(await publishing).toMatchObject({ status: 404 });
      expect((await row(rid))?.status).toBe("archived");
      expect(enqueued).toEqual([]);
    } finally {
      await other.end();
    }
  });

  test("only a finished report can be published", async () => {
    enqueued.length = 0;
    for (const status of ["draft", "scheduled", "error", "cancelled"]) {
      const rid = await report(status);
      await expect(
        updateReport(d, owner, project, rid, { ...edit, status: "published" }),
      ).rejects.toMatchObject({ status: 400 });
      expect((await row(rid))?.status).toBe(status);
    }
    expect(enqueued).toEqual([]);
  });

  test("a status the product does not have is refused", async () => {
    const rid = await report("archived");
    for (const status of ["live", "draft", "error", ""])
      await expect(updateReport(d, owner, project, rid, { ...edit, status })).rejects.toMatchObject(
        { status: 400 },
      );
    expect((await row(rid))?.status).toBe("archived");
  });

  test("publishing, unpublishing, cancelling and rescheduling still work", async () => {
    const done = await report("archived");
    await updateReport(d, owner, project, done, { ...edit, status: "published" });
    await updateReport(d, owner, project, done, { ...edit, status: "archived" });
    expect((await row(done))?.status).toBe("archived");
    const running = await report("draft");
    await updateReport(d, owner, project, running, { ...edit, status: "cancelled" });
    const later = new Date(Date.now() + 3_600_000).toISOString();
    await updateReport(d, owner, project, running, {
      ...edit,
      status: "scheduled",
      scheduled_at: later,
    });
    expect((await row(running))?.status).toBe("scheduled");
    await updateReport(d, owner, project, running, { ...edit, scheduled_at: later });
  });
});
