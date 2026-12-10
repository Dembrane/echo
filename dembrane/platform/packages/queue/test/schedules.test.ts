import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { migrate } from "@dembrane/db";
import postgres from "postgres";
import { installQueueSchema } from "../src";

// Schedules across two workers: one run of a job at a time, with the job's own retries.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `queue_schedules_test_${process.pid}`;
const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${dbName}` : "";
const fixture = new URL("./fixtures/schedule-worker.ts", import.meta.url).pathname;

run("scheduled jobs on two workers", () => {
  setDefaultTimeout(60_000);
  const workers: ReturnType<typeof Bun.spawn>[] = [];
  let sql: postgres.Sql;
  const rows = async (job: string) => await sql`select who, run from trace where job = ${job}`;
  const until = async (check: () => Promise<boolean>, ms = 30_000) => {
    const end = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > end) throw new Error("timed out waiting");
      await Bun.sleep(100);
    }
  };

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    await migrate(url, { appEnv: "test" });
    await installQueueSchema(url);
    sql = postgres(url, { max: 2, onnotice: () => {} });
    await sql`create table trace (job text, who text, run text)`;
    await sql`create table released (at int)`;
    for (const who of ["worker-a", "worker-b"])
      workers.push(
        Bun.spawn(["bun", fixture], {
          env: { ...process.env, QUEUE_URL: url, EXECUTOR: who },
          stdout: "ignore",
          stderr: "ignore",
        }),
      );
    await until(async () => (await rows("ready")).length === 2);
  });
  afterAll(async () => {
    for (const w of workers) w.kill(9);
    await sql?.end();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("a tick that comes while the last run is still going does not start another", async () => {
    await until(async () => (await rows("slow")).length >= 1);
    // Several more ticks come due while the first run holds.
    await Bun.sleep(4_000);
    expect((await rows("slow")).length).toBe(1);
    await sql`insert into released values (1)`;
    await until(async () => (await rows("slow")).length >= 2);
  });

  test("a scheduled run is retried as its job says", async () => {
    await until(async () => {
      const seen = await rows("flaky");
      return seen.some((r) => seen.filter((o) => o.run === r.run).length === 2);
    }, 15_000);
  });

  test("a worker that dies mid-run does not hold the schedule back", async () => {
    await sql`delete from released`;
    await sql`delete from trace where job = 'slow'`;
    await until(async () => (await rows("slow")).length === 1);
    const holder = (await rows("slow"))[0]?.who as string;
    workers[holder === "worker-a" ? 0 : 1]?.kill(9);
    await until(async () => (await rows("slow")).some((r) => r.who !== holder), 15_000);
    await sql`insert into released values (1)`;
  });
});
