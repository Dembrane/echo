import { allowanceForProject } from "@dembrane/allowance";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  newId,
  PaymentRequiredError,
  RateLimitedError,
  StatusError,
} from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { uploadKeyName } from "../audio-urls";
import { ChunkError } from "../chunks";
import type { ConversationsDeps } from "../deps";
import {
  type AudioRefusal,
  type ChunkWrite,
  type CountedChunk,
  confirmLiveChunk,
  hasAudioChunk,
  LIVE_SOURCE,
  liveChunkCheck,
  liveStopNow,
  refuseClosedAtZero,
  requireAudioStart,
  reserveUpload,
} from "../free-audio";
import { type ChunkRow, conversationStore, txOf } from "../storage";
import { addChunk } from "./service";

// Presigned form uploads: a 2 GB ceiling and an hour to finish, as the Python signed them.
const UPLOAD_MAX_BYTES = 2048 * 1024 * 1024;
const UPLOAD_EXPIRES_S = 3600;
// 40 upload URLs per conversation per minute: catches a looping recorder. The Python
// counted per process; this counts across instances with the same numbers.
const UPLOAD_URL_LIMIT = { name: "participant_upload_url", capacity: 40, windowSeconds: 60 };
// S3 is eventually consistent on some providers: look for the object three times.
const CONFIRM_RETRY_DELAYS_MS = [100, 500, 2000];
// Smaller than this is a recording stopped too quickly: kept as a chunk, marked unplayable.
const MIN_AUDIO_BYTES = 1024;

async function openConversation(d: Pick<ConversationsDeps, "db">, conversationId: string) {
  const store = conversationStore(d.db);
  const conv = await store.conversation(conversationId);
  if (!conv) throw new NotFoundError("conversation.not_found");
  const project = await store.project(conv.project_id);
  // project_service raised ProjectNotFoundException, which these routes turned into 500s.
  if (!project) throw new Error(`project ${conv.project_id} not found`);
  return { conv, open: project.is_conversation_allowed === true };
}

/** check-s3: a presigned PUT the portal tries before recording, to learn the bucket is reachable. */
export async function probeUrl(d: ConversationsDeps, conversationId: string): Promise<string> {
  const { open } = await openConversation(d, conversationId);
  if (!open) throw new ForbiddenError("conversation.not_open");
  try {
    return d.audio.presignUpload(`conversation/${conversationId}/probe`, {
      contentType: "text/plain",
      expiresInSeconds: 60,
    });
  } catch (err) {
    d.logger.error({ err }, "presigning the S3 probe failed");
    throw new StatusError(500, "upload.probe_url_failed");
  }
}

/**
 * get-upload-url: a presigned form upload for one new chunk. The rate limit answers 429
 * and a closed portal 403, so neither counts as a server error. The portal's outbox
 * backs off on a 429 and keeps audio a closed portal refused, in case it reopens.
 */
export async function uploadUrl(
  d: ConversationsDeps,
  conversationId: string,
  filename: string,
  contentType: string,
) {
  try {
    await d.limiter.check(UPLOAD_URL_LIMIT, conversationId);
    const { conv, open } = await openConversation(d, conversationId);
    if (!open) throw new ForbiddenError("conversation.not_open");
    // Initiate gated a live recording, so its chunks get the grace; other first audio is a start.
    if (conv.source === LIVE_SOURCE)
      await liveChunkCheck(d, conv, { home: !(await hasAudioChunk(d.db, conversationId)) });
    else if (conv.source === "PORTAL_TEXT" && (await hasAudioChunk(d.db, conversationId)))
      await liveChunkCheck(d, conv);
    else await requireAudioStart(d, conv.project_id);
    const chunkId = newId();
    const key = `conversation/${conversationId}/chunks/${chunkId}-${uploadKeyName(filename)}`;
    const post = d.audio.presignPost(key, {
      contentType,
      maxBytes: UPLOAD_MAX_BYTES,
      expiresInSeconds: UPLOAD_EXPIRES_S,
    });
    return {
      chunk_id: chunkId,
      upload_url: post.url,
      fields: post.fields,
      file_url: d.audioUrls.fileUrl(key),
    };
  } catch (err) {
    if (
      err instanceof NotFoundError ||
      err instanceof PaymentRequiredError ||
      err instanceof RateLimitedError ||
      err instanceof ForbiddenError
    )
      throw err;
    if (!(err instanceof StatusError)) d.logger.error({ err }, "generating an upload URL failed");
    throw new StatusError(500, "upload.url_failed");
  }
}

/**
 * confirm-upload: the portal uploaded to the presigned form; check the object exists and
 * create the chunk. H-7: the Python accepted any key, so another conversation's audio
 * could be transcribed into this one and read back; the key must be the one issued for
 * this conversation and chunk. A live chunk also carries the free limit's stop signal.
 * Every chunk is stored under the issued id, so a repeated confirm returns it.
 */
