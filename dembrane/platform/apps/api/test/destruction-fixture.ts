import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AudioUrls } from "@dembrane/conversations";
import { newId } from "@dembrane/core";
import type { connect } from "@dembrane/db";
import { FilesystemStorage } from "@dembrane/storage";

/**
 * Invented organisations with a row in every table that can hold a conversation's, project's
 * or workspace's id, and an object under every storage path the pipeline writes. Written as
 * plain SQL so a table's real constraints and triggers apply.
 */
export type Sql = ReturnType<typeof connect>;

export function stores() {
  const root = mkdtempSync(join(tmpdir(), "echo-destruction-"));
  const audio = new FilesystemStorage(join(root, "audio"), "http://api.test", "/_local-audio");
  const files = new FilesystemStorage(join(root, "files"), "http://api.test");
  const audioPaths = new AudioUrls("http://api.test/_local-audio", "local");
  return { root, audio, files, audioPaths };
}
export type Stores = ReturnType<typeof stores>;

const json = (v: unknown) => JSON.stringify(v);
export const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

export interface Person {
  readonly directusUserId: string;
  readonly appUserId: string;
  readonly isStaff: false;
}

export async function person(sql: Sql, name: string): Promise<Person> {
  const p = { directusUserId: newId(), appUserId: newId(), isStaff: false as const };
  const email = `${name.toLowerCase().replaceAll(" ", ".")}@voorbeeldstad.example`;
  await sql`insert into directus_users (id, email) values (${p.directusUserId}, ${email})`;
  await sql`insert into app_user (id, directus_user_id, email, display_name)
    values (${p.appUserId}, ${p.directusUserId}, ${email}, ${name})`;
  return p;
}

export interface Org {
  readonly org: string;
  readonly workspace: string;
  readonly billing: string;
  readonly logo: string;
}

