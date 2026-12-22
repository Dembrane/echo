import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { newId } from "@dembrane/core";
import { FakeTranscriber } from "@dembrane/transcription";
import { createChunk, deleteChunk } from "../src/chunks";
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

// Removing a chunk leaves the recording able to finish.
const run = admin && Bun.which("ffmpeg") ? describe : describe.skip;

run("a removed chunk", () => {
  setDefaultTimeout(120_000);
  let h: Harness;
  // Transcription calls that never return.
  let hang = 0;

  beforeAll(async () => {
    const url = await freshDatabase(`conv_chunk_delete_test`);
    const transcriber = new FakeTranscriber();
    const plain = transcriber.transcribe.bind(transcriber);
    transcriber.transcribe = async (input) => {
      if (hang > 0) {
        hang--;
        transcriber.calls.push(input);
        await new Promise(() => {});
      }
      return plain(input);
    };
    h = await startWorker(url, { transcriber });
  });
  afterAll(async () => {
    await h?.stop();
  });

  const deps = () => ({ ...h.deps, jobs: h.queue });

  async function upload(cid: string) {
    const chunkId = newId();
    const key = `conversation/${cid}/chunks/${chunkId}-rec.webm`;
    await h.deps.audio.put(key, await tone(join(h.bucket.root, `${chunkId}.webm`), 2));
    await createChunk(
      deps(),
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

  const conversation = async (cid: string) =>
    (await h.sql`select * from conversation where id = ${cid}`)[0] as Record<string, unknown>;
  const transcribed = (chunkId: string) =>
    until(
      async () =>
        (await h.sql`select transcript from conversation_chunk where id = ${chunkId}`)[0]
          ?.transcript,
    );
  const finish = async (cid: string) => {
    await h.queue.enqueue(finishConversation, { conversationId: cid }, { singletonKey: cid });
    await until(async () => (await conversation(cid)).is_finished === true);
  };
  const finalized = (cid: string) =>
    until(async () => {
      const c = await conversation(cid);
      return c.is_all_chunks_transcribed && c.summary && c.merged_audio_path ? c : null;
    }, 20_000);
  async function hangingUpload(cid: string) {
    const calls = h.transcriber.calls.length;
    hang = 1;
    const id = await upload(cid);
    await until(async () => h.transcriber.calls.length > calls);
    return id;
  }

  test("the one a finished recording waited for: the recording finalizes", async () => {
    const cid = newId();
    await seed(h.sql, cid);
    await transcribed(await upload(cid));
    const waiting = await hangingUpload(cid);
    await finish(cid);
    expect((await conversation(cid)).is_all_chunks_transcribed).not.toBe(true);

    await deleteChunk(deps(), waiting);

    await finalized(cid);
  });

  test("added after a recording was finalized: it finalizes again on the same chunks", async () => {
    const cid = newId();
    await seed(h.sql, cid);
    await transcribed(await upload(cid));
    await finish(cid);
    await finalized(cid);
    // More audio reopens it, and is removed again before it is transcribed.
    const extra = await hangingUpload(cid);
    expect((await conversation(cid)).is_finished).toBe(false);
    await deleteChunk(deps(), extra);

    await finish(cid);

    await finalized(cid);
  });
});
