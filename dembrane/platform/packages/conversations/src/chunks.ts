import { BadRequestError, type ErrorCode, ForbiddenError, NotFoundError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { and, eq, gt, isNull, ne, or } from "drizzle-orm";
import type { ConversationsDeps } from "./deps";
import { handOverConversation, processChunk } from "./pipeline/defs";
import { pairOf, unpairInTransaction } from "./pipeline/pair";
import {
  type ChunkRow,
  type ConversationRow,
  conversationStore,
  type Tx,
  transaction,
} from "./storage";

const { conversation, conversation_chunk } = schema;

// How far ahead of server time a client-supplied timestamp may sit.
const SKEW_TOLERANCE_MS = 5 * 60_000;

/** A service error the routes answer with 400 and its text (ConversationServiceException). */
export class ChunkError<C extends ErrorCode = ErrorCode> extends BadRequestError<C> {}

export interface NewChunk {
  readonly conversationId: string;
  readonly timestamp: Date;
  readonly source: string;
  /** The stored path of audio already in the bucket (presigned upload or server save). */
  readonly fileUrl?: string | null;
  readonly transcript?: string | null;
  /** Set on the row in the same commit, for audio the API already knows is unusable. */
  readonly error?: string | null;
  /** Seconds a free account was charged for this audio. */
  readonly audioSeconds?: number | null;
}

/**
 * conversation_service.create_chunk: the chunk row, its side effects on the conversation,
 * and the pipeline run for audio, all in one transaction so a chunk never exists without
 * its processing (the Python API sent the task after the row; a crash in between left an
 * orphan chunk the repair crons had to find).
 */
export async function createChunk(
  d: Pick<ConversationsDeps, "db" | "jobs" | "now">,
  input: NewChunk,
  opts: { chunkId: string; usePiiRedaction?: boolean; tx?: Tx } = { chunkId: "" },
): Promise<ChunkRow> {
  const store = conversationStore(d.db);
  const conv = await store.conversation(input.conversationId);
  if (!conv) throw new NotFoundError("conversation.not_found");
  const now = d.now();

  const project = await store.project(conv.project_id);
  // project_service raised ProjectNotFoundException here, which no route caught.
  if (!project) throw new Error(`project ${conv.project_id} of conversation ${conv.id} not found`);
  if (project.is_conversation_allowed !== true) throw new ForbiddenError("conversation.not_open");

  const fileUrl = input.fileUrl ?? null;
  const hasFile = Boolean(fileUrl?.trim());
  const hasTranscript = Boolean(input.transcript?.trim());
  if (!hasFile && !hasTranscript) throw new ChunkError("conversation.chunk_empty");

  // Typed text of an anonymised conversation is not stored as typed: the chunk run redacts it
  // first, as it does a transcript of audio, and the row stays pending until it has.
  const anonymize = Boolean(conv.is_anonymized || project.anonymize_transcripts);
  const redactTyped = hasTranscript && !hasFile && (anonymize || opts.usePiiRedaction === true);

  const write = async (tx: Tx) => {
    // A finished conversation that was finalized or merged gets more audio (the idle sweep
    // finished it during a pause, or before the first chunk): reset it so finishing again
    // merges, measures and summarises every segment. Read under the row lock that
    // claimFinalize and handOver take, so a claim either sees this chunk as pending or is
    // seen here and undone.
    const [locked] = await tx.sql<
      {
        is_finished: boolean | null;
        is_all_chunks_transcribed: boolean | null;
        merged_audio_path: string | null;
        audio_deleted_at: string | null;
        audio_deleted_seconds: number | null;
      }[]
    >`select is_finished, is_all_chunks_transcribed, merged_audio_path, audio_deleted_at,
      audio_deleted_seconds from conversation where id = ${conv.id} for no key update`;
    if (locked?.is_finished && (locked.is_all_chunks_transcribed || locked.merged_audio_path))
      await tx.db
        .update(conversation)
        .set({
          is_finished: false,
          is_all_chunks_transcribed: false,
          merged_audio_path: null,
          // Audio that was deleted cannot be measured again: its length stays counted.
          duration: locked.audio_deleted_at ? locked.audio_deleted_seconds : null,
          summary: null,
          updated_at: now.toISOString(),
        })
        .where(eq(conversation.id, conv.id));
    const [row] = await tx.db
      .insert(conversation_chunk)
      .values({
        id: opts.chunkId,
        conversation_id: conv.id,
        timestamp: input.timestamp.toISOString(),
        path: fileUrl,
        source: input.source,
        transcript: redactTyped ? null : (input.transcript ?? null),
        pending_text: redactTyped ? (input.transcript as string) : null,
        error: input.error ?? null,
        audio_seconds: input.audioSeconds ?? null,
        created_at: now.toISOString(),
        updated_at: now.toISOString(),
      })
      .returning();
    // Only audio starts a recording; a typed message is not a recording start.
    if (hasFile) await stampRecordingStartedAt(tx.db, conv, input.timestamp, now);
    // Transcript text changed: the persisted token count is stale.
    if (hasTranscript)
      await tx.db
        .update(conversation)
        .set({ token_count: null, updated_at: now.toISOString() })
        .where(eq(conversation.id, conv.id));
    if (hasFile || redactTyped)
      await d.jobs.enqueue(
        processChunk,
        {
          chunkId: opts.chunkId,
          usePiiRedaction: opts.usePiiRedaction ?? false,
          ...(redactTyped && { typed: true }),
        },
        {
          tx: tx.sql,
          workflowId: `conversations.chunk:${opts.chunkId}`,
          // A person recording goes ahead of a long upload when every worker slot is busy.
          priority: input.source === "PORTAL_AUDIO" ? 1 : 10,
        },
      );
    return { ...row, pending_text: null } as ChunkRow;
  };
  return opts.tx ? write(opts.tx) : transaction(d.db, write);
}

/**
 * stamp_recording_started_at from an untrusted chunk timestamp: fill-if-empty only,
 * clamped so a fast device clock cannot stamp the future and a slow one cannot stamp a
 * time before the conversation existed. The write is conditional because concurrent
 * chunks race; uploaded conversations are never stamped.
 */
export async function stampRecordingStartedAt(
  db: Db,
  conv: Pick<ConversationRow, "id" | "source" | "recording_started_at" | "created_at">,
  timestamp: Date,
  now: Date,
  allowMovingEarlier = false,
): Promise<void> {
  if (conv.source === "DASHBOARD_UPLOAD") return;
  if (!allowMovingEarlier && conv.recording_started_at !== null) return;
  let candidate = Number.isNaN(timestamp.getTime()) ? now : timestamp;
  candidate = new Date(Math.min(candidate.getTime(), now.getTime() + SKEW_TOLERANCE_MS));
  if (conv.created_at) {
    const created = new Date(conv.created_at);
    if (!Number.isNaN(created.getTime()) && created > candidate) candidate = created;
  }
  const stamp = candidate.toISOString();
  const when = allowMovingEarlier
    ? or(isNull(conversation.recording_started_at), gt(conversation.recording_started_at, stamp))
    : isNull(conversation.recording_started_at);
  await db
    .update(conversation)
    .set({ recording_started_at: stamp, updated_at: now.toISOString() })
    .where(
      and(
        eq(conversation.id, conv.id),
        or(isNull(conversation.source), ne(conversation.source, "DASHBOARD_UPLOAD")),
        when,
      ),
    );
}

/**
 * delete_chunk: the row goes; a chunk that carried transcript text clears the token count. A
 * chunk that was still pending may be all a finished conversation waited for, so the same
 * commit asks for a hand-over. Half of a pair read in one call takes the shared text with it:
 * the other half is read again alone, in the same commit.
 */
export async function deleteChunk(
  d: Pick<ConversationsDeps, "db" | "jobs" | "now">,
  chunkId: string,
) {
  await transaction(d.db, async (tx) => {
    const [chunk] = await tx.db
      .delete(conversation_chunk)
      .where(eq(conversation_chunk.id, chunkId))
      .returning();
    if (!chunk?.conversation_id) return;
    await unpairInTransaction(d, tx, chunk);
    if ((chunk.transcript ?? "").trim() || pairOf(chunk))
      await tx.db
        .update(conversation)
        .set({ token_count: null, updated_at: d.now().toISOString() })
        .where(eq(conversation.id, chunk.conversation_id));
    if (chunk.transcript === null && chunk.error === null)
      await d.jobs.enqueue(
        handOverConversation,
        { conversationId: chunk.conversation_id },
        { tx: tx.sql },
      );
  });
}
