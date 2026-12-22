import type { Db } from "@dembrane/db";
import { schema } from "@dembrane/db";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  notInArray,
  type SQL,
  sql,
} from "drizzle-orm";
import { currentName } from "./actors";
import { type ObjectRef, objectNames } from "./names";

const { audit_event: e, audit_retention, org, org_membership, workspace, project } = schema;

export const DEFAULT_RETENTION_MONTHS = 12;
export const MIN_RETENTION_MONTHS = 6;
export const MAX_RETENTION_MONTHS = 24;
export const HOLD_RETENTION_MONTHS = 36;
/** How far back the filter pickers look, so opening them never reads a whole trail. */
export const FILTER_OPTION_DAYS = 90;

/**
 * What a reader may see: one organisation's whole trail, or their own actions. The caller
 * decides which from the reader's role; every query here is bound to it.
 */
export type ReadScope =
  | { readonly org: string }
  | {
      readonly org: null;
      readonly accountId: string;
      /** The organisations the person belongs to now: only their objects are named anew. */
      readonly memberOf?: readonly string[];
      /** Organisations the person cannot open yet: entries there name nothing. */
      readonly held?: readonly string[];
    };

export interface AuditFilter {
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
  /** app_user id of the person who acted. */
  readonly person?: string | undefined;
  readonly actions?: readonly string[] | undefined;
  readonly workspaceId?: string | undefined;
  readonly projectId?: string | undefined;
}

/** One action written into several organisations is one of the person's own actions. */
const firstCopy = sql`not exists (
  select 1 from audit_event o
  where o.event_id = ${e.eventId} and o.actor_account_id = ${e.actorAccountId}
    and o.seq < ${e.seq})`;

function within(scope: ReadScope): SQL[] {
  return scope.org === null
    ? [eq(e.actorAccountId, scope.accountId), firstCopy]
    : [eq(e.orgId, scope.org)];
}

function matching(scope: ReadScope, f: AuditFilter): SQL | undefined {
  return and(
    ...within(scope),
    f.from ? gte(e.occurredAt, f.from) : undefined,
    f.to ? lt(e.occurredAt, f.to) : undefined,
    f.person ? eq(e.actorUserId, f.person) : undefined,
    f.actions?.length ? inArray(e.action, [...f.actions]) : undefined,
    f.workspaceId ? eq(e.workspaceId, f.workspaceId) : undefined,
    f.projectId ? eq(e.projectId, f.projectId) : undefined,
  );
}

/** Whether a reader of their own entries may see the names in one. */
const mayName = (scope: ReadScope, event: { result: string; orgId: string | null }) =>
  scope.org !== null || (event.result === "ok" && !scope.held?.includes(event.orgId ?? ""));

/**
 * Names of workspaces and projects, read now: the trail stores ids only. In a person's own
 * view a refused request names nothing, since they may never have had access to it, and
 * neither does anything in an organisation they cannot open yet.
 */
function named(scope: ReadScope): SQL {
  if (scope.org !== null) return sql`true`;
  const ok = sql`${e.result} = 'ok'`;
  if (!scope.held?.length) return ok;
  return sql`(${ok} and (${e.orgId} is null or ${notInArray(e.orgId, [...scope.held])}))`;
}

/** The object a reader may have named from the object itself; null for any other entry. */
function nameable(scope: ReadScope, event: typeof e.$inferSelect): ObjectRef | null {
  const { orgId, objectType: type, objectId: id } = event;
  if (!orgId || !type || !id) return null;
  if (scope.org === null && (event.result !== "ok" || !scope.memberOf?.includes(orgId)))
    return null;
  return { orgId, type, id };
}

