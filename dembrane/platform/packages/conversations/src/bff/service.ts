import type { ProjectAccess } from "@dembrane/access";
import { requireAiBudget } from "@dembrane/allowance";
import { BadRequestError, ForbiddenError } from "@dembrane/core";
import type { Signed } from "@dembrane/http";
import { projectFor } from "@dembrane/http";
import { directusRow, pythonIso } from "@dembrane/legacy-shape";
import { projectsStorage, sameMoveContext } from "@dembrane/projects";
import { conversationForBff } from "../access";
import type { ConversationsDeps } from "../deps";
import { improvesOf } from "../speech";
import { audioDeletions, type Row, UPLOAD_SOURCE } from "../storage";
import { NO_TRANSCRIPT_SUMMARY } from "../v1/summary";
import { conversationLock, enrich, overCapActive, scrubChunk } from "./lock";
import {
  type BffStore,
  bffStore,
  CHUNK_ALIASES,
  CHUNK_COLUMNS,
  CHUNK_DEFAULT_FIELDS,
  CONVERSATION_ALIASES,
  CONVERSATION_COLUMNS,
  CONVERSATION_DEFAULT_FIELDS,
  type ListFilter,
} from "./storage";

type Deps = Pick<ConversationsDeps, "db" | "access" | "now">;
type AudioDeps = Deps & Pick<ConversationsDeps, "audio" | "audioUrls" | "settings" | "speech">;

