// A worker process for the webhooks switch test: the reports worker as the app registers it,
// with a fake model, generating one report.
import { Writable } from "node:stream";
import { createDb } from "@dembrane/db";
import { FakeCompleter, FakeEmbedder } from "@dembrane/llm";
import { createLogger, initTracing } from "@dembrane/observability";
import { generateReport, notifyReportSubscribers } from "@dembrane/projects";
import { Queue } from "@dembrane/queue";
import { dispatchWebhook } from "@dembrane/webhooks";
import { reportsWorker } from "../../src/worker";

const url = process.env.QUEUE_URL as string;
const logger = createLogger(
  { service: "fixture", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);
const { tracer } = initTracing({ service: "fixture", release: "r", env: "test", sampleRatio: 0 });
const completer = new FakeCompleter()
  .on("<transcripts>", () => "<article>\n# Report\n\nResidents want buses.\n</article>")
  .on(
    () => true,
    () => "Residents want later buses.",
  );
const worker = reportsWorker({
  db: createDb({ url, poolMax: 4 }).db,
  logger,
  completer,
  embedder: new FakeEmbedder(8),
  dashboardUrl: "http://localhost:5173",
  portalUrl: "http://localhost:5174",
  config: {
    reports: { maxContextTokens: 100_000 },
    webhooks: { enabled: process.env.WEBHOOKS === "on" },
  },
});

const queue = new Queue(url, logger, tracer, { executorId: process.env.EXECUTOR as string });
await queue.start([...worker.jobs, notifyReportSubscribers, dispatchWebhook]);
await worker.register(queue);
await queue.run();
await queue.enqueue(generateReport, {
  projectId: process.env.PROJECT_ID as string,
  reportId: Number(process.env.REPORT_ID),
  language: "en",
  userInstructions: "",
});
