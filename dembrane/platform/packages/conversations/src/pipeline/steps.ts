import type { Capture } from "@dembrane/analytics";
import { AudioError, durationOf, fileFormatOf, planPieces } from "@dembrane/audio";
import { NotFoundError, PaymentRequiredError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { type Models, routed } from "@dembrane/llm";
import type { Logger, Payer } from "@dembrane/observability";
import { isFinalAttempt } from "@dembrane/queue";
import type { ObjectStorage } from "@dembrane/storage";
import {
  isRecoverableTranscriptionError,
  type Pauser,
  pieceSeconds,
  type RequestLimits,
  type RetryStats,
  requestLimits,
  type SpanCutter,
  type SpeechProvider,
  type Transcriber,
  transcriptionFailureReason,
} from "@dembrane/transcription";
import { enqueueConversationEvent, type WebhookEvent, webhooksStorage } from "@dembrane/webhooks";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { AudioUrls } from "../audio-urls";
import type { ConversationsDeps, JobSink } from "../deps";
import { FREE_LIMIT_SKIPPED, LIVE_CHUNK_BYTES, LIVE_SOURCE, meterLiveChunk } from "../free-audio";
import { afterResponse, hostEventStore, transcriptReady } from "../host-events";
import { LIVENESS_TTL_SECONDS } from "../live/presence";
import { mergeConversationAudio, NoContent, NoMergeableChunks } from "../merge";
import { collectQuestionFeedback, questionRemarks } from "../question-answers";
import {
  followingFinal,
  followingTranscriber,
  kitLimits,
  type SpeechRouter,
  speechKit,
} from "../speech";
import { type ChunkRow, conversationStore, pieceId, type Tx, transaction } from "../storage";
import { NO_TRANSCRIPT_SUMMARY, summarizeAndStore } from "../v1/summary";
import { computeTokenCount } from "../v1/token-count";
import { finalizeConversation, finalTranscript, processChunk } from "./defs";
import { chunkListHash, type FinalSettings, finalTreatment, UPLOAD_SOURCE } from "./final";

const {
  conversation,
  conversation_chunk,
  conversation_transcribe_retry,
  processing_status,
  project,
  stranded_chunk_run_closed,
} = schema;

/** Everything the pipeline's steps touch; built once by the worker, faked in tests. */
export interface PipelineDeps {
  readonly db: Db;
  readonly audio: ObjectStorage;
  readonly audioUrls: AudioUrls;
  readonly media: ConversationsDeps["media"];
  readonly transcriber: Transcriber;
  readonly models: Models;
  readonly jobs: JobSink;
  readonly logger: Logger;
  readonly now: () => Date;
  readonly webhooks: { readonly enabled: boolean; readonly dashboardUrl: string };
  /**
   * Told once per finished conversation whose every chunk is transcribed, inside the
   * transaction that marks it so. The worker books the project's popcorn read here. Every
   * read goes through `tx` or `db`, both bound to that transaction: the pool may be empty.
   */
  readonly onTranscribed?: (
    tx: Tx["sql"],
    projectId: string,
    conversationId: string,
    db: Tx["db"],
  ) => Promise<void>;
  /** The final pass over the whole recording; absent or empty means the live text is the record. */
  readonly final?: FinalSettings | undefined;
  /** The stuck-conversation sweep changes what it finds; off, it only counts and logs. */
  readonly releaseStuck?: boolean;
  /** Product analytics for host events (server_transcript_ready); none in tests. */
  readonly capture?: Capture;
  /** Files above this are split before transcription; tests lower it to split small files. */
  /** Which speech model the live text goes to; its limits cut uploads. Defaults to whisper. */
  readonly liveProvider?: SpeechProvider | undefined;
  /** Two consecutive live pieces go to the speech model as one call (pipeline/pair.ts). */
  readonly pairLivePieces?: boolean | undefined;
  /** Replaces how long a piece waits for its partner; tests shorten it. */
  readonly partnerWaitMs?: number;
  /** Replaces the provider's limits; tests lower them to cut small files. */
  readonly requestLimits?: RequestLimits | undefined;
  /**
   * One speech kit per AI provider. With it, the transcriber, live provider, pairing, request
   * limits and final pass above are the default provider's, and each conversation's calls use
   * the kit of the provider it resolves to at that moment.
   */
  readonly speech?: SpeechRouter;
}

/**
 * The deps as one conversation's provider sees them, and the routing scope its calls run in.
 * Resolved at every call, never kept for the run: a conversation whose project goes back to
 * Scaleway is on Whisper from its next piece of audio.
 */
export async function withSpeech<T>(
  d: PipelineDeps,
  conversationId: string,
  fn: (d: PipelineDeps) => Promise<T>,
): Promise<T> {
  const who: Payer = { ref: "conversation", id: conversationId };
  const router = d.speech;
  const picked = router ? await speechKit(router, who) : null;
  if (!router || !picked) return fn(d);
  const { kit, decision } = picked;
  return routed(decision, () =>
    fn({
      ...d,
      transcriber: followingTranscriber(router, who, decision),
      liveProvider: kit.liveProvider,
      pairLivePieces: kit.pairLivePieces,
      requestLimits: kit.requestLimits,
      // The whole final pass decides again before every call to a provider that needs an opt-in.
      final: kit.final && followingFinal(router, who, decision, kit.final),
    }),
  );
}

export { pieceId };

// A chunk is split into at most this many pieces (15 MB each: over 20 GB of audio).
const MAX_PIECES = 1500;
// Convert refuses inputs above this, as convert_and_save_to_s3 did.
const MAX_CONVERT_BYTES = 1000 * 1024 * 1024;
const MIN_AUDIO_BYTES = 1024;
/** The lowest bitrate speech is recorded at (Opus at 6 kbps), in bytes per second: below this a file is not speech. */
const MIN_SPEECH_BYTES_PER_SECOND = 750;
const SPLIT_BATCH = 20;
const URL_EXPIRES_S = 3 * 3600;
export const UNPLAYABLE = "Audio not playable";

/**
 * Cuts a stretch out of an object in the bucket through the media service, for Whisper's
 * retries of a doubtful stretch. The cut goes to a temporary key and is removed after it is read.
 */
export function spanCutter(
  d: Pick<PipelineDeps, "audio" | "media">,
  key: string,
  tag: string,
): SpanCutter {
  return async (start, end) => {
    const out = `retry/${tag}/${Math.round(start * 100)}-${Math.round(end * 100)}.mp3`;
    await d.media.split({
      source: {
        url: d.audio.presignDownload(key, { expiresInSeconds: URL_EXPIRES_S }),
        format: fileFormatOf(key),
        name: key,
      },
      pieces: [
        {
          start,
          duration: end - start,
          target: {
            url: d.audio.presignUpload(out, {
              contentType: "audio/mpeg",
              expiresInSeconds: URL_EXPIRES_S,
            }),
            contentType: "audio/mpeg",
          },
        },
      ],
    });
    const blob = await d.audio.get(out);
    await d.audio.delete(out).catch(() => undefined);
    if (!blob) throw new AudioError("transient", `cut ${out} not in the bucket`);
    return new Uint8Array(await blob.arrayBuffer());
  };
}

/**
 * The length and the pauses of an object in the bucket, measured against its own noise floor,
 * for the retry that looks for loud stretches with few words. Measured at most once per piece.
 */
export function pausesOf(d: Pick<PipelineDeps, "audio" | "media">, key: string): Pauser {
  let once: ReturnType<Pauser> | null = null;
  return () =>
    (once ??= d.media
      .silences({
        source: {
          url: d.audio.presignDownload(key, { expiresInSeconds: URL_EXPIRES_S }),
          format: fileFormatOf(key),
          name: key,
        },
        method: "adaptive",
      })
      .then((r) => ({ duration: r.duration, silences: r.silences })));
}

/** Adds one piece's retry counts to the conversation's tally for a stage. Numbers only; at least once. */
export async function recordRetries(
  d: Pick<PipelineDeps, "db" | "now">,
  conversationId: string,
  stage: "live" | "final",
  stats: RetryStats | undefined,
): Promise<void> {
  if (!stats || (!stats.spans && !stats.attempts)) return;
  await d.db
    .insert(conversation_transcribe_retry)
    .values({
      conversation_id: conversationId,
      stage,
      spans: stats.spans,
      attempts: stats.attempts,
      improved: stats.improved,
      kept: stats.kept,
      failed: stats.failed,
      updated_at: d.now().toISOString(),
    })
    .onConflictDoUpdate({
      target: [conversation_transcribe_retry.conversation_id, conversation_transcribe_retry.stage],
      set: {
        spans: sql`${conversation_transcribe_retry.spans} + ${stats.spans}`,
        attempts: sql`${conversation_transcribe_retry.attempts} + ${stats.attempts}`,
        improved: sql`${conversation_transcribe_retry.improved} + ${stats.improved}`,
        kept: sql`${conversation_transcribe_retry.kept} + ${stats.kept}`,
        failed: sql`${conversation_transcribe_retry.failed} + ${stats.failed}`,
        updated_at: d.now().toISOString(),
      },
    })
    .catch(() => undefined);
}

/**
 * A processing_status row, as ProcessingStatusContext wrote them: only completions and
 * failures (they carry a duration), keyed to the conversation and chunk. The dashboard's
 * processing timeline reads these. At least once: a step retried after writing one
 * writes it again.
 */
export async function recordStatus(
  db: Db,
  row: {
    conversationId: string;
    chunkId?: string | null;
    event: string;
    message: string;
    durationMs: number;
    now: Date;
  },
): Promise<void> {
  await db
    .insert(processing_status)
    .values({
      conversation_id: row.conversationId,
      conversation_chunk_id: row.chunkId ?? null,
      event: row.event,
      message: row.message,
      duration_ms: row.durationMs,
      timestamp: row.now.toISOString(),
    })
    .catch(() => undefined);
}

/** Runs fn and records `<event>.completed`, `.skipped` (an error `skipped` explains) or `.failed`. */
async function withStatus<T>(
  d: PipelineDeps,
  where: { conversationId: string; chunkId?: string | null },
  event: string,
  message: string,
  fn: () => Promise<T>,
  skipped?: (err: unknown) => string | undefined,
): Promise<T> {
  const started = performance.now();
  try {
    const out = await fn();
    await recordStatus(d.db, {
      ...where,
      event: `${event}.completed`,
      message,
      durationMs: Math.round(performance.now() - started),
      now: d.now(),
    });
    return out;
  } catch (err) {
    const why = skipped?.(err);
    await recordStatus(d.db, {
      ...where,
      event: `${event}.${why ? "skipped" : "failed"}`,
      message: why ?? (err as Error).message,
      durationMs: Math.round(performance.now() - started),
      now: d.now(),
    });
    throw err;
  }
}

// ── chunk ────────────────────────────────────────────────────────────

export interface LoadedChunk {
  readonly skip: boolean;
  readonly conversationId: string | null;
  readonly anonymize: boolean;
}

/**
 * What the chunk run needs. A chunk that is gone, whose conversation is gone, or that
 * already carries a transcript or an error (a typed chunk, an unplayable upload) has
 * nothing to process; the run still hands over so a finished conversation finalizes.
 */
export async function loadChunk(
  d: PipelineDeps,
  chunkId: string,
  typed = false,
): Promise<LoadedChunk> {
  const store = conversationStore(d.db);
  const chunk = await store.chunk(chunkId);
  if (!chunk) return { skip: true, conversationId: null, anonymize: false };
  const conv = await store.conversation(chunk.conversation_id);
  if (!conv) return { skip: true, conversationId: null, anonymize: false };
  const done = chunk.error !== null || chunk.transcript !== null || (!chunk.path && !typed);
  return { skip: done, conversationId: conv.id, anonymize: Boolean(conv.is_anonymized) };
}

/**
 * split_audio_chunk: convert to mp3 when needed, then cut files above 15 MB into pieces of
 * equal duration. Returns the chunk ids to transcribe.
 *
 * Idempotent: the mp3 key is derived from the original key and overwritten on a retry;
 * the path update writes the same value; piece ids and keys derive from the chunk id, the
 * piece rows are inserted with ON CONFLICT DO NOTHING and the original deleted in the
 * same transaction; a retry that finds the original gone returns the pieces it made.
 * Bad bytes (too small, too large, rejected by ffprobe) mark the chunk unplayable and
 * return no pieces instead of failing the run.
 */
export async function prepareChunk(d: PipelineDeps, chunkId: string): Promise<string[]> {
  const store = conversationStore(d.db);
  const chunk = await store.chunk(chunkId);
  if (!chunk) return existingPieces(d.db, chunkId);
  // Refused by the free limit: a re-run must not count or transcribe it.
  if (!chunk.path || chunk.error === FREE_LIMIT_SKIPPED) return [];
  try {
    return await withStatus(
      d,
      { conversationId: chunk.conversation_id },
      "task_process_conversation_chunk.split_audio_chunk",
      `for chunk ${chunkId}`,
      () => withSpeech(d, chunk.conversation_id, (kd) => convertAndSplit(kd, chunk)),
    );
  } catch (err) {
    // Bytes that will not change on a retry (an unsupported type, a file with no audio stream, a
    // container ffmpeg cannot read) fail at once and mark the chunk; retrying them held the
    // conversation for the whole retry schedule.
    if (err instanceof AudioError && (err.unplayable || err.terminal)) {
      d.logger.warn({ chunkId, err: err.message }, "chunk is unreadable, marking with error");
      await updateChunk(d, chunkId, chunk.conversation_id, { error: UNPLAYABLE });
      return [];
    }
    throw err;
  }
}

async function existingPieces(db: Db, chunkId: string): Promise<string[]> {
  const ids = Array.from({ length: MAX_PIECES }, (_, i) => pieceId(chunkId, i));
  const rows = await db
    .select({ id: conversation_chunk.id, path: conversation_chunk.path })
    .from(conversation_chunk)
    .where(inArray(conversation_chunk.id, ids));
  const order = new Map(ids.map((id, i) => [id, i]));
  return rows.map((r) => r.id).sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

async function convertAndSplit(d: PipelineDeps, chunk: ChunkRow): Promise<string[]> {
  const path = chunk.path as string;
  const format = fileFormatOf(path);
  let current = path;
  let converted: number | null = null;
  if (format !== "mp3") {
    const originalKey = d.audioUrls.keyOf(path);
    // The Python replaced every occurrence of the extension in the key; kept, so both
    // APIs name the converted file the same way.
    const outKey = originalKey.replaceAll(format, "mp3");
    const size = await d.audio.size(originalKey);
    if (size === null)
      throw new AudioError("transient", `input ${originalKey} not in the bucket yet`);
    if (size > MAX_CONVERT_BYTES)
      throw new AudioError(
        "too_large",
        `File size ${(size / 1048576).toFixed(1)}MB exceeds limit of 1000MB.`,
      );
    if (size < MIN_AUDIO_BYTES)
      throw new AudioError("too_small", `File size ${size} bytes is too small to process`);
    const out = await d.media.convert({
      source: {
        url: d.audio.presignDownload(originalKey, { expiresInSeconds: URL_EXPIRES_S }),
        format,
        name: originalKey,
      },
      target: {
        url: d.audio.presignUpload(outKey, {
          contentType: "audio/mpeg",
          expiresInSeconds: URL_EXPIRES_S,
        }),
        contentType: "audio/mpeg",
      },
      outputFormat: "mp3",
    });
    converted = out.seconds ?? null;
    current = d.audioUrls.fileUrl(outKey);
    await updateChunk(d, chunk.id, chunk.conversation_id, { path: current }, false);
  }
  const key = d.audioUrls.keyOf(current);
  const size = await d.audio.size(key);
  if (size === null) throw new AudioError("transient", `converted file ${key} not in the bucket`);
  if (size < MIN_AUDIO_BYTES)
    throw new AudioError("too_small", `File size ${size} bytes is too small to process`);
  const mp3 = {
    url: d.audio.presignDownload(key, { expiresInSeconds: URL_EXPIRES_S }),
    format: "mp3" as const,
    name: key,
  };
  let metered = chunk.audio_seconds !== null;
  if (chunk.source === LIVE_SOURCE) {
    const r = await meterLiveChunk(
      d,
      chunk,
      async () => {
        if (converted !== null) return converted;
        // Decoded: an mp3 header can understate its length. The probe only when decoding can't.
        try {
          return (await d.media.decodedSeconds(mp3)).seconds;
        } catch (err) {
          if (!(err instanceof AudioError && err.terminal)) throw err;
          return durationOf(await d.media.probe(mp3));
        }
      },
      size,
    );
    if (r === "refused") return [];
    metered = r === "counted" || r === "already";
  }
  // The pieces are cut for the provider that will read them: the conversation's provider now,
  // not the one the step began with, since a conversion can take minutes.
  const now = d.speech
    ? (await speechKit(d.speech, { ref: "conversation", id: chunk.conversation_id }))?.kit
    : undefined;
  const liveProvider = now ? now.liveProvider : d.liveProvider;
  const limits = now
    ? kitLimits(now)
    : (d.requestLimits ?? requestLimits(d.liveProvider ?? "whisper"));
  const finalNow = now ? now.final : d.final;
  // An upload whose improved transcript is its own first reading is cut, at pauses, into pieces
  // short enough for Whisper's sentence times; anything else keeps the provider's limits.
  const conv = await conversationStore(d.db).conversation(chunk.conversation_id);
  const timedCap =
    (liveProvider ?? "whisper") === "whisper" &&
    conv?.source === UPLOAD_SOURCE &&
    finalTreatment(finalNow, conv.source) === "first-pass"
      ? (finalNow?.timedPieceSeconds ?? Number.POSITIVE_INFINITY)
      : Number.POSITIVE_INFINITY;
  const maxSeconds = Math.min(limits.maxSeconds, timedCap);
  // The recorder cuts a live chunk at 30 seconds, and a small file cannot hold more than
  // the limit at any bitrate speech is recorded at: neither needs measuring.
  const smallLive = chunk.source === "PORTAL_AUDIO" && size < LIVE_CHUNK_BYTES;
  // A file too small to hold the seconds limit even at that bitrate needs no measuring.
  const small = size < maxSeconds * MIN_SPEECH_BYTES_PER_SECOND;
  if ((smallLive || small) && size <= limits.maxBytes) return [chunk.id];

  const source = mp3;
  const probe = await d.media.probe(source);
  const duration = probe.format?.duration === undefined ? null : Number(probe.format.duration);
  if (duration === null || Number.isNaN(duration))
    throw new AudioError("value", "Duration not found in ffprobe output");
  // One planner for every request to a speech model: no piece is longer than the provider's
  // seconds limit or, at the file's own bitrate, its byte limit (see request-limits.ts).
  const limit = pieceSeconds(limits, size, duration, timedCap);
  if (duration <= limit) return [chunk.id];
  // Cut where nobody speaks, so a word is not split between two requests.
  const found = await d.media.silences({ source });
  const planned = planPieces(duration, found.silences, limit, found.quiet);
  const pieces = planned.length;
  if (pieces <= 1) return [chunk.id];
  if (pieces > MAX_PIECES) throw new AudioError("too_large", `File splits into ${pieces} pieces`);
  const plan = planned.map((p, i) => {
    const id = pieceId(chunk.id, i);
    const pieceKey = `chunks/${chunk.conversation_id}/${id}_${i}-of-${pieces}.mp3`;
    return { id, i, start: p.start, duration: p.duration, key: pieceKey };
  });
  // Batches of a few dozen: one request that runs for minutes can be cut off by a proxy or a
  // restart, and then the whole split starts over.
  for (let i = 0; i < plan.length; i += SPLIT_BATCH)
    await d.media.split({
      source,
      pieces: plan.slice(i, i + SPLIT_BATCH).map((p) => ({
        start: p.start,
        duration: p.duration,
        target: {
          url: d.audio.presignUpload(p.key, {
            contentType: "audio/mpeg",
            expiresInSeconds: URL_EXPIRES_S,
          }),
          contentType: "audio/mpeg",
        },
      })),
    });
  for (const p of plan)
    if ((await d.audio.size(p.key)) === null)
      throw new AudioError("transient", `S3 upload verification failed for ${p.key}`);
  const shift = (iso: string | null, s: number) =>
    iso ? new Date(new Date(iso).getTime() + s * 1000).toISOString() : null;
  await transaction(d.db, async (tx) => {
    await tx.db
      .insert(conversation_chunk)
      .values(
        plan.map((p) => ({
          id: p.id,
          conversation_id: chunk.conversation_id,
          created_at: shift(chunk.created_at, p.start),
          timestamp: shift(chunk.timestamp, p.start) as string,
          path: d.audioUrls.fileUrl(p.key),
          source: chunk.source,
          // Pieces keep the seconds the original counted, so the conversation's total holds.
          ...(metered && { audio_seconds: p.duration }),
          updated_at: d.now().toISOString(),
        })),
      )
      .onConflictDoNothing();
    await tx.db.delete(conversation_chunk).where(eq(conversation_chunk.id, chunk.id));
  });
  return plan.map((p) => p.id);
}

/**
 * A write that must land: five attempts, 2 s doubling, as the pipeline's db steps retry.
 * Returns null once it lands, or the last error when every attempt failed.
 */
export async function retryWrite(
  write: () => Promise<unknown>,
  opts: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<unknown> {
  const sleep = opts.sleep ?? ((ms: number) => Bun.sleep(ms));
  let last: unknown = null;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await write();
      return null;
    } catch (err) {
      last = err;
      if (attempt < 5) await sleep(2000 * 2 ** (attempt - 1));
    }
  }
  return last;
}

/**
 * conversation_service.update_chunk: strips NUL bytes (Postgres text cannot hold them and
 * Gemini occasionally emits them), and a new transcript clears the conversation's token
 * count so readers never see the count of the old text.
 */
export async function updateChunk(
  d: Pick<PipelineDeps, "db" | "now">,
  chunkId: string,
  conversationId: string,
  patch: Partial<
    Pick<ChunkRow, "path" | "transcript" | "error" | "diarization" | "pending_text" | "segments">
  >,
  bumpConversation = "transcript" in patch,
): Promise<void> {
  const now = d.now().toISOString();
  const clean = stripNul(patch) as typeof patch;
  await transaction(d.db, async (tx) => {
    await tx.db
      .update(conversation_chunk)
      .set({ ...clean, updated_at: now })
      .where(eq(conversation_chunk.id, chunkId));
    if (bumpConversation)
      await tx.db
        .update(conversation)
        .set({ token_count: null, updated_at: now })
        .where(eq(conversation.id, conversationId));
  });
}

export function stripNul(v: unknown): unknown {
  if (typeof v === "string") return v.replaceAll("\u0000", "");
  if (Array.isArray(v)) return v.map(stripNul);
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, stripNul(x)]));
  return v;
}