/** An organisation with one paid workspace; `people` map to their role in both. */
export async function organisation(
  sql: Sql,
  s: Stores,
  name: string,
  people: readonly [Person, string][],
): Promise<Org> {
  const o = { org: newId(), workspace: newId(), billing: newId(), logo: newId() };
  await sql`insert into org (id, name) values (${o.org}, ${name})`;
  await sql`insert into billing_account (id, org_id, tier) values
    (${o.billing}, null, 'changemaker')`;
  await sql`insert into directus_files (id, storage, filename_disk, filename_download)
    values (${o.logo}, 'local', ${`${o.logo}.png`}, 'logo.png')`;
  await s.files.put(`${o.logo}.png`, "logo");
  await sql`insert into workspace (id, org_id, name, billing_account_id, logo_url, created_at)
    values (${o.workspace}, ${o.org}, ${`${name} team`}, ${o.billing}, ${o.logo}, ${ago(90)})`;
  await sql`update billing_account set workspace_id = ${o.workspace} where id = ${o.billing}`;
  await sql`insert into free_usage (billing_account_id, period_start, key, amount)
    values (${o.billing}, ${ago(30)}, 'audio_seconds', 60)`;
  for (const [p, role] of people) {
    await sql`insert into org_membership (id, org_id, user_id, role)
      values (${newId()}, ${o.org}, ${p.appUserId}, ${role})`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${newId()}, ${o.workspace}, ${p.appUserId}, ${role}, 'direct')`;
  }
  return o;
}

export async function project(sql: Sql, workspaceId: string, owner: Person, name: string) {
  const id = newId();
  await sql`insert into project (id, name, workspace_id, directus_user_id,
      is_conversation_allowed, language, created_at, updated_at)
    values (${id}, ${name}, ${workspaceId}, ${owner.directusUserId}, true, 'nl', ${ago(60)},
      ${ago(60)})`;
  return id;
}

export interface Conversation {
  readonly id: string;
  readonly chunks: string[];
  /** Object keys written for it. */
  readonly keys: string[];
  readonly merged: string;
}

/** A recorded, transcribed conversation as the pipeline leaves it, with every derived row. */
export async function conversation(
  sql: Sql,
  s: Stores,
  projectId: string,
  o: { title?: string; recordedDaysAgo?: number } = {},
): Promise<Conversation> {
  const id = newId();
  const [a, b] = [newId(), newId()];
  const created = ago(o.recordedDaysAgo ?? 40);
  const merged = `audio-conversations/merged-${id}-run1.mp3`;
  const keys = [
    `conversation/${id}/chunks/${a}-opname.webm`,
    `conversation/${id}/chunks/${a}-opname.mp3`,
    `chunks/${id}/${b}_0-of-2.mp3`,
    merged,
    // Left behind by earlier runs: no row names these.
    `conversation/${id}/probe`,
    `audio-conversations/merged-${id}-run0.mp3`,
    `final/${id}/abc123/0.mp3`,
    `retry/chunk-${a}/0-100.mp3`,
    `retry/final-final-${id}-abc123-0.mp3/0-100.mp3`,
  ];
  for (const k of keys) await s.audio.put(k, `audio ${k}`);
  await sql`insert into conversation (id, project_id, title, participant_name, participant_email,
      summary, merged_transcript, duration, merged_audio_path, created_at, updated_at)
    values (${id}, ${projectId}, ${o.title ?? "Over de nieuwe kade"}, 'Piet Voorbeeld',
      'piet@voorbeeld.example', 'Piet wil bomen op de kade.', 'Ik wil bomen op de kade.', 95,
      ${s.audioPaths.fileUrl(merged)}, ${created}, ${created})`;
  for (const [chunk, key] of [
    [a, keys[1]],
    [b, keys[2]],
  ] as const)
    await sql`insert into conversation_chunk (id, conversation_id, timestamp, path, transcript,
        detected_language, created_at)
      values (${chunk}, ${id}, ${created}, ${s.audioPaths.fileUrl(key as string)},
        'Ik wil bomen op de kade.', 'nl', ${created})`;
  await sql`insert into conversation_final_transcript (conversation_id, provider, chunk_hash, text)
    values (${id}, 'whisper', 'abc123', 'Ik wil bomen op de kade.')`;
  await sql`insert into conversation_transcribe_retry (conversation_id, stage)
    values (${id}, 'final')`;
  await sql`insert into conversation_artifact (id, conversation_id, key, content, approved_at)
    values (${newId()}, ${id}, 'actions', 'Bomen planten', ${created})`;
  await sql`insert into conversation_reply (id, conversation_id, reply, content_text)
    values (${newId()}, ${id}, ${id}, 'Dank je')`;
  const tag = newId();
  await sql`insert into project_tag (id, project_id, text) values (${tag}, ${projectId}, 'Kade')`;
  await sql`insert into conversation_project_tag (conversation_id, project_tag_id)
    values (${id}, ${tag})`;
  const [status] = await sql`insert into processing_status (conversation_id, event, timestamp)
    values (${id}, 'summarised', ${created}) returning id`;
  await sql`insert into processing_status (conversation_chunk_id, parent, event, timestamp)
    values (${a}, ${status?.id as number}, 'transcribed', ${created})`;
  await sql`insert into project_report_notification_participants (id, conversation_id, project_id,
      email, email_opt_in)
    values (${newId()}, ${id}, ${projectId}, 'piet@voorbeeld.example', true)`;
  return { id, chunks: [a, b], keys, merged };
}

export interface Derived {
  readonly chatOnly: string;
  readonly chatBoth: string;
  readonly report: string;
  readonly draft: string;
  readonly early: string;
  readonly ownScope: string;
  readonly ownObject: string;
  readonly ownEmbedding: string;
  readonly embedding: string;
  readonly tensionRevision: string;
  readonly snapshot: string;
  readonly mapResult: string;
  readonly popcornLoop: string;
  readonly canvasLoop: string;
  readonly scope: string;
  readonly run: string;
}

/**
 * Everything made from conversation `c` in its project, next to things that also drew on
 * `other`, and the rows elsewhere that merely mention it.
 */
export async function derived(
  sql: Sql,
  o: { org: Org; projectId: string; owner: Person; c: Conversation; other: Conversation },
): Promise<Derived> {
  const { c, other, projectId, owner } = o;
  const now = ago(30);
  const chat = async (conversations: readonly Conversation[]) => {
    const id = newId();
    await sql`insert into project_chat (id, project_id, name, date_created, user_created)
      values (${id}, ${projectId}, 'Vraag', ${now}, ${owner.directusUserId})`;
    for (const conv of conversations) {
      await sql`insert into project_chat_conversation (project_chat_id, conversation_id)
        values (${id}, ${conv.id})`;
      const message = newId();
      await sql`insert into project_chat_message (id, project_chat_id, message_from, text,
          date_created)
        values (${message}, ${id}, 'assistant', ${`Bron: [conversation_id:${conv.id}] bomen`},
          ${now})`;
      await sql`insert into project_chat_message_conversation (project_chat_message_id,
          conversation_id) values (${message}, ${conv.id})`;
      await sql`insert into project_chat_message_conversation_1 (project_chat_message_id,
          conversation_id) values (${message}, ${conv.id})`;
      await sql`insert into model_response_feedback (id, project_id, target_id, target_type, rating,
          response_snapshot)
        values (${newId()}, ${projectId}, ${message}, 'message', 'up', 'bomen')`;
    }
    const run = newId();
    await sql`insert into project_agentic_run (id, project_chat_id, project_id, latest_output)
      values (${run}, ${id}, ${projectId}, ${`Uit gesprek ${c.id}`})`;
    await sql`insert into project_agentic_run_event (project_agentic_run_id, seq, event_type,
        payload)
      values (${run}, 1, 'tool', ${json({ conversation_id: c.id, text: "bomen" })}::text::json)`;
    return id;
  };
  const chatOnly = await chat([c]);
  const chatBoth = await chat([c, other]);

  const report = async (kind: string, content: string | null) => {
    const [r] = await sql`insert into project_report (project_id, kind, content, status,
        date_created, date_updated)
      values (${projectId}, ${kind}, ${content}, 'published', ${now}, ${now}) returning id`;
    await sql`insert into project_report_metric (project_report_id, type)
      values (${r?.id as string}, 'view')`;
    return String(r?.id);
  };
  const written = await report(
    "report",
    `# Rapport\nBewoners willen [bomen](https://app.example/conversations/${c.id}) en fietsen. `.concat(
      `[conversation_id:${c.id}]`,
    ),
  );
  const draft = await report("report", null);
  // Written before the conversation existed; edited long after.
  const [early] = await sql`insert into project_report (project_id, kind, content, status,
      date_created, date_updated)
    values (${projectId}, 'report', '# Eerder', 'published', ${ago(55)}, ${ago(1)})
    returning id`;

  const loop = async (kind: "popcorn" | "canvas") => {
    const reportId = await report(kind, null);
    const id = newId();
    const state = {
      version: 2,
      run: 1,
      order: [c.id, other.id],
      conversations: { [c.id]: { items: ["bomen"] }, [other.id]: { items: ["fietsen"] } },
      quotes: [
        { id: "q1", transcript: c.id, text: "bomen" },
        { id: "q2", transcript: other.id, text: "fietsen" },
      ],
      analysis: { tensions: { tensions: [] } },
    };
    await sql`insert into agent_loop (id, project_id, report_id, name, status, expires_at,
        popcorn_state, canvas_quotes_ledger)
      values (${id}, ${projectId}, ${reportId}, ${kind}, 'paused', ${ago(-30)},
        ${kind === "popcorn" ? json(state) : null}::text::json,
        ${kind === "canvas" ? json([{ conversation_id: c.id, quote: "bomen" }]) : null}::text::json)`;
    await sql`insert into popcorn_tensions_cache (loop_id, cache)
      values (${id}, ${json({ checked: [c.id] })}::text::jsonb)`;
    await sql`insert into agent_loop_run (id, loop_id, status, detail)
      values (${newId()}, ${id}, 'ok', ${`read ${c.id}`})`;
    await sql`insert into canvas_generation (id, report_id, content_html, created_at)
      values (${newId()}, ${reportId}, '<p>bomen</p>', ${now})`;
    await sql`insert into canvas_config_revision (id, report_id, gather_spec)
      values (${newId()}, ${reportId}, ${json({ conversation_ids: [c.id] })}::text::json)`;
    return id;
  };
  const popcornLoop = await loop("popcorn");
  const canvasLoop = await loop("canvas");

  // Analysis: a producer scope with a run, step, object and revision; a view with a snapshot.
  const [scope, view, run, object, object2, revision, revision2, snapshot, embedding] = Array.from(
    { length: 9 },
    newId,
  ) as [string, string, string, string, string, string, string, string, string];
  const [own, ownRun, ownObject, ownRevision, tension, tensionRevision, ownEmbedding, mapResult] =
    Array.from({ length: 8 }, newId) as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
  await sql`insert into analysis_scope (id, project_id, kind, recipe_id, scope_key, writer)
    values (${scope}, ${projectId}, 'producer', 'tensions', 'project', 'analysis')`;
  await sql`insert into analysis_scope (id, project_id, kind, view_id, scope_key, writer)
    values (${view}, ${projectId}, 'view', 'map', 'project', 'analysis')`;
  await sql`insert into analysis_run (id, project_id, scope_id, recipe_id, mode, status,
      request_order, definition, input_manifest, output_manifest, hash_version, idempotency_key,
      recipe_version, request_fingerprint)
    values (${run}, ${projectId}, ${scope}, 'tensions', 'refresh', 'ready', 1, '{}',
      ${json({ sources: [{ conversationId: c.id }, { conversationId: other.id }] })}::text::json,
      '{}', 'c14n-v1', ${run}, '1', 'f')`;
  await sql`update analysis_run set created_at = ${now}, completed_at = ${now}
    where id = ${run}`;
  await sql`insert into analysis_step (id, project_id, run_id, step_key, kind, status, output,
      hash_version, attempt, cache_key, step_version)
    values (${newId()}, ${projectId}, ${run}, ${`extract:${c.id}`}, 'model', 'completed',
      ${json({ quote: "bomen" })}::text::json, 'c14n-v1', 1, 'k', '1')`;
  for (const [obj, rev, conv] of [
    [object, revision, c.id],
    [object2, revision2, other.id],
  ] as const) {
    await sql`insert into analysis_object (id, project_id, scope_id, type, lineage_key)
      values (${obj}, ${projectId}, ${scope}, 'argument', ${obj})`;
    await sql`insert into analysis_object_revision (id, object_id, project_id, type,
        revision_number, schema_version, origin, status, published_at, payload, provenance,
        embedding_refs, hash_version, run_id, content_hash)
      values (${rev}, ${obj}, ${projectId}, 'argument', 1, 1, 'generated', 'published', ${now},
        ${json({ conversationId: conv })}::text::json,
        ${json({ runId: run, recipeId: "popcorn" })}::text::json,
        ${json([{ embeddingId: embedding }])}::text::json, 'c14n-v1', ${run}, 'h')`;
    await sql`update analysis_object set current_revision_id = ${rev} where id = ${obj}`;
  }
  await sql`insert into analysis_relation (id, project_id, from_object_id, from_revision_id,
      to_object_id, to_revision_id, type, basis, status, hash_version, run_id, content_hash)
    values (${newId()}, ${projectId}, ${object}, ${revision}, ${object2}, ${revision2}, 'supports',
      'extracted', 'published', 'c14n-v1', ${run}, 'h')`;
  await sql`insert into analysis_feedback (id, project_id, object_id, revision_id, actor_id,
      rating, tags)
    values (${newId()}, ${projectId}, ${object}, ${revision}, 'a', 'up', '[]')`;
  await sql`update analysis_scope set current_run_id = ${run} where id = ${scope}`;
  // A finding that quotes both conversations.
  await sql`insert into analysis_object (id, project_id, scope_id, type, lineage_key)
    values (${tension}, ${projectId}, ${scope}, 'tension', ${tension})`;
  await sql`insert into analysis_object_revision (id, object_id, project_id, type,
      revision_number, schema_version, origin, status, published_at, payload, provenance,
      hash_version, run_id, content_hash)
    values (${tensionRevision}, ${tension}, ${projectId}, 'tension', 1, 1, 'generated',
      'published', ${now}, ${json({
        knot: "Groen of ruimte",
        quotes: [
          { text: "bomen", conversationId: c.id, pole: "A" },
          { text: "fietsen", conversationId: other.id, pole: "B" },
        ],
        evidence: [
          { conversationId: c.id, quotes: ["bomen"] },
          { conversationId: other.id, quotes: ["fietsen"] },
        ],
      })}::text::json,
      ${json({ runId: run, recipeId: "tensions" })}::text::json, 'c14n-v1', ${run}, 'h')`;
  await sql`update analysis_object set current_revision_id = ${tensionRevision}
    where id = ${tension}`;
  // What read this conversation alone.
  await sql`insert into analysis_scope (id, project_id, kind, recipe_id, scope_key, writer)
    values (${own}, ${projectId}, 'producer', 'popcorn', ${`conversation:${c.id}`}, 'analysis')`;
  await sql`insert into analysis_run (id, project_id, scope_id, recipe_id, mode, status,
      request_order, definition, input_manifest, output_manifest, hash_version, idempotency_key,
      recipe_version, request_fingerprint, created_at, completed_at)
    values (${ownRun}, ${projectId}, ${own}, 'popcorn', 'refresh', 'ready', 1, '{}',
      ${json({ conversation: { conversationId: c.id } })}::text::json, '{}', 'c14n-v1',
      ${ownRun}, '1', 'f', ${now}, ${now})`;
  await sql`insert into map_embedding (id, project_id, dims, embedding, config_key, input_hash,
      model) values (${ownEmbedding}, ${projectId}, 3, '[3,2,1]', 'k', 'i', 'm')`;
  await sql`insert into analysis_object (id, project_id, scope_id, type, lineage_key)
    values (${ownObject}, ${projectId}, ${own}, 'popcorn', ${`${c.id}:bomen`})`;
  await sql`insert into analysis_object_revision (id, object_id, project_id, type,
      revision_number, schema_version, origin, status, published_at, payload, provenance,
      embedding_refs, hash_version, run_id, content_hash)
    values (${ownRevision}, ${ownObject}, ${projectId}, 'popcorn', 1, 1, 'generated',
      'published', ${now}, ${json({ phrase: "bomen" })}::text::json,
      ${json({ runId: ownRun, recipeId: "popcorn" })}::text::json,
      ${json({ embeddingId: ownEmbedding })}::text::json, 'c14n-v1', ${ownRun}, 'h')`;
  await sql`update analysis_object set current_revision_id = ${ownRevision}
    where id = ${ownObject}`;
  await sql`update analysis_scope set current_run_id = ${ownRun} where id = ${own}`;
  await sql`insert into analysis_snapshot (id, project_id, scope_id, view_id, manifest,
      hash_version, manifest_version, content_hash)
    values (${snapshot}, ${projectId}, ${view}, 'map',
      ${json({
        producers: [
          { recipeId: "tensions", scopeKey: "project", scopeId: scope, runId: run },
          { recipeId: "popcorn", scopeKey: `conversation:${c.id}`, scopeId: own, runId: ownRun },
        ],
        objects: [
          { objectId: tension, revisionId: tensionRevision, type: "tension" },
          { objectId: ownObject, revisionId: ownRevision, type: "popcorn" },
        ],
      })}::text::json, 'c14n-v1', 1, 'h')`;
  await sql`update analysis_scope set current_snapshot_id = ${snapshot} where id = ${view}`;
  await sql`insert into analysis_outbox (id, project_id, scope_id, run_id, snapshot_id, sequence,
      status, payload, event_type)
    values (${newId()}, ${projectId}, ${scope}, ${run}, ${snapshot}, 1, 'delivered',
      ${json({ conversationId: c.id })}::text::json, 'run')`;
  await sql`insert into analysis_request_key (id, project_id, run_id, scope_id, idempotency_key,
      mode) values (${newId()}, ${projectId}, ${run}, ${scope}, 'k', 'refresh')`;
  await sql`insert into analysis_last_opened (id, project_id, user_id, opened_at)
    values (${newId()}, ${projectId}, ${owner.appUserId}, ${now})`;
  await sql`insert into map_result (id, project_id, snapshot_id, manifest, manifest_version,
      recipe_version, status, created_at)
    values (${mapResult}, ${projectId}, ${snapshot},
      ${json({ nodes: [{ conversationId: c.id }, { conversationId: other.id }] })}::text::json, 1,
      '1', 'ready', ${now})`;
  await sql`insert into map_group (id, project_id, snapshot_id, selection_key, members, status,
      title) values (${newId()}, ${projectId}, ${snapshot}, 'k', '[]', 'ready', 'Groen')`;
  await sql`insert into map_fact_check (id, project_id, statement, claim_key, status)
    values (${newId()}, ${projectId}, 'Er komen bomen', 'k', 'done')`;
  await sql`insert into map_embedding (id, project_id, dims, embedding, config_key, input_hash,
      model) values (${embedding}, ${projectId}, 3, '[1,2,3]', 'k', 'h', 'm')`;

  // Rows that only mention it.
  const mention = json({ conversation_id: c.id });
  await sql`insert into notification (id, audience_user_id, ref_conversation_id, params, message,
      event_code, title)
    values (${newId()}, ${owner.appUserId}, ${c.id}, ${mention}::text::json, 'Klaar', 'X', 'T')`;
  await sql`insert into notification (id, audience_user_id, params, event_code, title)
    values (${newId()}, ${owner.appUserId}, ${mention}::text::json, 'X', 'T')`;
  await sql`insert into platform_presence (kind, key, scope, data, expires_at) values
    ('liveness', ${c.id}, '', null, ${ago(-1)}),
    ('visitor_link', ${newId()}, '', ${json(c.id)}::text::jsonb, ${ago(-1)})`;
  await sql`insert into platform_rate_limit (key, count, reset_at)
    values (${`upload_url:${c.id}`}, 1, ${ago(-1)})`;
  await sql`insert into scheduled_task (id, task_type, payload, scheduled_at)
    values (${newId()}, 'later', ${mention}::text::json, ${ago(-1)})`;
  await sql`insert into support_request (id, project_id, workspace_id, message, page_context)
    values (${newId()}, ${projectId}, ${o.org.workspace}, 'Help',
      ${`/conversation/${c.id}`})`;
  await sql`insert into staff_audit_event (id, staff_user_id, permission, action, target_type,
      target_id, detail)
    values (${newId()}, ${newId()}, 'staff:support', 'look', 'conversation', ${c.id},
      ${mention}::text::json)`;
  await sql`insert into support_access_event (id, workspace_id, created_at, params, event_code)
    values (${newId()}, ${o.org.workspace}, ${now}, ${mention}::text::json, 'X')`;
  const [activity] = await sql`insert into directus_activity (action, collection, item)
    values ('create', 'conversation', ${c.id}) returning id`;
  await sql`insert into directus_revisions (activity, collection, item, data)
    values (${activity?.id as number}, 'conversation', ${c.id},
      ${json({ id: c.id, merged_transcript: "bomen" })}::text::json)`;
  await sql`insert into directus_revisions (activity, collection, item, data)
    values (${activity?.id as number}, 'conversation_chunk', ${c.chunks[0] as string},
      ${json({ conversation_id: c.id })}::text::json)`;
  await sql`insert into agent_memory (id, project_id, workspace_id, content)
    values (${newId()}, ${projectId}, ${o.org.workspace}, ${`Zie ${c.id}`})`;
  await sql`insert into agent_insight (id, project_id, workspace_id, content, kind)
    values (${newId()}, ${projectId}, ${o.org.workspace}, 'Bewoners willen bomen', 'finding')`;
  await sql`insert into usage_insight (id, project_id, workspace_id, summary)
    values (${newId()}, ${projectId}, ${o.org.workspace}, 'Vraag over bomen')`;

  // Queued and finished work in the queue's own tables.
  for (const [workflow, input] of [
    [`conversations.finalize:${c.id}:1`, { conversationId: c.id }],
    [`conversations.chunk:${c.chunks[0]}`, { chunkId: c.chunks[0] }],
  ] as const) {
    await sql`insert into dbos.workflow_status (workflow_uuid, status, name, inputs)
      values (${workflow}, 'SUCCESS', 'x', ${json(input)})`;
    await sql`insert into dbos.operation_outputs (workflow_uuid, function_id, function_name,
        output) values (${workflow}, 0, 'transcribe', ${json({ text: "bomen" })})`;
  }
  return {
    chatOnly,
    chatBoth,
    report: written,
    draft,
    early: String(early?.id),
    popcornLoop,
    canvasLoop,
    scope,
    run,
    ownScope: own,
    ownObject,
    ownEmbedding,
    embedding,
    tensionRevision,
    snapshot,
    mapResult,
  };
}

