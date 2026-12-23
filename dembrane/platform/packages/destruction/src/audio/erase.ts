import type { Marked } from "../intent";
import { rehome, removeChunkCuts, removeConversationObjects } from "../objects";
import { batches, clientOf, inTransaction, type Sql } from "../sql";
import { cancel, type Notice, voided } from "./notices";
import type { AudioInactivityDeps } from "./types";

/** Conversations between two looks at whether the project may still be touched. */
const BATCH = 20;

export interface Erased {
  readonly conversations: number;
  /** False when something changed on the way and what is left stays. */
  readonly complete: boolean;
}

/**
 * Conversations of the project that still have audio or were never gone over. One being
 * destroyed for good is left to that destruction.
 */
async function pending(sql: Sql, projectId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    select c.id from conversation c
    where c.project_id = ${projectId}
      and not exists (select 1 from destruction_record d
        where d.object_type = 'conversation' and d.object_id = c.id and d.status = 'destroying')
      and (c.merged_audio_path is not null
        or exists (select 1 from conversation_chunk k
          where k.conversation_id = c.id and k.path is not null)
        or not exists (select 1 from destruction_record r
          where r.object_type = 'audio' and r.object_id = c.id))
    order by c.id`;
  return rows.map((r) => r.id);
}

/**
 * Removes the stored paths and writes the destruction records, together. `updated_at` is left
 * alone: it would make the project look worked on.
 */
async function record(
  d: AudioInactivityDeps,
  sql: Sql,
  notice: Notice,
  ids: readonly string[],
  touched: ReadonlySet<string>,
) {
  const now = d.now();
  const expires = new Date(now.getTime() + d.backupRetentionDays * 86_400_000);
  return inTransaction(sql, async (tx) => {
    const cleared = await tx<{ id: string }[]>`
      with chunks as (
        update conversation_chunk set path = null
        where conversation_id = any(${ids as string[]}::uuid[]) and path is not null
        returning conversation_id as id
      ), merged as (
        update conversation set merged_audio_path = null
        where id = any(${ids as string[]}::uuid[]) and merged_audio_path is not null
        returning id
      )
      select id from chunks union select id from merged`;
    const had = [...new Set([...cleared.map((r) => r.id), ...touched])];
    if (!had.length) return 0;
    await tx`
      insert into destruction_record (id, batch_id, org_id, workspace_id, object_type,
        object_id, aggregation_level, status, trigger, requested_at, executor, started_at,
        executed_at, backup_expires_at, metadata)
      select gen_random_uuid(), ${notice.batch_id}, ${notice.org_id}, ${notice.workspace_id},
        'audio', c.id, 'record', 'destroyed', 'schedule', ${notice.noticed_at},
        'schedule', ${now.toISOString()}, ${now.toISOString()}, ${expires.toISOString()},
        case coalesce(s.metadata_mode, 'delete')
          when 'anonymise' then json_build_object('created_at', c.created_at,
            'duration_seconds', c.duration, 'project_id', c.project_id)
          when 'keep' then json_build_object('created_at', c.created_at,
            'duration_seconds', c.duration, 'project_id', c.project_id,
            'title', coalesce(nullif(c.title, ''), c.participant_name))
        end
      from conversation c
      left join workspace_destruction_setting s on s.workspace_id = ${notice.workspace_id}
      where c.id = any(${had}::uuid[])
      on conflict (object_type, object_id) do update set
        batch_id = excluded.batch_id, org_id = excluded.org_id,
        workspace_id = excluded.workspace_id, requested_at = excluded.requested_at,
        started_at = excluded.started_at, executed_at = excluded.executed_at,
        backup_expires_at = excluded.backup_expires_at, metadata = excluded.metadata`;
    return had.length;
  });
}

/**
 * Deletes the audio of one project whose notice has run out: every file of each conversation
 * (original, merged and cut, with old versions), then the paths that named them. Transcripts,
 * summaries, reports and chats stay. Safe to stop anywhere and run again.
 */
export async function eraseProjectAudio(
  d: AudioInactivityDeps,
  notice: Notice,
  onDestroyed: (records: readonly Marked[]) => void = () => {},
): Promise<Erased> {
  const sql = clientOf(d.db);
  const objects = { sql, audio: d.audio, audioPaths: d.audioPaths, logger: d.logger };
  let conversations = 0;
  for (const ids of batches(await pending(sql, notice.project_id), BATCH)) {
    const reason = (await voided(sql, [notice], d.since as string)).get(notice.id);
    if (reason) {
      await cancel(sql, notice.id, reason, d.now());
      return { conversations, complete: false };
    }
    // A retranscription elsewhere plays this file: it gets its own copy first.
    await rehome(objects, ids, ids);
    const chunks = await sql<{ id: string; conversation_id: string }[]>`
      select id, conversation_id from conversation_chunk
      where conversation_id = any(${ids}::uuid[])`;
    await removeChunkCuts(
      objects,
      chunks.map((c) => c.id),
    );
    // Also files no row names any more, which only a conversation's own removal finds.
    const touched = new Set<string>();
    for (const id of ids) if (await removeConversationObjects(objects, [id], ids)) touched.add(id);
    const count = await record(d, sql, notice, ids, touched);
    onDestroyed(
      Array.from({ length: count }, () => ({
        batchId: notice.batch_id,
        orgId: notice.org_id,
        workspaceId: notice.workspace_id,
      })),
    );
    conversations += count;
  }
  return { conversations, complete: true };
}