export interface TranscribeOutcome {
  readonly ok: boolean;
  readonly reason?: string;
}

/** What the project tells the speech model about a conversation: its language and key terms. */
export async function speechSettings(d: Pick<PipelineDeps, "db">, conversationId: string) {
  const [row] = await d.db
    .select({
      language: project.language,
      prompt: project.default_conversation_transcript_prompt,
    })
    .from(conversation)
    .innerJoin(project, eq(project.id, conversation.project_id))
    .where(eq(conversation.id, conversationId))
    .limit(1);
  if (!row) throw new Error("Conversation not found");
  return {
    language: row.language || "en",
    hotwords: row.prompt ? row.prompt.split(",").map((w) => w.trim()) : null,
    customGuidancePrompt: row.prompt,
  };
}

/**
 * transcribe_conversation_chunk for one piece. A recoverable failure (no speech, bad audio,
 * truncated output) is saved on the chunk and returns normally so the run moves on; anything
 * else throws so the step retries, and is saved only on the last attempt. A saved error
 * counts the chunk as done, so saving one mid-retry let a finish summarise without it.
 *
 * Idempotent: the transcript is an update of one row; a retry after a crash overwrites
 * it with a new transcript of the same audio.
 */
export async function transcribePiece(
  d: PipelineDeps,
  chunkId: string,
  opts: { usePiiRedaction: boolean; anonymize: boolean },
): Promise<TranscribeOutcome> {
  const store = conversationStore(d.db);
  const chunk = await store.chunk(chunkId);
  if (!chunk) return { ok: false, reason: "gone" };
  return withSpeech(d, chunk.conversation_id, (d) =>
    withStatus(
      d,
      { conversationId: chunk.conversation_id },
      "task_transcribe_chunk",
      `for chunk ${chunkId}`,
      async () => {
        try {
          if (!chunk.path) throw new Error(`chunk ${chunkId} has no path`);
          const settings = await speechSettings(d, chunk.conversation_id);
          const key = d.audioUrls.keyOf(chunk.path);
          const blob = await d.audio.get(key);
          if (!blob) throw new Error(`audio ${key} not found in storage`);
          const result = await d.transcriber.transcribe({
            audio: new Uint8Array(await blob.arrayBuffer()),
            ...settings,
            usePiiRedaction: opts.usePiiRedaction,
            anonymizeTranscripts: opts.anonymize,
            cutSpan: spanCutter(d, key, `chunk-${chunkId}`),
            pauses: pausesOf(d, key),
            priority: chunk.source === "PORTAL_AUDIO" ? "live" : "upload",
          });
          await recordRetries(d, chunk.conversation_id, "live", result.retry);
          await updateChunk(d, chunkId, chunk.conversation_id, {
            transcript: result.transcript,
            // A new reading replaces the old times too; none (Gemini, redacted) clears them.
            segments: result.segments ?? null,
            diarization: {
              schema: "Dembrane-26-07-gemini",
              data: { note: result.note, raw: {}, error: null, models: result.models },
            },
          });
          if (questionRemarks(result.transcript ?? "").signals.length)
            await collectQuestionFeedback(d.db, chunk.conversation_id, { chunk: chunkId }).catch(
              () => d.logger.warn({ chunkId }, "question feedback unavailable"),
            );
          return { ok: true };
        } catch (err) {
          return failChunk(d, chunkId, chunk.conversation_id, err);
        }
      },
    ),
  );
}

