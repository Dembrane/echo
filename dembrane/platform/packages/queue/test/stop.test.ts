import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "@dembrane/db";
import postgres from "postgres";
import { installQueueSchema } from "../src";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const suffix = `${process.pid}_${crypto.randomUUID().slice(0, 8)}`;
const dbName = `queue_stop_test_${suffix}`;
const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${dbName}` : "";
const trace = join(tmpdir(), `echo-stop-${suffix}.log`);
const fixture = new URL("./fixtures/worker.ts", import.meta.url).pathname;

interface Worker {
  readonly name: string;
  readonly proc: ReturnType<typeof Bun.spawn>;
  readonly stderr: () => string;
}

// Workers here presume a silent worker dead only after longer than any test waits, so a
// resume cannot come from that: it comes from the worker that stopped saying so.
function spawn(executor: string, env: Record<string, string>): Worker {
  const proc = Bun.spawn(["bun", fixture], {
    env: {
      ...process.env,
      QUEUE_URL: url,
      TRACE_FILE: trace,
      EXECUTOR: executor,
      DEAD_AFTER_S: "600",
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

run("a worker that stops", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  const procs: Worker[] = [];
  afterEach(async () => {
    const running = procs.splice(0);
    for (const w of running) w.proc.kill(9);
    await Promise.all(running.map((w) => w.proc.exited));
    await sql?.end();
  });
  afterAll(async () => {
    rmSync(trace, { force: true });
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  async function freshDatabase() {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    await migrate(url, { appEnv: "test" });
    await installQueueSchema(url);
    writeFileSync(trace, "");
    sql = postgres(url, { max: 1, onnotice: () => {} });
  }
  /** The executors with a heartbeat row: what another worker's sweep reads. */
  const executors = async () =>
    (await sql`select executor_id from dbos_executor_heartbeat order by 1`).map(
      (r) => r.executor_id as string,
    );
  /** A worker running pipe-1, paused in the middle of step two. */
  async function startMidRun() {
    const first = spawn("worker-a", { START: "1", HANG: "1" });
    procs.push(first);
    await until(() => traceLines().includes("worker-a second start pipe-1"), [first]);
    return first;
  }

  test("its running workflow resumes on another worker at once, without re-running finished steps", async () => {
    await freshDatabase();
    // Claim pipe-1 on worker-a before worker-b starts so worker-b cannot pick it up first.
    const first = await startMidRun();
    const second = spawn("worker-b", {});
    procs.push(second);
    await until(() => traceLines().includes("worker-b ready"), [first, second]);

    first.proc.kill("SIGTERM");
    expect(await first.proc.exited).toBe(0);

    await until(() => traceLines().includes("worker-b finished pipe-1"), [second]);
    expect(traceLines().filter((l) => l.includes("pipe-1"))).toEqual([
      "worker-a first pipe-1",
      "worker-a second start pipe-1",
      "worker-b second start pipe-1",
      "worker-b second done pipe-1",
      "worker-b finished pipe-1",
    ]);
    await until(async () => (await executors()).join() === "worker-b", [second]);
  }, 60_000);

  test("with no other worker alive, its running workflow resumes on the next one that starts", async () => {
    await freshDatabase();

    const first = await startMidRun();
    first.proc.kill("SIGTERM");
    expect(await first.proc.exited).toBe(0);
    expect(await executors()).toEqual(["worker-a"]);

    const second = spawn("worker-b", {});
    procs.push(second);
    await until(() => traceLines().includes("worker-b finished pipe-1"), [second]);
    await until(async () => (await executors()).join() === "worker-b", [second]);
  }, 60_000);

  test("with nothing running it leaves no heartbeat behind", async () => {
    await freshDatabase();
    const only = spawn("worker-a", {});
    procs.push(only);
    await until(() => traceLines().includes("worker-a ready"), [only]);
    expect(await executors()).toEqual(["worker-a"]);

    only.proc.kill("SIGTERM");
    expect(await only.proc.exited).toBe(0);

    expect(await executors()).toEqual([]);
  }, 60_000);
});
