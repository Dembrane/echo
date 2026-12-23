import type { Sql } from "../sql";
import { lastActivity } from "./activity";
import { amsterdamDay } from "./days";
import type { CancelReason } from "./types";

/** Times come from the database as its own text, which `new Date` reads. */
export interface Notice {
  readonly id: string;
  readonly org_id: string;
  readonly workspace_id: string;
  readonly project_id: string;
  readonly batch_id: string;
  readonly status: "noticed" | "cancelled" | "deleting" | "deleted";
  readonly last_activity_at: string;
  readonly noticed_at: string;
  readonly delete_on: string;
  readonly emailed_at: string | null;
}

export const noticeColumns = (sql: Sql) => sql`n.id, n.org_id, n.workspace_id, n.project_id,
  n.batch_id, n.status, n.last_activity_at, n.noticed_at, n.delete_on::text as delete_on,
  n.emailed_at`;

/**
 * Which of these open notices may no longer lead to a deletion, and why. Asked right before
 * each step acts, so a change made since the notice always wins.
 */
export async function voided(
  sql: Sql,
  notices: readonly Notice[],
  since: string,
): Promise<Map<string, CancelReason>> {
  const out = new Map<string, CancelReason>();
  if (!notices.length) return out;
  const projects = notices.map((n) => n.project_id);
  const state = await sql<{ id: string; org_id: string; kept: boolean; exempt: boolean }[]>`
    select p.id, w.org_id,
      exists (select 1 from audio_keep k where k.project_id = p.id) as kept,
      exists (select 1 from audio_exemption e where e.org_id = w.org_id) as exempt
    from project p
    join workspace w on w.id = p.workspace_id and w.deleted_at is null
    where p.id = any(${projects}::uuid[]) and p.deleted_at is null`;
  const byId = new Map(state.map((s) => [s.id, s]));
  const active = await lastActivity(sql, projects);
  for (const n of notices) {
    const s = byId.get(n.project_id);
    const last = active.get(n.project_id);
    if (!s || s.org_id !== n.org_id) out.set(n.id, "project_gone");
    else if (s.kept) out.set(n.id, "kept");
    else if (s.exempt) out.set(n.id, "exempt");
    else if (last && last.getTime() > new Date(n.last_activity_at).getTime())
      out.set(n.id, "activity");
    else if (amsterdamDay(new Date(n.noticed_at)) < since) out.set(n.id, "before_start");
  }
  return out;
}

export async function cancel(
  sql: Sql,
  noticeId: string,
  reason: CancelReason,
  now: Date,
): Promise<void> {
  await sql`update audio_inactivity_notice
    set status = 'cancelled', cancel_reason = ${reason}, closed_at = ${now.toISOString()}
    where id = ${noticeId} and status in ('noticed', 'deleting')`;
}