/**
 * What a failed attempt does to its chunk, for audio and typed text alike: a recoverable
 * failure, or the last attempt of any, saves the error (which marks the chunk done) and a
 * recoverable one returns; anything else throws so the step retries.
 */
async function failChunk(
  d: PipelineDeps,
  chunkId: string,
  conversationId: string,
  err: unknown,
): Promise<TranscribeOutcome> {
  const message = (err as Error).message ?? String(err);
  // This write is what marks the chunk done; lost, the chunk stays pending for good.
  if (isRecoverableTranscriptionError(err) || isFinalAttempt()) {
    const failure = await retryWrite(() =>
      // The raw typed text goes with a failed redaction: lost is the safe side of it.
      updateChunk(d, chunkId, conversationId, { error: message, pending_text: null }, false),
    );
    if (failure)
      d.logger.error(
        { chunkId, conversationId, err: failure, signal: "chunk.error_not_saved" },
        "chunk error could not be saved; the chunk stays pending",
      );
  }
  d.logger.warn(
    {
      chunkId,
      conversationId,
      recoverable: isRecoverableTranscriptionError(err),
      reason: transcriptionFailureReason(err),
      signal: "chunk.transcription_failed",
    },
    "chunk transcription failed",
  );
  if (isRecoverableTranscriptionError(err))
    return { ok: false, reason: transcriptionFailureReason(err) };
  throw err;
}

