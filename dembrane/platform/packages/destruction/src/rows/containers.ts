import { mentions, mentionsAny, type Sql } from "../sql";
import { removeAnalysis } from "./analysis";
import { removeChats } from "./chats";
import { removeLoops, removeReports } from "./derived";
import { removeLegacyHistory, removeLooseRecords, removeWorkingState, scrub } from "./scrub";
import { type Derived, mergeDerived } from "./touched";

const ids = async (query: PromiseLike<readonly Record<string, unknown>[]>) =>
  (await query).map((r) => r.id as string);

/** Reports, chats, maps and popcorn or canvas sessions that go with their projects. */
export async function projectDerived(sql: Sql, projectIds: readonly string[]): Promise<Derived[]> {
  const mine = projectIds as string[];
  const rows = await sql<{ type: Derived["type"]; id: string }[]>`
    select case coalesce(kind, 'report') when 'popcorn' then 'popcorn'
        when 'canvas' then 'canvas' else 'report' end as type, id::text as id
      from project_report where project_id = any(${mine}::uuid[])
    union all select 'chat', id::text from project_chat where project_id = any(${mine}::uuid[])
    union all select 'map', id::text from map_result where project_id = any(${mine}::uuid[])
    union all select 'analysis', id::text from analysis_run
      where project_id = any(${mine}::uuid[])`;
  return mergeDerived(rows.map((r) => ({ ...r, effect: "destroyed" as const })));
}

/**
 * A project and everything of it; its conversations are destroyed first. Billing and cost
 * rows stay without the project's id. Returns more ids queued work may name.
 */
export async function removeProjectRows(tx: Sql, projectIds: readonly string[]): Promise<string[]> {
  const mine = projectIds as string[];
  const chats = await ids(tx`select id from project_chat where project_id = any(${mine}::uuid[])`);
  const gone = await removeChats(tx, chats);
  await tx`delete from project_agentic_run where project_id = any(${mine}::uuid[])`;
  const reports = await ids(
    tx`select id::text as id from project_report where project_id = any(${mine}::uuid[])`,
  );
  await removeReports(tx, reports);
  const loops = await ids(tx`select id from agent_loop where project_id = any(${mine}::uuid[])`);
  await removeLoops(tx, loops);
  await removeAnalysis(tx, mine);
  await tx`delete from project_webhook where project_id = any(${mine}::uuid[])`;
  await tx`delete from verification_topic_translations where verification_topic_key in
    (select key from verification_topic where project_id = any(${mine}::uuid[]))`;
  await tx`delete from verification_topic where project_id = any(${mine}::uuid[])`;
  await tx`delete from project_goal_revision where project_id = any(${mine}::uuid[])`;
  await tx`delete from project_report_notification_participants
    where project_id = any(${mine})`;
  const status = tx`select id from processing_status where project_id = any(${mine}::uuid[])`;
  await tx`update processing_status set parent = null where parent in (${status})`;
  await tx`delete from processing_status where id in (${status})`;
  await tx`delete from model_response_feedback where project_id = any(${mine}::uuid[])`;
  await tx`delete from notification where ref_project_id = any(${mine}::uuid[])
    or ${mentions(tx, "params", mine)}`;
  await tx`delete from workspace_invite where project_id = any(${mine}::uuid[])`;
  await tx`delete from host_milestone where project_id = any(${mine}::uuid[])`;
  await tx`delete from audio_inactivity_notice where project_id = any(${mine}::uuid[])`;
  await tx`delete from audio_keep where project_id = any(${mine}::uuid[])`;
  await removeLooseRecords(tx, "project", mine);
  await tx`update billing_account set recording_project_id = null
    where recording_project_id = any(${mine}::uuid[])`;
  await tx`update recording_overage set opened_by_project_id = null
    where opened_by_project_id = any(${mine}::uuid[])`;
  await tx`update model_call set project_id = null where project_id = any(${mine}::uuid[])`;
  await removeWorkingState(tx, mine);
  await removeLegacyHistory(tx, "project%", mine, mine);
  await scrub(tx, mine);
  // Tags, shares and what is left of the project go with the row (cascade).
  await tx`delete from project where id = any(${mine}::uuid[])`;
  return [...gone, ...reports, ...loops];
}

/** Logo files only these workspaces use: nobody else's branding points at them. */
export async function workspaceLogos(tx: Sql, workspaceIds: readonly string[]) {
  const mine = workspaceIds as string[];
  return tx<{ id: string; key: string | null }[]>`
    select f.id, f.filename_disk as key from directus_files f
      join workspace w on w.logo_url = f.id::text
      where w.id = any(${mine}::uuid[])
        and not exists (select 1 from workspace x
          where x.logo_url = f.id::text and x.id <> all(${mine}::uuid[]))
        and not exists (select 1 from org o where o.logo_url = f.id::text)
        and not exists (select 1 from directus_users u
          where u.avatar = f.id or u.whitelabel_logo = f.id)`;
}

/**
 * A workspace once its projects are gone. A billing account with payment history, or one
 * another workspace still uses, is dembrane's bookkeeping: it stays, detached.
 */
export async function removeWorkspaceRows(
  tx: Sql,
  workspaceIds: readonly string[],
  fileIds: readonly string[],
): Promise<void> {
  const mine = workspaceIds as string[];
  const accounts = await tx<{ id: string; own: boolean; keep: boolean }[]>`
    select b.id, (b.workspace_id = any(${mine}::uuid[]) or b.org_id is null) as own,
      (b.mollie_customer_id is not null or b.mollie_subscription_id is not null
        or exists (select 1 from recording_overage o where o.billing_account_id = b.id)
        or exists (select 1 from workspace x where x.billing_account_id = b.id
          and x.id <> all(${mine}::uuid[]))) as keep
    from billing_account b
    where b.workspace_id = any(${mine}::uuid[]) or b.id in
      (select billing_account_id from workspace where id = any(${mine}::uuid[]))`;
  const disposable = accounts.filter((a) => a.own && !a.keep).map((a) => a.id);
  // Detached first: the workspace's delete would otherwise take its accounts with it.
  await tx`update billing_account set workspace_id = null
    where workspace_id = any(${mine}::uuid[])`;

  await tx`delete from methodology_version where methodology_id in
    (select id from methodology where workspace_id = any(${mine}::uuid[]))`;
  await tx`delete from methodology where workspace_id = any(${mine}::uuid[])`;
  await tx`delete from notification where ref_workspace_id = any(${mine}::uuid[])
    or ${mentionsAny(tx, ["params"], mine)}`;
  await removeLooseRecords(tx, "workspace", mine);
  await removeWorkingState(tx, mine);
  await removeLegacyHistory(tx, "workspace%", mine, mine);
  await scrub(tx, mine);
  await tx`delete from workspace_destruction_setting where workspace_id = any(${mine}::uuid[])`;
  // The support trail names its workspace in a column that cannot be emptied.
  await tx`delete from support_access_request where workspace_id = any(${mine}::uuid[])`;
  await tx`delete from support_access_event where workspace_id = any(${mine}::uuid[])`;
  // Members, invites, access requests and templates go with the row (cascade).
  await tx`delete from workspace where id = any(${mine}::uuid[])`;
  await tx`delete from free_usage where billing_account_id = any(${disposable}::uuid[])`;
  await tx`delete from billing_account where id = any(${disposable}::uuid[])`;
  await tx`delete from directus_files where id = any(${fileIds as string[]}::uuid[])`;
}
