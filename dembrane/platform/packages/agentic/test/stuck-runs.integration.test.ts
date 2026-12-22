import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Writable } from "node:stream";
import { newId } from "@dembrane/core";
import { createDb } from "@dembrane/db";
import { createLogger } from "@dembrane/observability";
import { abandonTurn } from "../src/jobs";
import { runsStorage } from "../src/runs/storage";
import { releaseStuckRuns, type StuckDeps } from "../src/runs/stuck";
import { ids, prepareDb, seedRun } from "./fixtures/runs-db";

// Open runs with nothing working on them are named, and ended only when the sweep is on.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const logger = createLogger(
  { service: "test", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);
const QUIET = 30 * 60_000;

run("stuck agent runs", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let url = "";
  const cancelled: string[] = [];
  const deps = (): StuckDeps => ({
    store: runsStorage(database.db),
    logger,
    now: () => new Date(),
    cancel: async (id) => {
      cancelled.push(id);
    },
  });
  const sql = () => database.db.$client;

  beforeAll(async () => {
    url = await prepareDb(admin as string, `chat_stuck_runs_test`, { queue: true });
    database = createDb({ url, poolMax: 4 });
    await seedRun(url);
    await sql()`delete from project_agentic_run where id = ${ids.run}`;
  });
  afterAll(async () => {
    await database?.close();
  });

  async function openRun(status: string, quietFor: string, messageSeq = 1) {
    const id = newId();
    await sql()`insert into project_agentic_run
      (id, project_id, project_chat_id, directus_user_id, status, last_event_seq, created_at, updated_at)
      values (${id}, ${ids.project}, ${ids.chat}, ${ids.user}, ${status}, ${messageSeq},
        now() - ${quietFor}::interval, now() - ${quietFor}::interval)`;
    await sql()`insert into project_agentic_run_event (project_agentic_run_id, seq, event_type, payload, timestamp)
      values (${id}, ${messageSeq}, 'user.message', '{"content":"q"}'::json, now())`;
    return id;
  }
  const workflow = (id: string, state: string, key: string | null = null) =>
    sql()`insert into dbos.workflow_status
      (workflow_uuid, status, name, queue_name, deduplication_id, created_at, updated_at)
      values (${id}, ${state}, 'agentic.turn.run', 'agentic.turn', ${key}, ${Date.now()}, ${Date.now()})`;
  const statuses = async (...runIds: string[]) =>
    Promise.all(
      runIds.map(
        async (id) =>
          (await sql()`select status from project_agentic_run where id = ${id}`)[0]?.status,
      ),
    );

  test("names them by kind, then ends them when switched on", async () => {
    const never = await openRun("queued", "80 days", 55);
    const stalled = await openRun("running", "57 days");
    await workflow(`agentic-turn:${stalled}:1`, "PENDING");
    // A follow-up whose turn was never started; the first one finished.
    const dropped = await openRun("queued", "21 days", 17);
    await workflow(`agentic-turn:${dropped}:1`, "SUCCESS");
    const ended = await openRun("running", "2 hours");
    await workflow(`agentic-turn:${ended}:1`, "SUCCESS");

    const working = await openRun("running", "1 minute");
    const waiting = await openRun("queued", "2 hours");
    await workflow(newId(), "ENQUEUED", `agentic.turn:${waiting}:1`);
    const done = await openRun("completed", "9 days");

    const found = await releaseStuckRuns(deps(), { apply: false, quietMs: QUIET });

    expect(Object.fromEntries(found.map((r) => [r.runId, r.kind]))).toEqual({
      [never]: "never_started",
      [stalled]: "turn_stalled",
      [dropped]: "never_started",
      [ended]: "turn_ended",
    });
    expect(cancelled).toEqual([]);
    expect(await statuses(never, stalled, dropped, ended)).toEqual([
      "queued",
      "running",
      "queued",
      "running",
    ]);

    await releaseStuckRuns(deps(), { apply: true, quietMs: QUIET });

    expect(await statuses(never, stalled, dropped, ended)).toEqual(Array(4).fill("failed"));
    expect(await statuses(working, waiting, done)).toEqual(["running", "queued", "completed"]);
    expect(cancelled).toEqual([`agentic-turn:${stalled}:1`]);
  });

  const abandon = (runId: string, turnSeq: number) =>
    abandonTurn(
      { ...deps(), startNext: async () => true },
      { runId, turnSeq, projectId: ids.project, userMessage: "q", hostUserMessage: "q" },
    );

  test("a turn that failed before it began ends its run", async () => {
    const id = await openRun("queued", "1 minute");
    await abandon(id, 1);
    expect(await statuses(id)).toEqual(["failed"]);
  });

  test("an abandoned older turn leaves a newer message queued", async () => {
    const id = await openRun("queued", "1 minute", 5);
    await abandon(id, 1);
    expect(await statuses(id)).toEqual(["queued"]);
  });
});
