import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { newId } from "@dembrane/core";
import { createDb } from "@dembrane/db";
import postgres from "postgres";
import { CHUNK_GAVE_UP, type PipelineDeps, releaseStrandedChunks } from "../src/pipeline/steps";
import { admin, freshDatabase, quiet, seed } from "./pipeline-harness";

// The sweep of unfinished chunk runs is done with a run once it has dealt with it, so the
// runs behind it get their turn.
const run = admin ? describe : describe.skip;

run("the sweep of unfinished chunk runs", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let database: ReturnType<typeof createDb>;
  let d: PipelineDeps;
  const finalizing: string[] = [];

  beforeAll(async () => {
    const url = await freshDatabase(`conv_stranded_sweep_test`);
    database = createDb({ url, poolMax: 3 });
    sql = postgres(url, { max: 1, onnotice: () => {} });
    d = {
      db: database.db,
      logger: quiet,
      now: () => new Date(),
      jobs: {
        enqueue: async (_def: unknown, p: { conversationId: string }) => {
          finalizing.push(p.conversationId);
          return "run";
        },
      },
    } as unknown as PipelineDeps;
  });
  afterAll(async () => {
    await sql?.end();
    await database?.close();
  });

  /** A chunk run that ended in an error `ago` minutes ago. */
  async function failedRun(chunkId: string, ago: number) {
    await sql`insert into dbos.workflow_status (workflow_uuid, status, name, created_at, updated_at)
      values (${`conversations.chunk:${chunkId}`}, 'ERROR', 'conversations.chunk',
        ${Date.now() - ago * 60_000}, ${Date.now() - ago * 60_000})`;
  }

  /** A finished recording with one chunk still waiting. */
  async function waiting(ago: number) {
    const [cid, chunkId] = [newId(), newId()];
    await seed(sql, cid);
    await sql`update conversation set is_finished = true where id = ${cid}`;
    await sql`insert into conversation_chunk (id, conversation_id, timestamp) values (${chunkId}, ${cid}, now())`;
    await failedRun(chunkId, ago);
    return { cid, chunkId };
  }

  const errorOf = async (chunkId: string) =>
    (await sql`select error from conversation_chunk where id = ${chunkId}`)[0]?.error;
  // A second run that failed too: the sweep gives the chunk up at once.
  const jobs = { rerun: async () => false };
  const setAside = (chunkId: string) =>
    sql`insert into dbos_workflow_lost_worker (workflow_id, queue_name, lost, set_aside_at)
      values (${`conversations.chunk:${chunkId}`}, 'conversations.chunk', 11, now())`;

  test("reaches a newer run behind fifty it has nothing left to do for", async () => {
    // Fifty runs whose chunks are gone.
    for (let i = 0; i < 50; i++) await failedRun(newId(), 1000 - i);
    const late = await waiting(1);
    await setAside(late.chunkId);

    await releaseStrandedChunks(d, jobs);
    await releaseStrandedChunks(d, jobs);

    expect(await errorOf(late.chunkId)).toBe(CHUNK_GAVE_UP);
    expect(finalizing).toContain(late.cid);
  });

  test("goes on to the next run when one cannot be dealt with", async () => {
    const broken = await waiting(30);
    const next = await waiting(20);
    await setAside(next.chunkId);

    await releaseStrandedChunks(d, {
      rerun: async () => {
        throw new Error("no such workflow");
      },
    });

    expect(await errorOf(next.chunkId)).toBe(CHUNK_GAVE_UP);
    expect(await errorOf(broken.chunkId)).toBeNull();
  });

  test("keeps a run it started again until that one has ended", async () => {
    const stuck = await waiting(10);
    const started: string[] = [];
    const again = {
      rerun: async (_def: unknown, id: string) => {
        started.push(id);
        return true;
      },
    };

    await releaseStrandedChunks(d, again);
    // The second run never appeared (the sweep died after asking): asked for again.
    await releaseStrandedChunks(d, again);

    const id = `conversations.chunk:${stuck.chunkId}`;
    expect(started.filter((s) => s === id)).toHaveLength(2);
  });
});