/** Rows that name only a project or a workspace. */
export async function projectExtras(
  sql: Sql,
  o: { org: Org; projectId: string; owner: Person; elsewhere: string },
) {
  const { projectId, owner } = o;
  const w = o.org.workspace;
  await sql`insert into project_webhook (id, project_id, url)
    values (${newId()}, ${projectId}, 'https://voorbeeld.example/hook')`;
  const topic = `custom-${newId()}`;
  await sql`insert into verification_topic (key, project_id, prompt)
    values (${topic}, ${projectId}, 'p')`;
  await sql`insert into verification_topic_translations (verification_topic_key, label)
    values (${topic}, 'Onderwerp')`;
  await sql`insert into project_goal_revision (id, project_id, content, set_by)
    values (${newId()}, ${projectId}, 'Doel', 'host')`;
  await sql`insert into project_membership (id, project_id, user_id)
    values (${newId()}, ${projectId}, ${owner.appUserId})`;
  await sql`insert into workspace_invite (id, workspace_id, project_id, expires_at, email, role)
    values (${newId()}, ${w}, ${projectId}, ${ago(-5)}, 'new@voorbeeld.example', 'member')`;
  await sql`insert into host_milestone (directus_user_id, project_id, milestone)
    values (${owner.directusUserId}, ${projectId}, ${`m-${projectId.slice(0, 8)}`})`;
  await sql`update billing_account set recording_project_id = ${projectId}
    where id = ${o.org.billing}`;
  await sql`insert into model_call (started_at, service, model_group, model, kind, status,
      attempt, ms, project_id, billing_account_id)
    values (${ago(1)}, 's', 'g', 'm', 'text', 'ok', 1, 1, ${projectId}, ${o.org.billing})`;
  await sql`update project set move_history =
      ${json([{ from_workspace_id: w, project_id: projectId }])}::text::json
    where id = ${o.elsewhere}`;
  const methodology = newId();
  await sql`insert into methodology (id, workspace_id, name) values (${methodology}, ${w}, 'M')`;
  await sql`insert into methodology_version (id, methodology_id, content)
    values (${newId()}, ${methodology}, '{}')`;
  await sql`insert into prompt_template (id, workspace_id, title)
    values (${newId()}, ${w}, 'T')`;
  await sql`insert into access_request (id, workspace_id, user_id)
    values (${newId()}, ${w}, ${owner.appUserId})`;
  await sql`insert into pricing_configuration (id, workspace_id, project_id, config_session_id)
    values (${newId()}, ${w}, ${projectId}, ${newId()})`;
  await sql`insert into account_demo (id, org_id, slug, status, created_by, input, steps, seed)
    values (${newId()}, ${o.org.org}, ${`d-${newId()}`}, 'draft', ${owner.directusUserId},
      '{}', '[]',
      ${json({ workspace_id: w, project_id: projectId })}::text::json)`;
  await sql`insert into notification (id, audience_user_id, ref_workspace_id, ref_project_id,
      event_code, title)
    values (${newId()}, ${owner.appUserId}, ${w}, ${projectId}, 'X', 'T')`;
}

