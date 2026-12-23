import { newId } from "@dembrane/core";
import { batches, clientOf, inTransaction, type Sql } from "../sql";
import { batchTrail } from "../trail";
import { lastActivity } from "./activity";
import { addDays, amsterdamDay, idle, NOTICE_DAYS } from "./days";
import { type Cuts, eraseProjectAudio, listCuts, settle } from "./erase";
import { cancel, type Notice, noticeColumns, voided } from "./notices";
import { leave, takeUp } from "./state";
import type { AudioInactivityDeps } from "./types";

/** How many projects or notices are asked about at once, well inside one statement's time. */
const SLICE = 500;
/** An organisation gets at most one notice email in this many days. */
const ROUND_DAYS = 7;
/** How old the audit trail must be before anyone is told their audio will go. */
const TRAIL_DAYS = 30;

export interface Candidate {
  readonly id: string;
  readonly org_id: string;
  readonly workspace_id: string;
}

/** Conversation `c` has stored audio. */
const hasAudio = (sql: Sql) => sql`(c.merged_audio_path is not null or exists (
  select 1 from conversation_chunk k
  where k.conversation_id = c.id and k.path is not null and k.path <> ''))`;

/** The text of conversation `c` can stand without its audio: `transcribed`, as SQL. */
const textStands = (sql: Sql) => sql`(not exists (select 1 from conversation_chunk k
    where k.conversation_id = c.id and k.path is not null and k.path <> ''
      and (k.transcript is null or k.error is not null))
  and exists (select 1 from conversation_chunk k
    where k.conversation_id = c.id and btrim(k.transcript) <> ''))`;

/**
 * Projects with audio that may be deleted, that nothing yet keeps, exempts or has noticed.
 * Whether they are past 30 days is asked separately, right before acting.
 */
export async function withAudio(sql: Sql): Promise<Candidate[]> {
  const open = await sql<Candidate[]>`
    select p.id, w.org_id, p.workspace_id from project p
    join workspace w on w.id = p.workspace_id and w.deleted_at is null
    join org o on o.id = w.org_id and o.deleted_at is null
    where p.deleted_at is null and p.is_sample is not true
      and not exists (select 1 from audio_keep k where k.project_id = p.id)
      and not exists (select 1 from audio_exemption e where e.org_id = w.org_id)
      and not exists (select 1 from audio_inactivity_notice n
        where n.project_id = p.id and n.status in ('noticed', 'deleting'))
    order by w.org_id, p.id`;
  // Looking for the audio reads every conversation of a project that has none left, so it is
  // asked in slices: the whole platform at once outgrows one statement's time.
  const out: Candidate[] = [];
  for (const slice of batches(open, SLICE)) {
    const rows = await sql<{ id: string }[]>`
      select p.id from project p where p.id = any(${slice.map((c) => c.id)}::uuid[])
        and exists (select 1 from conversation c where c.project_id = p.id
          and c.deleted_at is null and ${hasAudio(sql)} and ${textStands(sql)})`;
    const has = new Set(rows.map((r) => r.id));
    out.push(...slice.filter((c) => has.has(c.id)));
  }
  return out;
}

