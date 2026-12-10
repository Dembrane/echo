import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { newId } from "@dembrane/core";
import { createDb } from "@dembrane/db";
import postgres from "postgres";
import { CHUNK_GAVE_UP, type PipelineDeps, pieceId } from "../src/pipeline/steps";
import { releaseStuckConversations } from "../src/pipeline/stuck";
import { admin, freshDatabase, PROJECT, quiet, seed } from "./pipeline-harness";

// The sweep names finished conversations that will not finalize on their own, and changes
// them only when switched on.
const run = admin ? describe : describe.skip;

run("the stuck conversation sweep", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let database: ReturnType<typeof createDb>;
  let d: PipelineDeps;
  const enqueued: { job: string; id: string | undefined }[] = [];

  beforeAll(async () => {
    const url = await freshDatabase(`conv_stuck_sweep_test`);
    database = createDb({ url, poolMax: 3 });
    sql = postgres(url, { max: 1, onnotice: () => {} });
    d = {
      db: database.db,
      logger: quiet,
      now: () => new Date(),
      jobs: {
        enqueue: async (def: { name: string }, _p: unknown, o?: { workflowId?: string }) => {
          enqueued.push({ job: def.name, id: o?.workflowId });
          return "run";
        },
      },
    } as unknown as PipelineDeps;
  });
  afterAll(async () => {
    await sql?.end();
    await database?.close();
  });

  async function conversation(opts: {
    transcribed?: boolean | null;
    finished?: boolean;
    created?: string;
    quietFor?: string;
  }) {
    const cid = newId();
    await seed(sql, cid);
    await sql`update conversation set
      is_finished = ${opts.finished ?? true},
      is_all_chunks_transcribed = ${opts.transcribed === undefined ? false : opts.transcribed},
      created_at = ${opts.created ?? "2026-11-01T10:00:00Z"},
      updated_at = now() - ${opts.quietFor ?? "2 days"}::interval
      where id = ${cid}`;
    return cid;
  }
  async function chunk(
    cid: string,
    opts: { transcript?: string | null; age?: string; id?: string; path?: string } = {},
  ) {
    const id = opts.id ?? newId();
    await sql`insert into conversation_chunk (id, conversation_id, timestamp, transcript, path, created_at, updated_at)
      values (${id}, ${cid}, now(), ${opts.transcript ?? null}, ${opts.path ?? "http://audio.test/local/a.mp3"},
        now() - ${opts.age ?? "2 days"}::interval, now() - ${opts.age ?? "2 days"}::interval)`;
    return id;
  }
  const workflow = (id: string, name: string, status: string) =>
    sql`insert into dbos.workflow_status (workflow_uuid, status, name, queue_name, created_at, updated_at)
      values (${id}, ${status}, ${name}, ${name}, ${Date.now()}, ${Date.now()})`;
  const chunkRun = (chunkId: string, status: string) =>
    workflow(`conversations.chunk:${chunkId}`, "conversations.chunk", status);
  const names = async (releaseStuck = false) => {
    const found = await releaseStuckConversations({ ...d, releaseStuck });
    return Object.fromEntries(found.map((s) => [s.conversationId, s.kind]));
  };
  const clear = async () => {
    await sql`delete from conversation_chunk`;
    await sql`delete from conversation where project_id = ${PROJECT}`;
    await sql`delete from dbos.workflow_status`;
    enqueued.length = 0;
  };

  test("names what is stuck, leaves the healthy alone and changes nothing", async () => {
    await clear();
    // Nothing pending, never finalized.
    const ready = await conversation({});
    await chunk(ready, { transcript: "done" });
    // One chunk nobody is working on, from before this pipeline.
    const orphan = await conversation({ created: "2026-07-03T10:00:00Z" });
    await chunk(orphan, { transcript: "done" });
    const lost = await chunk(orphan);
    // The same with the flag never set, as new conversations have it.
    const unset = await conversation({ transcribed: null });

    // Healthy or out of scope.
    const working = await conversation({});
    await chunkRun(await chunk(working), "PENDING");
    const splitting = await conversation({});
    const parent = newId();
    await chunkRun(parent, "PENDING");
    await chunk(splitting, {
      id: pieceId(parent, 1),
      path: `http://audio.test/local/chunks/${splitting}/x_1-of-3.mp3`,
    });
    const fresh = await conversation({});
    await chunk(fresh, { age: "5 minutes" });
    await conversation({ quietFor: "1 minute" });
    const finalizing = await conversation({});
    await workflow(
      `conversations.finalize:${finalizing}:abc`,
      "conversations.finalize",
      "ENQUEUED",
    );
    await conversation({ finished: false });
    await conversation({ transcribed: true });
    await conversation({ transcribed: null, created: "2025-05-16T10:00:00Z" });

    expect(await names()).toEqual({
      [ready]: "ready",
      [orphan]: "pending_without_run",
      [unset]: "ready",
    });
    expect(enqueued).toEqual([]);
    const [row] = await sql`select error from conversation_chunk where id = ${lost}`;
    expect(row?.error).toBeNull();
  });

  test("switched on, finalizes the ready and transcribes the lost", async () => {
    await clear();
    const ready = await conversation({});
    await chunk(ready, { transcript: "done" });
    const orphan = await conversation({});
    const lost = await chunk(orphan);

    await names(true);

    expect(enqueued).toContainEqual({
      job: "conversations.chunk",
      id: `conversations.chunk:${lost}`,
    });
    expect(enqueued.filter((e) => e.job === "conversations.finalize")).toHaveLength(1);
  });

  test("switched on, a chunk whose runs came to nothing gets one more, then an error", async () => {
    await clear();
    const cid = await conversation({});
    const lost = await chunk(cid);
    await chunkRun(lost, "SUCCESS");

    await names(true);
    expect(enqueued).toEqual([
      { job: "conversations.chunk", id: `conversations.chunk:${lost}:again` },
    ]);

    await workflow(`conversations.chunk:${lost}:again`, "conversations.chunk", "SUCCESS");
    enqueued.length = 0;
    await names(true);
    const [row] = await sql`select error from conversation_chunk where id = ${lost}`;
    expect(row?.error).toBe(CHUNK_GAVE_UP);
    expect(enqueued.map((e) => e.job)).toEqual(["conversations.finalize"]);
  });
});