/**
 * Every place a database row names one of the ids, destruction records and the audit trail
 * aside: the trail keeps identifiers on purpose and refuses every update and delete.
 */
export async function tablesNaming(sql: Sql, ids: readonly string[]): Promise<string[]> {
  const columns = await sql<{ table: string; columns: string[] }[]>`
    select c.table_schema || '.' || c.table_name as "table",
      array_agg(c.column_name::text) as columns
    from information_schema.columns c
    join information_schema.tables t using (table_schema, table_name)
    where t.table_type = 'BASE TABLE' and c.table_schema in ('public', 'dbos')
      and c.data_type in ('uuid', 'text', 'character varying', 'character', 'json', 'jsonb',
        'ARRAY')
      and c.table_name not in ('destruction_record', 'audit_event')
    group by 1`;
  const found: string[] = [];
  const pattern = ids.join("|");
  for (const t of columns) {
    // One pass per table, one flag per column.
    const flags = t.columns
      .map((c) => `coalesce(bool_or("${c}"::text ~ $1), false) as "${c}"`)
      .join(", ");
    const [schema, table] = t.table.split(".") as [string, string];
    const [row] = await sql.unsafe(`select ${flags} from "${schema}"."${table}"`, [pattern]);
    for (const c of t.columns) if (row?.[c]) found.push(`${table}.${c}`);
  }
  return found.sort();
}

/** Every stored object whose key names one of the ids. */
export async function objectsNaming(
  store: FilesystemStorage,
  ids: readonly string[],
): Promise<string[]> {
  const found: string[] = [];
  for await (const o of store.list("")) if (ids.some((i) => o.key.includes(i))) found.push(o.key);
  return found.sort();
}
