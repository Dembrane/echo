import type { Db } from "@dembrane/db";
import { type SQL, sql } from "drizzle-orm";
import { isUuidText } from "./scope";

/**
 * What an entry's object is called. A name is only ever given together with the organisation
 * that holds the object, so no organisation's trail names another's.
 */

/** An object as an entry in one organisation's trail refers to it. */
export interface ObjectRef {
  readonly orgId: string;
  readonly type: string;
  readonly id: string;
}

/** Rows of (id, org_id, name) for the ids asked about. */
type Source = (ids: SQL, orgs: SQL) => SQL;

/** An item that sits in a project: `from` aliases it t. */
const inProject =
  (from: SQL, name: SQL): Source =>
  (ids) =>
    sql`
    select t.id::text as id, w.org_id::text as org_id, ${name} as name
    from ${from} t
    join project p on p.id::text = t.project_id::text
    join workspace w on w.id = p.workspace_id
    where t.id in (${ids})`;

/** An item that sits in a workspace. */
const inWorkspace =
  (from: SQL, name: SQL): Source =>
  (ids) =>
    sql`
    select t.id::text as id, w.org_id::text as org_id, ${name} as name
    from ${from} t join workspace w on w.id = t.workspace_id
    where t.id in (${ids})`;

/**
 * Names an organisation gives its own items. These are written on the entry, so they stay
 * readable after the item is renamed or gone.
 */
const KEPT: Readonly<Record<string, Source>> = {
  org: (ids) => sql`
    select t.id::text as id, t.id::text as org_id, t.name from org t where t.id in (${ids})`,
  workspace: (ids) => sql`
    select t.id::text as id, t.org_id::text as org_id, t.name
    from workspace t where t.id in (${ids})`,
  project: inWorkspace(sql`project`, sql`t.name`),
  tag: inProject(sql`project_tag`, sql`t.text`),
  webhook: inProject(sql`project_webhook`, sql`t.name`),
  prompt_template: inWorkspace(sql`prompt_template`, sql`t.title`),
  methodology: inWorkspace(sql`methodology`, sql`t.name`),
  role: (ids) => sql`
    select t.id::text as id, t.org_id::text as org_id, t.name
    from org_custom_role t where t.id in (${ids})`,
  email_domain: (ids) => sql`
    select t.id::text as id, t.org_id::text as org_id, t.domain as name
    from org_sso_domain t where t.id in (${ids})`,
};

/** The title the dashboard shows: a report's first heading, otherwise the name it was given. */
const reportName = sql`case when t.kind = 'report'
  then substring(t.content from '(?n)^#[ \\t]+(.+)$')
  else coalesce(
    (select nullif(trim(l.name), '') from agent_loop l
      where l.report_id::text = t.id::text order by l.created_at desc limit 1),
    left(t.user_instructions, 200)) end`;

/** A person, named only to an organisation they belong or belonged to. */
const person: Source = (ids, orgs) => sql`
  select t.id::text as id, m.org_id::text as org_id, t.display_name as name
  from app_user t
  join (
    select user_id, org_id from org_membership where org_id in (${orgs})
    union
    select m.user_id, w.org_id from workspace_membership m
    join workspace w on w.id = m.workspace_id where w.org_id in (${orgs})
  ) m on m.user_id = t.id
  where t.id in (${ids})`;

const report = inProject(sql`project_report`, reportName);

/**
 * Names that can say who a person is or what was said. They are never written to the trail:
 * once the object is destroyed, its name is gone from here too.
 */
const LIVE: Readonly<Record<string, Source>> = {
  conversation: inProject(
    sql`conversation`,
    sql`coalesce(nullif(trim(t.participant_name), ''), t.title)`,
  ),
  chat: inProject(sql`project_chat`, sql`t.name`),
  report,
  canvas: report,
  popcorn: report,
  presentation: report,
  user: person,
  membership: (ids) => sql`
    select t.id::text as id, w.org_id::text as org_id, a.display_name as name
    from workspace_membership t
    join workspace w on w.id = t.workspace_id
    join app_user a on a.id = t.user_id
    where t.id in (${ids})`,
};

export const KEPT_NAMES: ReadonlySet<string> = new Set(Object.keys(KEPT));
export const NAMED_BY_OBJECT: ReadonlySet<string> = new Set([
  ...Object.keys(KEPT),
  ...Object.keys(LIVE),
]);

/** Reports are numbered; everything else with a name has a UUID. */
const NUMBERED: ReadonlySet<string> = new Set(["report", "canvas", "popcorn", "presentation"]);
const NUMBER = /^\d{1,18}$/;
const NAME_MAX = 200;

const key = (r: ObjectRef) => `${r.orgId} ${r.type} ${r.id.toLowerCase()}`;

export function objectNames(db: Db) {
  async function read(type: string, ids: readonly string[], orgs: readonly string[]) {
    const numbered = NUMBERED.has(type);
    const wanted = ids.filter((id) => (numbered ? NUMBER.test(id) : isUuidText(id)));
    const source = KEPT[type] ?? LIVE[type];
    if (!source || !wanted.length) return [];
    const list = (values: readonly string[], as: SQL) =>
      sql.join(
        values.map((v) => sql`${v}::${as}`),
        sql`, `,
      );
    return (await db.execute(
      source(list(wanted, numbered ? sql`bigint` : sql`uuid`), list(orgs, sql`uuid`)),
    )) as unknown as { id: string; org_id: string; name: string | null }[];
  }

  return {
    /** The names of these objects as they read now, one query for each kind. */
    async current(refs: readonly ObjectRef[]): Promise<(ref: ObjectRef) => string | null> {
      const types = new Map<string, { ids: Set<string>; orgs: Set<string> }>();
      for (const r of refs) {
        const t = types.get(r.type) ?? { ids: new Set<string>(), orgs: new Set<string>() };
        t.ids.add(r.id);
        t.orgs.add(r.orgId);
        types.set(r.type, t);
      }
      const names = new Map<string, string>();
      await Promise.all(
        [...types].map(async ([type, t]) => {
          for (const row of await read(type, [...t.ids], [...t.orgs])) {
            const name = row.name?.trim().slice(0, NAME_MAX);
            if (name) names.set(key({ orgId: row.org_id, type, id: row.id }), name);
          }
        }),
      );
      return (ref) => names.get(key(ref)) ?? null;
    },

    /**
     * The name to write on an entry about this object, with the organisation it holds it;
     * null for a kind whose name is never written, and for an object without one.
     */
    async toKeep(object: { type: string; id: string }) {
      if (!KEPT_NAMES.has(object.type)) return null;
      // A kept kind sits in one organisation, whichever is asking.
      const [row] = await read(object.type, [object.id], []);
      const name = row?.name?.trim().slice(0, NAME_MAX);
      return row && name ? { orgId: row.org_id, name } : null;
    },
  };
}

export type ObjectNames = ReturnType<typeof objectNames>;
export type KeptName = Awaited<ReturnType<ObjectNames["toKeep"]>>;