const csv = (v: string | null | undefined) =>
  (v ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * A caller-supplied `fields` list. The Python API passed it straight to Directus on the
 * admin client, so an observer could name relational paths and read outside the
 * conversation (hole M-7). Only the collection's own fields, its alias id lists and `*`
 * are accepted now.
 */
function checkFields(fields: readonly string[], allowed: readonly string[]): void {
  for (const f of fields) {
    if (f === "*") continue;
    if (f.includes(".") || f.includes("*"))
      throw new BadRequestError("conversation.field_relational", { params: { field: f } });
    if (!allowed.includes(f))
      throw new BadRequestError("conversation.field_unknown", { params: { field: f } });
  }
}

async function projectRead(d: Deps, who: Signed, projectId: string) {
  return projectFor(d.access, who, projectId, "conversation:read");
}

async function activeFor(store: BffStore, pa: ProjectAccess) {
  return overCapActive(pa.project.workspaceId, pa.tier, (ws) => store.workspaceSeconds(ws));
}

function filterOf(
  projectId: string,
  q: {
    tag_ids: string | null;
    verified_only: boolean;
    search_text: string | null;
  },
): ListFilter {
  return {
    projectId,
    tagIds: csv(q.tag_ids),
    verifiedOnly: q.verified_only,
    searchText: q.search_text?.trim() || null,
  };
}

/** A tag junction row as `project_tag_id.id,text,created_at` expanded it. */
function tagRow(
  r: Awaited<ReturnType<BffStore["tagRows"]>>[number],
  withConversation: boolean,
): Row {
  return {
    id: r.id,
    ...(withConversation && { conversation_id: r.conversation_id }),
    project_tag_id:
      r.tag_id === null
        ? null
        : directusRow({ id: r.tag_id, text: r.tag_text, created_at: r.tag_created_at }),
  };
}

export async function listConversations(
  d: Deps,
  who: Signed,
  q: {
    project_id: string;
    include_chunks: boolean;
    include_tags: boolean;
    fields: string | null;
    sources: string | null;
    limit: number;
    offset: number;
    sort: string;
    tag_ids: string | null;
    verified_only: boolean;
    search_text: string | null;
    transcript_required: boolean;
  },
): Promise<Row[]> {
  const pa = await projectRead(d, who, q.project_id);
  const store = bffStore(d.db);
  let fields: string[];
  if (q.fields === null) fields = [...CONVERSATION_DEFAULT_FIELDS];
  else if (q.fields.trim() === "*") fields = ["*"];
  else {
    fields = csv(q.fields);
    if (!fields.includes("id")) fields.unshift("id");
    checkFields(fields, [...CONVERSATION_COLUMNS, ...CONVERSATION_ALIASES]);
  }
  let convs = await store.listConversations(
    { ...filterOf(q.project_id, q), sources: csv(q.sources) },
    { sort: q.sort, limit: q.limit, offset: q.offset, fields },
  );
  if (q.transcript_required && convs.length) {
    const kept = await store.withTranscript(convs.map((c) => String(c.id)));
    convs = convs.filter((c) => kept.has(String(c.id)));
  }
  const active = await activeFor(store, pa);
  for (const conv of convs) enrich(conv, pa.tier, active);
  if (!convs.length) return convs;

  const ids = convs.map((c) => String(c.id));
  const artifacts = new Map<string, Row[]>();
  for (const a of await store.artifactsFor(ids)) {
    if (!a.conversation_id) continue;
    const list = artifacts.get(a.conversation_id) ?? [];
    list.push(directusRow(a));
    artifacts.set(a.conversation_id, list);
  }
  const facts = await store.chunkFacts(ids);
  const deleted = await audioDeletions(d.db, ids);
  for (const conv of convs) {
    const id = String(conv.id);
    const f = facts.get(id);
    conv.conversation_artifacts = artifacts.get(id) ?? [];
    conv.has_transcript = (f?.transcribed ?? 0) > 0;
    conv.last_chunk_at = f?.lastTs ? directusRow({ t: f.lastTs }).t : null;
    conv.has_only_text_chunks = onlyText(f);
    const gone = deleted.get(id);
    conv.audio_deleted_at = gone ? directusRow({ t: gone.at }).t : null;
    conv.audio_left = gone ? gone.left : null;
    conv.has_transcription_error = (f?.errors ?? 0) > 0;
    conv.has_pending_chunks = (f?.pending ?? 0) > 0;
  }
  if (q.include_chunks) {
    const locked = new Set(convs.filter((c) => c.locked).map((c) => String(c.id)));
    const byConv = new Map<string, Row[]>();
    for (const ch of await store.chunksForList(ids)) {
      const row = directusRow(ch);
      if (locked.has(ch.conversation_id)) scrubChunk(row);
      const list = byConv.get(ch.conversation_id) ?? [];
      list.push(row);
      byConv.set(ch.conversation_id, list);
    }
    for (const conv of convs) conv.chunks = byConv.get(String(conv.id)) ?? [];
  }
  if (q.include_tags) {
    const byConv = new Map<string, Row[]>();
    for (const t of await store.tagRows(ids)) {
      if (!t.conversation_id) continue;
      const list = byConv.get(t.conversation_id) ?? [];
      list.push(tagRow(t, true));
      byConv.set(t.conversation_id, list);
    }
    for (const conv of convs) conv.tags = byConv.get(String(conv.id)) ?? [];
  }
  return convs;
}

export async function countConversations(
  d: Deps,
  who: Signed,
  q: {
    project_id: string;
    tag_ids: string | null;
    verified_only: boolean;
    search_text: string | null;
  },
) {
  await projectRead(d, who, q.project_id);
  return { count: await bffStore(d.db).countConversations(filterOf(q.project_id, q)) };
}

/** Conversations not yet in a chat's context that would add something (have transcript text). */
export async function countRemaining(
  d: Deps,
  who: Signed,
  q: {
    project_id: string;
    tag_ids: string | null;
    verified_only: boolean;
    search_text: string | null;
    exclude_ids: string | null;
  },
) {
  await projectRead(d, who, q.project_id);
  const store = bffStore(d.db);
  const ids = await store.conversationIds({
    ...filterOf(q.project_id, q),
    excludeIds: csv(q.exclude_ids),
  });
  if (!ids.length) return { count: 0 };
  return { count: await store.countWithTranscript(ids) };
}

/** Every chunk is typed text: there is no audio to download. */
const onlyText = (f: { total: number; nonText: number } | undefined) =>
  (f?.total ?? 0) > 0 && (f?.nonText ?? 0) === 0;

/**
 * Why retranscribe cannot run on this conversation, or null when it can. The dashboard
 * disables the action with a reason per value, so a new value needs its copy there too.
 */
export type RetranscribeBlock = "audio_deleted" | "no_audio" | "typed" | "over_free_limit";

export function retranscribeBlock(f: {
  total: number;
  typed: number;
  audible: number;
  overLimit: number;
}): RetranscribeBlock | null {
  if (f.audible > 0) return null;
  if (f.overLimit > 0) return "over_free_limit";
  if (f.total > 0 && f.typed === f.total) return "typed";
  return "no_audio";
}

export async function getConversation(
  d: Deps,
  who: Signed,
  conversationId: string,
  q: { include_chunks: boolean; include_tags: boolean },
): Promise<Row> {
  const { project: pa } = await conversationForBff(d, who, conversationId);
  const store = bffStore(d.db);
  const conv = (await store.conversationStar(conversationId)) as Row;
  enrich(conv, pa.tier, await activeFor(store, pa));
  conv.has_only_text_chunks = onlyText(
    (await store.chunkFacts([conversationId])).get(conversationId),
  );
  const deleted = (await audioDeletions(d.db, [conversationId])).get(conversationId);
  conv.audio_deleted_at = deleted ? directusRow({ t: deleted.at }).t : null;
  conv.audio_left = deleted ? deleted.left : null;
  conv.retranscribe_blocked = deleted
    ? "audio_deleted"
    : retranscribeBlock(await store.audioFacts(conversationId));
  if (q.include_chunks) {
    const chunks = await store.allChunks(conversationId);
    if (conv.locked) for (const ch of chunks) scrubChunk(ch);
    conv.chunks = chunks;
  }
  if (q.include_tags)
    conv.tags = (await store.tagRows([conversationId])).map((t) => tagRow(t, false));
  return conv;
}

// What the summary sweep writes again: no summary, an empty one, or the no-transcript placeholder.
const sweepRewrites = (v: unknown) => v == null || v === "" || v === NO_TRANSCRIPT_SUMMARY;

/**
 * Writable fields only: project, deletion, duration and processing state are internal
 * or have their own routes. Null means "not sent", as the pydantic model dump did.
 */
export async function updateConversation(
  d: Deps,
  who: Signed,
  conversationId: string,
  body: Record<string, unknown>,
): Promise<Row> {
  const a = await conversationForBff(d, who, conversationId, "project:update");
  const payload = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null));
  if (!Object.keys(payload).length) throw new BadRequestError("request.nothing_to_update");
  // The summary sweep rewrites a cleared summary, so clearing one at zero is a regenerate.
  if (
    "summary" in payload &&
    sweepRewrites(payload.summary) &&
    !sweepRewrites(a.conversation.summary)
  )
    await requireAiBudget(d.db, a.conversation.project_id, d.now(), a.project.tier);
  const store = bffStore(d.db);
  await store.updateConversation(conversationId, payload, d.now());
  return (await store.conversationStar(conversationId)) ?? {};
}

