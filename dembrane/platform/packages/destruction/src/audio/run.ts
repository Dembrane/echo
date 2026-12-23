import { newId } from "@dembrane/core";
import { batches, clientOf, type Sql } from "../sql";
import { batchTrail } from "../trail";
import { lastActivity } from "./activity";
import { addDays, amsterdamDay, idle, NOTICE_DAYS } from "./days";
import { eraseProjectAudio } from "./erase";
import { cancel, type Notice, noticeColumns, voided } from "./notices";
import type { AudioInactivityDeps } from "./types";

/** A notice whose email has not gone after this long is dropped and made again. */
const UNSENT_DAYS = 7;

export interface Candidate {
  readonly id: string;
  readonly org_id: string;
  readonly workspace_id: string;
}

/**
 * Projects with audio that nothing yet keeps, exempts or has noticed. Whether they are past
 * 30 days is asked separately, right before acting.
 */
export async function withAudio(sql: Sql): Promise<Candidate[]> {
  return sql<Candidate[]>`
    select p.id, w.org_id, p.workspace_id from project p
    join workspace w on w.id = p.workspace_id and w.deleted_at is null
    join org o on o.id = w.org_id and o.deleted_at is null
    where p.deleted_at is null and p.is_sample is not true
      and not exists (select 1 from audio_keep k where k.project_id = p.id)
      and not exists (select 1 from audio_exemption e where e.org_id = w.org_id)
      and not exists (select 1 from audio_inactivity_notice n
        where n.project_id = p.id and n.status in ('noticed', 'deleting'))
      and exists (select 1 from conversation c where c.project_id = p.id
        and c.deleted_at is null and (c.merged_audio_path is not null or exists (
          select 1 from conversation_chunk k
          where k.conversation_id = c.id and k.path is not null and k.path <> '')))
    order by w.org_id, p.id`;
}

/** Those of the candidates that are past 30 days now, with their last activity. */
export async function pastThirtyDays(sql: Sql, candidates: readonly Candidate[], now: Date) {
  const out: (Candidate & { lastActivity: Date })[] = [];
  for (const slice of batches(candidates, 500)) {
    const active = await lastActivity(
      sql,
      slice.map((c) => c.id),
    );
    for (const c of slice) {
      const last = active.get(c.id);
      if (last && idle(last, now)) out.push({ ...c, lastActivity: last });
    }
  }
  return out;
}

/** The organisation's owners and admins who can be emailed. */
export async function recipients(sql: Sql, orgId: string) {
  return sql<{ id: string; email: string; display_name: string | null }[]>`
    select distinct u.id, u.email, u.display_name from org_membership m
    join app_user u on u.id = m.user_id
    where m.org_id = ${orgId} and m.deleted_at is null and m.role in ('owner', 'admin')
      and coalesce(u.email, '') <> ''
    order by u.id`;
}

const byOrg = <T extends { org_id: string }>(items: readonly T[]) => {
  const out = new Map<string, T[]>();
  for (const x of items) out.set(x.org_id, [...(out.get(x.org_id) ?? []), x]);
  return out;
};

export interface RunResult {
  /** Projects past 30 days that had no notice yet. */
  readonly found: number;
  readonly noticed: number;
  readonly cancelled: number;
  readonly deleted: number;
  readonly failed: number;
}

const NOTHING: RunResult = { found: 0, noticed: 0, cancelled: 0, deleted: 0, failed: 0 };

/** Queues one person's copy of an organisation's notice, inside the notice's transaction. */
export type Enqueue = (tx: Sql, p: { batchId: string; userId: string }) => Promise<void>;

/**
 * The daily run: closes notices that no longer hold, deletes the audio whose date has come,
 * then notices what is newly past 30 days. Each project is checked again right before it is
 * touched, and one failure leaves the rest running.
 */
