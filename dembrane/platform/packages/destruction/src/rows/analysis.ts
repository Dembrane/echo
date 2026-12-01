import { newId } from "@dembrane/core";
import { mentionsAny, named, type Row, type Sql } from "../sql";
import { prune, withoutIds } from "./prune";
import type { Effect } from "./touched";

/** Deletion order: what points at a row goes before it, as the analysis guards require. */
const ANALYSIS_TABLES = [
  "map_group",
  "map_fact_check",
  "map_result",
  "map_embedding",
  "analysis_last_opened",
  "analysis_outbox",
  "analysis_request_key",
  "analysis_feedback",
  "analysis_relation",
  "analysis_object",
  "analysis_snapshot",
  "analysis_step",
  "analysis_run",
  "analysis_scope",
] as const;

/** All of a project's analysis and maps, for a project that is destroyed. */
export async function removeAnalysis(tx: Sql, projectIds: readonly string[]): Promise<void> {
  if (!projectIds.length) return;
  for (const table of ANALYSIS_TABLES)
    await tx`delete from ${tx(table)} where project_id = any(${projectIds as string[]}::uuid[])`;
  await tx`delete from destruction_notice
    where project_id = any(${projectIds as string[]}::uuid[])`;
}

/** How many analysis and map rows a project holds, for the report of what would go with it. */
export async function countAnalysisRows(sql: Sql, projectId: string): Promise<number> {
  let n = 0;
  // Revisions are not in the list: their object takes them along.
  for (const table of ANALYSIS_TABLES) {
    const [r] = await sql`select count(*)::int as n from ${sql(table)}
      where project_id = ${projectId}`;
    n += Number(r?.n ?? 0);
  }
  const [revisions] = await sql`select count(*)::int as n from analysis_object_revision
    where project_id = ${projectId}`;
  return n + Number(revisions?.n ?? 0);
}

/** Rows that go with a conversation, in deletion order. */
const DELETABLE = [
  "map_group",
  "analysis_outbox",
  "analysis_request_key",
  "analysis_feedback",
  "analysis_relation",
  "analysis_object_revision",
  "analysis_object",
  "analysis_step",
  "analysis_run",
  "analysis_snapshot",
  "analysis_scope",
  "map_embedding",
] as const;
type Deletable = (typeof DELETABLE)[number];

type Column = readonly [name: string, type: "json" | "text"];

/**
 * Rows that stay and lose what they say about a conversation. `lists` marks those that list
 * the rows they were assembled from, which also lose their entries for destroyed rows.
 */
const REWRITTEN: readonly {
  table: string;
  columns: readonly Column[];
  lists?: boolean;
}[] = [
  { table: "analysis_scope", columns: [["scope_key", "text"]] },
  {
    table: "analysis_run",
    lists: true,
    columns: [
      ["definition", "json"],
      ["input_manifest", "json"],
      ["output_manifest", "json"],
      ["parameters", "json"],
      ["context", "json"],
      ["progress", "json"],
      ["checks", "json"],
      ["depends_on", "json"],
      ["metrics", "json"],
      ["error", "text"],
      ["idempotency_key", "text"],
    ],
  },
  {
    table: "analysis_object_revision",
    columns: [
      ["payload", "json"],
      ["provenance", "json"],
      ["attributes", "json"],
      ["embedding_refs", "json"],
      ["reason", "text"],
    ],
  },
  {
    table: "analysis_relation",
    columns: [
      ["provenance", "json"],
      ["attributes", "json"],
    ],
  },
  {
    table: "analysis_snapshot",
    lists: true,
    columns: [
      ["manifest", "json"],
      ["settings", "json"],
      ["versions", "json"],
      ["embedding_config", "json"],
    ],
  },
  {
    table: "analysis_feedback",
    columns: [
      ["note", "text"],
      ["tags", "json"],
    ],
  },
  {
    table: "map_result",
    lists: true,
    columns: [
      ["manifest", "json"],
      ["progress", "json"],
      ["embedding_config", "json"],
      ["error", "text"],
    ],
  },
  {
    table: "map_group",
    lists: true,
    columns: [
      ["members", "json"],
      ["title", "text"],
      ["error", "text"],
    ],
  },
  {
    table: "map_fact_check",
    columns: [
      ["statement", "text"],
      ["justification", "text"],
      ["sources", "json"],
      ["error", "text"],
    ],
  },
];

