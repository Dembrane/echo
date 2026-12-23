import { AudioError, fileFormatOf, type MediaSource, type MergeResult } from "@dembrane/audio";
import { BadRequestError, type ErrorCode, NotFoundError } from "@dembrane/core";
import { schema } from "@dembrane/db";
import { and, asc, eq, sql } from "drizzle-orm";
import { sanitizeFilenameComponent } from "./audio-urls";
import type { ConversationsDeps } from "./deps";
import { FREE_LIMIT_SKIPPED } from "./free-audio";

const { conversation, conversation_chunk } = schema;

// A presigned URL outlives the longest merge the media service accepts.
const URL_EXPIRES_S = 3 * 3600;

/** Every chunk failed to probe: a retry reads the same bytes, so callers stop (NoMergeableChunksException). */
export class NoMergeableChunks<C extends ErrorCode = ErrorCode> extends BadRequestError<C> {}
/** No chunk has audio (NoContentFoundException). */
export class NoContent<C extends ErrorCode = ErrorCode> extends NotFoundError<C> {}

export type MergeDeps = Pick<
  ConversationsDeps,
  "db" | "audio" | "audioUrls" | "media" | "logger" | "now"
>;

/**
 * get_conversation_content's merge: every chunk with an audio path, in time order, into
 * one mp3 at audio-conversations/merged-<id>-<run>.mp3, then merged_audio_path and
 * duration on the conversation. `run` names the output: the pipeline passes an id
 * derived from its workflow so a retried step overwrites its own file instead of
 * leaving a second one.
 */
export async function mergeConversationAudio(
  d: MergeDeps,
  conversationId: string,
  run: string,
): Promise<{ path: string; duration: number; used: string[] }> {
  // Read before the parts: a deletion that lands during the merge is seen at the end.
  const [before] = await d.db
    .select({
      deletedAt: conversation.audio_deleted_at,
      deletedSeconds: conversation.audio_deleted_seconds,
    })
    .from(conversation)
    .where(eq(conversation.id, conversationId));
  const deletedAt = before?.deletedAt ?? null;
  const chunks = await d.db
    .select({
      id: conversation_chunk.id,
      path: conversation_chunk.path,
      error: conversation_chunk.error,
    })
    .from(conversation_chunk)
    .where(eq(conversation_chunk.conversation_id, conversationId))
    .orderBy(asc(conversation_chunk.timestamp), asc(conversation_chunk.id))
    .limit(1000);
  if (!chunks.length) throw new NotFoundError("conversation.not_found");
  // A chunk the free limit refused stays out of the recording and every transcript of it.
  const audible = chunks.filter(
    (c): c is typeof c & { path: string } =>
      Boolean(c.path?.startsWith("http")) && c.error !== FREE_LIMIT_SKIPPED,
  );
  const paths = audible.map((c) => c.path);
  if (!paths.length) throw new NoContent("conversation.no_content");

  const key = `audio-conversations/merged-${sanitizeFilenameComponent(conversationId)}-${run}.mp3`;
  let merged: MergeResult;
  try {
    const sources: MediaSource[] = paths.map((p) => {
      const k = d.audioUrls.keyOf(p);
      return {
        url: d.audio.presignDownload(k, { expiresInSeconds: URL_EXPIRES_S }),
        format: fileFormatOf(p),
        name: k,
      };
    });
    merged = await d.media.merge({
      sources,
      target: {
        url: d.audio.presignUpload(key, {
          contentType: "audio/mpeg",
          expiresInSeconds: URL_EXPIRES_S,
        }),
        contentType: "audio/mpeg",
      },
      outputFormat: "mp3",
    });
  } catch (err) {
    const msg = (err as Error).message;
    if (err instanceof AudioError && err.kind === "no_mergeable_chunks")
      throw new NoMergeableChunks("conversation.merge_failed", { params: { reason: msg } });
    if (err instanceof AudioError && err.kind === "transient") throw err;
    throw new BadRequestError("conversation.merge_failed", { params: { reason: msg } });
  }
  const path = d.audioUrls.fileUrl(key);
  // The merged file holds only the parts that still have audio; deleted ones stay counted.
  const counted = !deletedAt
    ? merged.duration
    : before?.deletedSeconds != null
      ? before.deletedSeconds + merged.duration
      : null;
  const written = await d.db
    .update(conversation)
    .set({
      merged_audio_path: path,
      // -1: the merged file could not be probed; the finalize run's measure step fills it.
      ...(merged.duration > 0 && counted !== null && { duration: counted }),
      updated_at: d.now().toISOString(),
    })
    .where(
      and(
        eq(conversation.id, conversationId),
        sql`${conversation.audio_deleted_at} is not distinct from ${deletedAt}`,
      ),
    )
    .returning({ id: conversation.id });
  // Audio was deleted while this ran: the file made from it goes too.
  if (!written.length) {
    await d.audio.delete(key);
    throw new NoContent("conversation.no_content");
  }
  // The chunks whose audio is in the merged file, in its order: a skipped file leaves no gap,
  // so times built from the chunks follow this list, not the chunk list.
  const skipped = new Set(merged.skipped.map((x) => x.name));
  const used = audible.filter((c) => !skipped.has(d.audioUrls.keyOf(c.path))).map((c) => c.id);
  return { path, duration: merged.duration, used };
}
