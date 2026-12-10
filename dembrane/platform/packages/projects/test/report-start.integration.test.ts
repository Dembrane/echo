import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { newId } from "@dembrane/core";
import { createDb, migrate } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import postgres from "postgres";
import type { ProjectDeps } from "../src/projects";
import { createReport } from "../src/reports";
import { projectsStorage } from "../src/storage";

// Report limits when two requests overlap. Needs a scratch Postgres (TEST_DATABASE_ADMIN_URL).
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const DB = `projects_report_start_${process.pid}`;

run("two report requests at once", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  const owner: Signed = { appUserId: newId(), directusUserId: newId(), isStaff: false };
  const own = newId();
  const sample = newId();
  const now = { language: "en", user_instructions: null, scheduled_at: null };

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.unsafe(`create database ${DB}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${DB}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 3 });
    sql = postgres(url, { max: 1, onnotice: () => {} });
    const [org, ws, billing] = [newId(), newId(), newId()];
    await sql`insert into directus_users (id) values (${owner.directusUserId})`;
    await sql`insert into app_user (id, directus_user_id) values (${owner.appUserId}, ${owner.directusUserId})`;
    await sql`insert into org (id, name) values (${org}, 'Org')`;
    await sql`insert into billing_account (id, org_id, tier) values (${billing}, ${org}, 'free')`;
    await sql`insert into workspace (id, name, org_id, billing_account_id) values (${ws}, 'W', ${org}, ${billing})`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role) values (${newId()}, ${ws}, ${owner.appUserId}, 'owner')`;
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed) values (${own}, 'P', ${ws}, true)`;
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed, is_sample)
      values (${sample}, 'S', ${ws}, true, true)`;
  });
  afterAll(async () => {
    await sql.end();
    await database.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${DB} with (force)`);
    await a.end();
  });

  /**
   * Starts one request and stops it after its report is written but before it commits, then
   * runs a second one against it; returns both outcomes.
   */
  async function overlapping(project: string, second: Parameters<typeof createReport>[3]) {
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let paused = false;
    const d: ProjectDeps = {
      db: database.db,
      store: projectsStorage(database.db),
      access: new Access(new DrizzleAccessStore(database.db)),
      jobs: {
        async enqueue() {
          if (!paused) {
            paused = true;
            reached.resolve();
            await release.promise;
          }
          return "job";
        },
      },
      now: () => new Date(),
    };
    const outcome = (p: Promise<unknown>) =>
      p.then(
        (): { status: number; code?: string } => ({ status: 202 }),
        (e: { status: number; code: string }) => ({ status: e.status, code: e.code }),
      );
    const first = outcome(createReport(d, owner, project, now));
    // A first request that never reaches the pause fails the test with its outcome.
    expect(await Promise.race([reached.promise.then(() => "paused"), first])).toBe("paused");
    let done = false;
    const other = outcome(createReport(d, owner, project, second)).finally(() => {
      done = true;
    });
    // Let the first commit once the second has either finished or is waiting its turn.
    for (let i = 0; i < 1000 && !done; i++) {
      const [w] = await sql`select count(*)::int as n from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`;
      if (w?.n) break;
      await Bun.sleep(5);
    }
    release.resolve();
    return [await first, await other];
  }

  const reports = async (project: string) => {
    const [r] = await sql`select count(*)::int as n from project_report
      where project_id = ${project} and deleted_at is null`;
    return r?.n;
  };

  test("a project gets one draft", async () => {
    expect(await overlapping(own, now)).toEqual([
      { status: 202 },
      { status: 409, code: "report.already_generating" },
    ]);
    expect(await reports(own)).toBe(1);
  });

  test("a free sample keeps one report", async () => {
    const later = new Date(Date.now() + 3_600_000).toISOString();
    const [first, second] = await overlapping(sample, { ...now, scheduled_at: later });
    expect(first).toEqual({ status: 202 });
    expect(second).toMatchObject({ status: 402 });
    expect(await reports(sample)).toBe(1);
  });
});
