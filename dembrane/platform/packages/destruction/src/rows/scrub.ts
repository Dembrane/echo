import { LOOSE_RECORDS } from "@dembrane/db";
import { batches, mentions, mentionsAny, named, type Sql } from "../sql";

/**
 * Rows that must outlive what they mention (audit trails, dembrane's own correspondence,
 * settings) keep everything but the id, which becomes the word below.
 */
const SCRUBBED: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  ["agent_audit_event", [["params", "json"]]],
  ["support_access_event", [["params", "json"]]],
  [
    "staff_audit_event",
    [
      ["target_id", "text"],
      ["detail", "json"],
    ],
  ],
  [
    "account_event",
    [
      ["subject_id", "text"],
      ["detail", "json"],
    ],
  ],
  [
    "account_demo",
    [
      ["input", "json"],
      ["steps", "json"],
      ["pages", "json"],
      ["research", "json"],
      ["research_markdown", "text"],
      ["corpus", "json"],
      ["seed", "json"],
    ],
  ],
  [
    "support_request",
    [
      ["message", "text"],
      ["page_context", "text"],
      ["project_id", "text"],
      ["workspace_id", "text"],
      ["project_chat_id", "text"],
      ["chat_id", "text"],
      ["message_id", "text"],
    ],
  ],
  [
    "support_ticket",
    [
      ["subject", "text"],
      ["context", "jsonb"],
    ],
  ],
  ["support_ticket_message", [["body", "text"]]],
  [
    "pricing_configuration",
    [
      ["project_id", "text"],
      ["workspace_id", "text"],
    ],
  ],
  ["conversation", [["move_history", "json"]]],
  ["project", [["move_history", "json"]]],
  ["project_goal_revision", [["chat_id", "text"]]],
  [
    "agent_loop",
    [
      ["chat_id", "text"],
      ["created_from_chat_id", "text"],
      ["caps", "json"],
      ["canvas_tabs", "json"],
      ["canvas_host_guide", "json"],
    ],
  ],
  ["agent_loop_run", [["detail", "text"]]],
  [
    "canvas_config_revision",
    [
      ["brief", "text"],
      ["gather_spec", "json"],
      ["popcorn_settings", "json"],
      ["tabs", "json"],
    ],
  ],
];

const GONE = "deleted";

/** support_request goes in the next release's contract migration (@dembrane/db). */
export const hasLegacyRequests = async (tx: Sql) =>
  (await tx<{ v: boolean }[]>`select to_regclass('public.support_request') is not null as v`)[0]
    ?.v === true;

/** How many ids one replacement pattern holds: a longer one is too much for the regex. */
const PATTERN = 100;

export async function scrub(tx: Sql, ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const legacy = await hasLegacyRequests(tx);
  for (const [table, columns] of SCRUBBED) {
    if (table === "support_request" && !legacy) continue;
    const names = columns.map(([c]) => c);
    // One read of the table says which of the ids it names at all.
    const found = await tx<{ id: string }[]>`
      select distinct x as id from ${tx(table)}
      cross join lateral unnest(${named(tx, names, ids)}) as x`;
    for (const batch of batches(
      found.map((r) => r.id),
      PATTERN,
    )) {
      const pattern = batch.join("|");
      const set = columns
        .map(
          ([c, type]) => `${c} = regexp_replace(${c}::text, '${pattern}', '${GONE}', 'g')::${type}`,
        )
        .join(", ");
      await tx`update ${tx(table)} set ${tx.unsafe(set)}
        where ${mentionsAny(tx, names, batch)}`;
    }
  }
}

/** Presence, locks and one-shot timers that name an id: working state, deleted. */
export async function removeWorkingState(tx: Sql, ids: readonly string[]): Promise<void> {
  await tx`delete from platform_presence where ${mentionsAny(tx, ["key", "scope", "data"], ids)}`;
  await tx`delete from platform_rate_limit where ${mentions(tx, "key", ids)}`;
  await tx`delete from scheduled_task where ${mentions(tx, "payload", ids)}`;
}

/** Records tied to a project or workspace by a plain column (@dembrane/db LOOSE_RECORDS). */
export async function removeLooseRecords(
  tx: Sql,
  by: "project" | "workspace" | "chat",
  ids: readonly string[],
): Promise<void> {
  if (!ids.length) return;
  const legacy = await hasLegacyRequests(tx);
  for (const r of LOOSE_RECORDS) {
    if (r.table === "support_request" && !legacy) continue;
    const column = r[by];
    if (!column) continue;
    if (r.derived)
      await tx`delete from ${tx(r.table)} where ${tx(column)} = any(${ids as string[]})`;
    else
      await tx`update ${tx(r.table)} set ${tx(column)} = null
        where ${tx(column)} = any(${ids as string[]})`;
  }
}

/**
 * The history the previous backend kept: row snapshots that hold the content itself. Only
 * the collections of the destroyed kind are searched, by item and by what a snapshot names.
 */
export async function removeLegacyHistory(
  tx: Sql,
  collections: string,
  items: readonly string[],
  ids: readonly string[],
): Promise<void> {
  if (!items.length) return;
  const list = items as string[];
  const revisions = (
    await tx<{ id: number }[]>`select id from directus_revisions
      where collection like ${collections}
        and (item = any(${list}) or ${mentionsAny(tx, ["data", "delta"], ids)})`
  ).map((r) => r.id);
  const activity = (
    await tx<{ id: number }[]>`select id from directus_activity
      where collection like ${collections} and item = any(${list})`
  ).map((r) => r.id);
  if (activity.length)
    for (const r of await tx<{ id: number }[]>`select id from directus_revisions
      where activity = any(${activity}::int[])`)
      revisions.push(r.id);
  if (revisions.length) {
    await tx`update directus_revisions set parent = null where parent = any(${revisions}::int[])`;
    await tx`delete from directus_revisions where id = any(${revisions}::int[])`;
  }
  if (activity.length) await tx`delete from directus_activity where id = any(${activity}::int[])`;
  for (const table of [
    "directus_versions",
    "directus_comments",
    "directus_notifications",
    "directus_shares",
  ])
    await tx`delete from ${tx(table)} where collection like ${collections} and item = any(${list})`;
}
