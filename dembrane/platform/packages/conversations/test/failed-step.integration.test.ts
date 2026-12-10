import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { currentWorkflowId } from "@dembrane/queue";
import { FakeTranscriber } from "@dembrane/transcription";
import { createChunk } from "../src/chunks";
import { finishConversation } from "../src/pipeline/defs";
import { CHUNK_GAVE_UP } from "../src/pipeline/steps";
import {
  admin,
  FAST,
  freshDatabase,
  type Harness,
  seed,
  startWorker,
  tone,
  until,
} from "./pipeline-harness";

// A chunk whose step ran out of attempts counts as done, whatever the last attempt tripped on.
const run = admin && Bun.which("ffmpeg") ? describe : describe.skip;

run("a chunk whose last attempt could not record its failure", () => {
  setDefaultTimeout(120_000);
  let h: Harness;
  const transcriber = new FakeTranscriber();
  // The model fails every attempt but the last, whose first read of the database fails.
  // Only a read in this chunk's own run is dropped: the database handle is shared with every
  // other run on the worker, such as the previous test's finalize, and one of their reads
  // taking the drop would let the last attempt succeed.
  let failing = 0;
  let dropRead = false;
  let chunkUnderTest = "";
  const fail = () => {
    failing--;
    if (failing === 0) dropRead = true;
    throw new Error("model unavailable");
  };

  beforeAll(async () => {
    const url = await freshDatabase(`conv_failed_step_test`);
    const transcribe = transcriber.transcribe.bind(transcriber);
    transcriber.transcribe = async (input) => (failing > 0 ? fail() : transcribe(input));
    const redact = transcriber.redactText.bind(transcriber);
    transcriber.redactText = async (input) => (failing > 0 ? fail() : redact(input));
    h = await startWorker(url, { transcriber });
    const real = h.deps.db;
    (h.deps as { db: Db }).db = new Proxy(real, {
      get(target, prop) {
        if (prop === "select" && dropRead && currentWorkflowId()?.includes(chunkUnderTest)) {
          dropRead = false;
          return () => {
            throw new Error("connection lost");
          };
        }
        return Reflect.get(target, prop);
      },
    });
  });
  afterAll(async () => {
    await h?.stop();
  });

  const finalized = (cid: string) =>
    until(async () => {
      const [c] = await h.sql`select is_all_chunks_transcribed from conversation where id = ${cid}`;
      return c?.is_all_chunks_transcribed === true;
    }, 20_000);
  const row = async (id: string) =>
    (
      await h.sql`select transcript, error, pending_text from conversation_chunk where id = ${id}`
    )[0];

  async function addChunk(cid: string, chunkId: string, typed: boolean) {
    const key = `conversation/${cid}/chunks/${chunkId}-rec.webm`;
    if (!typed) await h.deps.audio.put(key, await tone(join(h.bucket.root, `${chunkId}.webm`), 2));
    await createChunk(
      { ...h.deps, jobs: h.queue },
      {
        conversationId: cid,
        timestamp: new Date(),
        source: typed ? "PORTAL_TEXT" : "PORTAL_AUDIO",
        ...(typed ? { transcript: "my name is Sam" } : { fileUrl: h.deps.audioUrls.fileUrl(key) }),
      },
      { chunkId },
    );
  }

  test.each([
    ["audio", false],
    ["typed text", true],
  ])("%s: the chunk gets an error and the recording finalizes", async (_kind, typed) => {
    const [cid, chunkId] = [newId(), newId()];
    chunkUnderTest = chunkId;
    await seed(h.sql, cid, { anonymise: typed });
    failing = (FAST.transcribe.maxAttempts as number) - 1;
    await addChunk(cid, chunkId, typed);
    await h.queue.enqueue(finishConversation, { conversationId: cid }, { singletonKey: cid });

    await finalized(cid);

    expect(await row(chunkId)).toEqual({
      transcript: null,
      error: CHUNK_GAVE_UP,
      pending_text: null,
    });
  });
});
