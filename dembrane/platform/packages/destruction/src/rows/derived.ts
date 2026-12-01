import { mentions, mentionsAny, type Row, type Sql } from "../sql";

/** Canvas columns the tick fills from what was said; the others are the host's settings. */
const CANVAS_LEDGERS = [
  "canvas_quotes_ledger",
  "canvas_concepts_ledger",
  "canvas_crux",
  "canvas_host_items",
  "canvas_story_slides",
  "canvas_board_cards",
] as const;

/** The conversation's words, or something made from them, exist. `c` is the conversation. */
const hasContent = (tx: Sql) => tx`(
  nullif(btrim(c.summary), '') is not null or nullif(btrim(c.merged_transcript), '') is not null
  or exists (select 1 from conversation_chunk k where k.conversation_id = c.id
    and nullif(btrim(coalesce(k.transcript, k.raw_transcript)), '') is not null)
  or exists (select 1 from conversation_final_transcript f where f.conversation_id = c.id)
  or exists (select 1 from conversation_artifact a where a.conversation_id = c.id))`;

export async function removeReports(tx: Sql, reportIds: readonly string[]): Promise<void> {
  if (!reportIds.length) return;
  const ids = reportIds as string[];
  const nums = tx`(${ids}::text[])::bigint[]`;
  await tx`delete from project_report_metric where project_report_id = any(${nums})`;
  await tx`delete from canvas_generation where report_id = any(${nums})`;
  await tx`delete from canvas_config_revision where report_id = any(${nums})`;
  const loops = (
    await tx<{ id: string }[]>`select id from agent_loop where report_id = any(${nums})`
  ).map((r) => r.id);
  await removeLoops(tx, loops);
  await tx`delete from notification where ref_report_id = any(${ids}::text[])`;
  await tx`delete from scheduled_task where payload->>'report_id' = any(${ids}::text[])`;
  await tx`delete from project_report where id = any(${nums})`;
}

export async function removeLoops(tx: Sql, loopIds: readonly string[]): Promise<void> {
  if (!loopIds.length) return;
  const ids = loopIds as string[];
  await tx`delete from agent_loop_run where loop_id = any(${ids}::uuid[])`;
  await tx`delete from popcorn_tensions_cache where loop_id = any(${ids}::uuid[])`;
  await tx`delete from platform_rate_limit where ${mentions(tx, "key", ids)}`;
  await tx`delete from scheduled_task where payload->>'loop_id' = any(${ids}::text[])`;
  await tx`delete from agent_loop where id = any(${ids}::uuid[])`;
}

const ANALYSIS_CONTENT: readonly (readonly [string, readonly string[]])[] = [
  ["analysis_scope", ["scope_key"]],
  [
    "analysis_run",
    ["definition", "input_manifest", "output_manifest", "parameters", "context", "progress"],
  ],
  ["analysis_step", ["step_key", "output", "checkpoint", "validation"]],
  ["analysis_object_revision", ["payload", "provenance", "attributes"]],
  ["analysis_relation", ["provenance", "attributes"]],
  ["analysis_snapshot", ["manifest", "settings"]],
  ["analysis_outbox", ["payload"]],
  ["map_result", ["manifest", "progress"]],
  ["map_group", ["members"]],
  ["map_fact_check", ["statement", "justification", "sources"]],
];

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

/**
 * All of a project's analysis and maps. Results cite each other and mix the words of many
 * conversations into one, so nothing smaller leaves no trace; the next run builds them
 * again from the conversations that remain.
 */
export async function removeAnalysis(tx: Sql, projectIds: readonly string[]): Promise<void> {
  if (!projectIds.length) return;
  for (const table of ANALYSIS_TABLES)
    await tx`delete from ${tx(table)} where project_id = any(${projectIds as string[]}::uuid[])`;
}

async function analysedProjects(
  tx: Sql,
  ids: readonly string[],
  projectIds: readonly string[],
): Promise<string[]> {
  const found = new Set<string>();
  for (const [table, columns] of ANALYSIS_CONTENT) {
    const left = projectIds.filter((p) => !found.has(p));
    if (!left.length) break;
    const rows = await tx<{ project_id: string }[]>`select distinct project_id
      from ${tx(table)} where project_id = any(${left}::uuid[])
        and ${mentionsAny(tx, columns, ids)}`;
    for (const r of rows) found.add(r.project_id);
  }
  return [...found];
}

