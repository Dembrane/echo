import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Writable } from "node:stream";
import { migrate } from "@dembrane/db";
import { createLogger, initTracing } from "@dembrane/observability";
import postgres from "postgres";
import { z } from "zod";
import { defineJob, installQueueSchema, Queue, step } from "../src";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `queue_rerun_test`;
const url = admin ? `${admin.slice(0, admin.lastIndexOf("/"))}/${dbName}` : "";

const logger = createLogger(
  { service: "t", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);
const { tracer } = initTracing({ service: "t", release: "r", env: "test", sampleRatio: 0 });
const job = defineJob("test.three-steps", z.object({ key: z.string() }), { retryLimit: 0 });

run("running a job again under a new id", () => {
  setDefaultTimeout(60_000);
  let queue: Queue;
  let sql: postgres.Sql;
  const ran: string[] = [];
  // Step names that fail the next time they run.
  const broken = new Set<string>();

  beforeAll(async () => {
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    await migrate(url, { appEnv: "test" });
    await installQueueSchema(url);
    sql = postgres(url, { max: 2, onnotice: () => {} });
    queue = new Queue(url, logger, tracer);
    await queue.start([job]);
    await queue.workflow(job, { concurrency: 2 }, async ({ key }) => {
      const part = (name: string) =>
        step(name, async () => {
          ran.push(`${key}:${name}`);
          if (broken.delete(`${key}:${name}`)) throw new Error(`${name} failed`);
          return name;
        });
      // A failure the job handles itself, as a part it can do without.
      await part("optional").catch(() => undefined);
      await part("main");
      await part("last");
    });
    await queue.run();
  });
  afterAll(async () => {
    await queue?.stop();
    await sql?.end();
  });

  const status = async (id: string) =>
    (await sql`select status from dbos.workflow_status where workflow_uuid = ${id}`)[0]?.status;
  const reaches = async (id: string, want: string) => {
    const end = Date.now() + 20_000;
    while ((await status(id)) !== want) {
      if (Date.now() > end) throw new Error(`${id} is ${await status(id)}, not ${want}`);
      await Bun.sleep(50);
    }
  };

  test("does the step that failed again, and keeps what had been done", async () => {
    broken.add("a:optional").add("a:main");
    await queue.enqueue(job, { key: "a" }, { workflowId: "a" });
    await reaches("a", "ERROR");
    ran.length = 0;

    expect(await queue.rerun(job, "a", "a:again")).toBe(true);

    await reaches("a:again", "SUCCESS");
    expect(ran).toEqual(["a:main", "a:last"]);
  });
});
