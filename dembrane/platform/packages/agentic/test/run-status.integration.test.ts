import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { Writable } from "node:stream";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { chatsStorage, freeChats } from "@dembrane/chats";
import { createDb } from "@dembrane/db";
import type { Signed } from "@dembrane/http";
import { fakeModels } from "@dembrane/llm";
import { createLogger } from "@dembrane/observability";
import type { AgentData } from "../src/agent/data";
import { appendMessage, type RunsDeps, stopRun } from "../src/runs/service";
import { runsStorage } from "../src/runs/storage";
import { runTurn, type TurnArgs, type TurnDeps } from "../src/runs/turn";
import { fakeAgent } from "./fixtures/fake-agent";
import { ids, prepareDb, seedRun } from "./fixtures/runs-db";

// A run's status follows what happened to it, in whichever order its writers arrive.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const logger = createLogger(
  { service: "test", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);

run("a run's status", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let url = "";
  const who = { appUserId: ids.appUser, directusUserId: ids.user } as unknown as Signed;
  const started: TurnArgs[] = [];
  const args: TurnArgs = {
    runId: ids.run,
    turnSeq: 1,
    projectId: ids.project,
    userMessage: "User Message: What did people say about parking?",
    hostUserMessage: "What did people say about parking?",
  };
  const direct = <T>(_name: string, fn: () => Promise<T>) => fn();

  const turnDeps = (over: Partial<TurnDeps> = {}): TurnDeps => ({
    store: runsStorage(database.db),
    logger,
    models: fakeModels(),
    config: {
      agentic: { modelGroup: "multi_modal_pro", runTimeoutSeconds: 600 },
      canvas: { enabled: false },
      http: { dashboardUrl: "http://localhost:5173", portalUrl: "http://localhost:5174" },
    },
    agent: fakeAgent(),
    bindData: () => ({}) as AgentData,
    capture: async () => {},
    notify: async () => {},
    now: () => new Date(),
    budgetLeft: async () => true,
    startNext: async (next) => {
      started.push(next);
      return true;
    },
    cancelPollMs: 50,
    ...over,
  });
  const runsDeps = (over: Partial<RunsDeps> = {}): RunsDeps => ({
    db: database.db,
    store: runsStorage(database.db),
    chats: chatsStorage(database.db),
    access: new Access(new DrizzleAccessStore(database.db)),
    freeChats: freeChats(database.db),
    queue: { enqueue: async () => "job" } as unknown as RunsDeps["queue"],
    logger,
    now: () => new Date(),
    generateTitle: async () => null,
    ...over,
  });
  const say = (d = runsDeps()) =>
    appendMessage(d, who, ids.run, { message: "And bikes?", language: "en" });

  const sql = () => database.db.$client;
  const status = async () =>
    (await sql()`select status from project_agentic_run where id = ${ids.run}`)[0]?.status;
  const set = (to: string) =>
    sql()`update project_agentic_run set status = ${to} where id = ${ids.run}`;
  const failures = async () =>
    (
      await sql()`select 1 from project_agentic_run_event
        where project_agentic_run_id = ${ids.run} and event_type = 'run.failed'`
    ).length;
  /** Runs `during` once, while the host's message is being admitted. */
  const whileAdmitting = (during: () => Promise<unknown>) => {
    const real = freeChats(database.db);
    return runsDeps({
      freeChats: {
        ...real,
        admitTurn: async (...a: Parameters<typeof real.admitTurn>) => {
          await during();
          return real.admitTurn(...a);
        },
      },
    });
  };
  const lockWaiters = async () =>
    (
      await sql()`select 1 from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`
    ).length;

  beforeAll(async () => {
    url = await prepareDb(admin as string, `chat_run_status_test`);
    database = createDb({ url, poolMax: 6 });
  });
  afterAll(async () => {
    await database?.close();
  });
  beforeEach(async () => {
    await seedRun(url);
    started.length = 0;
  });

  test("a message admitted as the turn finishes is queued", async () => {
    await set("running");

    await say(whileAdmitting(() => runTurn(turnDeps(), args, direct)));

    expect(await status()).toBe("queued");
  });

  test("a message that lands while the turn is closing is not dropped", async () => {
    const store = runsStorage(database.db);
    let reads = 0;
    let sent: Promise<unknown> | null = null;
    // The second read of the newest message is the one that decides how the turn ends.
    const closing = turnDeps({
      store: {
        ...store,
        latestEvent: async (...a: Parameters<typeof store.latestEvent>) => {
          const found = await store.latestEvent(...a);
          if (a[1] === "user.message" && ++reads === 2) {
            let landed = false;
            sent = say().then(() => {
              landed = true;
            });
            // Either it is written by now, or it waits for the turn's lock.
            while (!landed && (await lockWaiters()) === 0) await Bun.sleep(10);
          }
          return found;
        },
      },
    });

    await runTurn(closing, args, direct);
    await sent;

    expect(await status()).toBe("queued");
  });

  test("a message sent during the turn starts the next one when it ends", async () => {
    let sent = false;
    const during = turnDeps({
      budgetLeft: async () => {
        if (!sent) {
          sent = true;
          await say();
        }
        return true;
      },
    });

    await runTurn(during, args, direct);

    expect(await status()).toBe("queued");
    expect(started.map((t) => t.hostUserMessage)).toEqual(["And bikes?"]);
    expect(started[0]?.turnSeq).toBeGreaterThan(1);
  });

  test("a message that finds the turn just begun leaves it running", async () => {
    await say(whileAdmitting(() => set("running")));

    expect(await status()).toBe("running");
  });

  test("Stop on a turn that has just completed keeps the completion", async () => {
    await set("running");
    const store = runsStorage(database.db);
    const late = runsDeps({
      store: {
        ...store,
        latestEvent: async (...a: Parameters<typeof store.latestEvent>) => {
          await set("completed");
          return store.latestEvent(...a);
        },
      },
    });

    await stopRun(late, who, ids.run);

    expect(await status()).toBe("completed");
    expect(await failures()).toBe(0);
  });

  test("Stop ends a running turn once", async () => {
    await set("running");

    await stopRun(runsDeps(), who, ids.run);
    await stopRun(runsDeps(), who, ids.run);

    expect(await status()).toBe("failed");
    expect(await failures()).toBe(1);
  });
});
