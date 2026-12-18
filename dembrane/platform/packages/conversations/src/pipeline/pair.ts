import { schema } from "@dembrane/db";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { LIVE_CHUNK_BYTES, LIVE_SOURCE } from "../free-audio";
import { type ChunkRow, conversationStore, type Tx, transaction } from "../storage";
import { transcribeAlone } from "./defs";
import {
  type PipelineDeps,
  recordStatus,
  speechSettings,
  stripNul,
  type TranscribeOutcome,
  transcribePiece,
  withSpeech,
} from "./steps";

const { conversation, conversation_chunk } = schema;

/**
 * Two consecutive 30 second pieces of a recording read in one call, which costs about 40% less
 * than two. The text goes on the earlier row and the later row gets an empty transcript: both
 * are done, and every reader that joins the rows in time order reads the same words.
 *
 * Nothing waits inside a worker slot. The first piece of a pair is marked and its run ends;
 * the second piece's run reads both. A job booked when the piece was marked reads it alone if
 * no partner came, so the last odd piece, and the piece before a pause, are never stranded.
 */

/** A piece whose partner has not come after this long is read alone: a piece is cut every 30 s. */
export const PARTNER_WAIT_MS = 60_000;
/** A claim never written (the claiming run was lost) is taken over after this long, past any call timeout. */
const STALE_CLAIM_MS = 30 * 60_000;
// Consecutive pieces are stamped about 30 s apart; further apart means one is missing between.
const NEIGHBOUR_MS = 45_000;
// A recorder piece is 30 s; anything longer came from elsewhere and is already a long enough call.
const MAX_PIECE_SECONDS = 45;

/** Where a pending piece stands, kept in its diarization until a transcript replaces it. */
const PENDING = "pair-pending";
interface Marker {
  readonly state: "wait" | "pair" | "alone";
  readonly pii: boolean;
  /** For "pair": the chunk whose run reads both, and the other row of the pair. */
  readonly by?: string;
  readonly with?: string;
}

const markerOf = (c: Pick<ChunkRow, "diarization">): Marker | null => {
  const d = c.diarization as { schema?: string; data?: Marker } | null;
  return d?.schema === PENDING && d.data ? d.data : null;
};

interface Pair {
  readonly first: string;
  readonly second: string;
  /** Whether the text was redacted on request, so a half read again is redacted too. */
  readonly pii: boolean;
}

/** The two rows a transcript was read from together, when it was. */
export function pairOf(c: Pick<ChunkRow, "diarization">): Pair | null {
  return (c.diarization as { data?: { pair?: Pair } } | null)?.data?.pair ?? null;
}

const pending = (c: Pick<ChunkRow, "transcript" | "error">) =>
  c.transcript === null && c.error === null;

const mark = (tx: Tx, d: Pick<PipelineDeps, "now">, id: string, marker: Marker) =>
  tx.db
    .update(conversation_chunk)
    .set({ diarization: { schema: PENDING, data: marker }, updated_at: d.now().toISOString() })
    .where(eq(conversation_chunk.id, id));

const apart = (a: ChunkRow, b: ChunkRow) =>
  Math.abs(new Date(a.timestamp as string).getTime() - new Date(b.timestamp as string).getTime());

// The same lock a new chunk takes, so two runs of one conversation decide one after the other.
const lock = async (tx: Tx, conversationId: string) => {
  const [row] = await tx.sql<{ is_finished: boolean | null }[]>`
    select is_finished from conversation where id = ${conversationId} for no key update`;
  return row;
};

const rowsOf = (tx: Tx, conversationId: string) =>
  tx.db
    .select()
    .from(conversation_chunk)
    .where(
      and(
        eq(conversation_chunk.conversation_id, conversationId),
        eq(conversation_chunk.source, LIVE_SOURCE),
        isNull(conversation_chunk.transcript),
        isNull(conversation_chunk.error),
      ),
    )
    .orderBy(asc(conversation_chunk.timestamp), asc(conversation_chunk.id));

/** Pending pieces next to this one that no run has looked at yet: still on their way. */
const onTheirWay = (rows: readonly ChunkRow[], self: ChunkRow) =>
  rows.some((c) => c.id !== self.id && !markerOf(c) && apart(c, self) <= NEIGHBOUR_MS);

