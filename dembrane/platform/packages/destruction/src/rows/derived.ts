import { mentions, mentionsAny, named, type Row, type Sql } from "../sql";
import { type AnalysisPlan, applyAnalysis, planAnalysis } from "./analysis";
import { type ChatPlan, planConversationChats, removeConversationChats } from "./chats";
import { uncite, withoutIds } from "./prune";
import { type Derived, mergeDerived, type Touched } from "./touched";

/** Canvas columns the tick fills from what was said; the others are the host's settings. */
const CANVAS_LEDGERS = [
  "canvas_quotes_ledger",
  "canvas_concepts_ledger",
  "canvas_crux",
  "canvas_host_items",
  "canvas_story_slides",
  "canvas_board_cards",
] as const;

/**
 * A report reads its conversations before the model writes it, so one saved this long after a
 * delete can still hold the words. Only for the notice: it never widens what is destroyed.
 */
const GENERATION_MINUTES = 30;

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
  await tx`delete from destruction_notice where kind = 'report' and item_id = any(${ids}::text[])`;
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

export interface DerivedScope {
  readonly projectId: string;
  /** The conversations of this project being destroyed. */
  readonly ids: readonly string[];
  /** Everything the run destroys, none of which keeps anything alive. */
  readonly doomed: readonly string[];
  /** Those of `ids` whose deletion asked for the reports that used them to go too. */
  readonly withReports: ReadonlySet<string>;
  readonly now: string;
}

interface Notice {
  readonly kind: "report" | "analysis_run" | "map";
  readonly itemId: string;
}

export interface DerivedPlan {
  readonly scope: DerivedScope;
  /**
   * What records list: reports, chats, maps, popcorn or canvas sessions, analysis runs and
   * destroyed findings.
   */
  readonly touched: readonly Touched[];
  readonly analysis: AnalysisPlan;
  readonly chats: ChatPlan;
  /** Reports that stay and cite a destroyed conversation. */
  readonly cited: readonly string[];
  readonly loops: readonly string[];
  readonly generations: readonly string[];
  readonly notices: readonly Notice[];
}

/** Reports that read the conversations: what goes, what stays and loses its citations. */
async function planReports(tx: Sql, s: DerivedScope) {
  const ids = s.ids as string[];
  // A report reads every conversation the project has when it is written, without citing
  // them: when it was generated (date_created, never date_updated) says what it could read.
  const hits = await tx<
    { id: string; conversation: string; used: boolean; cites: boolean; written: boolean }[]
  >`
    select r.id::text as id, c.id::text as conversation, false as cites, true as written,
        coalesce(r.date_created >= c.created_at
          and r.date_created <= coalesce(c.deleted_at, ${s.now}::timestamptz), false) as used
      from project_report r
      join conversation c on c.project_id = r.project_id
      where r.project_id = ${s.projectId} and c.id = any(${ids}::uuid[]) and ${hasContent(tx)}
        and coalesce(r.kind, 'report') not in ('popcorn', 'canvas')
        and nullif(r.content, '') is not null
        and (r.date_created is null or c.created_at is null or (r.date_created >= c.created_at
          and r.date_created <= coalesce(c.deleted_at, ${s.now}::timestamptz)
            + make_interval(mins => ${GENERATION_MINUTES}::int)))
    union all
    select r.id::text, found.id, true, nullif(r.content, '') is not null,
        coalesce(r.date_created >= c.created_at, false)
      from project_report r
      cross join lateral unnest(${named(tx, ["r.content", "r.user_instructions"], ids)})
        as found(id)
      join conversation c on c.id = found.id::uuid
      where r.project_id = ${s.projectId}
        and coalesce(r.kind, 'report') not in ('popcorn', 'canvas')`;
  const reports = new Map<
    string,
    { from: Set<string>; destroy: boolean; cites: boolean; written: boolean }
  >();
  for (const h of hits) {
    const r = reports.get(h.id) ?? {
      from: new Set<string>(),
      destroy: false,
      cites: false,
      written: false,
    };
    r.from.add(h.conversation);
    r.cites ||= h.cites;
    r.written ||= h.written;
    // Only a report with text generated after the conversation was created, while it could
    // still be read or citing it.
    if (s.withReports.has(h.conversation) && h.written && h.used) r.destroy = true;
    reports.set(h.id, r);
  }
  return reports;
}

