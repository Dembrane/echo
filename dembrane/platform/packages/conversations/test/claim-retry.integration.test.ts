import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { newId } from "@dembrane/core";
import { createDb } from "@dembrane/db";
import postgres from "postgres";
import { claimFinalize, claimFinish, type PipelineDeps } from "../src/pipeline/steps";
import { admin, freshDatabase, PROJECT, quiet, seed } from "./pipeline-harness";

// A claim step the queue runs again after its write committed answers as it did the first time.
const run = admin ? describe : describe.skip;

run("a claim run again after its commit", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let database: ReturnType<typeof createDb>;
  let d: PipelineDeps;
  let announced = 0;

  beforeAll(async () => {
    const url = await freshDatabase(`conv_claim_retry_test`);
    database = createDb({ url, poolMax: 3 });
    sql = postgres(url, { max: 1, onnotice: () => {} });
    d = {
      db: database.db,
      logger: quiet,
      now: () => new Date(),
      webhooks: { enabled: false, dashboardUrl: "http://dashboard.test" },
      jobs: { enqueue: async () => "run" },
      onTranscribed: async () => {
        announced++;
      },
    } as unknown as PipelineDeps;
  });
  afterAll(async () => {
    await sql?.end();
    await database?.close();
  });

  const conversation = async () => {
    const cid = newId();
    await seed(sql, cid);
    await sql`update conversation set is_finished = false where id = ${cid}`;
    return cid;
  };

  test("finish goes on to the hand-over", async () => {
    const cid = await conversation();
    expect(await claimFinish(d, cid)).toBe(true);
    expect(await claimFinish(d, cid)).toBe(true);
  });

  test("finish leaves a deleted or unknown conversation alone", async () => {
    const cid = await conversation();
    await sql`update conversation set deleted_at = now() where id = ${cid}`;
    expect(await claimFinish(d, cid)).toBe(false);
    expect(await claimFinish(d, newId())).toBe(false);
  });

  test("finalize goes on for the run that claimed, and announces once", async () => {
    const cid = await conversation();
    await claimFinish(d, cid);
    announced = 0;

    expect(await claimFinalize(d, cid, "run-a")).toBe(PROJECT);
    expect(await claimFinalize(d, cid, "run-a")).toBe(PROJECT);

    expect(announced).toBe(1);
  });

  test("finalize stops any other run", async () => {
    const cid = await conversation();
    await claimFinish(d, cid);
    expect(await claimFinalize(d, cid, "run-a")).toBe(PROJECT);
    expect(await claimFinalize(d, cid, "run-b")).toBeNull();
  });
});