const isRecord = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A popcorn session without these conversations: their phrases and quotes go, and the
 * synthesis over everyone, with its translations, is dropped so the next read rebuilds it.
 */
export function prunePopcorn(state: unknown, ids: readonly string[]): Row | null {
  if (!isRecord(state)) return null;
  const names = (v: unknown) => {
    const text = JSON.stringify(v) ?? "";
    return ids.some((id) => text.includes(id));
  };
  const { translations: _t, map_fingerprint: _m, ...rest } = state;
  const conversations = isRecord(state.conversations) ? state.conversations : {};
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const next: Row = {
    ...rest,
    conversations: Object.fromEntries(
      Object.entries(conversations).filter(([id]) => !ids.includes(id)),
    ),
    order: list(state.order).filter((x) => !names(x)),
    quotes: list(state.quotes).filter((q) => !names(q)),
    publish_idle: list(state.publish_idle).filter((x) => !names(x)),
    analysis: null,
  };
  return names(next)
    ? {
        version: state.version ?? 2,
        run: state.run ?? 0,
        order: [],
        conversations: {},
        quotes: [],
        analysis: null,
      }
    : next;
}

/**
 * What was made from these conversations in projects that stay: reports generated while
 * they were part of the project, popcorn and canvas state that read them, and the analysis.
 */
export async function removeDerived(
  tx: Sql,
  ids: readonly string[],
  projectIds: readonly string[],
  now: string,
): Promise<void> {
  if (!projectIds.length) return;
  const mine = ids as string[];
  const projects = projectIds as string[];

  // A report reads every conversation the project has when it is written, without citing
  // them: any written between the recording and its deletion is taken to contain it.
  const reports = await tx<{ id: string }[]>`
    select r.id::text as id from project_report r
      join conversation c on c.project_id = r.project_id
      where c.id = any(${mine}::uuid[]) and ${hasContent(tx)}
        and coalesce(r.kind, 'report') not in ('popcorn', 'canvas')
        and nullif(r.content, '') is not null
        and coalesce(r.date_updated, r.date_created, ${now}::timestamptz) >= c.created_at
        and coalesce(r.scheduled_at, r.date_created, c.created_at)
          <= coalesce(c.deleted_at, ${now}::timestamptz)
    union
    select id::text from project_report
      where project_id = any(${projects}::uuid[])
        and coalesce(kind, 'report') not in ('popcorn', 'canvas')
        and ${mentionsAny(tx, ["content", "user_instructions"], ids)}`;
  await removeReports(
    tx,
    reports.map((r) => r.id),
  );

  const canvases = await tx<{ report_id: string }[]>`
    delete from canvas_generation g using project_report r, conversation c
      where g.report_id = r.id and r.kind = 'canvas' and c.project_id = r.project_id
        and c.id = any(${mine}::uuid[])
        and ((${hasContent(tx)} and g.created_at >= c.created_at
              and g.created_at <= coalesce(c.deleted_at, ${now}::timestamptz))
          or ${mentionsAny(tx, ["g.content_html", "g.detail"], ids)})
      returning g.report_id::text as report_id`;

  const loops = await tx<Row[]>`select * from agent_loop l
    where l.project_id = any(${projects}::uuid[]) and (
      l.report_id::text = any(${canvases.map((c) => c.report_id)}::text[])
      or ${mentionsAny(tx, ["l.popcorn_state", ...CANVAS_LEDGERS.map((c) => `l.${c}`)], ids)}
      or exists (select 1 from popcorn_tensions_cache t
        where t.loop_id = l.id and ${mentions(tx, "t.cache", ids)}))`;
  for (const loop of loops) {
    const pruned = loop.popcorn_state === null ? null : prunePopcorn(loop.popcorn_state, ids);
    await tx`update agent_loop set popcorn_state = ${
      pruned === null ? null : JSON.stringify(pruned)
    }::text::json, ${tx.unsafe(CANVAS_LEDGERS.map((c) => `${c} = null`).join(", "))},
      updated_at = ${now} where id = ${loop.id as string}`;
    await tx`delete from popcorn_tensions_cache where loop_id = ${loop.id as string}`;
  }

  await removeAnalysis(tx, await analysedProjects(tx, ids, projectIds));
}