const book = (
  d: PipelineDeps,
  tx: Tx,
  chunkId: string,
  usePiiRedaction: boolean,
  why: string,
  opts: { delayMs?: number; stale?: boolean } = {},
) =>
  d.jobs.enqueue(
    transcribeAlone,
    { chunkId, usePiiRedaction, ...(opts.stale && { stale: true }) },
    {
      tx: tx.sql,
      workflowId: `${transcribeAlone.name}:${chunkId}:${why}`,
      priority: 1,
      ...(opts.delayMs && { startAfter: Date.now() + opts.delayMs }),
    },
  );

type Decision =
  | { readonly kind: "alone" | "held" | "done" }
  | { readonly kind: "pair"; readonly first: ChunkRow; readonly second: ChunkRow };

const ordered = (a: ChunkRow, b: ChunkRow) => {
  const [first, second] = [a, b].sort(
    (x, y) =>
      new Date(x.timestamp as string).getTime() - new Date(y.timestamp as string).getTime() ||
      x.id.localeCompare(y.id),
  ) as [ChunkRow, ChunkRow];
  return { kind: "pair" as const, first, second };
};

/** What this piece's run does. Safe to ask again: the answer is written before it is acted on. */
async function decide(d: PipelineDeps, chunk: ChunkRow, pii: boolean): Promise<Decision> {
  return transaction(d.db, async (tx): Promise<Decision> => {
    const conv = await lock(tx, chunk.conversation_id);
    const [self] = await tx.db
      .select()
      .from(conversation_chunk)
      .where(eq(conversation_chunk.id, chunk.id));
    if (!conv || !self || !pending(self)) return { kind: "done" };
    const rows = await rowsOf(tx, chunk.conversation_id);
    const marked = markerOf(self);
    if (marked?.state === "alone") return { kind: "alone" };
    if (marked?.state === "wait") return { kind: "held" };
    if (marked?.state === "pair") {
      if (marked.by !== self.id) return { kind: "done" };
      const other = rows.find((c) => c.id === marked.with);
      return other && markerOf(other)?.by === self.id ? ordered(self, other) : { kind: "alone" };
    }
    const waiting = rows
      .filter((c) => c.id !== self.id && markerOf(c)?.state === "wait")
      .filter((c) => apart(c, self) <= NEIGHBOUR_MS)
      .sort((a, b) => apart(a, self) - apart(b, self))[0];
    if (waiting) {
      await mark(tx, d, self.id, { state: "pair", pii, by: self.id, with: waiting.id });
      await mark(tx, d, waiting.id, {
        state: "pair",
        pii: markerOf(waiting)?.pii ?? pii,
        by: self.id,
        with: self.id,
      });
      return ordered(self, waiting);
    }
    // The recording is over and nothing is coming: waiting would only delay the summary.
    if (conv.is_finished && !onTheirWay(rows, self)) return { kind: "alone" };
    await mark(tx, d, self.id, { state: "wait", pii });
    await book(d, tx, self.id, pii, "wait", { delayMs: d.partnerWaitMs ?? PARTNER_WAIT_MS });
    await book(d, tx, self.id, pii, "guard", { delayMs: STALE_CLAIM_MS, stale: true });
    return { kind: "held" };
  });
}

/** Both pieces joined by the media service, as it joins a conversation's audio. */
async function joined(d: PipelineDeps, first: ChunkRow, second: ChunkRow): Promise<Uint8Array> {
  const out = `pair/${first.conversation_id}/${first.id}.mp3`;
  const source = (c: ChunkRow) => {
    const key = d.audioUrls.keyOf(c.path as string);
    return {
      url: d.audio.presignDownload(key, { expiresInSeconds: 3600 }),
      format: "mp3" as const,
      name: key,
    };
  };
  const merged = await d.media.merge({
    sources: [source(first), source(second)],
    target: {
      url: d.audio.presignUpload(out, { contentType: "audio/mpeg", expiresInSeconds: 3600 }),
      contentType: "audio/mpeg",
    },
    outputFormat: "mp3",
  });
  if (merged.skipped.length)
    throw new Error(`pair could not be joined: ${merged.skipped[0]?.error}`);
  const blob = await d.audio.get(out);
  await d.audio.delete(out).catch(() => undefined);
  if (!blob) throw new Error(`joined audio ${out} not in the bucket`);
  return new Uint8Array(await blob.arrayBuffer());
}

