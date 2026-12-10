import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "@dembrane/db";
import { installQueueSchema } from "@dembrane/queue";
import postgres from "postgres";

// Runs against its own database on the Postgres named by TEST_DATABASE_ADMIN_URL, never
// the parity databases.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const suffix = `${process.pid}_${crypto.randomUUID().slice(0, 8)}`;
const dbName = `reports_recovery_test_${suffix}`;
const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${dbName}` : "";
const trace = join(tmpdir(), `echo-report-recovery-${suffix}.log`);
const fixture = new URL("./fixtures/worker.ts", import.meta.url).pathname;
const PROJECT = "f0000000-0000-4000-8000-00000000aa01";
const CONVERSATION = "c1000000-0000-4000-8000-00000000aa01";

interface Worker {
  readonly name: string;
  readonly proc: ReturnType<typeof Bun.spawn>;
  readonly stderr: () => string;
}

function spawn(executor: string, env: Record<string, string>): Worker {
  const proc = Bun.spawn(["bun", fixture], {
    env: {
      ...process.env,
      QUEUE_URL: url,
      TRACE_FILE: trace,
      EXECUTOR: executor,
      PROJECT_ID: PROJECT,
      REPORT_ID: "1",
      ...env,
    },
    stdout: "ignore",
    stderr: "pipe",
  });
  let err = "";
  void new Response(proc.stderr).text().then((t) => {
    err = t;
  });
  return { name: executor, proc, stderr: () => err };
}
const lines = () => readFileSync(trace, "utf8").trim().split("\n").filter(Boolean);
async function until(
  check: () => boolean | Promise<boolean>,
  alive: readonly Worker[] = [],
  ms = 45_000,
) {
  const end = Date.now() + ms;
  while (!(await check())) {
    for (const w of alive) {
      if (w.proc.exitCode !== null) {
        await Bun.sleep(50);
        throw new Error(
          `${w.name} exited unexpectedly (${w.proc.exitCode}); trace:\n${readFileSync(trace, "utf8")}\nstderr:\n${w.stderr()}`,
        );
      }
    }
    if (Date.now() > end) {
      const errs = alive
        .filter((w) => w.stderr().trim().length > 0)
        .map((w) => `[${w.name}] ${w.stderr().trim()}`)
        .join("\n");
      throw new Error(`timed out; trace:\n${readFileSync(trace, "utf8")}\nstderr:\n${errs}`);
    }
    await Bun.sleep(50);
  }
}

run("report generation survives a killed worker", () => {
  setDefaultTimeout(90_000);
  const procs: Worker[] = [];
  afterAll(async () => {
    for (const w of procs) w.proc.kill(9);
    await Promise.all(procs.map((w) => w.proc.exited));
    rmSync(trace, { force: true });
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("a worker killed inside generate is resumed elsewhere without summarising again", async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    await migrate(url, { appEnv: "test" });
    await installQueueSchema(url);
    const sql = postgres(url, { max: 1, onnotice: () => {} });
    try {
      await sql`insert into project (id, name, language, is_conversation_allowed, created_at, updated_at)
        values (${PROJECT}, 'Crash', 'en', true, now(), now())`;
      await sql`insert into conversation (id, project_id, participant_name, created_at, updated_at)
        values (${CONVERSATION}, ${PROJECT}, 'Resident', now(), now())`;
      await sql`insert into conversation_chunk (id, conversation_id, timestamp, transcript, created_at, updated_at)
        values ('c2000000-0000-4000-8000-00000000aa01', ${CONVERSATION}, now(), 'The buses stop at eleven.', now(), now())`;
      await sql`insert into project_report (project_id, status, language, kind, content, date_created)
        values (${PROJECT}, 'draft', 'en', 'report', '', now())`;
      writeFileSync(trace, "");

      const first = spawn("worker-a", { START: "1", HANG: "1" });
      procs.push(first);
      await until(() => lines().includes("worker-a step generate"), [first]);
      first.proc.kill(9);
      await first.proc.exited;

      const second = spawn("worker-b", {});
      procs.push(second);
      await until(() => lines().includes("worker-b webhook"), [second]);
      // The webhook is the run's last traced step; its "completed" event is written after it.
      const events = () =>
        sql`select event from processing_status where project_id = ${PROJECT} order by id`;
      await until(async () => (await events()).length >= 2, [second]);

      const work = lines().filter((l) => !l.endsWith(" ready"));
      expect(work).toEqual([
        `worker-a step summarize:${CONVERSATION}`,
        // Every call of the run, the resumed one too, is billed to the report.
        "worker-a model summary report:1",
        "worker-a step generate",
        "worker-b step generate",
        "worker-b model report report:1",
        "worker-b webhook",
      ]);
      const [report] =
        await sql`select status, content, error_code from project_report where id = 1`;
      expect(report).toEqual({
        status: "archived",
        content: "# Crash-safe report\n\nResidents want buses.",
        error_code: null,
      });
      const [conv] = await sql`select summary from conversation where id = ${CONVERSATION}`;
      expect(conv?.summary).toBe("Residents want later buses.");
      expect((await events()).map((e) => e.event)).toEqual([
        "task_create_report.completed",
        "task_create_report_continue.completed",
      ]);
    } finally {
      await sql.end();
    }
    // Two worker processes, a kill and a DBOS recovery sweep: seconds alone, far longer while
    // the whole suite runs in parallel. The explicit limit holds under --parallel, where the
    // describe-level default was not applied and the test failed at 15 s.
  }, 90_000);
});
