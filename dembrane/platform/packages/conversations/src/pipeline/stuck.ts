import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { processChunk } from "./defs";
import { CHUNK_GAVE_UP, handOver, type PipelineDeps, pieceId, updateChunk } from "./steps";

const { conversation_chunk } = schema;

// Before v3 a done conversation could keep an empty flag; since then empty means not finalized.
const EMPTY_FLAG_SINCE = "2026-10-11T00:00:00Z";
// Longer than a hand-over takes to be picked up.
const QUIET_MS = 10 * 60_000;
// A chunk run retries transcription for a quarter of an hour; after an hour without one, none comes.
const ORPHAN_MS = 60 * 60_000;
// Queued or going. Written so the queue's own in-flight index answers it; neither job is delayed.
const LIVE = sql`('ENQUEUED', 'PENDING')`;

interface PendingChunk {
  readonly id: string;
  /** Typed text still waiting to be redacted; no audio. */
  readonly typed: boolean;
}

export interface StuckConversation {
  readonly conversationId: string;
  /** ready: nothing pending, never finalized. pending_without_run: chunks nothing will transcribe. */
  readonly kind: "ready" | "pending_without_run";
  readonly chunks: readonly PendingChunk[];
}

/** Chunk ids with a run queued or going, whichever attempt it is. */
async function liveChunkRuns(db: Db): Promise<Set<string>> {
  const prefix = `${processChunk.name}:`;
  const rows = await db.execute<{ id: string }>(sql`
    select workflow_uuid as id from dbos.workflow_status
    where queue_name = ${processChunk.name} and status in ${LIVE}`);
  return new Set([...rows].map((r) => r.id.slice(prefix.length, prefix.length + 36)));
}

/** A piece of a split chunk has no run of its own: the run of the chunk it was cut from covers it. */
function covered(live: Set<string>, chunk: { id: string; path: string | null }): boolean {
  if (live.has(chunk.id)) return true;
  const index = chunk.path?.match(/_(\d+)-of-\d+\.mp3$/)?.[1];
  if (index === undefined) return false;
  return [...live].some((parent) => pieceId(parent, Number(index)) === chunk.id);
}

/** Finished conversations that will not become transcribed on their own. Oldest first. */
export async function stuckConversations(
  db: Db,
  now: Date,
  limit = 200,
): Promise<StuckConversation[]> {
  const quiet = new Date(now.getTime() - QUIET_MS).toISOString();
  const orphaned = new Date(now.getTime() - ORPHAN_MS);
  const candidates = await db.execute<{ id: string }>(sql`
    select c.id from conversation c
    join project p on p.id = c.project_id and p.deleted_at is null
    where c.is_finished and c.deleted_at is null
      and (c.is_all_chunks_transcribed = false
        or (c.is_all_chunks_transcribed is null and c.created_at >= ${EMPTY_FLAG_SINCE}))
      and coalesce(c.updated_at, c.created_at) < ${quiet}
      and not exists (
        select 1 from dbos.workflow_status w
        where w.queue_name = 'conversations.finalize' and w.status in ${LIVE}
          and starts_with(w.workflow_uuid, 'conversations.finalize:' || c.id::text || ':'))
    order by c.created_at, c.id
    limit ${limit}`);
  const ids = [...candidates].map((r) => r.id);
  if (!ids.length) return [];
  const live = await liveChunkRuns(db);
  const out: StuckConversation[] = [];
  for (const conversationId of ids) {
    const pending = await db
      .select({
        id: conversation_chunk.id,
        path: conversation_chunk.path,
        typed: sql<boolean>`${conversation_chunk.pending_text} is not null`,
        touched: sql<
          string | null
        >`coalesce(${conversation_chunk.updated_at}, ${conversation_chunk.created_at})`,
      })
      .from(conversation_chunk)
      .where(
        and(
          eq(conversation_chunk.conversation_id, conversationId),
          isNull(conversation_chunk.transcript),
          isNull(conversation_chunk.error),
        ),
      );
    const lost = pending.filter(
      (c) => !covered(live, c) && (c.touched === null || new Date(c.touched) < orphaned),
    );
    // Something is still on its way: its run hands over.
    if (lost.length < pending.length) continue;
    out.push({
      conversationId,
      kind: pending.length ? "pending_without_run" : "ready",
      chunks: lost.map((c) => ({ id: c.id, typed: c.typed })),
    });
  }
  return out;
}

/** A chunk nothing will transcribe gets a run, once more at most, then an error. */
async function release(d: PipelineDeps, stuck: StuckConversation): Promise<void> {
  for (const chunk of stuck.chunks) {
    const first = `${processChunk.name}:${chunk.id}`;
    const ran = await d.db.execute<{ id: string }>(sql`
      select workflow_uuid as id from dbos.workflow_status
      where workflow_uuid in (${first}, ${`${first}:again`})`);
    const taken = new Set([...ran].map((r) => r.id));
    const workflowId = [first, `${first}:again`].find((id) => !taken.has(id));
    if (workflowId)
      await d.jobs.enqueue(
        processChunk,
        // Typed text is only pending while it waits to be redacted.
        { chunkId: chunk.id, usePiiRedaction: chunk.typed, ...(chunk.typed && { typed: true }) },
        { workflowId, priority: 10 },
      );
    else
      await updateChunk(
        d,
        chunk.id,
        stuck.conversationId,
        { error: CHUNK_GAVE_UP, pending_text: null },
        false,
      );
  }
  // Nothing while a chunk is pending: its run hands over.
  await handOver(d, stuck.conversationId);
}

/** Counts and logs what is stuck; changes it only when releaseStuck is on. */
export async function releaseStuckConversations(d: PipelineDeps): Promise<StuckConversation[]> {
  const found = await stuckConversations(d.db, d.now());
  if (!found.length) return found;
  const apply = d.releaseStuck === true;
  const of = (kind: StuckConversation["kind"]) =>
    found.filter((s) => s.kind === kind).map((s) => s.conversationId);
  d.logger.warn(
    {
      signal: "conversation.stuck",
      apply,
      ready: of("ready"),
      pendingWithoutRun: of("pending_without_run"),
      chunks: found.reduce((n, s) => n + s.chunks.length, 0),
    },
    apply
      ? `releasing ${found.length} stuck conversation(s)`
      : `${found.length} stuck conversation(s), none changed`,
  );
  if (!apply) return found;
  for (const stuck of found) {
    try {
      await release(d, stuck);
    } catch (err) {
      d.logger.error(
        { err, conversationId: stuck.conversationId, signal: "conversation.release_failed" },
        "releasing a stuck conversation failed",
      );
    }
  }
  return found;
}
