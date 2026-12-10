import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { newId } from "@dembrane/core";
import { FakeTranscriber, TranscriptRefusedError } from "@dembrane/transcription";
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

const run = admin && Bun.which("ffmpeg") && Bun.which("ffprobe") ? describe : describe.skip;
const PIECE = 3;

async function seconds(bytes: Uint8Array, path: string) {
  await Bun.write(path, bytes);
  const p = Bun.spawn(
    ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
    { stdout: "pipe", stderr: "ignore" },
  );
  await p.exited;
  return Number((await new Response(p.stdout).text()).trim());
}

interface Row {
  id: string;
  transcript: string | null;
  error: string | null;
}

/** One recorder piece, stamped `at` seconds into the recording. */
async function record(h: Harness, cid: string, at: number) {
  const chunkId = newId();
  const key = `conversation/${cid}/chunks/${chunkId}-piece.webm`;
  const file = join(h.bucket.root, `${chunkId}.webm`);
  await h.deps.audio.put(key, await tone(file, PIECE));
  await createChunk(
    { ...h.deps, jobs: h.queue },
    {
      conversationId: cid,
      timestamp: new Date(Date.UTC(2026, 0, 1, 10, 0, at)),
      source: "PORTAL_AUDIO",
      fileUrl: h.deps.audioUrls.fileUrl(key),
    },
    { chunkId },
  );
  return chunkId;
}

const rows = (h: Harness, cid: string) =>
  h.sql<Row[]>`select id, transcript, error from conversation_chunk
    where conversation_id = ${cid} order by timestamp`;

const done = (h: Harness, cid: string, n: number) =>
  until(async () => {
    const r = await rows(h, cid);
    return r.length === n && r.every((c) => c.transcript !== null || c.error !== null) ? r : null;
  });

/** The piece has been looked at by its run and waits for its partner. */
const held = (h: Harness, id: string) =>
  until(async () => {
    const [r] = await h.sql<{ state: string | null }[]>`
      select diarization->'data'->>'state' as state from conversation_chunk where id = ${id}`;
    return r?.state === "wait";
  });

const finish = (h: Harness, cid: string) =>
  h.queue.enqueue(finishConversation, { conversationId: cid });

const transcribed = (h: Harness, cid: string) =>
  until(async () => {
    const [c] = await h.sql<{ ok: boolean | null }[]>`
      select is_all_chunks_transcribed as ok from conversation where id = ${cid}`;
    return c?.ok === true;
  });

run("two live pieces are read in one call", () => {
  setDefaultTimeout(120_000);
  let h: Harness;
  const transcriber = new FakeTranscriber((_i, n) => `call ${n}`);
  const lengths = async () =>
    Promise.all(
      transcriber.calls.map((c, i) => seconds(c.audio, join(h.bucket.root, `call-${i}.mp3`))),
    );
  const reset = () => transcriber.calls.splice(0);

  beforeAll(async () => {
    // Longer than any step of a test, so only a pair or a finish reads a piece.
    h = await startWorker(await freshDatabase("conv_pipeline_pairs"), {
      transcriber,
      pairWaitMs: 90_000,
    });
  });
  afterAll(async () => {
    await h?.stop();
  });

  test("the first piece waits, and the second reads both: text first, empty second", async () => {
    reset();
    const cid = newId();
    await seed(h.sql, cid);
    const a = await record(h, cid, 30);
    await held(h, a);
    expect(transcriber.calls.length).toBe(0);
    await record(h, cid, 60);
    const r = await done(h, cid, 2);
    expect(transcriber.calls.length).toBe(1);
    expect((await lengths())[0]).toBeGreaterThan(2 * PIECE - 0.3);
    expect(r.map((c) => c.transcript)).toEqual([expect.stringMatching(/^call /), ""]);
  });

  test("the last odd piece is read alone as soon as the recording finishes", async () => {
    reset();
    const cid = newId();
    await seed(h.sql, cid);
    await held(h, await record(h, cid, 30));
    await record(h, cid, 60);
    await done(h, cid, 2);
    const last = await record(h, cid, 90);
    await held(h, last);
    await finish(h, cid);
    const r = await done(h, cid, 3);
    await transcribed(h, cid);
    expect(transcriber.calls.length).toBe(2);
    expect((await lengths())[1]).toBeLessThan(PIECE + 0.3);
    expect(r[2]?.transcript).toStartWith("call ");
  });

  test("pieces further apart than one cut are not joined", async () => {
    reset();
    const cid = newId();
    await seed(h.sql, cid);
    const a = await record(h, cid, 30);
    await held(h, a);
    const b = await record(h, cid, 200);
    await held(h, b);
    await finish(h, cid);
    await done(h, cid, 2);
    expect(transcriber.calls.length).toBe(2);
    for (const s of await lengths()) expect(s).toBeLessThan(PIECE + 0.3);
  });

  test("a refused pair is read piece by piece, so nothing extra is lost", async () => {
    reset();
    const cid = newId();
    await seed(h.sql, cid);
    await held(h, await record(h, cid, 30));
    transcriber.failNext(new TranscriptRefusedError("safety"));
    await record(h, cid, 60);
    const r = await done(h, cid, 2);
    expect(transcriber.calls.length).toBe(3);
    for (const c of r) {
      expect(c.transcript).toStartWith("call ");
      expect(c.error).toBeNull();
    }
  });

  test("deleting one half takes the shared words and reads the other half again", async () => {
    reset();
    const cid = newId();
    await seed(h.sql, cid);
    await held(h, await record(h, cid, 30));
    const b = await record(h, cid, 60);
    const before = await done(h, cid, 2);
    await deleteChunk({ ...h.deps, jobs: h.queue }, b);
    const after = await until(async () => {
      const r = await rows(h, cid);
      return r.length === 1 && r[0]?.transcript ? r : null;
    });
    expect(after[0]?.transcript).not.toBe(before[0]?.transcript);
    expect(transcriber.calls.length).toBe(2);
  });
});