export function auditStore(db: Db) {
  const names = objectNames(db);
  return {
    /** Entries in the order they were written. `after` is the last seq already seen. */
    async page(
      scope: ReadScope,
      f: AuditFilter,
      opts: { limit: number; after?: number | undefined; ascending: boolean },
    ) {
      const seen =
        opts.after === undefined
          ? undefined
          : opts.ascending
            ? gt(e.seq, opts.after)
            : lt(e.seq, opts.after);
      const rows = await db
        .select({
          event: e,
          /** Only for dembrane staff, whom some readers are shown by name. */
          staffName: sql<string | null>`case when ${e.actorKind} = 'staff'
            then ${currentName(e.actorUserId, e.actorAccountId)} end`,
          workspaceName: sql<string | null>`case when ${named(scope)} then ${workspace.name} end`,
          projectName: sql<string | null>`case when ${named(scope)} then ${project.name} end`,
        })
        .from(e)
        .leftJoin(workspace, eq(workspace.id, e.workspaceId))
        .leftJoin(project, eq(project.id, e.projectId))
        .where(and(matching(scope, f), seen))
        .orderBy(opts.ascending ? asc(e.seq) : desc(e.seq))
        .limit(opts.limit);
      // The name written on the entry, otherwise the object's name as it reads now.
      const wanted = rows.flatMap(({ event }) =>
        event.objectName ? [] : (nameable(scope, event) ?? []),
      );
      const current = await names.current(wanted);
      return rows.map((row) => {
        const ref = nameable(scope, row.event);
        const written = mayName(scope, row.event) ? row.event.objectName : null;
        return { ...row, objectName: written ?? (ref ? current(ref) : null) };
      });
    },

    /** The values of the last FILTER_OPTION_DAYS in the scope, for the filter pickers. */
    async options(scope: ReadScope) {
      const since = new Date(Date.now() - FILTER_OPTION_DAYS * 86_400_000);
      const where = and(...within(scope), gte(e.occurredAt, since));
      const [actions, people, workspaces, projects] = await Promise.all([
        db
          .select({ value: e.action, count: sql<number>`count(*)::int` })
          .from(e)
          .where(where)
          .groupBy(e.action)
          .orderBy(asc(e.action)),
        db
          .select({
            value: sql<string>`${e.actorUserId}::text`,
            // The address of the person's latest entry.
            label: sql<string>`(array_agg(${e.actorEmail} order by ${e.seq} desc))[1]`,
            staff: sql<boolean>`bool_or(${e.actorKind} = 'staff')`,
            name: currentName(
              e.actorUserId,
              sql`(select directus_user_id from app_user where id = ${e.actorUserId})`,
            ),
            count: sql<number>`count(*)::int`,
          })
          .from(e)
          .where(and(where, sql`${e.actorUserId} is not null`))
          .groupBy(e.actorUserId)
          .orderBy(sql`2`),
        db
          .select({
            value: sql<string>`${workspace.id}::text`,
            label: workspace.name,
            count: sql<number>`count(*)::int`,
          })
          .from(e)
          .innerJoin(workspace, eq(workspace.id, e.workspaceId))
          .where(and(where, named(scope)))
          .groupBy(workspace.id, workspace.name)
          .orderBy(asc(workspace.name)),
        db
          .select({
            value: sql<string>`${project.id}::text`,
            label: sql<string>`coalesce(${project.name}, ${project.id}::text)`,
            count: sql<number>`count(*)::int`,
          })
          .from(e)
          .innerJoin(project, eq(project.id, e.projectId))
          .where(and(where, named(scope)))
          .groupBy(project.id, project.name)
          .orderBy(sql`2`),
      ]);
      return { actions, people, workspaces, projects };
    },

    /** The organisations whose whole trail this person may read, given the managing roles. */
    managedOrganisations(appUserId: string, roles: readonly string[]) {
      return db
        .select({ id: org.id, name: org.name })
        .from(org_membership)
        .innerJoin(org, eq(org.id, org_membership.org_id))
        .where(
          and(
            eq(org_membership.user_id, appUserId),
            inArray(org_membership.role, [...roles]),
            isNull(org_membership.deleted_at),
            isNull(org.deleted_at),
          ),
        )
        .orderBy(asc(org.name));
    },

    async organisation(orgId: string) {
      const [row] = await db
        .select({ id: org.id, name: org.name })
        .from(org)
        .where(eq(org.id, orgId))
        .limit(1);
      return row ?? null;
    },

    async retention(orgId: string) {
      const [row] = await db
        .select({ months: audit_retention.months, holdUntil: audit_retention.holdUntil })
        .from(audit_retention)
        .where(eq(audit_retention.orgId, orgId))
        .limit(1);
      return {
        months: row?.months ?? DEFAULT_RETENTION_MONTHS,
        holdUntil: row?.holdUntil ?? null,
      };
    },

    /**
     * What keeping `months` months removes: the organisation's entries older than the cutoff,
     * counted by the clock and arithmetic the purge uses.
     */
    async olderThan(orgId: string, months: number) {
      const [row] = (await db.execute(sql`
        with c as (select now() - make_interval(months => ${months}::int) as before)
        select c.before, (select count(*)::int from audit_event a
          where a.org_id = ${orgId}::uuid and a.recorded_at < c.before) as entries
        from c`)) as unknown as { before: string; entries: number }[];
      return { before: new Date(row?.before as string), entries: row?.entries ?? 0 };
    },

    /**
     * The settings, held until the transaction ends, so what a change is compared with is
     * what it replaces. A row is made first: there is nothing to hold without one.
     */
    async lockRetention(orgId: string) {
      await db.insert(audit_retention).values({ orgId }).onConflictDoNothing();
      const [row] = await db
        .select({ months: audit_retention.months, holdUntil: audit_retention.holdUntil })
        .from(audit_retention)
        .where(eq(audit_retention.orgId, orgId))
        .for("update");
      return row as { months: number; holdUntil: string | null };
    },

    async setRetentionMonths(orgId: string, months: number) {
      await db
        .insert(audit_retention)
        .values({ orgId, months })
        .onConflictDoUpdate({
          target: audit_retention.orgId,
          set: { months, updatedAt: new Date() },
        });
    },

    async setHold(orgId: string, holdUntil: string | null) {
      await db
        .insert(audit_retention)
        .values({ orgId, holdUntil })
        .onConflictDoUpdate({
          target: audit_retention.orgId,
          set: { holdUntil, updatedAt: new Date() },
        });
    },

    /**
     * The organisations with entries, and null for the entries of none. Each step jumps to
     * the next id in the index, so the cost follows the organisations, not the entries.
     */
    async organisationsInTrail(): Promise<(string | null)[]> {
      const rows = (await db.execute(sql`
        with recursive found as (
          (select org_id from audit_event where org_id is not null order by org_id limit 1)
          union all
          select (select a.org_id from audit_event a
                  where a.org_id > found.org_id order by a.org_id limit 1)
          from found where found.org_id is not null
        )
        select org_id::text as org_id from found where org_id is not null`)) as unknown as {
        org_id: string;
      }[];
      return [...rows.map((r) => r.org_id), null];
    },

    /** Removes up to `batch` of one organisation's entries past its retention. */
    async purge(orgId: string | null, batch: number): Promise<number> {
      const [row] = (await db.execute(
        sql`select audit_event_purge(${orgId}::uuid, ${batch}::int) as removed`,
      )) as unknown as { removed: number }[];
      return row?.removed ?? 0;
    },
  };
}

export type AuditStore = ReturnType<typeof auditStore>;
export type AuditRow = Awaited<ReturnType<AuditStore["page"]>>[number];
