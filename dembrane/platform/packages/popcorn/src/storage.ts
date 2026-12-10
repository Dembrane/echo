import { newId } from "@dembrane/core";
import { type Db, inRoomSql, usesAcceptedText } from "@dembrane/db";
import { scheduledTasks } from "@dembrane/queue";
import type postgres from "postgres";
import { directusTime, type Json } from "./py";

/**
 * SQL over the rows a popcorn session lives in: project_report (kind popcorn), its
 * canvas_config_revision (settings), its agent_loop (mode, expiry, extraction state), the
 * loop's agent_loop_run rows, saved runs in canvas_generation and scheduled_task rows of
 * type popcorn_tick. Directus filled `date-created`, `date-updated` and `uuid` fields; they
 * are written here explicitly with the same values.
 */

export type Sql = postgres.Sql | postgres.TransactionSql;
export type Row = Record<string, unknown>;

export function client(db: Db): postgres.Sql {
  return (db as unknown as { $client: postgres.Sql }).$client;
}

/** JSON goes in as text: the column keeps exactly what Directus's JSON.stringify wrote. */
export function j(v: unknown): string | null {
  return v === null || v === undefined ? null : JSON.stringify(v);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
/** A report id as Directus accepted it in a path: digits only. */
export const isReportId = (v: string) => /^\d{1,18}$/.test(v);

export const TASK_POPCORN_TICK = "popcorn_tick";
/** The tick kind of a booked start ("Ready by"): it turns live on, then reads as a manual tick. */
export const START_TICK = "start";
/** The tick kind of a read booked because a conversation's transcript is complete. */
export const FINISH_TICK = "finish";
/**
 * A read that only publishes what the session already holds (phrases, tensions) and asks no
 * language model, only embedding new text. Booked when a host opens a deck still showing
 * provisional slides, so a session whose live reads have ended does not keep slides the
 * host's results cannot list.
 */
export const PUBLISH_TICK = "publish";

export function popcornStore(sql: Sql) {
  const tasks = scheduledTasks(sql);
  return {
    sql,

    async project(id: string): Promise<Row | null> {
      if (!isUuid(id)) return null;
      const [r] = await sql`select * from project where id = ${id}`;
      return r ?? null;
    },

    async report(id: string): Promise<Row | null> {
      if (!isReportId(id)) return null;
      const [r] = await sql`select * from project_report where id = ${id}`;
      return r ?? null;
    },

    /** The project's live popcorn report, newest first (Directus sorted nulls first on desc). */
    async popcornReport(projectId: string): Promise<Row | null> {
      if (!isUuid(projectId)) return null;
      const [r] = await sql`select * from project_report
        where project_id = ${projectId} and kind = 'popcorn' and deleted_at is null
        order by date_created desc limit 1`;
      return r ?? null;
    },

    async reportByToken(token: string): Promise<Row | null> {
      const [r] = await sql`select * from project_report
        where public_token = ${token} and kind = 'popcorn' and deleted_at is null
        order by id limit 1`;
      return r ?? null;
    },

    async insertReport(v: {
      projectId: string;
      title: string;
      token: string;
      userCreated: string;
      now: string;
    }): Promise<Row> {
      const [r] = await sql`insert into project_report
        (project_id, kind, status, user_instructions, content, public_token, user_created, date_created)
        values (${v.projectId}, 'popcorn', 'published', ${v.title}, '', ${v.token}, ${v.userCreated},
          ${v.now})
        returning *`;
      return r as Row;
    },

    async updateReport(id: string, patch: Json, now: string): Promise<void> {
      const values: Record<string, postgres.ParameterOrJSON<never>> = {
        ...(patch as Record<string, never>),
        date_updated: now,
      };
      await sql`update project_report set ${sql(values, [...Object.keys(patch), "date_updated"])}
        where id = ${id}`;
    },

    async latestConfig(reportId: string): Promise<Row | null> {
      const [r] = await sql`select * from canvas_config_revision
        where report_id = ${reportId} order by created_at desc limit 1`;
      return r ?? null;
    },

    async config(id: string): Promise<Row | null> {
      if (!isUuid(id)) return null;
      const [r] = await sql`select * from canvas_config_revision where id = ${id}`;
      return r ?? null;
    },

    /** A config row with a deterministic id; a second writer's insert converges on the first. */
    async insertConfigOnce(v: {
      id: string;
      reportId: string;
      brief: string;
      settings: Json;
      cadence: number;
      createdBy: string;
      note: string;
      now: string;
    }): Promise<Row> {
      await sql`insert into canvas_config_revision
        (id, report_id, brief, gather_spec, popcorn_settings, cadence_minutes, created_by, note, created_at)
        values (${v.id}, ${v.reportId}, ${v.brief}, ${j({ full_history: true })}, ${j(v.settings)},
          ${v.cadence}, ${v.createdBy}, ${v.note}, ${v.now})
        on conflict (id) do nothing`;
      const [r] = await sql`select * from canvas_config_revision where id = ${v.id}`;
      return r as Row;
    },

    async writeSettings(configId: string, settings: Json): Promise<void> {
      await sql`update canvas_config_revision set popcorn_settings = ${j(settings)}
        where id = ${configId}`;
    },

    async loopForReport(reportId: string): Promise<Row | null> {
      const [r] = await sql`select * from agent_loop
        where report_id = ${reportId} order by created_at desc limit 1`;
      return r ?? null;
    },

    async loop(id: string): Promise<Row | null> {
      if (!isUuid(id)) return null;
      const [r] = await sql`select * from agent_loop where id = ${id}`;
      return r ?? null;
    },

    async insertLoopOnce(v: {
      id: string;
      projectId: string;
      reportId: string;
      name: string;
      expiresAt: string;
      cadence: number;
      actingUser: string;
      state: Json;
      now: string;
    }): Promise<Row> {
      await sql`insert into agent_loop
        (id, project_id, report_id, name, status, expires_at, cadence_minutes,
         acting_directus_user_id, failure_count, caps, popcorn_state, created_at)
        values (${v.id}, ${v.projectId}, ${v.reportId}, ${v.name}, 'paused', ${v.expiresAt},
          ${v.cadence}, ${v.actingUser}, 0, ${j({ kind: "popcorn" })}, ${j(v.state)}, ${v.now})
        on conflict (id) do nothing`;
      const [r] = await sql`select * from agent_loop where id = ${v.id}`;
      return r as Row;
    },

    /** What a large session's tensions kept between reads, or null. */
    async tensionsCache(loopId: string): Promise<Json | null> {
      const [r] = await sql`select cache from popcorn_tensions_cache where loop_id = ${loopId}`;
      return (r?.cache as Json | undefined) ?? null;
    },

    /** Keeps the tensions cache; null forgets it. */
    async saveTensionsCache(loopId: string, cache: Json | null, now: string): Promise<void> {
      if (cache === null) {
        await sql`delete from popcorn_tensions_cache where loop_id = ${loopId}`;
        return;
      }
      await sql`insert into popcorn_tensions_cache (loop_id, cache, updated_at)
        values (${loopId}, ${j(cache)}, ${now})
        on conflict (loop_id) do update set cache = excluded.cache, updated_at = excluded.updated_at`;
    },

    /** Patches a loop; Directus stamped updated_at on every update. */
    async updateLoop(id: string, patch: Json, now: string): Promise<Row | null> {
      const cols = Object.keys(patch);
      const values: Record<string, postgres.ParameterOrJSON<never>> = {
        ...(patch as Record<string, never>),
        updated_at: now,
      };
      for (const c of cols) if (c === "popcorn_state" || c === "caps") values[c] = j(patch[c]);
      const [r] = await sql`update agent_loop set ${sql(values, [...cols, "updated_at"])}
        where id = ${id} returning *`;
      return r ?? null;
    },

    async latestRun(loopId: string): Promise<Row | null> {
      // A pre-budget free run left in progress is not a run.
      const [r] = await sql`select * from agent_loop_run
        where loop_id = ${loopId} and status is distinct from 'running' order by started_at desc limit 1`;
      return r ?? null;
    },

    /** When the next tick is due: every pending popcorn tick, Directus's text, earliest first. */
    async pendingTickTimes(loopId: string): Promise<string[]> {
      const rows = await sql`select payload, scheduled_at from scheduled_task
        where task_type = ${TASK_POPCORN_TICK} and status in ('scheduled', 'processing')`;
      return rows
        .filter((r) => (r.payload as Json | null)?.loop_id === loopId && r.scheduled_at)
        .map((r) => directusTime(r.scheduled_at) as string)
        .sort();
    },

    async scheduleTick(v: {
      id: string;
      payload: Json;
      scheduledAt: string;
      now: string;
    }): Promise<void> {
      await tasks.book({
        id: v.id,
        taskType: TASK_POPCORN_TICK,
        payload: v.payload,
        at: v.scheduledAt,
        now: v.now,
      });
    },

    /**
     * cancel_pending_tasks: still-scheduled popcorn ticks whose payload names this loop. A
     * booked start survives unless `withStart`: a read finishing before it must not drop it.
     * A read booked by a finished conversation survives `keepFinish`: stopping live leaves it.
     */
    async cancelPendingTicks(
      loopId: string,
      now: string,
      opts: { withStart?: boolean; keepFinish?: boolean } = {},
    ): Promise<number> {
      const kept = [
        ...(opts.withStart ? [] : [START_TICK]),
        ...(opts.keepFinish ? [FINISH_TICK] : []),
      ];
      return tasks.cancel(TASK_POPCORN_TICK, now, {
        match: { loop_id: loopId },
        keep: { key: "tick_kind", values: kept },
      });
    },

    /** Whether the live chain has its next read booked and not yet claimed. */
    async hasScheduledRead(loopId: string): Promise<boolean> {
      const rows = await sql`select 1 from scheduled_task
        where task_type = ${TASK_POPCORN_TICK} and status = 'scheduled'
          and payload->>'loop_id' = ${loopId} and payload->>'tick_kind' = 'scheduled' limit 1`;
      return rows.length > 0;
    },

    /** A read booked by a finished conversation that has not started yet, locked against the worker's claim until the caller's transaction ends. */
    async pendingFinishRead(loopId: string): Promise<Row | null> {
      const [r] = await sql`select id, payload from scheduled_task
        where task_type = ${TASK_POPCORN_TICK} and status = 'scheduled'
          and payload->>'loop_id' = ${loopId} and payload->>'tick_kind' = ${FINISH_TICK}
        order by scheduled_at limit 1 for update`;
      return r ?? null;
    },

    async updateTaskPayload(id: string, payload: Json, now: string): Promise<void> {
      await sql`update scheduled_task set payload = ${j(payload)}, updated_at = ${now}
        where id = ${id}`;
    },

    /**
     * Finish reads the worker has started, newest first, each with the id of the run it
     * wrote (null while it reads).
     */
    async startedFinishReads(loopId: string, limit: number): Promise<Row[]> {
      return sql`select t.payload, t.claimed_at, r.id as run_id from scheduled_task t
        left join agent_loop_run r on r.id::text = t.payload->>'request_id' and r.status is distinct from 'running'
        where t.task_type = ${TASK_POPCORN_TICK} and t.status in ('processing', 'completed')
          and t.payload->>'loop_id' = ${loopId} and t.payload->>'tick_kind' = ${FINISH_TICK}
        order by t.claimed_at desc nulls last limit ${limit}`;
    },

    /** Conversations by id with the name a participant gave, deleted ones left out. */
    async conversationNames(ids: readonly string[]): Promise<Row[]> {
      const valid = ids.filter(isUuid);
      if (!valid.length) return [];
      return sql`select id, participant_name from conversation
        where id in ${sql(valid)} and deleted_at is null`;
    },

    async versions(reportId: string, limit: number): Promise<Row[]> {
      return sql`select id, created_at, detail, tick_kind from canvas_generation
        where report_id = ${reportId} and status = 'ok'
        order by created_at desc limit ${limit}`;
    },

    async version(id: string): Promise<Row | null> {
      if (!isUuid(id)) return null;
      const [r] = await sql`select * from canvas_generation where id = ${id}`;
      return r ?? null;
    },

    /** Conversations oldest first with their transcribed chunks, as gather_transcripts read them. */
    async transcripts(projectId: string): Promise<{ conversations: Row[]; chunks: Row[] }> {
      const conversations = await sql`select id,
          case when landscape_status is null then participant_name else null end as participant_name,
          created_at, duration, landscape_status, landscape_text
        from conversation
        where project_id = ${projectId}
          and deleted_at is null
          and ${sql.unsafe(inRoomSql("conversation"))}
        order by created_at`;
      if (!conversations.length) return { conversations: [], chunks: [] };
      const ungatedIds: string[] = [];
      const gatedChunks: Row[] = [];
      for (const c of conversations) {
        const status = (c.landscape_status as string | null) ?? null;
        if (usesAcceptedText({ landscape_status: status })) {
          if (c.landscape_text !== null && c.landscape_text !== undefined) {
            gatedChunks.push({
              id: c.id,
              conversation_id: c.id,
              transcript: c.landscape_text,
              created_at: c.created_at,
              timestamp: c.created_at,
            });
          }
        } else {
          ungatedIds.push(String(c.id));
        }
      }
      const rawChunks = ungatedIds.length
        ? await sql`select ch.id, ch.conversation_id, ch.transcript, ch.created_at, ch.timestamp
            from conversation_chunk ch
            join conversation c on c.id = ch.conversation_id
            where ch.conversation_id in ${sql(ungatedIds)}
              and c.deleted_at is null
              and ${sql.unsafe(inRoomSql("c"))}
              and c.landscape_status is null
              and ch.transcript is not null
            order by ch.timestamp, ch.created_at`
        : [];
      return { conversations: [...conversations], chunks: [...rawChunks, ...gatedChunks] };
    },

    /**
     * The conversations the room is waiting on: the ones still recording, and the finished
     * ones with words to read. The conversations sweep finishes an unfinished conversation
     * (`is_finished = false`) once it has been idle for five minutes, so that alone tells
     * recording; a row with no value is neither.
     */
    async waitingConversations(
      projectId: string,
    ): Promise<{ recording: number; finished: string[] }> {
      const rows = await sql`select c.id, c.is_finished from conversation c
        where c.project_id = ${projectId} and c.deleted_at is null
          and ${sql.unsafe(inRoomSql("c"))}
          and (
            c.is_finished = false
            or (
              c.is_finished = true
              and (
                (c.landscape_status is null and exists (
                  select 1 from conversation_chunk ch
                  where ch.conversation_id = c.id and btrim(ch.transcript) <> ''
                ))
                or (c.landscape_status is not null and btrim(coalesce(c.landscape_text, '')) <> '')
              )
            )
          )`;
      const finished = rows.filter((r) => r.is_finished === true).map((r) => String(r.id));
      return { recording: rows.length - finished.length, finished };
    },

    /** The legal-basis cascade rows the data screen resolves through. */
    async legalCascade(project: Row): Promise<{ workspace: Row | null; owner: Row | null }> {
      let workspace: Row | null = null;
      let owner: Row | null = null;
      if (isUuid(project.workspace_id)) {
        const [w] = await sql`select legal_basis, privacy_policy_url from workspace
          where id = ${project.workspace_id} and deleted_at is null limit 1`;
        workspace = w ?? null;
      }
      if (isUuid(project.directus_user_id)) {
        const [u] = await sql`select legal_basis, privacy_policy_url from directus_users
          where id = ${project.directus_user_id} limit 1`;
        owner = u ?? null;
      }
      return { workspace, owner };
    },
  };
}

export type PopcornStore = ReturnType<typeof popcornStore>;

export { newId };