/**
 * Gives a chunk its terminal state when its step ran out of attempts. The last attempt
 * normally saved its own error; this covers one that never got that far (a lost database
 * read, an error write that failed). A chunk that has a transcript or an error is left alone,
 * and the raw typed text goes with a redaction that never happened.
 */
export async function closeChunk(d: Pick<PipelineDeps, "db" | "now">, chunkId: string) {
  await d.db
    .update(conversation_chunk)
    .set({ error: CHUNK_GAVE_UP, pending_text: null, updated_at: d.now().toISOString() })
    .where(
      and(
        eq(conversation_chunk.id, chunkId),
        isNull(conversation_chunk.transcript),
        isNull(conversation_chunk.error),
      ),
    );
}

/**
 * The redaction of one typed chunk of an anonymised conversation: the same regex and model
 * passes a transcript of audio gets, then the redacted text becomes the chunk's transcript.
 * Until then the row has no transcript, so nothing reads the raw text and the conversation
 * is not finalized or summarised without it. A failure ends as it does for audio.
 *
 * Idempotent: the transcript is an update of one row; a retry writes a fresh redaction of
 * the same text.
 */
export async function redactTypedChunk(
  d: PipelineDeps,
  chunkId: string,
  opts: { usePiiRedaction: boolean; anonymize: boolean },
): Promise<TranscribeOutcome> {
  const store = conversationStore(d.db);
  const chunk = await store.chunk(chunkId);
  if (!chunk) return { ok: false, reason: "gone" };
  const text = chunk.pending_text;
  if (chunk.transcript !== null || chunk.error !== null || text === null) return { ok: true };
  return withSpeech(d, chunk.conversation_id, (d) =>
    withStatus(
      d,
      { conversationId: chunk.conversation_id },
      "task_transcribe_chunk",
      `for chunk ${chunkId}`,
      async () => {
        try {
          const [conv] = await d.db
            .select({
              language: project.language,
              prompt: project.default_conversation_transcript_prompt,
              anonymize: project.anonymize_transcripts,
            })
            .from(conversation)
            .innerJoin(project, eq(project.id, conversation.project_id))
            .where(eq(conversation.id, chunk.conversation_id))
            .limit(1);
          if (!conv) throw new Error("Conversation not found");
          const result = await d.transcriber.redactText({
            text,
            language: conv.language || "en",
            hotwords: conv.prompt ? conv.prompt.split(",").map((w) => w.trim()) : null,
            usePiiRedaction: opts.usePiiRedaction,
            anonymizeTranscripts: opts.anonymize || Boolean(conv.anonymize),
            customGuidancePrompt: conv.prompt,
          });
          // One write: the redacted text arrives as the raw text goes.
          await updateChunk(d, chunkId, chunk.conversation_id, {
            transcript: result.transcript,
            pending_text: null,
          });
          if (questionRemarks(result.transcript ?? "").signals.length)
            await collectQuestionFeedback(d.db, chunk.conversation_id, { chunk: chunkId }).catch(
              () => d.logger.warn({ chunkId }, "question feedback unavailable"),
            );
          return { ok: true };
        } catch (err) {
          return failChunk(d, chunkId, chunk.conversation_id, err);
        }
      },
    ),
  );
}