export async function runAudioInactivity(
  d: AudioInactivityDeps,
  enqueue: Enqueue,
): Promise<RunResult> {
  if (d.mode === "off") return NOTHING;
  const sql = clientOf(d.db);
  const now = d.now();
  const today = amsterdamDay(now);

  if (d.mode === "report") {
    const found = await pastThirtyDays(sql, await withAudio(sql), now);
    for (const [orgId, projects] of byOrg(found))
      d.logger.info(
        {
          signal: "audio.inactivity.report",
          orgId,
          projects: projects.length,
          projectIds: projects.map((p) => p.id),
        },
        "audio inactivity: would be noticed",
      );
    d.logger.info(
      { signal: "audio.inactivity.run", mode: d.mode, found: found.length },
      "audio inactivity run",
    );
    return { ...NOTHING, found: found.length };
  }

  const since = d.since;
  if (!since || today < since) return NOTHING;

  let cancelled = 0;
  let deleted = 0;
  let failed = 0;
  const open = await sql<Notice[]>`
    select ${noticeColumns(sql)} from audio_inactivity_notice n
    where n.status in ('noticed', 'deleting') order by n.delete_on, n.id`;
  const gone = await voided(sql, open, since);
  for (const n of open) {
    const unsent =
      !n.emailed_at && amsterdamDay(new Date(n.noticed_at)) <= addDays(today, -UNSENT_DAYS)
        ? "email_not_sent"
        : null;
    const reason = gone.get(n.id) ?? unsent;
    if (!reason) continue;
    await cancel(sql, n.id, reason, now);
    gone.set(n.id, reason);
    cancelled++;
  }

  const trail = batchTrail(d);
  try {
    for (const n of open) {
      // The 30 days count from the email, whatever the notice's own date says.
      const due =
        !gone.has(n.id) &&
        n.emailed_at &&
        today >= n.delete_on &&
        today >= addDays(amsterdamDay(new Date(n.emailed_at)), NOTICE_DAYS);
      if (!due) continue;
      try {
        await sql`update audio_inactivity_notice set status = 'deleting'
          where id = ${n.id} and status = 'noticed'`;
        const out = await eraseProjectAudio(d, n, trail.add);
        if (!out.complete) {
          cancelled++;
          continue;
        }
        await sql`update audio_inactivity_notice
          set status = 'deleted', closed_at = ${d.now().toISOString()}
          where id = ${n.id} and status = 'deleting'`;
        deleted++;
        d.logger.info(
          {
            signal: "audio.inactivity.deleted",
            projectId: n.project_id,
            conversations: out.conversations,
          },
          "audio deleted after inactivity",
        );
      } catch (err) {
        failed++;
        d.logger.error(
          { err, signal: "audio.inactivity.failed", projectId: n.project_id },
          "audio could not be deleted; the next run tries again",
        );
      }
    }
  } finally {
    await trail.write();
  }

  let found = 0;
  let noticed = 0;
  for (const [orgId, candidates] of byOrg(await withAudio(sql))) {
    const projects = await pastThirtyDays(sql, candidates, d.now());
    if (!projects.length) continue;
    found += projects.length;
    const people = await recipients(sql, orgId);
    if (!people.length) {
      d.logger.warn(
        { signal: "audio.inactivity.no_recipient", orgId, projects: projects.length },
        "audio inactivity: nobody to email, audio stays",
      );
      continue;
    }
    const batchId = newId();
    const at = d.now();
    // The notice and its emails together: an email that cannot be queued leaves no notice.
    await sql.begin(async (transaction) => {
      const tx = transaction as unknown as Sql;
      let inserted = 0;
      for (const p of projects) {
        const rows = await tx`
          insert into audio_inactivity_notice (id, org_id, workspace_id, project_id, batch_id,
            status, last_activity_at, noticed_at, delete_on)
          values (${newId()}, ${orgId}, ${p.workspace_id}, ${p.id}, ${batchId}, 'noticed',
            ${p.lastActivity.toISOString()}, ${at.toISOString()},
            ${addDays(amsterdamDay(at), NOTICE_DAYS)}::date)
          on conflict (project_id) where status in ('noticed', 'deleting') do nothing
          returning id`;
        inserted += rows.length;
      }
      if (!inserted) return;
      noticed += inserted;
      for (const person of people) {
        await tx`insert into audio_inactivity_email (batch_id, user_id)
          values (${batchId}, ${person.id})`;
        await enqueue(tx, { batchId, userId: person.id });
      }
    });
  }
  const out = { found, noticed, cancelled, deleted, failed };
  d.logger.info({ signal: "audio.inactivity.run", mode: d.mode, ...out }, "audio inactivity run");
  return out;
}
