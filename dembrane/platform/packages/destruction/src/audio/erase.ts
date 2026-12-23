import type { ListedObject } from "@dembrane/storage";
import type { Marked } from "../intent";
import { conversationPrefixes, eraser, referencedElsewhere } from "../objects";
import { clientOf, inTransaction, type Sql } from "../sql";
import { cancel, type Notice, noticeColumns, voided } from "./notices";
import { running } from "./state";
import type { AudioInactivityDeps } from "./types";

/**
 * Held by every step that deletes audio, and by keeping and exempting: an answer given while a
 * step runs waits for that one conversation, and no later step starts without seeing it.
 */
export async function lockAudio(tx: Sql): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext('audio-inactivity'))`;
}

interface Part {
  readonly id: string;
  readonly path: string | null;
  readonly transcript: string | null;
  readonly error: string | null;
}

interface Held {
  readonly merged: string | null;
  readonly parts: readonly Part[];
}

/**
 * Whether the text of this conversation can stand without its audio. A part that is waiting,
 * failed or was refused has nothing but the audio, and so has a conversation without a word.
 */
export const transcribed = (parts: readonly Part[]): boolean =>
  parts.every((p) => !p.path || (p.transcript !== null && p.error === null)) &&
  parts.some((p) => !!p.transcript?.trim());

/** Temporary cuts are filed by part, all under one prefix: listed once for a whole project. */
export type Cuts = ReadonlyMap<string, readonly ListedObject[]>;

export async function listCuts(d: AudioInactivityDeps): Promise<Cuts> {
  const out = new Map<string, ListedObject[]>();
  for await (const o of d.audio.list("retry/chunk-")) {
    const id = o.key.slice("retry/chunk-".length).split("/")[0] ?? "";
    out.set(id, [...(out.get(id) ?? []), o]);
  }
  return out;
}

function keyOf(d: AudioInactivityDeps, path: string | null): string | null {
  if (!path?.trim()) return null;
  try {
    const key = d.audioPaths.keyOf(path);
    return key && !key.startsWith("/") && !key.includes("..") && key.length <= 1024 ? key : null;
  } catch {
    return null;
  }
}

const partsOf = (sql: Sql, conversationId: string) => sql<Part[]>`
  select id, path, transcript, error from conversation_chunk
  where conversation_id = ${conversationId}`;

/**
 * Everything that may stop a deletion, asked under the lock right before acting. `stop` closes
 * the project for this run; null leaves this conversation alone.
 */
async function held(
  d: AudioInactivityDeps,
  tx: Sql,
  noticeId: string,
  conversationId: string,
): Promise<Held | "stop" | null> {
  // The lock an upload and a move take: neither lands between this check and the deletion.
  const [c] = await tx<{ project_id: string | null; merged_audio_path: string | null }[]>`
    select project_id, merged_audio_path from conversation where id = ${conversationId}
    for update`;
  const [n] = await tx<Notice[]>`
    select ${noticeColumns(tx)} from audio_inactivity_notice n where n.id = ${noticeId}
    for update`;
  if (n?.status !== "deleting" || !(await running(tx, d))) return "stop";
  const reason = (await voided(tx, [n], d.since as string)).get(n.id);
  if (reason) {
    await cancel(tx, n.id, reason, d.now());
    return "stop";
  }
  if (!c || c.project_id !== n.project_id) return null;
  const [going] = await tx`select 1 from destruction_record where object_type = 'conversation'
    and object_id = ${conversationId} and status = 'destroying'`;
  if (going) return null;
  const parts = await partsOf(tx, conversationId);
  return transcribed(parts) ? { merged: c.merged_audio_path, parts } : null;
}

/**
 * The first half of a step: writes down which files are about to go, and that the conversation
 * is being destroyed, before any of them does.
 */
async function plan(
  d: AudioInactivityDeps,
  sql: Sql,
  notice: Notice,
  conversationId: string,
  cuts: Cuts,
): Promise<"stop" | "skip" | "planned"> {
  return inTransaction(sql, async (tx) => {
    await lockAudio(tx);
    const c = await held(d, tx, notice.id, conversationId);
    if (c === "stop") return "stop";
    if (!c) return "skip";
    const named = [c.merged, ...c.parts.map((p) => p.path)]
      .map((path) => keyOf(d, path))
      .filter((k): k is string => !!k);
    const parts = new Map(c.parts.map((p) => [keyOf(d, p.path), p.id]));
    const wanted = new Set(named);
    // Files no row names (originals, merges of earlier runs, temporary cuts), but none newer
    // than the notice: that is an upload on its way in.
    const before = new Date(notice.noticed_at).getTime();
    const old = (o: ListedObject) => !!o.lastModified && o.lastModified.getTime() <= before;
    const loose: string[] = [];
    const listed = new Set<string>();
    for (const prefix of conversationPrefixes(conversationId))
      for await (const o of d.audio.list(prefix)) {
        listed.add(o.key);
        if (old(o) && !wanted.has(o.key)) loose.push(o.key);
      }
    for (const p of c.parts) for (const o of cuts.get(p.id) ?? []) if (old(o)) loose.push(o.key);
    // A listing already shows most named files; only the others are asked for one by one.
    const found = new Set<string>();
    for (const key of wanted) if (listed.has(key) || (await d.audio.exists(key))) found.add(key);
    // Not one file where the rows say there are some: that is more likely the wrong bucket
    // than audio already gone, so the paths stay.
    if (named.length && !found.size && !loose.length) {
      d.logger.warn(
        { signal: "audio.inactivity.missing", conversationId },
        "audio inactivity: no stored file found, nothing changed",
      );
      return "skip";
    }
    const keys = [...new Set([...found, ...loose])];
    const shared = await referencedElsewhere({ sql: tx, audioPaths: d.audioPaths }, keys, [
      conversationId,
    ]);
    const mine = keys.filter((k) => !shared.has(k));
    // Nothing named and nothing stored: there is no second half to this step.
    if (!mine.length) return named.length ? "planned" : "skip";
    const at = d.now().toISOString();
    await tx`
      insert into audio_inactivity_file (conversation_id, key, notice_id, project_id, chunk_id,
        recorded_at)
      select ${conversationId}, f.key, ${notice.id}, ${notice.project_id},
        nullif(f.chunk, '')::uuid, ${at}
      from unnest(${mine}::text[], ${mine.map((k) => parts.get(k) ?? "")}::text[]) as f(key, chunk)
      on conflict (conversation_id, key) do update set notice_id = excluded.notice_id,
        project_id = excluded.project_id, recorded_at = excluded.recorded_at, deleted_at = null`;
    await tx`
      insert into destruction_record (id, batch_id, org_id, workspace_id, object_type,
        object_id, aggregation_level, status, trigger, requested_at, executor, started_at,
        metadata)
      select gen_random_uuid(), ${notice.batch_id}, ${notice.org_id}, ${notice.workspace_id},
        'audio', c.id, 'record', 'destroying', 'schedule', ${notice.noticed_at},
        'schedule', ${at},
        case coalesce(s.metadata_mode, 'delete')
          when 'anonymise' then json_build_object('created_at', c.created_at,
            'duration_seconds', c.duration, 'project_id', c.project_id)
          when 'keep' then json_build_object('created_at', c.created_at,
            'duration_seconds', c.duration, 'project_id', c.project_id,
            'title', coalesce(nullif(c.title, ''), c.participant_name))
        end
      from conversation c
      left join workspace_destruction_setting s on s.workspace_id = ${notice.workspace_id}
      where c.id = ${conversationId}
      on conflict (object_type, object_id) do update set
        batch_id = excluded.batch_id, org_id = excluded.org_id,
        workspace_id = excluded.workspace_id, status = 'destroying',
        requested_at = excluded.requested_at, started_at = excluded.started_at,
        metadata = excluded.metadata`;
    return "planned";
  });
}

export interface Settled {
  /** False when the project may no longer be touched. */
  readonly go: boolean;
  /** Set when this step finished the conversation's destruction record. */
  readonly destroyed: boolean;
}

/**
 * The second half: deletes what was written down, then makes the rows say what is really gone.
 * Without a notice that still holds (`noticeId` null, or anything changed) no file is deleted:
 * only what is already gone is recorded, so a Keep halfway leaves no path to nothing.
 */
export async function settle(
  d: AudioInactivityDeps,
  noticeId: string | null,
  conversationId: string,
): Promise<Settled> {
  const sql = clientOf(d.db);
  let failure: unknown = null;
  const out = await inTransaction(sql, async (tx) => {
    await lockAudio(tx);
    const c = noticeId ? await held(d, tx, noticeId, conversationId) : null;
    const allowed = c !== null && c !== "stop";
    if (!noticeId) await tx`select 1 from conversation where id = ${conversationId} for update`;
    const [row] = await tx<{ merged_audio_path: string | null }[]>`
      select merged_audio_path from conversation where id = ${conversationId}`;
    const parts = await partsOf(tx, conversationId);
    const merged = row?.merged_audio_path ?? null;
    const planned = await tx<{ key: string }[]>`
      select key from audio_inactivity_file
      where conversation_id = ${conversationId} and deleted_at is null order by key`;
    const named = [merged, ...parts.map((p) => p.path)]
      .map((path) => keyOf(d, path))
      .filter((k): k is string => !!k);
    const shared = await referencedElsewhere(
      { sql: tx, audioPaths: d.audioPaths },
      [...planned.map((f) => f.key), ...named],
      [conversationId],
    );
    const erase = eraser(d.audio);
    const now = d.now().toISOString();
    const drop = (key: string) => tx`delete from audio_inactivity_file
      where conversation_id = ${conversationId} and key = ${key}`;
    for (const { key } of planned) {
      if (shared.has(key)) {
        await drop(key);
        continue;
      }
      try {
        if (!allowed && (await d.audio.exists(key))) {
          await drop(key);
          continue;
        }
        await erase.key(key);
        await tx`update audio_inactivity_file set deleted_at = ${now}
          where conversation_id = ${conversationId} and key = ${key}`;
      } catch (err) {
        failure = err;
        break;
      }
    }

    const done = await tx<{ key: string; chunk_id: string | null }[]>`
      select key, chunk_id from audio_inactivity_file
      where conversation_id = ${conversationId} and deleted_at is not null`;
    const gone = new Set(done.map((f) => f.key));
    // A file another conversation plays stays in the bucket, and this one lets go of it: so
    // does a path to nothing, once the bucket has shown it is the right one.
    if (allowed && !failure) {
      const present = new Set<string>();
      for (const key of new Set(named))
        if (!gone.has(key) && (await d.audio.exists(key))) present.add(key);
      for (const key of named)
        if (shared.has(key) || (!present.has(key) && (done.length || present.size))) gone.add(key);
    }
    let cleared = false;
    for (const p of parts) {
      const key = keyOf(d, p.path);
      if (!key || !gone.has(key)) continue;
      const rows = await tx`update conversation_chunk set path = null, audio_deleted_at = ${now}
        where id = ${p.id} and path = ${p.path} returning id`;
      cleared ||= rows.length > 0;
    }
    const mergedKey = keyOf(d, merged);
    if (mergedKey && gone.has(mergedKey)) {
      const rows = await tx`update conversation set merged_audio_path = null
        where id = ${conversationId} and merged_audio_path = ${merged} returning id`;
      cleared ||= rows.length > 0;
    }
    // The length is kept aside: a later recording adds to it. `updated_at` stays as it was, or
    // the deletion would look like work on the project.
    if (cleared || (planned.length > 0 && done.length > 0))
      await tx`update conversation set audio_deleted_at = ${now},
          audio_deleted_seconds = coalesce(duration, audio_deleted_seconds)
        where id = ${conversationId}`;

    const [left] = await tx`select 1 from audio_inactivity_file
      where conversation_id = ${conversationId} and deleted_at is null limit 1`;
    let destroyed = false;
    if (!left) {
      const expires = new Date(d.now().getTime() + d.backupRetentionDays * 86_400_000);
      if (done.length) {
        const rows = await tx`update destruction_record set status = 'destroyed',
            executed_at = ${now}, backup_expires_at = ${expires.toISOString()}
          where object_type = 'audio' and object_id = ${conversationId} and status = 'destroying'
          returning id`;
        destroyed = rows.length > 0;
        await forgetNames(tx, conversationId);
      } else
        await tx`delete from destruction_record where object_type = 'audio'
          and object_id = ${conversationId} and status = 'destroying'`;
    }
    return { go: c !== "stop", destroyed };
  });
  // Thrown after the commit, so that what did go stays written down.
  if (failure) throw failure;
  return out;
}

/** An upload's key carries the file's own name, which can say who spoke: the record drops it. */
async function forgetNames(tx: Sql, conversationId: string) {
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  await tx`update audio_inactivity_file f
    set key = regexp_replace(key, ${`(/chunks/${uuid})-[^/]*(\\.[^./]+)$`}, ${"\\1\\2"})
    where f.conversation_id = ${conversationId}
      and f.key ~ ${`/chunks/${uuid}-[^/]*\\.[^./]+$`}
      and not exists (select 1 from audio_inactivity_file o
        where o.conversation_id = f.conversation_id and o.key <> f.key
          and o.key = regexp_replace(f.key, ${`(/chunks/${uuid})-[^/]*(\\.[^./]+)$`}, ${"\\1\\2"}))`;
}

/**
 * Every conversation of the project: one whose rows name no file may still have some, such as
 * an original that only the bucket remembers.
 */
async function everyConversation(sql: Sql, projectId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    select id from conversation where project_id = ${projectId} order by id`;
  return rows.map((r) => r.id);
}

export interface Erased {
  readonly conversations: number;
  /** False when something changed on the way and what is left stays. */
  readonly complete: boolean;
}

/**
 * Deletes the audio of one project whose notice has run out, one conversation at a time: every
 * file of it (original, merged and cut, with old versions), then the paths that named them.
 * Transcripts, summaries, reports and chats stay. Safe to stop anywhere and run again.
 */
export async function eraseProjectAudio(
  d: AudioInactivityDeps,
  notice: Notice,
  cuts: Cuts,
  onDestroyed: (records: readonly Marked[]) => void = () => {},
): Promise<Erased> {
  const sql = clientOf(d.db);
  let conversations = 0;
  for (const id of await everyConversation(sql, notice.project_id)) {
    const step = await plan(d, sql, notice, id, cuts);
    if (step === "stop") return { conversations, complete: false };
    if (step === "skip") continue;
    const settled = await settle(d, notice.id, id);
    if (settled.destroyed) {
      conversations++;
      onDestroyed([
        { batchId: notice.batch_id, orgId: notice.org_id, workspaceId: notice.workspace_id },
      ]);
    }
    if (!settled.go) return { conversations, complete: false };
  }
  return { conversations, complete: true };
}