// ── hand-over to finalize ────────────────────────────────────────────

/** Chunks still waiting for a transcript: no transcript and no error (get_chunk_counts' pending). */
async function pendingChunks(db: Db, conversationId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(conversation_chunk)
    .where(
      and(
        eq(conversation_chunk.conversation_id, conversationId),
        isNull(conversation_chunk.transcript),
        isNull(conversation_chunk.error),
      ),
    );
  return row?.n ?? 0;
}

/**
 * The one place that decides a conversation is ready: finished and nothing pending.
 * Both the finish run and every chunk run call it with the conversation row locked, so
 * whichever commits last sees the other's work; the Python's version of this race is
 * why task_reconcile_transcribed_flag existed. The finalize run is queued in the same
 * transaction.
 */
export async function handOver(d: PipelineDeps, conversationId: string): Promise<boolean> {
  // The final pass that runs is the one of the provider the conversation is on now.
  return withSpeech(d, conversationId, (d) => handOverWith(d, conversationId));
}

async function handOverWith(d: PipelineDeps, conversationId: string): Promise<boolean> {
  return transaction(d.db, async (tx) => {
    const locked = await tx.sql<
      {
        is_finished: boolean | null;
        is_all_chunks_transcribed: boolean | null;
        source: string | null;
      }[]
    >`
      select is_finished, is_all_chunks_transcribed, source from conversation
      where id = ${conversationId} and deleted_at is null for update`;
    const row = locked[0];
    if (!row?.is_finished || row.is_all_chunks_transcribed) return false;
    if ((await pendingChunks(tx.db, conversationId)) > 0) return false;
    // The run id names the conversation and the chunks it finalizes: a second hand-over
    // of the same state joins the first run, while more audio after a reopen gets its own.
    // A run of the same list that has ended left it unfinalized (reopened, then back to
    // these chunks), so it gets a numbered successor.
    const [set] = await tx.sql<{ ids: string | null }[]>`
      select string_agg(id::text, ',' order by id) as ids from conversation_chunk
      where conversation_id = ${conversationId}`;
    const state = chunkListHash(set?.ids ?? null);
    const base = `conversations.finalize:${conversationId}:${state}`;
    const runs = [base, ...Array.from({ length: 19 }, (_, i) => `${base}:${i + 2}`)];
    const ended = await tx.sql<{ id: string }[]>`
      select workflow_uuid as id from dbos.workflow_status
      where workflow_uuid in ${tx.sql(runs)} and status not in ('ENQUEUED', 'PENDING', 'DELAYED')`;
    const taken = new Set(ended.map((r) => r.id));
    await d.jobs.enqueue(
      finalizeConversation,
      { conversationId },
      { tx: tx.sql, workflowId: runs.find((id) => !taken.has(id)) ?? base },
    );
    // One run per provider and chunk list; the live text is never held for them. A kind of
    // conversation the profile does not improve keeps its live text and queues nothing.
    const providers =
      finalTreatment(d.final, row.source) === "none" ? [] : (d.final?.providers ?? []);
    for (const [i, provider] of providers.entries())
      await d.jobs.enqueue(
        finalTranscript,
        { conversationId, provider, record: i === 0, hash: state },
        {
          tx: tx.sql,
          workflowId: `conversations.final-transcript:${conversationId}:${provider}:${state}`,
        },
      );
    return true;
  });
}