/** move_history.append_move_entry: one audit record per move, kept on the conversation. */
function appendMove(
  history: unknown,
  e: {
    from: string;
    fromLabel: string | null;
    to: string;
    toLabel: string | null;
    by: string | null;
    byLabel: string | null;
    at: Date;
  },
) {
  const entries = Array.isArray(history) ? [...history] : [];
  entries.push({
    from: e.from,
    from_label: e.fromLabel,
    to: e.to,
    to_label: e.toLabel,
    by: e.by,
    by_label: e.byLabel,
    at: pythonIso(e.at),
  });
  return entries;
}

/**
 * Moves a conversation to another project the caller can edit, in any workspace of the
 * same billing and data-ownership context. Tags, chats and artifacts stay attached as
 * they were, as the Python move left them.
 */
export async function moveConversation(
  d: Deps,
  who: Signed,
  conversationId: string,
  targetProjectId: string,
): Promise<Row> {
  const src = await conversationForBff(d, who, conversationId, "project:update");
  if (targetProjectId === src.conversation.project_id)
    throw new BadRequestError("conversation.move_same_project");
  const dst = await projectFor(d.access, who, targetProjectId, "project:update");
  // A sample's conversations count toward no limit, so none moves in or out of one.
  if (src.project.project.isSample || dst.project.isSample)
    throw new BadRequestError("conversation.move_sample");
  const from = src.project.project.workspaceId;
  if (!(await sameMoveContext(projectsStorage(d.db), from, dst.project.workspaceId)))
    throw new ForbiddenError("conversation.move_context_mismatch");
  const store = bffStore(d.db);
  const byLabel = await store.appUserLabel(who.directusUserId);
  await store.updateConversation(
    conversationId,
    {
      project_id: targetProjectId,
      move_history: appendMove(src.conversation.move_history, {
        from: src.conversation.project_id,
        fromLabel: await store.projectName(src.conversation.project_id),
        to: targetProjectId,
        toLabel: await store.projectName(targetProjectId),
        by: who.appUserId,
        byLabel,
        at: d.now(),
      }),
    },
    d.now(),
  );
  return (await store.conversationStar(conversationId)) ?? {};
}

export async function listChunks(
  d: Deps,
  who: Signed,
  conversationId: string,
  q: { limit: number; offset: number; sort: "timestamp" | "-timestamp"; fields: string | null },
): Promise<Row[]> {
  const a = await conversationForBff(d, who, conversationId);
  const store = bffStore(d.db);
  const fields = q.fields ? csv(q.fields) : [...CHUNK_DEFAULT_FIELDS];
  if (q.fields) checkFields(fields, [...CHUNK_COLUMNS, ...CHUNK_ALIASES]);
  const { locked } = conversationLock(
    a.conversation as unknown as Row,
    a.project.tier,
    await activeFor(store, a.project),
  );
  const rows = await store.chunkPage(conversationId, { ...q, fields });
  if (locked) for (const r of rows) scrubChunk(r);
  return rows;
}

