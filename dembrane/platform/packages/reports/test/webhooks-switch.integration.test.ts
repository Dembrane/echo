import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { migrate } from "@dembrane/db";
import { installQueueSchema } from "@dembrane/queue";
import postgres from "postgres";

// The reports worker queues summary and report events only while webhooks are switched on.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const fixture = new URL("./fixtures/switch-worker.ts", import.meta.url).pathname;
const PROJECT = "f0000000-0000-4000-8000-00000000ab01";
const CONVERSATION = "c1000000-0000-4000-8000-00000000ab01";
const base = admin ? admin.slice(0, admin.lastIndexOf("/")) : "";

run("the reports worker and the webhooks switch", () => {
  setDefaultTimeout(120_000);
  const databases: string[] = [];
  const root = () => postgres(admin as string, { max: 1, onnotice: () => {} });

  afterAll(async () => {
    const a = root();
    for (const name of databases) await a.unsafe(`drop database if exists ${name} with (force)`);
    await a.end();
  });

  // Generates one report in its own database and counts the webhook deliveries queued.
  async function queuedWith(webhooks: "on" | "off"): Promise<number> {
    const name = `reports_switch_${webhooks}_${process.pid}`;
    databases.push(name);
    const url = `${base}/${name}`;
    const a = root();
    await a.unsafe(`drop database if exists ${name} with (force)`);
    await a.unsafe(`create database ${name}`);
    await a.end();
    await migrate(url, { appEnv: "test" });
    await installQueueSchema(url);
    const sql = postgres(url, { max: 1, onnotice: () => {} });
    await sql`insert into project (id, name, language, is_conversation_allowed, created_at, updated_at)
      values (${PROJECT}, 'Switch', 'en', true, now(), now())`;
    await sql`insert into conversation (id, project_id, participant_name, is_finished, created_at, updated_at)
      values (${CONVERSATION}, ${PROJECT}, 'Resident', true, now(), now())`;
    await sql`insert into conversation_chunk (id, conversation_id, timestamp, transcript, created_at, updated_at)
      values ('c2000000-0000-4000-8000-00000000ab01', ${CONVERSATION}, now(), 'The buses stop at eleven.', now(), now())`;
    await sql`insert into project_webhook (id, project_id, name, url, events, status, date_created)
      values ('e0000000-0000-4000-8000-00000000ab01', ${PROJECT}, 'hook', 'https://example.test/in',
        '["conversation.summarized","report.generated"]', 'published', now())`;
    const [r] =
      await sql`insert into project_report (project_id, status, language, kind, content, date_created)
      values (${PROJECT}, 'draft', 'en', 'report', '', now()) returning id::int`;
    const worker = Bun.spawn(["bun", fixture], {
      env: {
        ...process.env,
        QUEUE_URL: url,
        EXECUTOR: `switch-${webhooks}`,
        WEBHOOKS: webhooks,
        PROJECT_ID: PROJECT,
        REPORT_ID: String(r?.id),
      },
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      const done = async () => {
        const [w] = await sql`select status from dbos.workflow_status
          where queue_name = 'reports.generate' and status = 'SUCCESS' limit 1`;
        return Boolean(w);
      };
      const end = Date.now() + 60_000;
      while (!(await done()) && Date.now() < end) await Bun.sleep(200);
      expect(await done()).toBe(true);
      const [report] = await sql`select status from project_report where id = ${r?.id}`;
      expect(report?.status).toBe("archived");
      const [n] = await sql`select count(*)::int as n from dbos.workflow_status
        where queue_name = 'webhooks.dispatch'`;
      return n?.n as number;
    } finally {
      worker.kill(9);
      await sql.end();
    }
  }

  test("queues the summary and report events while webhooks are on", async () => {
    expect(await queuedWith("on")).toBe(2);
  });

  test("queues nothing while webhooks are off", async () => {
    expect(await queuedWith("off")).toBe(0);
  });
});