// ── finish ───────────────────────────────────────────────────────────

/**
 * The finish signal (task_finish_conversation_hook): marks the conversation finished and says
 * whether to hand over. True for any live finished conversation, also one finished before:
 * the queue may run this step again after its write committed, and the hand-over it leads to
 * does nothing when there is nothing to do. A missing or deleted conversation is left alone.
 */
export async function claimFinish(d: PipelineDeps, conversationId: string): Promise<boolean> {
  const conv = await conversationStore(d.db).conversation(conversationId);
  if (!conv) return false;
  await d.db
    .update(conversation)
    .set({ is_finished: true, updated_at: d.now().toISOString() })
    .where(
      and(
        eq(conversation.id, conv.id),
        isNull(conversation.deleted_at),
        or(isNull(conversation.is_finished), eq(conversation.is_finished, false)),
      ),
    );
  const [row] = await d.db
    .select({ finished: conversation.is_finished })
    .from(conversation)
    .where(and(eq(conversation.id, conv.id), isNull(conversation.deleted_at)));
  return row?.finished === true;
}

/** _stamp_over_cap: retired; kept as a no-op so the durable step replays by order. */
export async function stampOverCap(_d: PipelineDeps, _conversationId: string): Promise<void> {}

// ── finalize ─────────────────────────────────────────────────────────

// The processing_status row that says which run flipped the flag.
const CLAIMED = "task_finalize_conversation.claimed";

/**
 * task_finalize_conversation's claim: is_all_chunks_transcribed flips once, under the row
 * lock, only when the conversation is finished and nothing is pending, and the
 * conversation.transcribed webhooks are queued in the same commit. The commit also names the
 * run, so the same run asking again (its step retried after the commit) goes on without a
 * second webhook. Null means another run finalized it or it is not ready; the caller stops.
 */
export async function claimFinalize(
  d: PipelineDeps,
  conversationId: string,
  runId: string,
): Promise<string | null> {
  let flipped = false;
  const projectId = await transaction(d.db, async (tx) => {
    const [row] = await tx.sql<
      {
        project_id: string;
        is_finished: boolean | null;
        is_all_chunks_transcribed: boolean | null;
      }[]
    >`select project_id, is_finished, is_all_chunks_transcribed from conversation
      where id = ${conversationId} and deleted_at is null for update`;
    if (!row?.is_finished) return null;
    if (row.is_all_chunks_transcribed) {
      const [mine] = await tx.sql`
        select 1 from processing_status
        where conversation_id = ${conversationId} and event = ${CLAIMED} and message = ${runId}
        limit 1`;
      return mine ? row.project_id : null;
    }
    if ((await pendingChunks(tx.db, conversationId)) > 0) return null;
    flipped = true;
    await tx.db
      .update(conversation)
      .set({ is_all_chunks_transcribed: true, updated_at: d.now().toISOString() })
      .where(eq(conversation.id, conversationId));
    await tx.db.insert(processing_status).values({
      conversation_id: conversationId,
      event: CLAIMED,
      message: runId,
      duration_ms: 0,
      timestamp: d.now().toISOString(),
    });
    await webhook(d, tx, row.project_id, conversationId, "conversation.transcribed");
    await d.onTranscribed?.(tx.sql, row.project_id, conversationId, tx.db);
    return row.project_id;
  });
  // After the commit: the claim above flips once, so the event is sent once.
  const capture = d.capture;
  if (flipped && projectId && capture)
    afterResponse(d.logger, "server_transcript_ready", () =>
      transcriptReady(
        { store: hostEventStore(d.db), capture, logger: d.logger, now: d.now },
        { conversationId, projectId },
      ),
    );
  return projectId;
}

async function webhook(
  d: PipelineDeps,
  tx: Tx,
  projectId: string,
  conversationId: string,
  event: WebhookEvent,
) {
  await enqueueConversationEvent(
    {
      store: webhooksStorage(tx.db),
      jobs: d.jobs,
      now: d.now,
      enabled: d.webhooks.enabled,
      dashboardUrl: d.webhooks.dashboardUrl,
    },
    projectId,
    conversationId,
    event,
    { tx: tx.sql },
  );
}

/**
 * task_merge_conversation_chunks: the merged mp3 and the exact duration. No
 * chunks, no audio or only unreadable audio end the step quietly (a retry reads the same
 * bytes); a transient failure throws for the step to retry. The output name derives
 * from the run, so a retry overwrites its own file.
 */
