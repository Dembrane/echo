import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "@dembrane/db";
import postgres from "postgres";
import { installQueueSchema } from "../src";

// A job a worker claims while it is still starting is not lost with that worker.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const suffix = `${process.pid}_${crypto.randomUUID().slice(0, 8)}`;
const dbName = `queue_startup_test_${suffix}`;
const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${dbName}` : "";
const trace = join(tmpdir(), `echo-startup-${suffix}.log`);
const fixture = new URL("./fixtures/boot-worker.ts", import.meta.url).pathname;

interface Worker {
  readonly name: string;
  readonly proc: ReturnType<typeof Bun.spawn>;
  readonly stderr: () => string;
}

run("a worker that stops during start-up", () => {
  setDefaultTimeout(60_000);
  const procs: Worker[] = [];
  const spawn = (executor: string, env: Record<string, string>): Worker => {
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
  };
  const said = (line: string) => readFileSync(trace, "utf8").split("\n").includes(line);
  const until = async (check: () => boolean, alive: readonly Worker[] = [], ms = 30_000) => {
    const end = Date.now() + ms;
    while (!check()) {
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
  };
  const fresh = async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    await migrate(url, { appEnv: "test" });
    await installQueueSchema(url);
    writeFileSync(trace, "");
  };
  afterEach(async () => {
    const running = procs.splice(0);
    for (const w of running) w.proc.kill(9);
    await Promise.all(running.map((w) => w.proc.exited));
    rmSync(trace, { force: true });
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("killed: the job it claimed finishes on another worker", async () => {
    await fresh();
    const first = spawn("worker-a", { START: "1", BOOT: "hang" });
    procs.push(first);
    await until(() => said("worker-a in start-up"), [first]);
    first.proc.kill(9);
    await first.proc.exited;
    const second = spawn("worker-b", {});
    procs.push(second);
    await until(() => said("worker-b finished"), [second]);
    expect(said("worker-a finished")).toBe(false);
  }, 60_000);

  test("failed: the job it claimed finishes on another worker", async () => {
    await fresh();
    const first = spawn("worker-a", { START: "1", BOOT: "throw" });
    procs.push(first);
    await until(() => said("worker-a boot failed"));
    await first.proc.exited;
    const second = spawn("worker-b", {});
    procs.push(second);
    await until(() => said("worker-b finished"), [second]);
  }, 60_000);
});
