import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { newId } from "@dembrane/core";
import type { ProviderId, RouteDecision } from "@dembrane/llm";
import { FakeTranscriber } from "@dembrane/transcription";
import { createChunk } from "../src/chunks";
import type { SpeechRouter } from "../src/speech";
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
const improves = { recordings: false, uploads: false };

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

const done = (h: Harness, cid: string, n: number) =>
  until(async () => {
    const r = await h.sql<Row[]>`select id, transcript, error from conversation_chunk
      where conversation_id = ${cid} order by timestamp`;
    return r.length === n && r.every((c) => c.transcript !== null || c.error !== null) ? r : null;
  });

/** The piece has been looked at by its run and waits for its partner. */
const held = (h: Harness, id: string) =>
  until(async () => {
    const [r] = await h.sql<{ state: string | null }[]>`
      select diarization->'data'->>'state' as state from conversation_chunk where id = ${id}`;
    return r?.state === "wait";
  });

run("pairing follows the conversation's provider", () => {
  setDefaultTimeout(120_000);
  let h: Harness;
  // Google's profile pairs live pieces, Scaleway's does not; the deployment's default pairs.
  const gemini = new FakeTranscriber((_i, n) => `gemini ${n}`);
  const whisper = new FakeTranscriber((_i, n) => `whisper ${n}`);
  const providerOf = new Map<string, ProviderId>();
  const router: SpeechRouter = {
    default: "google",
    kits: {
      google: { transcriber: gemini, liveProvider: "gemini", pairLivePieces: true, improves },
      scaleway: { transcriber: whisper, liveProvider: "whisper", pairLivePieces: false, improves },
    },
    decide: async (who) =>
      ({
        provider: providerOf.get("id" in who ? who.id : "") ?? "google",
        job: "transcription",
        organisationId: null,
      }) as RouteDecision,
  };

  beforeAll(async () => {
    h = await startWorker(await freshDatabase("conv_pipeline_pairs_kit"), {
      pairWaitMs: 90_000,
      speech: router,
    });
  });
  afterAll(async () => {
    await h?.stop();
  });

  test("a Google conversation pairs on Gemini, a Scaleway one reads each piece alone on Whisper", async () => {
    const g = newId();
    await seed(h.sql, g);
    providerOf.set(g, "google");
    await held(h, await record(h, g, 30));
    await record(h, g, 60);
    const paired = await done(h, g, 2);
    expect(gemini.calls.length).toBe(1);
    expect(paired.map((c) => c.transcript)).toEqual(["gemini 1", ""]);

    const s = newId();
    await seed(h.sql, s);
    providerOf.set(s, "scaleway");
    await record(h, s, 30);
    await record(h, s, 60);
    // No piece waits for a partner: each is read on its own as it comes.
    const alone = await done(h, s, 2);
    expect(whisper.calls.length).toBe(2);
    expect(alone.every((c) => c.transcript?.startsWith("whisper "))).toBe(true);
    expect(gemini.calls.length).toBe(1);
  });
});