export async function countChunks(
  d: Deps,
  who: Signed,
  conversationId: string,
  transcriptRequired: boolean,
) {
  await conversationForBff(d, who, conversationId);
  return { count: await bffStore(d.db).chunkCount(conversationId, transcriptRequired) };
}

export async function listTags(d: Deps, who: Signed, conversationId: string): Promise<Row[]> {
  await conversationForBff(d, who, conversationId);
  return (await bffStore(d.db).tagRows([conversationId])).map((t) => tagRow(t, true));
}

/**
 * Replaces a conversation's whole tag set with the requested one. Tags are project-local:
 * ids from another project are ignored even when the caller can reach both.
 */
export async function replaceTags(
  d: Deps,
  who: Signed,
  conversationId: string,
  requested: string[],
): Promise<Row[]> {
  const a = await conversationForBff(d, who, conversationId, "project:update");
  const store = bffStore(d.db);
  const valid = await store.projectTagIds(a.conversation.project_id, [
    ...new Set(requested.filter(Boolean)),
  ]);
  const existing = await store.tagRows([conversationId]);
  const current = new Set(existing.map((r) => r.tag_id).filter((t): t is string => Boolean(t)));
  const remove = existing.filter((r) => r.tag_id && !valid.has(r.tag_id)).map((r) => r.id);
  await store.deleteTagLinks(remove);
  for (const tagId of valid) if (!current.has(tagId)) await store.addTagLink(conversationId, tagId);
  return (await store.tagRows([conversationId])).map((t) => tagRow(t, true));
}

/**
 * What a final pass would improve for this conversation. A deployment with one provider
 * answers with its profile, as it always has; with several, the conversation's own provider
 * is asked, since the pass that runs is the one the conversation's start record and its
 * project's setting resolve to, and a provider that improves nothing never queues one.
 */
async function improvesFor(d: AudioDeps, conversationId: string) {
  if (d.speech && Object.keys(d.speech.kits).length > 1)
    return (await improvesOf(d.speech, conversationId)) ?? d.settings.improves;
  return d.settings.improves;
}

// A signed link outlives an hour of listening to the transcript.
const PLAYER_URL_S = 3 * 3600;

/**
 * The final transcript for the dashboard: its text, its timed sentences and a link to the
 * one merged file the player streams (range requests are the bucket's). Locked conversations
 * get neither text nor audio, as their chunks do. An anonymised conversation gets text only:
 * redaction ran on the text and the audio still holds the names.
 */
export async function finalTranscript(d: AudioDeps, who: Signed, conversationId: string) {
  const a = await conversationForBff(d, who, conversationId);
  const store = bffStore(d.db);
  const { locked } = conversationLock(
    a.conversation as unknown as Row,
    a.project.tier,
    await activeFor(store, a.project),
  );
  const record = await store.recordTranscript(conversationId);
  if (!record) {
    // Is a final transcript on its way? The conversation's provider improves this kind of
    // conversation, it has audio, and it is not so old that the job has long since given up (a
    // conversation it failed on must not say "draft" forever).
    const fresh =
      !a.conversation.is_finished ||
      d.now().getTime() - new Date(a.conversation.created_at ?? 0).getTime() < 24 * 3600_000;
    const improves = await improvesFor(d, conversationId);
    const expected =
      Boolean(a.conversation.source === UPLOAD_SOURCE ? improves?.uploads : improves?.recordings) &&
      fresh &&
      !a.conversation.audio_deleted_at &&
      (await store.hasAudio(conversationId)) &&
      !(await store.finalGaveUp(conversationId));
    return { available: false as const, expected };
  }
  if (locked) return { available: true as const, locked: true as const };
  const anonymised = Boolean(a.conversation.is_anonymized);
  const merged = a.conversation.merged_audio_path;
  const playable =
    !anonymised && Boolean(merged?.startsWith("http")) && Array.isArray(record.sentences);
  return {
    available: true as const,
    locked: false as const,
    provider: record.provider,
    model: record.model,
    text: record.text,
    sentences: anonymised ? [] : (record.sentences ?? []),
    audio_url: playable
      ? d.audio.presignDownload(d.audioUrls.keyOf(merged as string), {
          expiresInSeconds: PLAYER_URL_S,
        })
      : null,
  };
}