/** Those of the candidates that are past 30 days now, with their last activity. */
export async function pastThirtyDays(sql: Sql, candidates: readonly Candidate[], now: Date) {
  const out: (Candidate & { lastActivity: Date })[] = [];
  for (const slice of batches(candidates, SLICE)) {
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

/** The conversations of these projects whose audio stays for want of a transcript. */
async function untranscribed(sql: Sql, projectIds: readonly string[]): Promise<number> {
  let n = 0;
  for (const slice of batches(projectIds, SLICE)) {
    const [row] = await sql<{ n: number }[]>`select count(*)::int as n from conversation c
      where c.project_id = any(${slice}::uuid[]) and c.deleted_at is null and ${hasAudio(sql)}
        and not ${textStands(sql)}`;
    n += row?.n ?? 0;
  }
  return n;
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
  for (const x of items) {
    const list = out.get(x.org_id);
    if (list) list.push(x);
    else out.set(x.org_id, [x]);
  }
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

/** A conversation with files written down and not yet dealt with, and the notice for them. */
interface Halfway {
  readonly conversation_id: string;
  readonly id: string;
  readonly status: string;
  readonly org_id: string;
  readonly batch_id: string;
  readonly workspace_id: string;
}

const NOTHING: RunResult = { found: 0, noticed: 0, cancelled: 0, deleted: 0, failed: 0 };

/** Queues one person's copy of an organisation's notice, inside the round's transaction. */
export type Enqueue = (tx: Sql, p: { orgId: string; userId: string }) => Promise<void>;

/**
 * Asks the mail provider what became of the emails sent. A bounced copy counts as not sent;
 * an answer that does not come leaves it unconfirmed, and nothing is deleted on it.
 */
async function confirmDeliveries(d: AudioInactivityDeps, sql: Sql): Promise<void> {
  const delivery = d.delivery;
  if (!delivery) return;
  const sent = await sql<{ message_id: string }[]>`
    select distinct c.message_id from audio_inactivity_copy c
    join audio_inactivity_notice n on n.id = c.notice_id and n.status = 'noticed'
    where c.sent_at is not null and c.delivered_at is null and c.bounced_at is null
      and c.message_id is not null`;
  const now = d.now().toISOString();
  for (const { message_id } of sent) {
    try {
      const state = await delivery(message_id);
      if (state === "delivered")
        await sql`update audio_inactivity_copy set delivered_at = ${now}
          where message_id = ${message_id}`;
      else if (state === "bounced")
        await sql`update audio_inactivity_copy set sent_at = null, bounced_at = ${now}
          where message_id = ${message_id}`;
    } catch (err) {
      d.logger.warn(
        { err, signal: "audio.inactivity.delivery_unknown" },
        "audio inactivity: delivery could not be read",
      );
    }
  }
}

/**
 * Whether every current owner and admin has had their copy for 30 full days. One who joined
 * since, has no address or whose copy bounced holds the deletion back, and so does an
 * organisation with nobody at all.
 */
async function received(d: AudioInactivityDeps, sql: Sql, n: Notice): Promise<boolean> {
  const latest = addDays(amsterdamDay(d.now()), -(NOTICE_DAYS + 1));
  const people = await sql<{ has: boolean }[]>`
    select exists (select 1 from audio_inactivity_copy c
        where c.notice_id = ${n.id} and c.user_id = m.user_id
          and c.sent_at is not null and c.bounced_at is null
          and (${!d.delivery}::boolean or c.delivered_at is not null)
          and (c.sent_at at time zone 'Europe/Amsterdam')::date <= ${latest}::date) as has
    from org_membership m
    where m.org_id = ${n.org_id} and m.deleted_at is null and m.role in ('owner', 'admin')`;
  return people.length > 0 && people.every((p) => p.has);
}

async function trailOldEnough(sql: Sql, now: Date): Promise<boolean> {
  const [has] = await sql<{ trail: boolean }[]>`
    select to_regclass('public.audit_event') is not null as trail`;
  if (!has?.trail) return false;
  const [first] = await sql<{ at: string }[]>`
    select occurred_at as at from audit_event order by seq limit 1`;
  return !!first && amsterdamDay(new Date(first.at)) <= addDays(amsterdamDay(now), -TRAIL_DAYS);
}

/**
 * One organisation's weekly round: a notice for each project newly past 30 days, and a copy
 * of every open notice for each owner and admin who does not have one, or whose copy bounced.
 * The notices and their emails are written together: an email that cannot be queued leaves no
 * notice.
 */
async function round(
  d: AudioInactivityDeps,
  sql: Sql,
  orgId: string,
  projects: readonly (Candidate & { lastActivity: Date })[],
  enqueue: Enqueue,
): Promise<number> {
  return inTransaction(sql, async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('audio-inactivity-round'))`;
    const now = d.now();
    const today = amsterdamDay(now);
    const [last] = await tx<{ at: string | null }[]>`
      select max(c.queued_at) as at from audio_inactivity_copy c
      join audio_inactivity_notice n on n.id = c.notice_id where n.org_id = ${orgId}`;
    if (last?.at && today < addDays(amsterdamDay(new Date(last.at)), ROUND_DAYS)) return 0;
    const people = await recipients(tx, orgId);
    if (!people.length) {
      d.logger.warn(
        { signal: "audio.inactivity.no_recipient", orgId, projects: projects.length },
        "audio inactivity: nobody to email, audio stays",
      );
      return 0;
    }
    const batchId = newId();
    let noticed = 0;
    for (const p of projects) {
      const rows = await tx`
        insert into audio_inactivity_notice (id, org_id, workspace_id, project_id, batch_id,
          status, last_activity_at, noticed_at, delete_on)
        values (${newId()}, ${orgId}, ${p.workspace_id}, ${p.id}, ${batchId}, 'noticed',
          ${p.lastActivity.toISOString()}, ${now.toISOString()},
          ${addDays(today, NOTICE_DAYS + 1)}::date)
        on conflict (project_id) where status in ('noticed', 'deleting') do nothing
        returning id`;
      noticed += rows.length;
    }
    for (const person of people) {
      const copies = await tx`
        insert into audio_inactivity_copy (notice_id, user_id, queued_at)
        select n.id, ${person.id}, ${now.toISOString()} from audio_inactivity_notice n
        where n.org_id = ${orgId} and n.status = 'noticed'
        on conflict (notice_id, user_id) do update set queued_at = excluded.queued_at,
          claimed_at = null, message_id = null, bounced_at = null
          where audio_inactivity_copy.bounced_at is not null
        returning notice_id`;
      if (copies.length) await enqueue(tx, { orgId, userId: person.id });
    }
    return noticed;
  });
}

/** Emails that have not gone out are queued again each day, without a new round. */
async function requeue(d: AudioInactivityDeps, sql: Sql, enqueue: Enqueue): Promise<void> {
  const today = amsterdamDay(d.now());
  await inTransaction(sql, async (tx) => {
    const waiting = await tx<{ org_id: string; user_id: string }[]>`
      select distinct n.org_id, c.user_id from audio_inactivity_copy c
      join audio_inactivity_notice n on n.id = c.notice_id and n.status = 'noticed'
      where c.sent_at is null and c.bounced_at is null
        and (c.queued_at at time zone 'Europe/Amsterdam')::date < ${today}::date`;
    for (const w of waiting) await enqueue(tx, { orgId: w.org_id, userId: w.user_id });
  });
}

/**
 * The daily run: finishes what a stopped run left, closes notices that no longer hold, deletes
 * the audio whose date has come, then gives the organisations with something newly past 30
 * days their notice. Everything is checked again right before it is acted on, and one failure
 * leaves the rest running.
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
    await leave(sql, now);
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
      {
        signal: "audio.inactivity.run",
        mode: d.mode,
        found: found.length,
        untranscribed: await untranscribed(
          sql,
          found.map((p) => p.id),
        ),
      },
      "audio inactivity run",
    );
    return { ...NOTHING, found: found.length };
  }

  const since = d.since;
  if (!since || !(await takeUp(sql, d)) || today < since) return NOTHING;

  let cancelled = 0;
  let deleted = 0;
  let failed = 0;
  const trail = batchTrail(d);
  try {
    // What a stopped run wrote down and did not finish.
    const halfway = await sql<Halfway[]>`
      select distinct on (f.conversation_id) f.conversation_id, n.id, n.status, n.org_id,
        n.batch_id, n.workspace_id
      from audio_inactivity_file f join audio_inactivity_notice n on n.id = f.notice_id
      where f.deleted_at is null order by f.conversation_id`;
    for (const h of halfway) {
      try {
        // While its notice still holds the rest goes too; otherwise only what is gone is noted.
        const out = await settle(d, h.status === "deleting" ? h.id : null, h.conversation_id);
        if (out.destroyed)
          trail.add([{ batchId: h.batch_id, orgId: h.org_id, workspaceId: h.workspace_id }]);
      } catch (err) {
        failed++;
        d.logger.error(
          { err, signal: "audio.inactivity.failed", conversationId: h.conversation_id },
          "audio could not be tidied up; the next run tries again",
        );
      }
    }

    const open = await sql<Notice[]>`
      select ${noticeColumns(sql)} from audio_inactivity_notice n
      where n.status in ('noticed', 'deleting') order by n.delete_on, n.id`;
    const gone = new Set<string>();
    for (const slice of batches(open, SLICE))
      for (const [id, reason] of await voided(sql, slice, since)) {
        await cancel(sql, id, reason, now);
        gone.add(id);
        cancelled++;
      }

    await confirmDeliveries(d, sql);

    let cuts: Cuts | null = null;
    for (const n of open) {
      if (gone.has(n.id) || !n.emailed_at || today < n.delete_on) continue;
      try {
        if (!(await received(d, sql, n))) {
          d.logger.warn(
            { signal: "audio.inactivity.waiting", projectId: n.project_id },
            "audio inactivity: not everyone has had the email for 30 days",
          );
          continue;
        }
        await sql`update audio_inactivity_notice set status = 'deleting'
          where id = ${n.id} and status = 'noticed'`;
        cuts ??= await listCuts(d);
        const out = await eraseProjectAudio(d, n, cuts, trail.add);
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
            untranscribed: await untranscribed(sql, [n.project_id]),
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
  if (await trailOldEnough(sql, now)) {
    const past = await pastThirtyDays(sql, await withAudio(sql), d.now());
    found = past.length;
    const due = byOrg(past);
    // Also organisations with nothing new, where someone still lacks a copy of an open notice.
    const lacking = await sql<{ org_id: string }[]>`
      select distinct n.org_id from audio_inactivity_notice n
      join org_membership m on m.org_id = n.org_id and m.deleted_at is null
        and m.role in ('owner', 'admin')
      join app_user u on u.id = m.user_id and coalesce(u.email, '') <> ''
      where n.status = 'noticed' and not exists (select 1 from audio_inactivity_copy c
        where c.notice_id = n.id and c.user_id = m.user_id and c.bounced_at is null)`;
    for (const { org_id } of lacking) if (!due.has(org_id)) due.set(org_id, []);
    await requeue(d, sql, enqueue);
    for (const [orgId, projects] of due) noticed += await round(d, sql, orgId, projects, enqueue);
  } else
    d.logger.warn(
      { signal: "audio.inactivity.trail_young" },
      "audio inactivity: the audit trail is not 30 days old, no notices yet",
    );
  const out = { found, noticed, cancelled, deleted, failed };
  d.logger.info({ signal: "audio.inactivity.run", mode: d.mode, ...out }, "audio inactivity run");
  return out;
}
