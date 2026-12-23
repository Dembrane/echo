import { createHash } from "node:crypto";
import type { Logger } from "@dembrane/observability";
import type { ObjectInventory, ObjectStorage } from "@dembrane/storage";
import { batches, inTransaction, mentions, type Row, type Sql } from "./sql";

export type Bucket = ObjectStorage & ObjectInventory;

export interface ObjectDeps {
  readonly sql: Sql;
  /** Participant audio. */
  readonly audio: Bucket;
  /** The object key of a stored audio path, and the stored path of a key (AudioUrls). */
  readonly audioPaths: { keyOf(path: string): string; fileUrl(key: string): string };
  readonly logger: Logger;
}

/** Every place the pipeline writes a conversation's audio, whether or not a row still names it. */
export const conversationPrefixes = (id: string) => [
  `conversation/${id}/`,
  `chunks/${id}/`,
  `final/${id}/`,
  `audio-conversations/merged-${id}-`,
  `retry/final-final-${id}-`,
];

const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/**
 * Removes objects for good: on a bucket that keeps versions a delete only hides the object,
 * so every version and delete marker goes too, and the listing is read again to prove it.
 * One instance per run: the versioning state is asked once. A refusal or a leftover throws,
 * and the run is retried: rows never go before their audio.
 */
export function eraser(bucket: Bucket) {
  let versioned: Promise<boolean> | null = null;
  const isVersioned = () => {
    versioned ??= bucket.versioning().then((v) => v !== "off");
    return versioned;
  };
  const versionsGone = async (prefix: string, matches: (key: string) => boolean) => {
    if (!(await isVersioned())) return;
    for await (const v of bucket.versions(prefix))
      if (matches(v.key)) await bucket.deleteVersion(v.key, v.versionId);
    for await (const v of bucket.versions(prefix))
      if (matches(v.key)) throw new Error("the bucket still holds versions of a deleted object");
  };
  return {
    async key(key: string) {
      await bucket.delete(key);
      await versionsGone(key, (k) => k === key);
    },
    async prefix(prefix: string): Promise<number> {
      let n = 0;
      for await (const o of bucket.list(prefix)) {
        await bucket.delete(o.key);
        n++;
      }
      await versionsGone(prefix, () => true);
      return n;
    },
    /** The same for keys already listed under the prefix, leaving `keep` and its versions. */
    async listed(prefix: string, keys: readonly string[], keep: ReadonlySet<string>) {
      let n = 0;
      for (const key of keys) {
        if (keep.has(key)) continue;
        await bucket.delete(key);
        n++;
      }
      await versionsGone(prefix, (k) => !keep.has(k));
      return n;
    },
  };
}

/**
 * Which of these keys a row of a conversation outside `except` also names. Those files stay:
 * a retranscription can play another conversation's file without any link saying so.
 */
export async function referencedElsewhere(
  d: Pick<ObjectDeps, "sql" | "audioPaths">,
  keys: readonly string[],
  except: readonly string[],
): Promise<Set<string>> {
  const wanted = new Set(keys);
  const names = [...new Set(keys.map((k) => k.slice(k.lastIndexOf("/") + 1)))];
  const out = new Set<string>();
  for (const slice of batches(names, 1000)) {
    // The expressions of the two audio name indexes, word for word, so that they are used.
    const rows = await d.sql<{ path: string }[]>`
      select path from conversation_chunk
        where path is not null
          and regexp_replace(split_part(path, '?', 1), '^.*/', '') = any(${slice}::text[])
          and conversation_id <> all(${except as string[]}::uuid[])
      union all
      select merged_audio_path from conversation
        where merged_audio_path is not null
          and regexp_replace(split_part(merged_audio_path, '?', 1), '^.*/', '')
            = any(${slice}::text[])
          and id <> all(${except as string[]}::uuid[])`;
    for (const r of rows) {
      let key: string;
      try {
        key = d.audioPaths.keyOf(r.path);
      } catch {
        continue;
      }
      if (wanted.has(key)) out.add(key);
    }
  }
  return out;
}

/** Rows of surviving conversations whose audio is filed under one of these conversations. */
function sharedAudio(d: ObjectDeps, ids: readonly string[], doomed: readonly string[]) {
  return inTransaction(d.sql, (tx) => sharedRows(tx, ids, doomed));
}