/** Reads the pair and writes it. False when a row went while the model was reading. */
async function transcribePair(
  d: PipelineDeps,
  claim: string,
  first: ChunkRow,
  second: ChunkRow,
  opts: { usePiiRedaction: boolean; anonymize: boolean },
): Promise<boolean> {
  const began = performance.now();
  const result = await d.transcriber.transcribe({
    audio: await joined(d, first, second),
    ...(await speechSettings(d, first.conversation_id)),
    usePiiRedaction: opts.usePiiRedaction,
    anonymizeTranscripts: opts.anonymize,
    priority: "live",
  });
  const wrote = await transaction(d.db, async (tx) => {
    await lock(tx, first.conversation_id);
    const rows = await rowsOf(tx, first.conversation_id);
    const ours = (id: string) => rows.some((c) => c.id === id && markerOf(c)?.by === claim);
    if (!ours(first.id) || !ours(second.id)) return false;
    const now = d.now().toISOString();
    const diarization = {
      schema: "Dembrane-26-07-gemini",
      data: {
        note: result.note,
        raw: {},
        error: null,
        models: result.models,
        pair: { first: first.id, second: second.id, pii: opts.usePiiRedaction },
      },
    };
    for (const [id, transcript] of [
      [first.id, result.transcript],
      [second.id, ""],
    ] as const)
      await tx.db
        .update(conversation_chunk)
        .set({
          ...(stripNul({ transcript, diarization }) as {
            transcript: string;
            diarization: typeof diarization;
          }),
          segments: null,
          updated_at: now,
        })
        .where(eq(conversation_chunk.id, id));
    await tx.db
      .update(conversation)
      .set({ token_count: null, updated_at: now })
      .where(eq(conversation.id, first.conversation_id));
    return true;
  });
  if (wrote)
    await recordStatus(d.db, {
      conversationId: first.conversation_id,
      event: "task_transcribe_chunk.completed",
      message: `for chunks ${first.id} and ${second.id}`,
      durationMs: Math.round(performance.now() - began),
      now: d.now(),
    });
  return wrote;
}

/**
 * A pair that could not be read goes back to being two pieces, each with the retries and the
 * saved error it would have had alone: a refusal or a broken answer never costs 60 seconds.
 */
async function unpair(d: PipelineDeps, claim: string, first: ChunkRow, second: ChunkRow) {
  await transaction(d.db, async (tx) => {
    await lock(tx, first.conversation_id);
    for (const c of await rowsOf(tx, first.conversation_id)) {
      const marker = markerOf(c);
      if ((c.id !== first.id && c.id !== second.id) || marker?.by !== claim) continue;
      await mark(tx, d, c.id, { state: "alone", pii: marker.pii });
      if (c.id !== claim) await book(d, tx, c.id, marker.pii, "unpaired");
    }
  });
}

/** Whether a piece is one the recorder cut, short enough that two make one good call. */
async function pairable(d: PipelineDeps, chunk: ChunkRow): Promise<boolean> {
  if (!d.pairLivePieces || chunk.source !== LIVE_SOURCE || !chunk.path) return false;
  if (chunk.audio_seconds !== null && chunk.audio_seconds > MAX_PIECE_SECONDS) return false;
  // A pair stores all words under the earlier timestamp. Once an on-screen
  // question is tracked that would attach the next answer to the wrong card.
  const event = schema.conversation_flow_event;
  const [visit] = await d.db
    .select({ id: event.event_id })
    .from(event)
    .where(
      and(
        eq(event.conversation_id, chunk.conversation_id),
        sql`${event.payload}->>'type' = 'explore'`,
      ),
    )
    .limit(1);
  if (visit) return false;
  const size = await d.audio.size(d.audioUrls.keyOf(chunk.path));
  return size !== null && size < LIVE_CHUNK_BYTES;
}