/** Analysis runs and maps made while one of the conversations could be read by them. */
async function builtWhile(tx: Sql, s: DerivedScope) {
  const ids = s.ids as string[];
  const read = tx`(select c.id::text as key, c.created_at,
      coalesce(c.deleted_at, ${s.now}::timestamptz) as until
    from conversation c where c.project_id = ${s.projectId} and c.id = any(${ids}::uuid[])
      and ${hasContent(tx)})`;
  const during = (made: string, started: string) =>
    tx.unsafe(`(c.created_at is null or ${made} is null or ${made} >= c.created_at)
      and (${started} is null or ${started} <= c.until)`);
  // A scope that reads one conversation never read these ones, unless it is theirs.
  const runs = await tx<{ id: string; from: string[] }[]>`
    select r.id::text as id, array_agg(distinct c.key) as "from"
    from analysis_run r
    join analysis_scope a on a.id = r.scope_id
    join ${read} c on ${during("coalesce(r.completed_at, r.created_at)", "r.created_at")}
      and (a.scope_key not like 'conversation:%' or a.scope_key = 'conversation:' || c.key)
    where r.project_id = ${s.projectId} group by r.id`;
  const maps = await tx<{ id: string; from: string[] }[]>`
    select m.id::text as id, array_agg(distinct c.key) as "from"
    from map_result m
    join ${read} c on ${during("coalesce(m.completed_at, m.created_at)", "m.created_at")}
    where m.project_id = ${s.projectId} group by m.id`;
  return { runs, maps };
}

/**
 * What was made from these conversations in a project that stays; reads only. Reports stay,
 * marked and without their citations, unless the deletion asked for them to go. Analysis and
 * maps stay without the conversations' quotes and links. Popcorn and canvas state that read
 * them starts over.
 */
export async function planDerived(tx: Sql, s: DerivedScope): Promise<DerivedPlan> {
  const ids = s.ids as string[];
  const projects = [s.projectId];
  const touched: Touched[] = [];
  const notices: Notice[] = [];
  const cited: string[] = [];

  for (const [id, r] of await planReports(tx, s)) {
    const effect = r.destroy ? "destroyed" : "changed";
    touched.push({ type: "report", id, effect, from: [...r.from] });
    if (r.destroy) continue;
    if (r.cites) cited.push(id);
    if (r.written) notices.push({ kind: "report", itemId: id });
  }

  const chats = await planConversationChats(tx, ids, projects, s.doomed);
  for (const [effect, list] of [
    ["destroyed", chats.destroyed],
    ["changed", chats.changed],
  ] as const)
    for (const id of list)
      touched.push({ type: "chat", id, effect, from: chats.from.get(id) ?? ids });

  const generations = await tx<{ id: string; report_id: string; from: string[] }[]>`
    select g.id::text as id, g.report_id::text as report_id,
      array_agg(distinct c.id::text) as "from"
    from canvas_generation g
    join project_report r on r.id = g.report_id
    join conversation c on c.project_id = r.project_id
    where r.kind = 'canvas' and r.project_id = ${s.projectId} and c.id = any(${ids}::uuid[])
      and ((${hasContent(tx)} and g.created_at >= c.created_at
            and g.created_at <= coalesce(c.deleted_at, ${s.now}::timestamptz))
        or strpos(concat_ws(' ', g.content_html, g.detail), c.id::text) > 0)
    group by g.id`;

  const state = ["l.popcorn_state", ...CANVAS_LEDGERS.map((c) => `l.${c}`)];
  const redrawn = generations.map((g) => g.report_id);
  const loops = await tx<
    { id: string; report_id: string | null; popcorn: boolean; named: string[]; cached: string[] }[]
  >`
    select l.id::text as id, l.report_id::text as report_id,
      l.popcorn_state is not null as popcorn, ${named(tx, state, ids)} as named,
      array(select x from popcorn_tensions_cache t
        cross join lateral unnest(${named(tx, ["t.cache"], ids)}) as x
        where t.loop_id = l.id) as cached
    from agent_loop l
    where l.project_id = ${s.projectId} and (
      l.report_id::text = any(${redrawn}::text[]) or ${mentionsAny(tx, state, ids)}
      or exists (select 1 from popcorn_tensions_cache t
        where t.loop_id = l.id and ${mentions(tx, "t.cache", ids)}))`;
  for (const l of loops) {
    const drawn = generations.filter((g) => g.report_id === l.report_id).flatMap((g) => g.from);
    touched.push({
      type: l.popcorn ? "popcorn" : "canvas",
      id: l.report_id ?? l.id,
      effect: "changed",
      from: [...new Set([...l.named, ...l.cached, ...drawn])],
    });
  }

  const analysis = await planAnalysis(tx, s.projectId, ids);
  // Findings that were made from a destroyed conversation alone.
  for (const row of analysis.rows)
    if (row.table === "analysis_object" && row.effect === "destroyed")
      touched.push({ type: "analysis", id: row.id, effect: "destroyed", from: row.from });
  const built = await builtWhile(tx, s);
  for (const [table, type, kind, list] of [
    ["analysis_run", "analysis", "analysis_run", built.runs],
    ["map_result", "map", "map", built.maps],
  ] as const) {
    const from = new Map(list.map((x) => [x.id, new Set(x.from)]));
    const destroyed = new Set<string>();
    for (const row of analysis.rows) {
      if (row.table !== table) continue;
      const set = from.get(row.id) ?? new Set<string>();
      for (const c of row.from) set.add(c);
      from.set(row.id, set);
      if (row.effect === "destroyed") destroyed.add(row.id);
    }
    for (const [id, set] of from) {
      const gone = destroyed.has(id);
      touched.push({ type, id, effect: gone ? "destroyed" : "changed", from: [...set] });
      if (!gone) notices.push({ kind, itemId: id });
    }
  }

  return {
    scope: s,
    touched,
    analysis,
    chats,
    cited,
    loops: loops.map((l) => l.id),
    generations: generations.map((g) => g.id),
    notices,
  };
}