async function sharedRows(sql: Sql, ids: readonly string[], doomed: readonly string[]) {
  const near = sql`
    with recursive linked(id) as (
      select target_conversation_id from conversation_link
        where source_conversation_id = any(${ids as string[]}::uuid[])
      union
      select l.target_conversation_id from conversation_link l
        join linked on l.source_conversation_id = linked.id
    )
    select id from linked where id is not null
    union
    select c.id from conversation c where c.project_id in
      (select project_id from conversation where id = any(${ids as string[]}::uuid[]))`;
  return sql<{ kind: string; id: string; owner: string; path: string }[]>`
    with near as (${near}),
    survivors as (select id from near where id <> all(${doomed as string[]}::uuid[]))
    select 'chunk' as kind, k.id, k.conversation_id as owner, k.path from conversation_chunk k
      where k.conversation_id in (select id from survivors) and ${mentions(sql, "k.path", ids)}
    union all
    select 'merged', c.id, c.id, c.merged_audio_path from conversation c
      where c.id in (select id from survivors)
        and ${mentions(sql, "c.merged_audio_path", ids)}`;
}

/**
 * A conversation made from another one (a retranscription) plays the original's audio file.
 * Before the original goes, the surviving conversation gets its own copy under its own name,
 * so destroying one conversation never silences another and no stored path keeps the
 * destroyed id. Safe to repeat: the copy's key follows from the survivor and the old key.
 */
export async function rehome(
  d: ObjectDeps,
  ids: readonly string[],
  doomed: readonly string[],
): Promise<void> {
  const { sql } = d;
  const refs = await sharedAudio(d, ids, doomed);
  for (const ref of refs) {
    const from = d.audioPaths.keyOf(ref.path);
    const ext = /\.[A-Za-z0-9]{1,10}$/.exec(from)?.[0] ?? "";
    const name = createHash("sha256").update(from).digest("hex").slice(0, 32);
    const to = `conversation/${ref.owner}/retained/${name}${ext}`;
    if (!(await d.audio.exists(to))) {
      const body = await d.audio.get(from);
      if (body) await d.audio.put(to, body);
      else d.logger.warn({ conversationId: ref.owner }, "shared audio already missing");
    }
    const path = d.audioPaths.fileUrl(to);
    if (ref.kind === "chunk")
      await sql`update conversation_chunk set path = ${path} where id = ${ref.id}`;
    else await sql`update conversation set merged_audio_path = ${path} where id = ${ref.id}`;
  }
}

/**
 * The keys the rows name that may be deleted. A path under another living conversation's
 * name belongs to that conversation (a retranscription's chunk names the original's file),
 * and so does a path a living row also names.
 */
async function ownedKeys(
  d: ObjectDeps,
  rows: readonly Row[],
  ids: ReadonlySet<string>,
  doomed: readonly string[],
): Promise<string[]> {
  const { sql } = d;
  const own: string[] = [];
  const unsure = new Map<string, string>();
  const foreign = new Map<string, string[]>();
  for (const r of rows) {
    const path = String(r.path ?? "").trim();
    if (!path) continue;
    let key: string;
    try {
      key = d.audioPaths.keyOf(path);
    } catch (err) {
      d.logger.warn({ err, conversationId: r.conversation_id }, "an audio path names no object");
      continue;
    }
    if (!key || key.startsWith("/") || key.includes("..") || key.length > 1024) continue;
    const named = key.match(UUIDS) ?? [];
    if (named.some((x) => ids.has(x))) own.push(key);
    else {
      unsure.set(path, key);
      if (named.length) foreign.set(key, named);
    }
  }
  if (!unsure.size) return own;
  const others = [...new Set([...foreign.values()].flat())];
  const alive = new Set(
    others.length
      ? (
          await sql<{ id: string }[]>`select id from conversation
            where id = any(${others}::uuid[]) and id <> all(${doomed as string[]}::uuid[])`
        ).map((x) => x.id)
      : [],
  );
  const paths = [...unsure.keys()];
  const shared = new Set(
    (
      await sql<{ path: string }[]>`
        select path from conversation_chunk
          where path = any(${paths}) and conversation_id <> all(${doomed as string[]}::uuid[])
        union
        select merged_audio_path from conversation
          where merged_audio_path = any(${paths}) and id <> all(${doomed as string[]}::uuid[])`
    ).map((x) => x.path),
  );
  for (const [path, key] of unsure)
    if (!shared.has(path) && !(foreign.get(key) ?? []).some((x) => alive.has(x))) own.push(key);
  return own;
}