export async function mergeAudio(d: PipelineDeps, conversationId: string, run: string) {
  const noChunks = (err: unknown) =>
    err instanceof NotFoundError && err.code === "conversation.not_found";
  try {
    await withStatus(
      d,
      { conversationId },
      "task_merge_conversation_chunks",
      "",
      () => mergeConversationAudio(d, conversationId, run),
      (err) => (err instanceof NoContent ? "no audio" : noChunks(err) ? "no chunks" : undefined),
    );
    return "merged";
  } catch (err) {
    if (err instanceof NoContent) return "no-content";
    if (err instanceof NoMergeableChunks) return "no-mergeable-audio";
    if (noChunks(err)) return "no-chunks";
    throw err;
  }
}

// Chunk probes in flight at once while measuring a conversation.
const MEASURE_CONCURRENCY = 8;

/**
 * The duration when the merge left none (it never ran, gave up or could not probe its
 * file): every audio chunk probed and summed, skipping chunks whose bytes are bad as the
 * merge does. A transient failure throws for the step to retry. Returns the seconds
 * written, or null when the conversation already has a duration or no chunk is readable.
 */
export async function measureDuration(
  d: PipelineDeps,
  conversationId: string,
): Promise<number | null> {
  const conv = await conversationStore(d.db).conversation(conversationId);
  if (!conv || conv.duration !== null) return null;
  const chunks = await d.db
    .select({ id: conversation_chunk.id, path: conversation_chunk.path })
    .from(conversation_chunk)
    .where(eq(conversation_chunk.conversation_id, conversationId));
  const paths = chunks
    .map((c) => c.path)
    .filter((p): p is string => Boolean(p?.startsWith("http")));
  if (!paths.length) return null;

  let total = 0;
  let readable = 0;
  const probeOne = async (p: string) => {
    const key = d.audioUrls.keyOf(p);
    try {
      const probe = await d.media.probe({
        url: d.audio.presignDownload(key, { expiresInSeconds: URL_EXPIRES_S }),
        format: fileFormatOf(p),
        name: key,
      });
      const seconds = durationOf(probe);
      if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return;
      total += seconds;
      readable++;
    } catch (err) {
      if (err instanceof AudioError && err.terminal) {
        d.logger.warn({ conversationId, key, err: err.message }, "chunk unreadable, not measured");
        return;
      }
      throw err;
    }
  };
  for (let i = 0; i < paths.length; i += MEASURE_CONCURRENCY)
    await Promise.all(paths.slice(i, i + MEASURE_CONCURRENCY).map(probeOne));
  if (!readable) {
    d.logger.warn(
      { conversationId, signal: "conversation.unmetered_duration" },
      "no audio chunk could be measured",
    );
    return null;
  }
  // Only fills a gap: a merge that lands meanwhile wrote the exact value.
  await d.db
    .update(conversation)
    .set({ duration: total, updated_at: d.now().toISOString() })
    .where(and(eq(conversation.id, conversationId), isNull(conversation.duration)));
  return total;
}

/**
 * task_summarize_conversation: skips a finished conversation that has a summary. The
 * no-transcript placeholder is not a summary: the catch-up retries it once text exists.
 * A finalize passes `fresh`: it claimed a new set of chunks, so a summary already there
 * is an earlier run's, written after the conversation reopened.
 * Returns whether a summary was written, so the webhook step knows to fire.
 */
export async function summarize(
  d: PipelineDeps,
  conversationId: string,
  opts: { fresh?: boolean } = {},
): Promise<boolean> {
  const conv = await conversationStore(d.db).conversation(conversationId);
  if (!conv) return false;
  if (!opts.fresh && conv.is_finished && conv.summary && conv.summary !== NO_TRANSCRIPT_SUMMARY)
    return false;
  try {
    await withStatus(d, { conversationId }, "task_summarize_conversation", "", () =>
      summarizeAndStore(d, conversationId),
    );
    return true;
  } catch (err) {
    if (err instanceof PaymentRequiredError) {
      d.logger.info(
        { conversationId },
        "conversation is tier-locked; summary waits for an upgrade",
      );
      return false;
    }
    throw err;
  }
}

export async function summarizedWebhook(d: PipelineDeps, conversationId: string): Promise<void> {
  const conv = await conversationStore(d.db).conversation(conversationId);
  if (!conv) return;
  await transaction(d.db, (tx) =>
    webhook(d, tx, conv.project_id, conversationId, "conversation.summarized"),
  );
}

/** task_compute_conversation_token_count: best effort; a failure is logged, never retried. */
export async function warmTokenCount(d: PipelineDeps, conversationId: string): Promise<void> {
  try {
    const conv = await conversationStore(d.db).conversation(conversationId);
    if (!conv || conv.token_count !== null) return;
    await computeTokenCount(d, conversationId);
  } catch (err) {
    d.logger.warn({ conversationId, err: (err as Error).message }, "token count warm-up failed");
  }
}

// ── sweeps ───────────────────────────────────────────────────────────

// Participants often open the portal well before recording (prod, 90 days: p95 18 min,
// p99 85 min). A conversation with no chunks stays open while the portal pings, and
// otherwise this long after it was opened (also the fallback with the monitor off).
const EMPTY_GRACE_MS = 30 * 60_000;

/**
 * collect_unfinished_conversations: unfinished, not deleted, in a live project, created
 * over five minutes ago and without a chunk in the last five minutes. One with no chunks
 * at all also needs EMPTY_GRACE_MS and no portal ping within the liveness TTL, so it is
 * not finalized empty while the participant is still getting ready. Oldest first.
 */
export async function idleConversations(db: Db, now: Date, limit = 100): Promise<string[]> {
  const cutoff = new Date(now.getTime() - 5 * 60_000).toISOString();
  const emptyCutoff = new Date(now.getTime() - EMPTY_GRACE_MS).toISOString();
  const pingCutoff = new Date(now.getTime() - LIVENESS_TTL_SECONDS * 1000).toISOString();
  const rows = await db.execute<{ id: string }>(sql`
    select c.id from conversation c
    join project p on p.id = c.project_id and p.deleted_at is null
    where c.is_finished = false and c.deleted_at is null and c.created_at <= ${cutoff}
      and not exists (
        select 1 from conversation_chunk ch
        where ch.conversation_id = c.id and ch.timestamp >= ${cutoff})
      and (exists (select 1 from conversation_chunk ch where ch.conversation_id = c.id)
        or (c.created_at <= ${emptyCutoff} and not exists (
          select 1 from platform_presence pp
          where pp.kind = 'liveness' and pp.key = c.id::text and pp.seen_at >= ${pingCutoff})))
    order by c.created_at, c.id
    limit ${limit}`);
  return [...rows].map((r) => r.id);
}

