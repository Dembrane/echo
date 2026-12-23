import { type Access, type AccessStore, ORG_MANAGERS } from "@dembrane/access";
import { allowanceForWorkspace, requireProjectRoom, withAllowanceLock } from "@dembrane/allowance";
import { noteChange, noteProjects } from "@dembrane/audit";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  isUuid,
  NotFoundError,
  newId,
} from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { projectFor, type RiskGuard, type Signed, typedName } from "@dembrane/http";
import type { JobSink } from "@dembrane/queue";
import { type BulkFilters, bulkSoftDelete, selected } from "./bulk";
import { recordIntent } from "./intent";
import { destroyNow } from "./jobs";
import { readNotices } from "./notices";
import { opensTo } from "./open";
import {
  countRecords,
  pendingInBatch,
  type RecordFilters,
  readRecords,
  type Scope,
  toCsv,
} from "./records";
import { destructionSettings } from "./settings";
import {
  allowLongStatements,
  clientOf,
  inTransaction,
  type Row,
  type Sql,
  sqlOf,
  type Tx,
} from "./sql";
import { type StatementLanguage, statementPdf } from "./statement";
import {
  type DestroyableType,
  type DestructionMode,
  MAX_GRACE_DAYS,
  METERING_SOURCE,
  type MetadataMode,
  runsOut,
  type Target,
} from "./types";

export interface DestructionDeps {
  readonly db: Db;
  readonly access: Access;
  readonly accessStore: AccessStore;
  readonly jobs: JobSink;
  readonly mode: DestructionMode;
  /** DESTRUCTION_SINCE: what was deleted before it keeps no time limit. */
  readonly since: Date | null;
  readonly backupRetentionDays: number;
  /** A restored workspace takes its seats back: reconciles its billing account. */
  readonly onWorkspaceRestored: (billingAccountId: string) => Promise<void>;
  readonly now: () => Date;
  /** The only origin a permanent deletion is taken from. */
  readonly dashboardUrl: string;
  /**
   * Every owner of the organisation hears of a deletion someone made permanent by hand. A
   * conversation's name is often a participant's, so one is told of without it. Like the one
   * below, called inside the change's transaction: there is no change without the notice.
   */
  readonly onDestroyedByHand: (
    tx: Tx,
    orgId: string,
    name: string | null,
    appUserId: string,
  ) => Promise<void>;
  /** Every owner hears that deleted items can now be restored for fewer days. */
  readonly onGraceShortened: (
    tx: Tx,
    orgId: string,
    days: number,
    appUserId: string,
  ) => Promise<void>;
}

/** A signed-in caller; the routes refuse one without an app user. */
export type Caller = Signed & { readonly appUserId: string };

const PAGE = 100;
const DAY_MS = 86_400_000;