export async function confirmUpload(
  d: ConversationsDeps,
  conversationId: string,
  input: { chunkId: string; fileUrl: string; timestamp: Date; source: string },
): Promise<{ chunk: ChunkRow; recordingStop: AudioRefusal | null }> {
  let key: string;
  try {
    key = d.audioUrls.keyOf(input.fileUrl);
  } catch (err) {
    // Not a URL this API issued: the caller's mistake, so a 400 and no error log.
    d.logger.warn({ err }, "confirm-upload got an unusable file_url");
    throw new BadRequestError("upload.wrong_conversation");
  }
  if (!key.startsWith(`conversation/${conversationId}/chunks/${input.chunkId}-`))
    throw new BadRequestError("upload.wrong_conversation");

  const store = conversationStore(d.db);
  const prior = await store.uploadedChunk(conversationId, input.chunkId);
  if (prior) {
    const conv = prior.source === LIVE_SOURCE ? await store.conversation(conversationId) : null;
    return {
      chunk: prior,
      recordingStop: conv ? await liveStopNow(d, conv) : null,
    };
  }

  let size: number | null = null;
  for (const [attempt, delay] of CONFIRM_RETRY_DELAYS_MS.entries()) {
    size = await d.audio.size(key).catch(() => null);
    if (size !== null) break;
    if (attempt < CONFIRM_RETRY_DELAYS_MS.length - 1) await Bun.sleep(delay);
  }
  if (size === null) {
    d.logger.warn(
      { conversationId, chunkId: input.chunkId, signal: "chunk.missing_in_s3" },
      "uploaded chunk not found",
    );
    throw new BadRequestError("upload.failed", {
      message: "File not found in S3. Upload may have failed. Please try again.",
    });
  }
  const tooSmall = size < MIN_AUDIO_BYTES;
  const chunkInput = {
    conversationId,
    timestamp: input.timestamp,
    source: input.source,
    fileUrl: input.fileUrl,
  };
  // A free chunk is written in the locked transaction that counted it, under the issued id.
  const write: ChunkWrite = {
    id: input.chunkId,
    insert: (tx: Db, row: CountedChunk) =>
      addChunk(
        { ...d, db: tx },
        {
          ...chunkInput,
          audioSeconds: row.audioSeconds,
          error: row.error ?? (tooSmall ? "Audio not playable" : null),
        },
        { chunkId: input.chunkId, tx: txOf(tx) },
      ),
  };
  try {
    if (input.source === LIVE_SOURCE) {
      const free = await freeLive(d, conversationId);
      if (free) return await confirmLiveChunk(d, free.a, free.conv, key, size, write);
    } else if (!tooSmall) {
      const conv = await store.conversation(conversationId);
      if (!conv) throw new NotFoundError("conversation.not_found");
      const chunk = await reserveUpload(d, conv, key, size, write);
      if (chunk) return { chunk, recordingStop: null };
    } else {
      // A file too small to measure still reopens a finished conversation.
      const conv = await store.conversation(conversationId);
      if (!conv) throw new NotFoundError("conversation.not_found");
      try {
        await refuseClosedAtZero(d, conv);
      } catch (err) {
        await d.audio.delete(key).catch(() => undefined);
        throw err;
      }
    }
    // Looked up again: the first confirm and its split may have landed while this one checked.
    const stored = await store.uploadedChunk(conversationId, input.chunkId);
    if (stored) return { chunk: stored, recordingStop: null };
    // Under the issued id, so a repeated confirm finds it above instead of adding a copy.
    const chunk = await addChunk(
      d,
      {
        ...chunkInput,
        // Marked in the same commit as the row, so the pipeline never spends a run on it.
        ...(tooSmall && { error: "Audio not playable" }),
      },
      { chunkId: input.chunkId },
    );
    if (tooSmall)
      d.logger.warn(
        { conversationId, size, signal: "chunk.upload_rejected" },
        "audio too small, marked unplayable",
      );
    return { chunk, recordingStop: null };
  } catch (err) {
    if (
      err instanceof NotFoundError ||
      err instanceof ForbiddenError ||
      err instanceof ChunkError ||
      err instanceof BadRequestError ||
      err instanceof PaymentRequiredError ||
      err instanceof StatusError
    )
      throw err;
    d.logger.error({ err }, "confirming an upload failed");
    throw new StatusError(500, "upload.confirm_failed");
  }
}

// A free live conversation and its account; a failed read lets the chunk through unmetered.
async function freeLive(d: ConversationsDeps, conversationId: string) {
  try {
    const conv = await conversationStore(d.db).conversation(conversationId);
    if (!conv) return null;
    const a = await allowanceForProject(d.db, conv.project_id, d.now());
    return a ? { a, conv } : null;
  } catch (err) {
    d.logger.error(
      { err, conversationId, signal: "free_audio.live_check_failed" },
      "live chunk limit check failed",
    );
    return null;
  }
}
