// Its own file: one worker, and so one partner wait, per test process.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { newId } from "@dembrane/core";
import { FakeTranscriber } from "@dembrane/transcription";
import { createChunk } from "../src/chunks";
import { finishConversation } from "../src/pipeline/defs";
import {
  admin,
  freshDatabase,
  type Harness,
  seed,
  startWorker,
  tone,
  until,
} from "./pipeline-harness";

const run = admin && Bun.which("ffmpeg") && Bun.which("ffprobe") ? describe : describe.skip;

run("a live piece whose partner never comes", () => {
  setDefaultTimeout(120_000);
  let h: Harness;
  const transcriber = new FakeTranscriber();

  beforeAll(async () => {
    h = await startWorker(await freshDatabase("conv_pipeline_pairs_wait"), {
      transcriber,
      pairWaitMs: 3000,
    });
  });
  afterAll(async () => {
    await h?.stop();
  });

  async function piece(cid: string) {
    const chunkId = newId();
    const key = `conversation/${cid}/chunks/${chunkId}-piece.webm`;
    await h.deps.audio.put(key, await tone(join(h.bucket.root, `${chunkId}.webm`), 3));
    await createChunk(
      { ...h.deps, jobs: h.queue },
      {
        conversationId: cid,
        timestamp: new Date(),
        source: "PORTAL_AUDIO",
        fileUrl: h.deps.audioUrls.fileUrl(key),
      },
      { chunkId },
    );
    return chunkId;
  }

  test("is read alone after the wait, with the recording still open", async () => {
    const cid = newId();
    await seed(h.sql, cid);
    const chunkId = await piece(cid);
    const text = await until(async () => {
      const [r] = await h.sql<{ transcript: string | null }[]>`
        select transcript from conversation_chunk where id = ${chunkId}`;
      return r?.transcript;
    });
    expect(text).toStartWith("transcript of ");
    expect(h.transcriber.calls.length).toBe(1);
  });

  test("one that runs out of attempts alone ends with an error and the recording finishes", async () => {
    const cid = newId();
    await seed(h.sql, cid);
    transcriber.failNext(...Array.from({ length: 3 }, () => new Error("model unavailable")));
    const chunkId = await piece(cid);
    await h.queue.enqueue(finishConversation, { conversationId: cid }, { singletonKey: cid });
    const r = await until(async () => {
      const [row] = await h.sql<{ error: string | null; ok: boolean | null }[]>`
        select ch.error, c.is_all_chunks_transcribed as ok from conversation_chunk ch
        join conversation c on c.id = ch.conversation_id where ch.id = ${chunkId}`;
      return row?.error && row.ok ? row : null;
    }, 30_000);
    expect(r.error).toBe("model unavailable");
  });
});