/** What these conversations' rows name in storage and may be deleted, and their chunks. */
async function namedByRows(d: ObjectDeps, ids: readonly string[], doomed: readonly string[]) {
  const rows = await d.sql`
    select conversation_id, id as chunk_id, path from conversation_chunk
      where conversation_id = any(${ids as string[]}::uuid[])
    union all
    select id, null, merged_audio_path from conversation
      where id = any(${ids as string[]}::uuid[])`;
  const chunkIds = rows.map((r) => r.chunk_id as string | null).filter((x): x is string => !!x);
  return { keys: await ownedKeys(d, rows, new Set([...ids, ...chunkIds]), doomed) };
}

/**
 * Deletes what these conversations have in storage: what their rows name and what sits under
 * their prefixes. `doomed` is every conversation of the same destruction, which therefore
 * keeps nothing alive. Shared audio is rehomed before, chunk cuts go with removeChunkCuts.
 */
export async function removeConversationObjects(
  d: ObjectDeps,
  ids: readonly string[],
  doomed: readonly string[],
): Promise<number> {
  if (!ids.length) return 0;
  const { keys } = await namedByRows(d, ids, doomed);
  const shared = await referencedElsewhere(d, keys, doomed);
  const erase = eraser(d.audio);
  const done = new Set<string>();
  for (const key of keys)
    if (!done.has(key) && !shared.has(key)) {
      await erase.key(key);
      done.add(key);
    }
  return done.size + (await sweepConversationPrefixes(d, ids, doomed));
}

/** Temporary cuts of a chunk are filed under the chunk, not the conversation. */
async function* chunkCuts(d: Pick<ObjectDeps, "audio">, chunkIds: ReadonlySet<string>) {
  if (!chunkIds.size) return;
  for await (const o of d.audio.list("retry/chunk-")) {
    const chunk = (o.key.match(UUIDS) ?? []).find((x) => chunkIds.has(x));
    if (chunk) yield { key: o.key, chunk };
  }
}

/** One listing for all of a run's chunks: it covers every conversation's cuts. */
export async function removeChunkCuts(
  d: Pick<ObjectDeps, "audio">,
  chunkIds: readonly string[],
): Promise<void> {
  const erase = eraser(d.audio);
  for await (const cut of chunkCuts(d, new Set(chunkIds))) await erase.key(cut.key);
}

/**
 * What destroying these conversations would remove from storage and which stored audio paths
 * of other conversations it would change, per conversation. Reads and lists only.
 */
export async function listConversationObjects(
  d: ObjectDeps,
  ids: readonly string[],
  doomed: readonly string[],
): Promise<Map<string, { destroyed: Set<string>; changed: Set<string> }>> {
  const found = new Map(
    ids.map((id) => [id, { destroyed: new Set<string>(), changed: new Set<string>() }]),
  );
  const chunks = await d.sql<{ id: string; conversation_id: string }[]>`
    select id, conversation_id from conversation_chunk
    where conversation_id = any(${ids as string[]}::uuid[])`;
  const owner = new Map(chunks.map((c) => [c.id, c.conversation_id]));
  for await (const cut of chunkCuts(d, new Set(owner.keys())))
    found.get(owner.get(cut.chunk) as string)?.destroyed.add(cut.key);
  for (const [id, objects] of found) {
    for (const key of (await namedByRows(d, [id], doomed)).keys)
      if (await d.audio.exists(key)) objects.destroyed.add(key);
    for (const prefix of conversationPrefixes(id))
      for await (const o of d.audio.list(prefix)) objects.destroyed.add(o.key);
    for (const key of await referencedElsewhere(d, [...objects.destroyed], doomed))
      objects.destroyed.delete(key);
  }
  if (ids.length)
    for (const ref of await sharedAudio(d, ids, doomed)) {
      const from = d.audioPaths.keyOf(ref.path);
      for (const id of from.match(UUIDS) ?? []) found.get(id)?.changed.add(`${ref.kind}:${ref.id}`);
    }
  return found;
}

/** The sweep repeated after the rows are gone, for an upload that landed in between. */
export async function sweepConversationPrefixes(
  d: ObjectDeps,
  ids: readonly string[],
  doomed: readonly string[],
): Promise<number> {
  const erase = eraser(d.audio);
  const found: [string, string[]][] = [];
  for (const prefix of ids.flatMap(conversationPrefixes)) {
    const keys: string[] = [];
    for await (const o of d.audio.list(prefix)) keys.push(o.key);
    found.push([prefix, keys]);
  }
  const all = found.flatMap(([, keys]) => keys);
  const shared = await referencedElsewhere(d, all, doomed);
  let n = 0;
  for (const [prefix, keys] of found) n += await erase.listed(prefix, keys, shared);
  return n;
}
