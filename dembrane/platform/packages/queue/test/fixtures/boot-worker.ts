// A worker process for the startup tests. With BOOT=hang or BOOT=throw the schedules step
// of start-up waits until this worker has claimed the queued job, then never returns or
// fails, so the claim always lands before start-up is over.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { Writable } from "node:stream";
import { DBOS } from "@dbos-inc/dbos-sdk";
import { createLogger, initTracing } from "@dembrane/observability";
import { z } from "zod";
import { defineJob, Queue } from "../../src";

const url = process.env.QUEUE_URL as string;
const trace = process.env.TRACE_FILE as string;
const who = process.env.EXECUTOR as string;
const boot = process.env.BOOT;
const log = (s: string) => appendFileSync(trace, `${who} ${s}\n`);
const said = (s: string) => existsSync(trace) && readFileSync(trace, "utf8").includes(s);
const logger = createLogger(
  { service: "fixture", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);
const { tracer } = initTracing({ service: "fixture", release: "r", env: "test", sampleRatio: 0 });

if (boot) {
  DBOS.applySchedules = async () => {
    while (!said(`${who} claimed`)) await Bun.sleep(20);
    log("in start-up");
    if (boot === "throw") throw new Error("schedules unavailable");
    await Bun.sleep(600_000);
  };
}

const job = defineJob("test.boot", z.object({}), { retryLimit: 0 });
const queue = new Queue(url, logger, tracer, {
  executorId: who,
  recovery: { beatMs: 200, deadAfterS: 1 },
  pollingIntervalMs: 20,
});
await queue.start([job]);
await queue.work(job, { concurrency: 1 }, async () => {
  log("claimed");
  if (boot) await Bun.sleep(600_000);
  log("finished");
});
if (process.env.START === "1") await queue.enqueue(job, {});
try {
  await queue.run();
} catch {
  // As the worker app does when it cannot start.
  log("boot failed");
  process.exit(1);
}
log("ready");
