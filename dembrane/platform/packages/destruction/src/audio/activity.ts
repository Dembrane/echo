import type { Sql } from "../sql";

/**
 * What counts as activity on a project, in one place: the latest of a new recording or
 * upload, a person editing, restoring, listening to or downloading something in it, a
 * participant finishing or approving an outcome, a chat message a person wrote, or a report.
 * Background work does not count. Where the data cannot tell a person from a job it counts,
 * so that audio is kept rather than deleted.
 */

/**
 * Actions on the audit trail that are work on a project. Looking, previewing and exporting
 * are not, and neither is keeping the audio or undoing that: undoing starts a new notice.
 */
export const ACTIVITY_ACTIONS: readonly string[] = [
  "analysis.feedback_remove",
  "analysis.feedback_save",
  "analysis.item_membership_change",
  "analysis.item_rollback",
  "analysis.item_update",
  "analysis.run_cancel",
  "analysis.run_start",
  "assistant.insight_dismiss",
  "assistant.insight_retract",
  "assistant.insight_save",
  "assistant.insight_update",
  "assistant.memory_delete",
  "assistant.memory_save",
  "assistant.memory_update",
  "assistant.message_send",
  "assistant.run_start",
  "assistant.run_stop",
  "audio.download",
  "canvas.create",
  "canvas.item_add",
  "canvas.item_remove",
  "canvas.live_change",
  "canvas.refresh",
  "canvas.schedule_change",
  "canvas.update",
  "chat.context_add",
  "chat.context_remove",
  "chat.conversations_lock",
  "chat.create",
  "chat.delete",
  "chat.message_save",
  "chat.message_send",
  "chat.mode_set",
  "chat.update",
  "conversation.bulk_delete",
  "conversation.delete",
  "conversation.finish",
  "conversation.generate_title",
  "conversation.move",
  "conversation.recording_part_delete",
  "conversation.reply_request",
  "conversation.retranscribe",
  "conversation.start",
  "conversation.summarize",
  "conversation.tag_change",
  "conversation.text_submit",
  "conversation.update",
  "deletion.bulk_restore",
  "deletion.restore",
  "map.fact_check_cancel",
  "map.fact_check_start",
  "map.generate",
  "map.groups_create",
  "map.title_suggest",
  "popcorn.create",
  "popcorn.demo_create",
  "popcorn.live_change",
  "popcorn.live_extend",
  "popcorn.live_start",
  "popcorn.live_stop",
  "popcorn.refresh",
  "popcorn.rerun",
  "popcorn.settings_change",
  "presentation.activity_prepare",
  "presentation.create",
  "presentation.draft_change",
  "presentation.opening_change",
  "presentation.publish",
  "presentation.results_adopt",
  "presentation.start",
  "presentation.translate",
  "project.ai_provider_change",
  "project.clone",
  "project.create",
  "project.goal_change",
  "project.member_add",
  "project.member_remove",
  "project.move",
  "project.pin_change",
  "project.recording_change",
  "project.setup_digest",
  "project.setup_suggest",
  "project.share_gate_confirm",
  "project.tags_change",
  "project.update",
  "project.visibility_change",
  "report.create",
  "report.delete",
  "report.schedule_cancel",
  "report.update",
  "tag.create",
  "tag.delete",
  "tag.reorder",
  "tag.update",
  "verify.artifact_generate",
  "verify.artifact_update",
  "verify.topic_create",
  "verify.topic_delete",
  "verify.topic_update",
  "webhook.create",
  "webhook.delete",
  "webhook.test",
  "webhook.update",
  "workspace.restore",
];

/** The actions that are work on a project when a participant takes them. */
const PARTICIPANT_ACTIONS: readonly string[] = [
  "conversation.finish",
  "conversation.start",
  "conversation.text_submit",
  "verify.artifact_generate",
  "verify.artifact_update",
];

/** Actions on a project that are not work on it: looking, previewing, keeping its audio. */
export const NOT_ACTIVITY_ACTIONS: readonly string[] = [
  "analysis.results_opened",
  "analysis.view",
  "assistant.view",
  "canvas.preview",
  "canvas.view",
  "chat.view",
  "conversation.list_view",
  "conversation.summary_view",
  "map.view",
  "popcorn.view",
  "presentation.view",
  "report.view",
  "verify.view",
  "project.audio_keep",
  "project.audio_keep_undo",
  "project.delete",
  "project.portal_preview",
  "report.subscribe",
  "report.unsubscribe",
];

/**
 * The last day of activity of each project, as a moment. `projects` selects the ids asked
 * about. Read at the moment of each decision, never cached: a step acts only on what is
 * true then.
 */
export async function lastActivity(
  sql: Sql,
  projectIds: readonly string[],
): Promise<Map<string, Date>> {
  if (!projectIds.length) return new Map();
  const ids = projectIds as string[];
  // A database that does not keep a trail yet has only the rows to go by.
  const [has] = await sql<{ trail: boolean }[]>`
    select to_regclass('public.audit_event') is not null as trail`;
  const trail = has?.trail ?? false;
  const rows = await sql<{ id: string; at: string | null }[]>`
    with p as (select id, created_at, updated_at from project where id = any(${ids}::uuid[])),
    c as (select id, project_id, created_at, updated_at, deleted_at, recording_started_at,
        move_history from conversation where project_id = any(${ids}::uuid[])),
    -- Before the audit trail began, an edit of a conversation can only be seen on the row,
    -- which jobs write too. After it, a person's edit is on the trail.
    trail as (select ${
      trail
        ? sql`(select occurred_at from audit_event order by seq limit 1)`
        : sql`null::timestamptz`
    } as since),
    seen (project_id, at) as (
      select id, greatest(created_at, updated_at) from p
      union all
      select project_id, greatest(created_at, recording_started_at, deleted_at) from c
      union all
      select c.project_id, max(k.created_at) from conversation_chunk k
        join c on c.id = k.conversation_id group by c.project_id
      union all
      select c.project_id, c.updated_at from c, trail
        where trail.since is null or c.updated_at < trail.since
      union all
      select c.project_id, (move ->> 'at')::timestamptz from c
        cross join lateral jsonb_array_elements(case
          when jsonb_typeof(c.move_history::jsonb) = 'array' then c.move_history::jsonb
          else '[]'::jsonb end) as move
        where move ->> 'at' is not null
      union all
      select t.project_id, max(m.date_created) from project_chat_message m
        join project_chat t on t.id = m.project_chat_id
        where t.project_id = any(${ids}::uuid[]) and lower(m.message_from) = 'user'
        group by t.project_id
      union all
      select project_id, max(date_created) from project_report
        where project_id = any(${ids}::uuid[]) group by project_id
      union all
      select c.project_id, max(a.approved_at) from conversation_artifact a
        join c on c.id = a.conversation_id group by c.project_id
      union all
      select project_id, max(updated_at) from project_tag
        where project_id = any(${ids}::uuid[]) group by project_id
      ${
        trail
          ? sql`union all
            select project_id, max(occurred_at) from audit_event
            where project_id = any(${ids}::uuid[]) and result = 'ok'
              and ((actor_kind in ('user', 'staff', 'agent')
                  and action = any(${ACTIVITY_ACTIONS as string[]}::text[]))
                or (actor_kind = 'participant'
                  and action = any(${PARTICIPANT_ACTIONS as string[]}::text[])))
            group by project_id`
          : sql``
      }
    )
    select project_id as id, max(at) as at from seen
    where project_id = any(${ids}::uuid[]) group by project_id`;
  return new Map(rows.filter((r) => r.at).map((r) => [r.id, new Date(r.at as string)]));
}
