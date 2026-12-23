import { type Access, type AccessStore, ORG_MANAGERS } from "@dembrane/access";
import { ForbiddenError, isUuid, NotFoundError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { projectFor, type Signed } from "@dembrane/http";
import { clientOf, inTransaction, type Sql } from "../sql";
import { amsterdamDay } from "./days";
import { lockAudio } from "./erase";
import { running } from "./state";
import type { AudioInactivityMode } from "./types";

export interface AudioServiceDeps {
  readonly db: Db;
  readonly access: Access;
  readonly accessStore: AccessStore;
  readonly mode: AudioInactivityMode;
  readonly since: string | null;
  readonly now: () => Date;
}

/** What the settings line says about one project's audio. `off` shows no line. */
export interface AudioStatus {
  readonly state: "off" | "automatic" | "scheduled" | "kept" | "deleted";
  readonly project_name: string;
  /** The Amsterdam day the audio is deleted, once the email has gone. */
  readonly delete_on: string | null;
  /**
   * The Amsterdam day audio was deleted. With any state but `deleted`, part of it is gone and
   * the rest is still here.
   */
  readonly deleted_on: string | null;
  /** Whether this person may keep the audio, or undo that. */
  readonly can_keep: boolean;
}

export function audioService(d: AudioServiceDeps) {
  const sql = clientOf(d.db);

  async function orgOf(on: Sql, projectId: string): Promise<string> {
    const [row] = isUuid(projectId)
      ? await on<{ org_id: string }[]>`select w.org_id from project p
          join workspace w on w.id = p.workspace_id and w.deleted_at is null
          where p.id = ${projectId} and p.deleted_at is null`
      : [];
    if (!row) throw new NotFoundError("project.not_found");
    return row.org_id;
  }

  const manages = async (orgId: string, appUserId: string) => {
    const role = await d.accessStore.orgRole(orgId, appUserId);
    return Boolean(role && ORG_MANAGERS.includes(role));
  };

  async function status(projectId: string, canKeep: boolean): Promise<AudioStatus> {
    const orgId = await orgOf(sql, projectId);
    // A file written down and not yet marked may be gone already, so it counts as gone.
    const [s] = await sql<
      {
        name: string | null;
        kept: boolean;
        exempt: boolean;
        delete_on: string | null;
        deleted_at: string | null;
        has_audio: boolean;
      }[]
    >`
      select
        (select name from project where id = ${projectId}) as name,
        exists (select 1 from audio_keep k where k.project_id = ${projectId}) as kept,
        exists (select 1 from audio_exemption e where e.org_id = ${orgId}) as exempt,
        (select n.delete_on::text from audio_inactivity_notice n
          where n.project_id = ${projectId} and n.status in ('noticed', 'deleting')
            and n.emailed_at is not null) as delete_on,
        greatest(
          (select max(c.audio_deleted_at) from conversation c where c.project_id = ${projectId}),
          (select max(f.recorded_at) from audio_inactivity_file f
            where f.project_id = ${projectId} and f.deleted_at is null)) as deleted_at,
        exists (select 1 from conversation c where c.project_id = ${projectId}
          and c.deleted_at is null and (c.merged_audio_path is not null or exists (
            select 1 from conversation_chunk k
            where k.conversation_id = c.id and k.path is not null and k.path <> '')))
          as has_audio`;
    const on =
      d.mode === "execute" &&
      !!d.since &&
      amsterdamDay(d.now()) >= d.since &&
      (await running(sql, d));
    const base = {
      project_name: s?.name ?? "",
      delete_on: null,
      deleted_on: s?.deleted_at ? amsterdamDay(new Date(s.deleted_at)) : null,
      can_keep: canKeep,
    };
    if (on && s?.delete_on && !s.kept && !s.exempt)
      return { ...base, state: "scheduled", delete_on: s.delete_on };
    if (s?.deleted_at && !s.has_audio) return { ...base, state: "deleted" };
    if (s?.kept) return { ...base, state: "kept" };
    return { ...base, state: on && !s?.exempt ? "automatic" : "off" };
  }

  /**
   * Keeping closes an open notice in the same step, so no run can act on it afterwards. It
   * waits for a deletion step that is under way, and the answer then says what is left.
   */
  async function keep(projectId: string, by: string | null) {
    const now = d.now().toISOString();
    await inTransaction(sql, async (tx) => {
      await lockAudio(tx);
      await orgOf(tx, projectId);
      await tx`insert into audio_keep (project_id, kept_by, kept_at)
        values (${projectId}, ${by}, ${now}) on conflict (project_id) do nothing`;
      await tx`update audio_inactivity_notice
        set status = 'cancelled', cancel_reason = 'kept', closed_at = ${now}
        where project_id = ${projectId} and status in ('noticed', 'deleting')`;
    });
  }

  /** Undoing only lets the daily run notice the project again, with 30 days ahead of it. */
  async function release(projectId: string) {
    await orgOf(sql, projectId);
    await sql`delete from audio_keep where project_id = ${projectId}`;
  }

  async function manager(who: Signed & { appUserId: string }, projectId: string) {
    const orgId = await orgOf(sql, projectId);
    if (!(await manages(orgId, who.appUserId))) {
      // Someone who cannot open it learns nothing from the refusal.
      await projectFor(d.access, who, projectId, "project:read");
      throw new ForbiddenError("access.forbidden");
    }
  }

  async function orgExists(orgId: string) {
    const [row] = isUuid(orgId)
      ? await sql`select 1 from org where id = ${orgId} and deleted_at is null`
      : [];
    if (!row) throw new NotFoundError("organisation.not_found");
  }

  return {
    async read(who: Signed & { appUserId: string }, projectId: string) {
      // The email goes to the organisation's owners and admins, who may not be in the
      // project's workspace: they see this line of it all the same.
      const orgId = await orgOf(sql, projectId);
      const canKeep = await manages(orgId, who.appUserId);
      if (!canKeep) await projectFor(d.access, who, projectId, "project:read");
      return status(projectId, canKeep);
    },
    async keep(who: Signed & { appUserId: string }, projectId: string) {
      await manager(who, projectId);
      await keep(projectId, who.appUserId);
      return status(projectId, true);
    },
    async release(who: Signed & { appUserId: string }, projectId: string) {
      await manager(who, projectId);
      await release(projectId);
      return status(projectId, true);
    },
    staffKeep: async (by: string | null, projectId: string) => {
      await keep(projectId, by);
      return status(projectId, true);
    },
    staffRelease: async (projectId: string) => {
      await release(projectId);
      return status(projectId, true);
    },
    async exempt(by: string | null, orgId: string) {
      await orgExists(orgId);
      const now = d.now().toISOString();
      await inTransaction(sql, async (tx) => {
        await lockAudio(tx);
        await tx`insert into audio_exemption (org_id, set_by, set_at)
          values (${orgId}, ${by}, ${now}) on conflict (org_id) do nothing`;
        await tx`update audio_inactivity_notice
          set status = 'cancelled', cancel_reason = 'exempt', closed_at = ${now}
          where org_id = ${orgId} and status in ('noticed', 'deleting')`;
      });
      return { exempt: true };
    },
    async unexempt(orgId: string) {
      await orgExists(orgId);
      await sql`delete from audio_exemption where org_id = ${orgId}`;
      return { exempt: false };
    },
  };
}
