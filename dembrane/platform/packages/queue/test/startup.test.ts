import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "@dembrane/db";
import postgres from "postgres";
import { installQueueSchema } from "../src";

// A job a worker claims while it is still starting is not lost with that worker.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `queue_startup_test_${process.pid}`;
const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${dbName}` : "";
const trace = join(tmpdir(), `echo-startup-${process.pid}.log`);
const fixture = new URL("./fixtures/boot-worker.ts", import.meta.url).pathname;

run("a worker that stops during start-up", () => {
  setDefaultTimeout(60_000);
  const procs: ReturnType<typeof spawn>[] = [];
  const spawn = (executor: string, env: Record<string, string>) =>
    Bun.spawn(["bun", fixture], {
      env: { ...process.env, QUEUE_URL: url, TRACE_FILE: trace, EXECUTOR: executor, ...env },
      stdout: "ignore",
      stderr: "ignore",
    });
  const said = (line: string) => readFileSync(trace, "utf8").split("\n").includes(line);
  const until = async (check: () => boolean, ms = 20_000) => {
    const end = Date.now() + ms;
    while (!check()) {
      if (Date.now() > end) throw new Error(`timed out; trace:\n${readFileSync(trace, "utf8")}`);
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
    for (const p of procs.splice(0)) p.kill(9);
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("killed: the job it claimed finishes on another worker", async () => {
    await fresh();
    const first = spawn("worker-a", { START: "1", BOOT: "hang" });
    procs.push(first);
    await until(() => said("worker-a in start-up"));
    first.kill(9);
    procs.push(spawn("worker-b", {}));
    await until(() => said("worker-b finished"));
    expect(said("worker-a finished")).toBe(false);
  });

  test("failed: the job it claimed finishes on another worker", async () => {
    await fresh();
    const first = spawn("worker-a", { START: "1", BOOT: "throw" });
    procs.push(first);
    await until(() => said("worker-a boot failed"));
    procs.push(spawn("worker-b", {}));
    await until(() => said("worker-b finished"));
  });
});