export function destructionService(d: DestructionDeps) {
  const sql = clientOf(d.db);
  const settings = destructionSettings(sql);
  const iso = () => d.now().toISOString();

  /**
   * Recently deleted, bulk delete, restore and the log take project:delete. `only` is set for
   * someone who holds it without being admin or owner: they reach the projects they can open.
   */
  async function admin(
    who: Caller,
    workspaceId: string,
  ): Promise<{ orgId: string | null; only: string | null }> {
    if (!isUuid(workspaceId)) throw new NotFoundError("workspace.not_found");
    const access = await d.access.workspace(who, workspaceId, "project:delete", d.now());
    const all = access.role === "admin" || access.role === "owner";
    return { orgId: access.workspace.orgId, only: all ? null : who.appUserId };
  }

  /** Deleted workspaces have no members to ask: their organisation's admins decide. */
  async function manager(who: Caller, orgId: string): Promise<void> {
    const role = isUuid(orgId) ? await d.accessStore.orgRole(orgId, who.appUserId) : null;
    if (!role) throw new NotFoundError("organisation.not_found");
    if (!ORG_MANAGERS.includes(role)) throw new ForbiddenError("access.forbidden");
  }

  async function orgName(orgId: string): Promise<string> {
    const [org] = await sql<{ name: string | null }[]>`select name from org where id = ${orgId}`;
    return typedName({ id: orgId, name: org?.name ?? null });
  }

  const info = (graceDays: number) => ({
    grace_days: graceDays,
    mode: d.mode,
    backup_retention_days: d.backupRetentionDays,
  });

  const deadline = (deletedAt: string, graceDays: number) =>
    new Date(Date.parse(deletedAt) + graceDays * DAY_MS);

  /** When an item stops being restorable; null where nothing will ever destroy it. */
  const endsAt = (deletedAt: string, graceDays: number) =>
    runsOut(d.mode, d.since, deletedAt) ? deadline(deletedAt, graceDays) : null;

  /** `runsOut` the other way round, for a query: the rows that keep no time limit. */
  const kept = (column: string) =>
    d.mode !== "execute"
      ? sql`true`
      : d.since
        ? sql`${sql(column)} < ${d.since.toISOString()}::timestamptz`
        : sql`false`;

  /**
   * Locks a deleted item that belongs to the scope and is still inside its undo window, the
   * one state in which it can be restored or destroyed now.
   */
  async function lockRestorable(
    tx: Sql,
    target: Target,
    scope: Scope,
    graceDays: number,
  ): Promise<Row> {
    if (!isUuid(target.id)) throw new NotFoundError("destruction.not_found");
    const [row] = await tx`select * from ${tx(target.type)} where id = ${target.id} for update`;
    const [record] = await tx`select status from destruction_record
      where object_type = ${target.type} and object_id = ${target.id}`;
    let belongs = false;
    if (row && "orgId" in scope) belongs = row.org_id === scope.orgId;
    else if (row && "workspaceId" in scope) {
      const projectId = (target.type === "project" ? row.id : row.project_id) as string;
      const [p] = await tx`select workspace_id, is_sample from project
        where project.id = ${projectId} and ${opensTo(tx, "project", scope.only)}`;
      belongs =
        p?.workspace_id === scope.workspaceId && !p.is_sample && row.source !== METERING_SOURCE;
    }
    if (!row || !belongs || !row.deleted_at) throw new NotFoundError("destruction.not_found");
    if (record && record.status !== "scheduled") throw new ConflictError("destruction.in_progress");
    const ends = endsAt(row.deleted_at as string, graceDays);
    if (ends && ends <= d.now()) throw new ConflictError("destruction.window_closed");
    return row;
  }

  async function undelete(tx: Sql, target: Target) {
    await tx`update ${tx(target.type)} set deleted_at = null, updated_at = ${iso()}
      where id = ${target.id}`;
    await tx`delete from destruction_record where object_type = ${target.type}
      and object_id = ${target.id} and status = 'scheduled'`;
  }

  async function requireLiveProject(tx: Sql, projectId: string) {
    const [p] = await tx`select deleted_at from project where id = ${projectId} for share`;
    if (!p || p.deleted_at) throw new ConflictError("destruction.parent_deleted");
  }

  async function destroy(
    who: Caller,
    /** Null for a workspace outside any organisation, which has no owners to tell. */
    orgId: string | null,
    target: Target,
    scope: Scope,
    graceDays: number,
    guard: RiskGuard,
  ) {
    if (d.mode !== "execute") throw new ConflictError("destruction.disabled");
    const batchId = newId();
    const recordId = await d.db.transaction(async (change) => {
      const tx = sqlOf(change);
      await allowLongStatements(tx);
      const row = await lockRestorable(tx, target, scope, graceDays);
      const name = itemName(target, row);
      guard(name);
      const actor = { executor: "user" as const, userId: who.appUserId, batchId };
      // From this commit on the item cannot be restored; the worker does the removing.
      const intent = await recordIntent(tx, target, actor, { now: iso() });
      if (intent.status === "skipped")
        throw new ConflictError("destruction.parent_deleted", {
          message: "This workspace still has projects",
        });
      const [record] = await tx<{ id: string }[]>`select id from destruction_record
        where object_type = ${target.type} and object_id = ${target.id}`;
      const told = target.type === "conversation" ? null : name;
      if (orgId) await d.onDestroyedByHand(change, orgId, told, who.appUserId);
      return (record as { id: string }).id;
    });
    // If this fails the daily run finishes it: the record already says it is being destroyed.
    await d.jobs.enqueue(destroyNow, { recordId }, { workflowId: `destruction.now:${batchId}` });
    return { status: "destroying" as const };
  }

  async function log(scope: Scope, f: RecordFilters, page: number) {
    const [records, total] = await Promise.all([
      readRecords(sql, scope, f, { limit: PAGE, offset: (page - 1) * PAGE }),
      countRecords(sql, scope, f),
    ]);
    return { records, total, page, page_size: PAGE };
  }

  async function statement(
    scope: Scope,
    orgId: string | null,
    batchId: string,
    language: StatementLanguage,
  ) {
    if (!isUuid(batchId)) throw new NotFoundError("destruction.not_found");
    const records = await readRecords(sql, scope, { batchId }, null);
    if (!records.some((r) => r.status === "destroyed"))
      throw new NotFoundError("destruction.statement_not_ready");
    const [org] = orgId ? await sql`select name from org where id = ${orgId}` : [];
    return statementPdf(
      {
        batchId,
        organisation: (org?.name as string | undefined) ?? null,
        records,
        pending: await pendingInBatch(sql, scope, batchId),
        generatedAt: d.now(),
      },
      language,
    );
  }

  return {
    // ── settings ────────────────────────────────────────────────────

    async orgSettings(who: Caller, orgId: string) {
      await manager(who, orgId);
      return info(await settings.graceDays(orgId));
    },

    /**
     * What a shorter time to restore destroys at the next run: the deleted items that can be
     * restored today and would not be, counted as the Deleted data lists show them.
     */
    async gracePreview(who: Caller, orgId: string, days: number) {
      await manager(who, orgId);
      const current = await settings.graceDays(orgId);
      const now = iso();
      const lost = (column: string) => sql`
        ${sql(column)} <= ${now}::timestamptz - make_interval(days => ${days}::int)
        and ${sql(column)} > ${now}::timestamptz - make_interval(days => ${current}::int)
        and not ${kept(column)}`;
      const open = (type: string, column: string) => sql`not exists (
        select 1 from destruction_record r where r.object_type = ${type}
          and r.object_id = ${sql(column)} and r.status <> 'scheduled')`;
      const [row] = await sql<{ items: number }[]>`
        select (
          (select count(*) from workspace w where w.org_id = ${orgId}
            and ${lost("w.deleted_at")} and ${open("workspace", "w.id")})
          + (select count(*) from project p join workspace w on w.id = p.workspace_id
            where w.org_id = ${orgId} and w.deleted_at is null and not p.is_sample
              and ${lost("p.deleted_at")} and ${open("project", "p.id")})
          + (select count(*) from conversation c join project p on p.id = c.project_id
            join workspace w on w.id = p.workspace_id
            where w.org_id = ${orgId} and w.deleted_at is null and p.deleted_at is null
              and not p.is_sample and c.source is distinct from ${METERING_SOURCE}
              and ${lost("c.deleted_at")} and ${open("conversation", "c.id")})
        )::int as items`;
      return { items: row?.items ?? 0, confirm_word: await orgName(orgId) };
    },

    /**
     * A longer time to restore takes nothing away. A shorter one destroys for good what is
     * already older than it, so it is guarded and every owner hears.
     */
    async setGraceDays(who: Caller, orgId: string, days: number, guard: RiskGuard) {
      await manager(who, orgId);
      const clamped = Math.min(Math.max(days, 0), MAX_GRACE_DAYS);
      const word = await orgName(orgId);
      await d.db.transaction(async (change) => {
        const held = destructionSettings(sqlOf(change));
        const before = await held.lockGraceDays(orgId, who.appUserId, iso());
        const shorter = clamped < before;
        if (shorter) guard(word);
        noteChange("grace_days", before, clamped);
        await held.setGraceDays(orgId, clamped, who.appUserId, iso());
        if (shorter) await d.onGraceShortened(change, orgId, clamped, who.appUserId);
      });
      return info(clamped);
    },

    /** Any member may read how long a deleted item can be restored: the delete dialogs say it. */
    async workspaceSettings(who: Caller, workspaceId: string) {
      if (!isUuid(workspaceId)) throw new NotFoundError("workspace.not_found");
      const access = await d.access.workspace(who, workspaceId, "project:read", d.now());
      return {
        ...info(await settings.graceDays(access.workspace.orgId)),
        metadata_on_destruction: await settings.metadataMode(workspaceId),
      };
    },

    async setMetadataMode(who: Caller, workspaceId: string, mode: MetadataMode) {
      if (!isUuid(workspaceId)) throw new NotFoundError("workspace.not_found");
      await d.access.workspace(who, workspaceId, "settings:manage", d.now());
      noteChange("deletion_log_detail", await settings.metadataMode(workspaceId), mode);
      await settings.setMetadataMode(workspaceId, mode, who.appUserId, iso());
      return this.workspaceSettings(who, workspaceId);
    },

    /** What of a project the dashboard marks as built partly on data destroyed since. */
    async notices(who: Caller, projectId: string) {
      await projectFor(d.access, who, projectId, "project:read");
      return readNotices(sql, projectId);
    },

    // ── recently deleted ────────────────────────────────────────────

    async recentlyDeleted(who: Caller, workspaceId: string, page: number) {
      const { orgId, only } = await admin(who, workspaceId);
      const grace = await settings.graceDays(orgId);
      const now = iso();
      // Restorable items, and those whose destruction is running.
      const listed = sql`
        with items as (
          select 'project' as type, t.id, t.name, null::uuid as project_id,
            null::text as project_name, t.deleted_at
          from project t where t.workspace_id = ${workspaceId} and not t.is_sample
            and t.deleted_at is not null and ${opensTo(sql, "t", only)}
          union all
          select 'conversation', c.id, coalesce(nullif(c.title, ''), c.participant_name),
            p.id, p.name, c.deleted_at
          from conversation c join project p on p.id = c.project_id
          where p.workspace_id = ${workspaceId} and not p.is_sample and p.deleted_at is null
            and c.deleted_at is not null and c.source is distinct from ${METERING_SOURCE}
            and ${opensTo(sql, "p", only)}
        )
        select i.*, r.status, r.batch_id, r.trigger, r.with_reports,
          coalesce(nullif(u.display_name, ''), u.email) as deleted_by_name
        from items i
        left join destruction_record r on r.object_type = i.type and r.object_id = i.id
        left join app_user u on u.id = r.requested_by
        where r.status = 'destroying'
          or i.deleted_at > ${now}::timestamptz - make_interval(days => ${grace}::int)
          or ${kept("i.deleted_at")}`;
      // A project's rows say what goes with it, for the dialog that deletes it for good.
      const rows = await sql`
        select l.*,
          (select count(*)::int from conversation c where l.type = 'project'
            and c.project_id = l.id and c.source is distinct from ${METERING_SOURCE})
            as conversations,
          (select count(*)::int from project_report pr where l.type = 'project'
            and pr.project_id = l.id) as reports
        from (select * from (${listed}) l
          order by deleted_at desc, id limit ${PAGE} offset ${(page - 1) * PAGE}) l
        order by l.deleted_at desc, l.id`;
      const [count] = await sql`select count(*)::int as n from (${listed}) l`;
      return {
        ...info(grace),
        total: Number(count?.n ?? 0),
        page,
        page_size: PAGE,
        items: rows.map((r) => ({
          type: r.type as DestroyableType,
          id: r.id as string,
          name: (r.name as string | null) ?? null,
          project_id: (r.project_id as string | null) ?? null,
          project_name: (r.project_name as string | null) ?? null,
          deleted_at: new Date(r.deleted_at as string).toISOString(),
          destroy_after: endsAt(r.deleted_at as string, grace)?.toISOString() ?? null,
          deleted_by_name: (r.deleted_by_name as string | null) ?? null,
          batch_id: r.trigger === "bulk" ? (r.batch_id as string) : null,
          with_reports: r.with_reports === true,
          destroying: r.status === "destroying",
          ...(r.type === "project" && {
            contents: { conversations: Number(r.conversations), reports: Number(r.reports) },
          }),
        })),
      };
    },

    async restore(who: Caller, workspaceId: string, target: Target) {
      const { orgId, only } = await admin(who, workspaceId);
      const grace = await settings.graceDays(orgId);
      const run = (tx: Sql) => async () => {
        const row = await lockRestorable(tx, target, { workspaceId, only }, grace);
        if (target.type === "conversation") await requireLiveProject(tx, row.project_id as string);
        await undelete(tx, target);
        noteProjects([target.type === "project" ? target.id : (row.project_id as string)]);
      };
      // A restored project takes its place under the free tier's project limit again.
      const allowance =
        target.type === "project" ? await allowanceForWorkspace(d.db, workspaceId, d.now()) : null;
      if (allowance)
        await withAllowanceLock(d.db, allowance, async (tx) => {
          await requireProjectRoom(tx, allowance);
          await inTransaction(sql, (inner) => run(inner)());
        });
      else await inTransaction(sql, (tx) => run(tx)());
      return { status: "restored" as const };
    },

    /** Undoes one bulk delete: every conversation of the batch that can still come back. */
    async restoreBatch(who: Caller, workspaceId: string, batchId: string) {
      const { orgId, only } = await admin(who, workspaceId);
      if (!isUuid(batchId)) throw new NotFoundError("destruction.not_found");
      const grace = await settings.graceDays(orgId);
      const restored = await inTransaction(sql, async (tx) => {
        // The locks come first, in a statement of their own: a destroy now that got there
        // first has committed by the time they are granted, and the statement below then
        // sees its records as they are. In one statement it would restore, and drop the
        // record of, a conversation that is being destroyed.
        await tx`
          select c.id from conversation c join project p on p.id = c.project_id
          where c.id in (select object_id from destruction_record
            where batch_id = ${batchId} and workspace_id = ${workspaceId}
              and object_type = 'conversation')
          order by c.id for update of c for share of p`;
        const rows = await tx`
          with back as (
            update conversation c set deleted_at = null, updated_at = ${iso()}
            from destruction_record r, project p
            where r.batch_id = ${batchId} and r.workspace_id = ${workspaceId}
              and r.object_type = 'conversation' and r.status = 'scheduled'
              and c.id = r.object_id and p.id = c.project_id and p.deleted_at is null
              and p.workspace_id = ${workspaceId} and ${opensTo(tx, "p", only)}
              and (c.deleted_at > ${iso()}::timestamptz - make_interval(days => ${grace}::int)
                or ${kept("c.deleted_at")})
            returning c.id, c.project_id
          ), gone as (
            delete from destruction_record where object_type = 'conversation'
              and status = 'scheduled' and object_id in (select id from back)
          )
          select project_id from back`;
        noteProjects(rows.map((r) => r.project_id as string));
        return rows.length;
      });
      if (!restored) throw new ConflictError("destruction.window_closed");
      return { status: "restored" as const, restored };
    },

    async destroyNow(who: Caller, workspaceId: string, target: Target, guard: RiskGuard) {
      const { orgId, only } = await admin(who, workspaceId);
      if (target.type === "workspace") throw new NotFoundError("destruction.not_found");
      const grace = await settings.graceDays(orgId);
      return destroy(who, orgId, target, { workspaceId, only }, grace, guard);
    },

    // ── deleted workspaces, by their organisation's admins ──────────

    async deletedWorkspaces(who: Caller, orgId: string) {
      await manager(who, orgId);
      const grace = await settings.graceDays(orgId);
      const rows = await sql`
        select w.id, w.name, w.deleted_at, r.status,
          coalesce(nullif(u.display_name, ''), u.email) as deleted_by_name,
          (select count(*)::int from project p
            where p.workspace_id = w.id and not p.is_sample) as projects,
          (select count(*)::int from conversation c join project p on p.id = c.project_id
            where p.workspace_id = w.id and not p.is_sample
              and c.source is distinct from ${METERING_SOURCE}) as conversations,
          (select count(*)::int from project_report pr join project p on p.id = pr.project_id
            where p.workspace_id = w.id and not p.is_sample) as reports
        from workspace w
        left join destruction_record r on r.object_type = 'workspace' and r.object_id = w.id
        left join app_user u on u.id = r.requested_by
        where w.org_id = ${orgId} and w.deleted_at is not null and (r.status = 'destroying'
          or w.deleted_at > ${iso()}::timestamptz - make_interval(days => ${grace}::int)
          or ${kept("w.deleted_at")})
        order by w.deleted_at desc, w.id`;
      return {
        ...info(grace),
        items: rows.map((r) => ({
          type: "workspace" as const,
          id: r.id as string,
          name: (r.name as string | null) ?? null,
          deleted_at: new Date(r.deleted_at as string).toISOString(),
          destroy_after: endsAt(r.deleted_at as string, grace)?.toISOString() ?? null,
          deleted_by_name: (r.deleted_by_name as string | null) ?? null,
          destroying: r.status === "destroying",
          /** What goes with it, for the dialog that deletes it for good. */
          contents: {
            projects: Number(r.projects),
            conversations: Number(r.conversations),
            reports: Number(r.reports),
          },
        })),
      };
    },

    async restoreWorkspace(who: Caller, orgId: string, workspaceId: string) {
      await manager(who, orgId);
      const grace = await settings.graceDays(orgId);
      const target: Target = { type: "workspace", id: workspaceId };
      const account = await inTransaction(sql, async (tx) => {
        const row = await lockRestorable(tx, target, { orgId }, grace);
        // The sample copy was deleted with the workspace, at the same instant.
        await tx`update project set deleted_at = null, updated_at = ${iso()}
          where workspace_id = ${workspaceId} and is_sample
            and deleted_at = ${row.deleted_at as string}`;
        await undelete(tx, target);
        const back = await tx<{ id: string }[]>`select id from project
          where workspace_id = ${workspaceId} and deleted_at is null`;
        noteProjects(back.map((p) => p.id));
        return row.billing_account_id as string | null;
      });
      if (account) await d.onWorkspaceRestored(account);
      return { status: "restored" as const };
    },

    async destroyWorkspaceNow(who: Caller, orgId: string, workspaceId: string, guard: RiskGuard) {
      await manager(who, orgId);
      return destroy(
        who,
        orgId,
        { type: "workspace", id: workspaceId },
        { orgId },
        await settings.graceDays(orgId),
        guard,
      );
    },

    // ── bulk delete ─────────────────────────────────────────────────

    /** What the filters can be set to: the workspace's projects and their tags. */
    async bulkOptions(who: Caller, workspaceId: string) {
      const { only } = await admin(who, workspaceId);
      const projects = await sql<{ id: string; name: string | null }[]>`
        select id, name from project where workspace_id = ${workspaceId}
          and deleted_at is null and not is_sample and ${opensTo(sql, "project", only)}
        order by lower(name), id`;
      const tags = await sql<{ id: string; text: string | null; project_id: string }[]>`
        select t.id, t.text, t.project_id from project_tag t
        join project p on p.id = t.project_id
        where p.workspace_id = ${workspaceId} and p.deleted_at is null and not p.is_sample
          and ${opensTo(sql, "p", only)}
        order by lower(t.text), t.id`;
      return { projects, tags };
    },

    async bulkPreview(who: Caller, workspaceId: string, f: BulkFilters) {
      const { only } = await admin(who, workspaceId);
      requireFilter(f);
      return { conversations: (await selected(sql, workspaceId, f, only)).length };
    },

    /** `confirm` is the count the person typed: the selection must still be that size. */
    async bulkDelete(
      who: Caller,
      workspaceId: string,
      f: BulkFilters,
      confirm: number,
      withReports: boolean,
    ) {
      const { only } = await admin(who, workspaceId);
      requireFilter(f);
      const ids = await selected(sql, workspaceId, f, only);
      if (!ids.length || ids.length !== confirm)
        throw new ConflictError("destruction.selection_changed", {
          params: { count: ids.length },
        });
      const by = who.appUserId;
      const out = await bulkSoftDelete(sql, workspaceId, f, ids, by, iso(), withReports, only);
      return { batch_id: out.batchId, deleted: out.deleted };
    },

    // ── the deletion log ────────────────────────────────────────────

    async workspaceLog(who: Caller, workspaceId: string, f: RecordFilters, page: number) {
      const { only } = await admin(who, workspaceId);
      return log({ workspaceId, only }, f, page);
    },
    async workspaceCsv(who: Caller, workspaceId: string, f: RecordFilters) {
      const { only } = await admin(who, workspaceId);
      return toCsv(await readRecords(sql, { workspaceId, only }, f, null));
    },
    async workspaceStatement(
      who: Caller,
      workspaceId: string,
      batchId: string,
      language: StatementLanguage,
    ) {
      const { orgId, only } = await admin(who, workspaceId);
      return statement({ workspaceId, only }, orgId, batchId, language);
    },
    async orgLog(who: Caller, orgId: string, f: RecordFilters, page: number) {
      await manager(who, orgId);
      return log({ orgId }, f, page);
    },
    async orgCsv(who: Caller, orgId: string, f: RecordFilters) {
      await manager(who, orgId);
      return toCsv(await readRecords(sql, { orgId }, f, null));
    },
    async orgStatement(who: Caller, orgId: string, batchId: string, language: StatementLanguage) {
      await manager(who, orgId);
      return statement({ orgId }, orgId, batchId, language);
    },
  };
}

function requireFilter(f: BulkFilters) {
  if (!f.projectIds.length && !f.tagIds.length && !f.endedBefore)
    throw new BadRequestError("destruction.filter_required");
}

export type DestructionService = ReturnType<typeof destructionService>;

/** What the person types to delete an item for good: its name as the lists show it. */
function itemName(target: Target, row: Row): string {
  const name =
    target.type === "conversation"
      ? (row.title as string | null) || (row.participant_name as string | null)
      : (row.name as string | null);
  return name?.trim() || target.id;
}