/**
 * collect_unsummarized_conversations: transcribed, no summary, not deleted, created over
 * five minutes ago, whatever the retired is_over_cap stamp says. The one product-level
 * catch-up kept: a summary that failed all its retries gets another chance. The
 * no-transcript placeholder counts as no summary once a chunk has text, which repairs
 * conversations summarised before their last transcript landed.
 */
export async function unsummarizedConversations(db: Db, now: Date, limit = 50): Promise<string[]> {
  const cutoff = new Date(now.getTime() - 5 * 60_000).toISOString();
  const rows = await db.execute<{ id: string }>(sql`
    select c.id from conversation c
    join project p on p.id = c.project_id and p.deleted_at is null
    where c.is_all_chunks_transcribed = true
      and (c.summary is null or c.summary = ''
           or (c.summary = ${NO_TRANSCRIPT_SUMMARY} and exists (
             select 1 from conversation_chunk ch
             where ch.conversation_id = c.id and octet_length(ch.transcript) > 0)))
      and c.deleted_at is null and c.created_at <= ${cutoff}
    order by c.created_at, c.id
    limit ${limit}`);
  return [...rows].map((r) => r.id);
}

export const CHUNK_GAVE_UP = "Transcription did not finish";
const STRANDED_WINDOW_MS = 14 * 24 * 3600_000;

export interface Rerunner {
  rerun(def: typeof processChunk, workflowId: string, newWorkflowId: string): Promise<boolean>;
}

/**
 * Chunk runs that ended unfinished (cancelled, set aside, errored) and still hold up a recording.
 * A split chunk has no row of its own; the caller checks its pieces. Runs the sweep is done
 * with are left out: their rows may look the same for the whole window and would fill the batch.
 */
export async function strandedChunkRuns(
  db: Db,
  now: Date,
  limit = 50,
): Promise<{ id: string; again: string | null; setAside: boolean }[]> {
  const since = now.getTime() - STRANDED_WINDOW_MS;
  const prefix = `${processChunk.name}:`;
  const rows = await db.execute<{ id: string; again: string | null; set_aside: boolean }>(sql`
    select w.workflow_uuid as id, a.status as again, (lw.set_aside_at is not null) as set_aside
    from dbos.workflow_status w
    left join dbos.workflow_status a on a.workflow_uuid = w.workflow_uuid || ':again'
    left join dbos_workflow_lost_worker lw on lw.workflow_id = w.workflow_uuid
    left join conversation_chunk ch on ch.id = (case when length(w.workflow_uuid) = ${prefix.length + 36}
      then substr(w.workflow_uuid, ${prefix.length + 1})::uuid end)
    left join conversation c on c.id = ch.conversation_id
    where w.name = ${processChunk.name} and w.created_at > ${since}
      and not exists (select 1 from stranded_chunk_run_closed x where x.workflow_id = w.workflow_uuid)
      and w.status in ('CANCELLED', 'ERROR', 'MAX_RECOVERY_ATTEMPTS_EXCEEDED')
      and w.workflow_uuid not like '%:again'
      and (a.status is null or a.status in ('CANCELLED', 'ERROR', 'MAX_RECOVERY_ATTEMPTS_EXCEEDED'))
      and (ch.id is null or (c.deleted_at is null and (
        (ch.transcript is null and ch.error is null)
        or (c.is_finished and c.is_all_chunks_transcribed is not true))))
    order by w.created_at
    limit ${limit}`);
  return [...rows].map((r) => ({ id: r.id, again: r.again, setAside: r.set_aside }));
}

/**
 * A stranded chunk run goes again once, from the step it did not finish; set aside or failed
 * twice, its chunks get an error. Either way the conversation is handed over to finalize.
 */
export async function releaseStrandedChunks(d: PipelineDeps, jobs: Rerunner): Promise<void> {
  for (const runInfo of await strandedChunkRuns(d.db, d.now())) {
    // One run that cannot be dealt with does not hold up the ones behind it.
    try {
      if (await releaseStrandedRun(d, jobs, runInfo))
        await d.db
          .insert(stranded_chunk_run_closed)
          .values({ workflow_id: runInfo.id })
          .onConflictDoNothing();
    } catch (err) {
      d.logger.error(
        { err, workflowId: runInfo.id, signal: "chunk.release_failed" },
        "releasing an unfinished chunk run failed",
      );
    }
  }
}

/** True once nothing is left to do for the run; false while its second run is on its way. */
async function releaseStrandedRun(
  d: PipelineDeps,
  jobs: Rerunner,
  runInfo: { id: string; again: string | null; setAside: boolean },
): Promise<boolean> {
  const chunkId = runInfo.id.slice(`${processChunk.name}:`.length);
  // A split chunk's row is gone; its pieces remain.
  const ids = [chunkId, ...Array.from({ length: MAX_PIECES }, (_, i) => pieceId(chunkId, i))];
  const chunks = await d.db
    .select({
      id: conversation_chunk.id,
      conversationId: conversation_chunk.conversation_id,
      pending: sql<boolean>`${conversation_chunk.transcript} is null and ${conversation_chunk.error} is null`,
    })
    .from(conversation_chunk)
    .innerJoin(
      conversation,
      and(eq(conversation.id, conversation_chunk.conversation_id), isNull(conversation.deleted_at)),
    )
    .where(inArray(conversation_chunk.id, ids));
  const conversationId = chunks[0]?.conversationId;
  // The chunk and its pieces are gone, or the conversation was deleted.
  if (!conversationId) return true;
  const pending = chunks.filter((c) => c.pending).map((c) => c.id);
  const log = { chunkId, conversationId, workflowId: runInfo.id, pending: pending.length };
  if (pending.length && runInfo.again === null && !runInfo.setAside) {
    if (await jobs.rerun(processChunk, runInfo.id, `${runInfo.id}:again`))
      d.logger.warn(
        { ...log, signal: "chunk.run_again" },
        "chunk run ended unfinished; running it again",
      );
    return false;
  }
  for (const id of pending)
    await updateChunk(d, id, conversationId, { error: CHUNK_GAVE_UP }, false);
  if (pending.length)
    d.logger.error(
      { ...log, signal: "chunk.gave_up" },
      "chunk run ended unfinished; chunk given up",
    );
  // Also with nothing pending: a run that failed at its hand-over never handed over.
  await handOver(d, conversationId);
  return true;
}

export type { Models };
