import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DBOSClient } from "@dbos-inc/dbos-sdk";
import { createTestDatabase } from "@dembrane/db";
import { createLogger, initTracing } from "@dembrane/observability";
import postgres from "postgres";
import { installQueueSchema, Queue } from "../src";
import { impatient, ordinary } from "./fixtures/jobs";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const suffix = `${process.pid}_${crypto.randomUUID().slice(0, 8)}`;
const dbName = `queue_recovery_test_${suffix}`;
const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${dbName}` : "";
const trace = join(tmpdir(), `echo-recovery-${suffix}.log`);
const fixture = new URL("./fixtures/worker.ts", import.meta.url).pathname;

interface Worker {
  readonly name: string;
  readonly proc: ReturnType<typeof Bun.spawn>;
  readonly stderr: () => string;
}

function spawn(executor: string, env: Record<string, string>): Worker {
  const proc = Bun.spawn(["bun", fixture], {
    env: { ...process.env, QUEUE_URL: url, TRACE_FILE: trace, EXECUTOR: executor, ...env },
    stdout: "ignore",
    stderr: "pipe",
  });
  let err = "";
  void new Response(proc.stderr).text().then((t) => {
    err = t;
  });
  return { name: executor, proc, stderr: () => err };
}
const traceLines = () => readFileSync(trace, "utf8").trim().split("\n").filter(Boolean);
async function until(
  check: () => boolean | Promise<boolean>,
  alive: readonly Worker[] = [],
  ms = 30_000,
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
async function freshDatabase() {
  await createTestDatabase(admin as string, dbName);
  await installQueueSchema(url);
  writeFileSync(trace, "");
}

run("dead worker recovery", () => {
  setDefaultTimeout(60_000);
  const procs: Worker[] = [];
  afterEach(async () => {
    const running = procs.splice(0);
    for (const w of running) w.proc.kill(9);
    await Promise.all(running.map((w) => w.proc.exited));
  });
  afterAll(async () => {
    rmSync(trace, { force: true });
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("a workflow on a killed worker resumes on another worker without re-running finished steps", async () => {
    await freshDatabase();

    const first = spawn("worker-a", { START: "1", HANG: "1" });
    procs.push(first);
    await until(() => traceLines().includes("worker-a second start pipe-1"), [first]);
    first.proc.kill(9);
    await first.proc.exited;

    const second = spawn("worker-b", {});
    procs.push(second);
    await until(() => traceLines().includes("worker-b finished pipe-1"), [second]);

    const lines = traceLines().filter((l) => l.includes("pipe-1"));
    expect(lines).toEqual([
      "worker-a first pipe-1",
      "worker-a second start pipe-1",
      "worker-b second start pipe-1",
      "worker-b second done pipe-1",
      "worker-b finished pipe-1",
    ]);
  }, 60_000);

  test("a job that loses every worker is set aside, the job beside it finishes, and a person resumes the first", async () => {
    await freshDatabase();
    const sql = postgres(url, { max: 1, onnotice: () => {} });
    const jobs = new Queue(
      url,
      createLogger({ service: "t", release: "r", env: "test", level: "silent" }),
      initTracing({ service: "t", release: "r", env: "test", sampleRatio: 0 }).tracer,
    );
    const dbos = await DBOSClient.create({
      systemDatabaseUrl: url,
      systemDatabaseSchemaName: "dbos",
    });
    const status = async (id: string) =>
      (await sql`select status from dbos.workflow_status where workflow_uuid = ${id}`)[0]?.status;
    // A job's "finished" trace line is its handler's last; DBOS records the outcome after.
    const settled = async (id: string) => !["ENQUEUED", "PENDING"].includes(await status(id));
    const counts = () =>
      sql`select workflow_id, queue_name, lost, set_aside_at is not null as set_aside
          from dbos_workflow_lost_worker order by workflow_id`;
    const has = (line: string) => traceLines().includes(line);
    try {
      await jobs.start([impatient, ordinary]);
      await jobs.enqueue(impatient, { id: "stuck" }, { workflowId: "stuck" });
      await jobs.enqueue(ordinary, { id: "beside" }, { workflowId: "beside" });

      // Both jobs are running when the first worker stops; on the next one only "stuck" hangs.
      const a = spawn("worker-a", { HANG_JOBS: "stuck,beside" });
      procs.push(a);
      await until(
        () => has("worker-a second start stuck") && has("worker-a second start beside"),
        [a],
      );
      a.proc.kill(9);
      await a.proc.exited;

      const b = spawn("worker-b", { HANG_JOBS: "stuck" });
      procs.push(b);
      await until(
        async () =>
          has("worker-b second start stuck") &&
          has("worker-b finished beside") &&
          (await settled("beside")),
        [b],
      );
      b.proc.kill(9);
      await b.proc.exited;

      const c = spawn("worker-c", { HANG_JOBS: "stuck" });
      procs.push(c);
      await until(() => has("worker-c second start stuck"), [c]);
      c.proc.kill(9);
      await c.proc.exited;

      // The third lost worker passes the job's limit of two: the next worker leaves it alone.
      const d = spawn("worker-d", {});
      procs.push(d);
      await until(async () => (await status("stuck")) === "CANCELLED", [d]);
      await until(
        async () => (await counts()).every((row) => row.set_aside) && has("worker-d ready"),
        [d],
      );
      expect([...(await counts())]).toEqual([
        { workflow_id: "stuck", queue_name: "test.impatient", lost: 3, set_aside: true },
      ]);
      expect(await status("beside")).toBe("SUCCESS");
      expect(traceLines().filter((l) => l.startsWith("worker-d"))).toEqual(["worker-d ready"]);

      // A person resumes it on the queue its count row kept; it continues after step one.
      const [kept] = await counts();
      await dbos.resumeWorkflow("stuck", { queueName: kept?.queue_name });
      await until(() => has("worker-d finished stuck"), [d]);
      await until(async () => (await counts()).length === 0, [d]);
      await until(() => settled("stuck"), [d]);
      expect(await status("stuck")).toBe("SUCCESS");
      expect(traceLines().filter((l) => l.endsWith("first stuck"))).toEqual([
        "worker-a first stuck",
      ]);
    } finally {
      await dbos.destroy();
      await jobs.stop();
      await sql.end();
    }
  }, 60_000);
});