/** The transcribe step of a chunk run: alone, or held for its partner, or both read now. */
export async function transcribeLivePiece(
  d: PipelineDeps,
  chunkId: string,
  opts: { usePiiRedaction: boolean; anonymize: boolean },
): Promise<TranscribeOutcome> {
  const chunk = await conversationStore(d.db).chunk(chunkId);
  // A retry after the pair was written must not read this half again over it.
  if (chunk && chunk.transcript !== null && pairOf(chunk)) return { ok: true };
  if (!chunk) return transcribePiece(d, chunkId, opts);
  // Pairing belongs to the conversation's provider: its kit says whether pieces pair and reads
  // the pair. A piece read alone goes through transcribePiece, which picks its kit itself.
  const outcome = await withSpeech(d, chunk.conversation_id, async (kd) => {
    if (!(await pairable(kd, chunk))) return "alone";
    const decision = await decide(kd, chunk, opts.usePiiRedaction);
    if (decision.kind === "alone") return "alone";
    if (decision.kind !== "pair") return "done";
    const { first, second } = decision;
    try {
      if (await transcribePair(kd, chunkId, first, second, opts)) return "done";
    } catch (err) {
      kd.logger.warn(
        {
          conversationId: chunk.conversation_id,
          first: first.id,
          second: second.id,
          err: (err as Error).message,
          signal: "chunk.pair_failed",
        },
        "pair could not be read; reading each piece alone",
      );
    }
    await unpair(kd, chunkId, first, second);
    return "alone";
  });
  return outcome === "done" ? { ok: true } : transcribePiece(d, chunkId, opts);
}

/** A held piece read on its own, unless a pair has claimed it meanwhile. */
export async function transcribeUnpaired(
  d: PipelineDeps,
  chunkId: string,
  opts: { usePiiRedaction: boolean; anonymize: boolean; stale?: boolean },
): Promise<TranscribeOutcome> {
  const chunk = await conversationStore(d.db).chunk(chunkId);
  if (!chunk) return { ok: false, reason: "gone" };
  const claimed = await transaction(d.db, async (tx) => {
    await lock(tx, chunk.conversation_id);
    const [self] = await tx.db
      .select()
      .from(conversation_chunk)
      .where(eq(conversation_chunk.id, chunkId));
    if (!self || !pending(self)) return false;
    if (markerOf(self)?.state === "pair" && !opts.stale) return false;
    await mark(tx, d, chunkId, { state: "alone", pii: opts.usePiiRedaction });
    return true;
  });
  return claimed ? transcribePiece(d, chunkId, opts) : { ok: true };
}

/**
 * At finish, held pieces with no partner on its way are read now instead of after the wait, so
 * the last odd piece does not hold up the summary. One whose partner is still being prepared is
 * left for that run to read both.
 */
export async function releaseHeld(d: PipelineDeps, conversationId: string): Promise<void> {
  // A conversation may have held pieces on any kit that pairs, not only the default one.
  const pairs =
    d.pairLivePieces || Object.values(d.speech?.kits ?? {}).some((k) => k?.pairLivePieces);
  if (!pairs) return;
  await transaction(d.db, async (tx) => {
    await lock(tx, conversationId);
    const rows = await rowsOf(tx, conversationId);
    for (const c of rows) {
      const marker = markerOf(c);
      if (marker?.state === "wait" && !onTheirWay(rows, c))
        await book(d, tx, c.id, marker.pii, "finish");
    }
  });
}

/**
 * Deleting one half of a pair must take its words with it and keep the other half's: the other
 * row loses the shared text and is read again alone. Runs in the caller's transaction, so the
 * delete and the re-read are one commit.
 */
export async function unpairInTransaction(
  d: Pick<PipelineDeps, "now" | "jobs">,
  tx: Tx,
  deleted: ChunkRow,
): Promise<void> {
  const pair = pairOf(deleted);
  if (!pair) return;
  const otherId = pair.first === deleted.id ? pair.second : pair.first;
  await lock(tx, deleted.conversation_id);
  const [other] = await tx.db
    .select()
    .from(conversation_chunk)
    .where(eq(conversation_chunk.id, otherId));
  if (!other || !pairOf(other)) return;
  await mark(tx, d, otherId, { state: "alone", pii: pair.pii });
  await tx.db
    .update(conversation_chunk)
    .set({ transcript: null, segments: null })
    .where(eq(conversation_chunk.id, otherId));
  await d.jobs.enqueue(
    transcribeAlone,
    { chunkId: otherId, usePiiRedaction: pair.pii },
    { tx: tx.sql, workflowId: `${transcribeAlone.name}:${otherId}:deleted`, priority: 1 },
  );
}
