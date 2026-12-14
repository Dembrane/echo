import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Writable } from "node:stream";
import { createDb } from "@dembrane/db";
import { fakeModels } from "@dembrane/llm";
import { createLogger, initTracing } from "@dembrane/observability";
import { Queue } from "@dembrane/queue";
import { agenticWorker, startTurn } from "../src/jobs";
import { runsStorage } from "../src/runs/storage";
import { fakeAgent } from "./fixtures/fake-agent";
import { ids, prepareDb, seedRun } from "./fixtures/runs-db";

// On a running worker, a message sent during a turn is answered without another Stream call.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const logger = createLogger(
  { service: "t", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);
const { tracer } = initTracing({ service: "t", release: "r", env: "test", sampleRatio: 0 });

run("a message sent during a turn", () => {
  setDefaultTimeout(90_000);
  let database: ReturnType<typeof createDb>;
  let queue: Queue;
  let url = "";
  const turns: string[] = [];

  beforeAll(async () => {
    url = await prepareDb(admin as string, `chat_next_turn_test`, { queue: true });
    await seedRun(url);
    database = createDb({ url, poolMax: 6 });
    let lookups = 0;
    const reg = agenticWorker({
      db: database.db,
      logger,
      models: fakeModels(),
      config: {
        canvas: { enabled: false },
        agentic: {
          modelGroup: "multi_modal_pro",
          runTimeoutSeconds: 600,
          sseHeartbeatSeconds: 10,
          turnConcurrency: 2,
          lookupModel: "off",
          readingBudgetTokens: 60_000,
          releaseStuck: false,
        },
        http: {
          staffAccess: "local",
          port: 8080,
          publicUrl: "http://localhost:8080",
          dashboardUrl: "http://localhost:5173",
          portalUrl: "http://localhost:5174",
          docsUrl: undefined,
          trustedProxies: [],
          proxySecret: undefined,
        },
      },
      databaseUrl: url,
      agent: fakeAgent({
        inLookup: async () => {
          turns.push("turn");
          if (++lookups === 1)
            await runsStorage(database.db).appendEvent(
              ids.run,
              "user.message",
              { content: "And bikes?" },
              new Date(),
            );
        },
      }),
      capture: async () => {},
      openTicket: async () => {
        throw new Error("no tickets here");
      },
    });
    queue = new Queue(url, logger, tracer);
    await queue.start(reg.jobs);
    await reg.register(queue);
    await queue.run();
  });
  afterAll(async () => {
    await queue?.stop();
    await database?.close();
  });

  test("gets its own turn", async () => {
    await queue.enqueue(
      startTurn,
      {
        runId: ids.run,
        turnSeq: 1,
        projectId: ids.project,
        userMessage: "User Message: parking?",
        hostUserMessage: "parking?",
      },
      { singletonKey: `${ids.run}:1` },
    );
    const status = async () =>
      (await database.db.$client`select status from project_agentic_run where id = ${ids.run}`)[0]
        ?.status;
    const end = Date.now() + 45_000;
    while (turns.length < 2 || (await status()) !== "completed") {
      if (Date.now() > end) throw new Error(`turns ${turns.length}, run ${await status()}`);
      await Bun.sleep(100);
    }
    expect(turns).toHaveLength(2);
  });
});