/** Carries a plan out, in the transaction that made it. Returns ids queued work may name. */
export async function applyDerived(tx: Sql, plan: DerivedPlan): Promise<string[]> {
  const { ids, now, projectId } = plan.scope;
  const doomed = new Set(ids);

  await removeReports(
    tx,
    plan.touched.filter((t) => t.type === "report" && t.effect === "destroyed").map((t) => t.id),
  );
  for (const id of plan.cited) {
    const [r] = await tx<{ content: string | null; user_instructions: string | null }[]>`
      select content, user_instructions from project_report where id = ${id} for update`;
    if (!r) continue;
    await tx`update project_report set
      content = ${r.content === null ? null : uncite(r.content, doomed)},
      user_instructions = ${
        r.user_instructions === null ? null : withoutIds(r.user_instructions, doomed)
      } where id = ${id}`;
  }

  if (plan.generations.length)
    await tx`delete from canvas_generation where id = any(${plan.generations as string[]}::uuid[])`;
  for (const id of plan.loops) {
    const [loop] = await tx<Row[]>`select popcorn_state from agent_loop where id = ${id}
      for update`;
    if (!loop) continue;
    const pruned = loop.popcorn_state === null ? null : prunePopcorn(loop.popcorn_state, ids);
    await tx`update agent_loop set popcorn_state = ${
      pruned === null ? null : JSON.stringify(pruned)
    }::text::json, ${tx.unsafe(CANVAS_LEDGERS.map((c) => `${c} = null`).join(", "))},
      updated_at = ${now} where id = ${id}`;
    await tx`delete from popcorn_tensions_cache where loop_id = ${id}`;
  }

  const chats = await removeConversationChats(tx, plan.chats, ids, [projectId]);
  await applyAnalysis(tx, plan.analysis);

  for (const n of plan.notices)
    await tx`insert into destruction_notice (kind, item_id, project_id, noted_at)
      values (${n.kind}, ${n.itemId}, ${projectId}, ${now}) on conflict do nothing`;
  return chats;
}

/**
 * Adds to destruction records what was made from their items and what happened to it. Run in
 * the transaction that did it, so a record never misses what a stopped run already changed.
 */
export async function recordDerived(
  tx: Sql,
  type: "conversation" | "project",
  touched: ReadonlyMap<string, readonly Derived[]>,
): Promise<void> {
  const ids = [...touched.keys()];
  if (!ids.length) return;
  const rows = await tx<{ object_id: string; derived: Derived[] | null }[]>`
    select object_id, derived from destruction_record
    where object_type = ${type} and object_id = any(${ids}::uuid[]) and status = 'destroying'`;
  for (const r of rows) {
    const merged = mergeDerived(r.derived ?? [], touched.get(r.object_id) ?? []);
    await tx`update destruction_record set derived = ${JSON.stringify(merged)}::text::json
      where object_type = ${type} and object_id = ${r.object_id}`;
  }
}
