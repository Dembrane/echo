// A worker process for the schedule tests: two schedules that fire every second. The slow
// one records its run and holds until the test lets it go; the failing one throws on the
// first attempt of every run.
import { Writable } from "node:stream";
import { createLogger, initTracing } from "@dembrane/observability";
import postgres from "postgres";
import { z } from "zod";
import { defineJob, Queue } from "../../src";

const url = process.env.QUEUE_URL as string;
const who = process.env.EXECUTOR as string;
const sql = postgres(url, { max: 2, onnotice: () => {} });
const logger = createLogger(
  { service: "fixture", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);
const { tracer } = initTracing({ service: "fixture", release: "r", env: "test", sampleRatio: 0 });

const slow = defineJob("test.slow", z.object({}), { policy: "singleton", retryLimit: 0 });
const flaky = defineJob("test.flaky", z.object({}), {
  policy: "singleton",
  retryLimit: 2,
  retryDelaySeconds: 0.1,
  retryBackoff: false,
});

const queue = new Queue(url, logger, tracer, { executorId: who, pollingIntervalMs: 50 });
await queue.start([slow, flaky]);
await queue.work(slow, { concurrency: 1 }, async (_p, job) => {
  await sql`insert into trace (job, who, run) values ('slow', ${who}, ${job.id})`;
  while (!(await sql`select 1 from released`).length) await Bun.sleep(50);
});
await queue.work(flaky, { concurrency: 1 }, async (_p, job) => {
  await sql`insert into trace (job, who, run) values ('flaky', ${who}, ${job.id})`;
  const [n] =
    await sql`select count(*)::int as n from trace where job = 'flaky' and run = ${job.id}`;
  if (n?.n === 1) throw new Error("transient");
});
await queue.schedule(slow, "* * * * * *", {});
await queue.schedule(flaky, "* * * * * *", {});
await queue.run();
await sql`insert into trace (job, who, run) values ('ready', ${who}, '')`;