/** Text columns that must stay unique: the row's own id keeps two of them apart. */
const UNIQUE_TEXT = new Set(["scope_key", "idempotency_key"]);

export interface AnalysisRow {
  readonly table: string;
  readonly id: string;
  readonly effect: Effect;
  /** The conversations it is touched for. */
  readonly from: readonly string[];
}

export interface AnalysisPlan {
  readonly rows: readonly AnalysisRow[];
  readonly rewrites: readonly {
    table: string;
    id: string;
    values: readonly (readonly [Column, unknown])[];
  }[];
}

const IN_FLIGHT = ["queued", "waiting_for_inputs", "running"];
const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const uuidsIn = (v: unknown) => (v == null ? [] : (JSON.stringify(v).match(UUIDS) ?? []));

/**
 * What destroying these conversations does to one project's analysis and maps; reads only.
 * A scope that read one conversation alone goes with it, as do unfinished work, cached model
 * answers and unpublished drafts that name it. Everything else stays and loses that
 * conversation's quotes, evidence and links.
 */
export async function planAnalysis(
  tx: Sql,
  projectId: string,
  conversationIds: readonly string[],
): Promise<AnalysisPlan> {
  const ids = conversationIds as string[];
  const doomed = new Set(ids);
  /** Every row that goes, by table, with the conversations it goes for. */
  const gone = new Map<Deletable, Map<string, Set<string>>>(DELETABLE.map((t) => [t, new Map()]));
  /** Destroyed row id to those conversations, to attribute whatever pointed at it. */
  const why = new Map<string, Set<string>>();
  const of = (table: Deletable) => gone.get(table) as Map<string, Set<string>>;
  const goneIds = (table: Deletable) => [...of(table).keys()];
  const reasons = (...keys: unknown[]) =>
    keys.flatMap((k) => (typeof k === "string" ? [...(why.get(k) ?? [])] : []));
  const mark = (table: Deletable, id: string, from: readonly string[]) => {
    const set = of(table).get(id) ?? new Set<string>();
    for (const c of from) set.add(c);
    of(table).set(id, set);
    why.set(id, set);
  };

  const scopes = await tx<{ id: string; scope_key: string }[]>`
    select id::text as id, scope_key from analysis_scope
    where project_id = ${projectId} and ${mentionsAny(tx, ["scope_key"], ids)}`;
  for (const s of scopes) {
    const only = s.scope_key.replace(/^conversation:/, "");
    if (doomed.has(only)) mark("analysis_scope", s.id, [only]);
  }

  /** Rows of a table that point at a destroyed row, or that `also` names a conversation. */
  const dependants = async (
    table: Deletable,
    links: readonly (readonly [column: string, target: Deletable])[],
    also?: { columns: readonly string[]; when?: ReturnType<Sql> },
  ) => {
    const pointing = links.map(([c, t]) => tx`${tx(c)} = any(${goneIds(t)}::uuid[])`);
    const mentioned = also
      ? tx`(${also.when ?? tx`true`} and ${mentionsAny(tx, also.columns, ids)})`
      : tx`false`;
    const rows = await tx<Row[]>`
      select id::text as id, ${also ? named(tx, also.columns, ids) : tx`array[]::text[]`} as named,
        ${also?.when ?? tx`true`} as eligible
        ${links.reduce((q, [c]) => tx`${q}, ${tx(c)}::text as ${tx(c)}`, tx``)}
      from ${tx(table)} where project_id = ${projectId}
        and (${pointing.reduce((q, p) => tx`${q} or ${p}`, tx`false`)} or ${mentioned})`;
    for (const r of rows)
      mark(table, r.id as string, [
        ...(r.eligible ? (r.named as string[]) : []),
        ...reasons(...links.map(([c]) => r[c])),
      ]);
  };

  await dependants("analysis_run", [["scope_id", "analysis_scope"]], {
    columns: ["input_manifest", "parameters", "context"],
    when: tx`status = any(${IN_FLIGHT})`,
  });
  await dependants("analysis_object", [["scope_id", "analysis_scope"]], {
    columns: ["lineage_key"],
  });
  await dependants("analysis_object_revision", [["object_id", "analysis_object"]], {
    columns: ["payload", "provenance", "attributes"],
    when: tx`status <> 'published'`,
  });
  // An object whose every revision goes is nothing any more.
  const emptied = await tx<{ id: string; revisions: string[] }[]>`
    select object_id::text as id, array_agg(id::text) as revisions
    from analysis_object_revision where project_id = ${projectId}
    group by object_id
    having bool_and(id = any(${goneIds("analysis_object_revision")}::uuid[]))`;
  for (const o of emptied) mark("analysis_object", o.id, reasons(...o.revisions));
  await dependants(
    "analysis_relation",
    [
      ["from_object_id", "analysis_object"],
      ["to_object_id", "analysis_object"],
      ["from_revision_id", "analysis_object_revision"],
      ["to_revision_id", "analysis_object_revision"],
    ],
    { columns: ["provenance", "attributes"], when: tx`status <> 'published'` },
  );
  await dependants("analysis_step", [["run_id", "analysis_run"]], {
    columns: ["step_key", "output", "checkpoint", "validation", "usage", "error"],
  });
  await dependants("analysis_feedback", [
    ["object_id", "analysis_object"],
    ["revision_id", "analysis_object_revision"],
  ]);
  await dependants(
    "analysis_request_key",
    [
      ["run_id", "analysis_run"],
      ["scope_id", "analysis_scope"],
    ],
    { columns: ["idempotency_key"] },
  );
  await dependants(
    "analysis_outbox",
    [
      ["run_id", "analysis_run"],
      ["scope_id", "analysis_scope"],
    ],
    { columns: ["payload", "consumers", "last_error"] },
  );
  await dependants("analysis_snapshot", [["scope_id", "analysis_scope"]]);

  const refs = [
    ...ids,
    ...(
      [
        "analysis_scope",
        "analysis_run",
        "analysis_object",
        "analysis_object_revision",
        "analysis_relation",
      ] as const
    ).flatMap(goneIds),
  ];
  const refSet = new Set(refs);

  const rewrites: AnalysisPlan["rewrites"][number][] = [];
  const rows: AnalysisRow[] = [];
  /** Vectors that something destroyed or removed pointed at. */
  const vectors = new Map<string, Set<string>>();
  const orphan = (values: unknown, from: readonly string[]) => {
    for (const id of uuidsIn(values)) {
      const set = vectors.get(id) ?? new Set<string>();
      for (const c of from) set.add(c);
      vectors.set(id, set);
    }
  };

  for (const spec of REWRITTEN) {
    const columns = spec.columns.map(([c]) => c);
    const about = spec.lists ? refs : ids;
    const found = await tx<Row[]>`
      select id::text as id, ${named(tx, columns, about)} as named,
        ${tx.unsafe(columns.map((c) => `"${c}"`).join(", "))}
      from ${tx(spec.table)}
      where project_id = ${projectId} and ${mentionsAny(tx, columns, about)}`;
    for (const r of found) {
      const id = r.id as string;
      if (gone.get(spec.table as Deletable)?.has(id)) continue;
      const from = [
        ...new Set((r.named as string[]).flatMap((x) => (doomed.has(x) ? [x] : reasons(x)))),
      ];
      const values: (readonly [Column, unknown])[] = [];
      for (const column of spec.columns) {
        const [name, type] = column;
        const before = r[name];
        if (before === null || before === undefined) continue;
        let after: unknown;
        if (type === "json") after = prune(before, doomed, spec.lists ? refSet : doomed);
        else {
          after = withoutIds(String(before), doomed);
          if (after !== before && UNIQUE_TEXT.has(name)) after = `${after}-${newId()}`;
        }
        if (JSON.stringify(after) !== JSON.stringify(before)) values.push([column, after]);
      }
      if (!values.length) continue;
      // A group made of destroyed findings alone has nothing left to title.
      if (spec.table === "map_group") {
        const members = values.find(([[name]]) => name === "members")?.[1];
        if (Array.isArray(members) && !members.length) {
          mark("map_group", id, from);
          continue;
        }
      }
      if (spec.table === "map_result") {
        const kept = new Set(values.flatMap(([, v]) => uuidsIn(v)));
        orphan(
          uuidsIn(r.manifest).filter((x) => !kept.has(x) && !doomed.has(x)),
          from,
        );
      }
      rewrites.push({ table: spec.table, id, values });
      rows.push({ table: spec.table, id, effect: "changed", from });
    }
  }

  const goneRevisions = goneIds("analysis_object_revision");
  const goneObjects = goneIds("analysis_object");
  const dropped = await tx<Row[]>`
    select id::text as id, object_id::text as object_id, embedding_refs
    from analysis_object_revision where project_id = ${projectId}
      and (id = any(${goneRevisions}::uuid[]) or object_id = any(${goneObjects}::uuid[]))`;
  for (const r of dropped) {
    const from = reasons(r.id, r.object_id);
    // An object takes its revisions along; they are counted and listed all the same.
    mark("analysis_object_revision", r.id as string, from);
    orphan(r.embedding_refs, from);
  }
  if (vectors.size) {
    const candidates = [...vectors.keys()];
    const removed = goneIds("analysis_object_revision");
    const orphans = await tx<{ id: string }[]>`
      select e.id::text as id from map_embedding e
      where e.project_id = ${projectId} and e.id = any(${candidates}::uuid[])
        and not exists (select 1 from analysis_object_revision v
          where v.project_id = e.project_id and v.id <> all(${removed}::uuid[])
            and strpos(coalesce(v.embedding_refs::text, ''), e.id::text) > 0)
        and not exists (select 1 from map_result m where m.project_id = e.project_id
          and m.manifest_version = 1 and strpos(coalesce(m.manifest::text, ''), e.id::text) > 0
          and not ${mentionsAny(tx, ["m.manifest"], ids)})`;
    for (const e of orphans) mark("map_embedding", e.id, [...(vectors.get(e.id) ?? [])]);
  }

  for (const table of DELETABLE)
    for (const [id, from] of of(table))
      rows.push({ table, id, effect: "destroyed", from: [...from] });
  return { rows, rewrites };
}

/** Carries a plan out. Run in the transaction that made it. */
export async function applyAnalysis(tx: Sql, plan: AnalysisPlan): Promise<void> {
  if (!plan.rows.length) return;
  // Published analysis is immutable to everything but this (migration 0061).
  await tx`select set_config('dembrane.erasing', 'on', true)`;
  for (const { table, id, values } of plan.rewrites)
    for (const [[column, type], value] of values) {
      const next =
        type === "json" ? tx`${JSON.stringify(value)}::text::json` : tx`${value as string}`;
      await tx`update ${tx(table)} set ${tx(column)} = ${next} where id = ${id}`;
    }
  for (const table of DELETABLE) {
    const gone = plan.rows.filter((r) => r.table === table && r.effect === "destroyed");
    if (gone.length)
      await tx`delete from ${tx(table)} where id = any(${gone.map((r) => r.id)}::uuid[])`;
  }
  await tx`select set_config('dembrane.erasing', 'off', true)`;
}
