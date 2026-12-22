import type { Db } from "@dembrane/db";
import { type SQL, sql } from "drizzle-orm";

/** The organisation an entry belongs to, and where in it. */
export interface Scope {
  readonly orgId: string;
  readonly workspaceId: string | null;
  readonly projectId: string | null;
}

/** The kinds of object a request can name. */
export const KINDS = [
  "org",
  "workspace",
  "project",
  "conversation",
  "chat",
  "report",
  "tag",
  "insight",
  "memory",
  "map_result",
  "artifact",
  "agentic_run",
  "analysis_run",
  "analysis_snapshot",
  "public_report",
  "billing_account",
  "license",
  "demo",
  "invite",
  "grant",
  "prompt_template",
  "methodology",
  "ticket",
] as const;

export type Kind = (typeof KINDS)[number];

export interface Ref {
  readonly kind: Kind;
  readonly id: string;
}

/** Route params that say which organisation a request concerns. */
const PARAM_KINDS: Readonly<Record<string, Kind>> = {
  org_id: "org",
  orgId: "org",
  org: "org",
  workspace_id: "workspace",
  workspaceId: "workspace",
  project_id: "project",
  conversation_id: "conversation",
  chat_id: "chat",
  project_chat_id: "chat",
  report_id: "report",
  canvas_id: "report",
  popcorn_id: "report",
  presentation_id: "report",
  snapshot_id: "analysis_snapshot",
  tag_id: "tag",
  insight_id: "insight",
  memory_id: "memory",
  result_id: "map_result",
  artifact_id: "artifact",
  account_id: "billing_account",
  license_id: "license",
  demoId: "demo",
  template_id: "prompt_template",
  methodology_id: "methodology",
};

/** The kind a route param names; null for params that name nothing an organisation owns. */
export function paramKind(pattern: string, param: string): Kind | null {
  if (param === "run_id")
    return pattern.startsWith("/api/v2/bff/analysis/") ? "analysis_run" : "agentic_run";
  // The token of a published link names the report behind it.
  if (param === "token")
    return pattern.startsWith("/api/v2/popcorn/public/") ? "public_report" : null;
  // A feedback report is not a project report.
  if (param === "report_id" && pattern.startsWith("/api/v2/feedback/")) return null;
  if (param === "id") {
    if (pattern.startsWith("/api/v2/invites/") || pattern.startsWith("/api/v2/me/invites/"))
      return "invite";
    if (pattern.startsWith("/api/v2/agent/projects/")) return "project";
    if (pattern.startsWith("/api/v2/agent/conversations/")) return "conversation";
    if (pattern.startsWith("/api/v2/agent-access/grants/")) return "grant";
    if (/^\/api\/v2\/(admin\/)?support\/tickets\//.test(pattern)) return "ticket";
    return null;
  }
  return PARAM_KINDS[param] ?? null;
}

/** Params whose name is not the type an entry gives the object. */
const TYPE_NAMES: Readonly<Record<string, string>> = {
  batch: "deletion_batch",
  doc: "document",
  domain: "email_domain",
  exact: "invoice",
  req: "access_request",
  request: "access_request",
  revision: "item",
  message: "item",
};

/**
 * Params that are no object's id: they count something inside the object before them, or
 * are a secret that must never be kept.
 */
const NOT_OBJECTS: ReadonlySet<string> = new Set(["number", "index", "token"]);

/** The type an entry gives the object a route param names; null when it names none. */
export function objectType(pattern: string, name: string): string | null {
  if (NOT_OBJECTS.has(name)) return null;
  if (name === "snapshot_id") return "item";
  if (name === "messageId") return "item";
  const kind = paramKind(pattern, name);
  if (name === "id") {
    const segment = pattern.split("/:id")[0]?.split("/").at(-1) ?? "item";
    return kind ?? segment.replace(/s$/, "").replaceAll("-", "_");
  }
  if (name === "report_id" && !kind) return "feedback_report";
  // Canvases, Popcorn and presentations are stored as reports; entries say which they are.
  if (kind && !["canvas_id", "popcorn_id", "presentation_id"].includes(name)) return kind;
  const base = name.replace(/_id$|Id$/, "").toLowerCase();
  return TYPE_NAMES[base] ?? base;
}

/** What each field of ROUTE_REFS points at. */
export const FIELD_KINDS: Readonly<Record<string, Kind>> = {
  org_id: "org",
  workspace_id: "workspace",
  target_workspace_id: "workspace",
  project_id: "project",
  project_ids: "project",
  target_project_id: "project",
  conversation_id: "conversation",
  chat_id: "chat",
  project_chat_id: "chat",
  project_report_id: "report",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SERIAL = /^\d{1,18}$/;

export const isUuidText = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
/**
 * An id as the database writes it. It reads a UUID with braces, other hyphens or none as
 * the same one, so a request naming it that way acts on the same object.
 */
const asStored = (v: unknown): unknown => {
  if (typeof v !== "string") return v;
  const bare = v.replace(/[{}-]/g, "").toLowerCase();
  return /^[0-9a-f]{32}$/.test(bare)
    ? bare.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-")
    : v;
};

/** An id safe to store: a UUID or a number, never free text. */
export const isStorableId = (v: unknown): v is string =>
  typeof v === "string" && (UUID.test(v) || SERIAL.test(v));

/**
 * Where a body names what is acted on: the field holding its id, and its type, fixed or
 * read from a field that may only hold one of the listed ones.
 */
export interface BodyObject {
  readonly id: string;
  readonly type: string | { readonly field: string; readonly of: readonly string[] };
}

/** The object a body names under `rule`; null unless it gives a listed type and an id. */
export function bodyObject(body: unknown, rule: BodyObject): { type: string; id: string } | null {
  if (!body || typeof body !== "object") return null;
  const sent = body as Record<string, unknown>;
  let type = rule.type;
  if (typeof type !== "string") {
    const given = sent[type.field];
    if (typeof given !== "string" || !type.of.includes(given)) return null;
    type = given;
  }
  const id = sent[rule.id];
  return isStorableId(id) ? { type, id } : null;
}

/** The objects the named fields of a body or query point at. */
export function fieldRefs(body: unknown, fields: readonly string[]): Ref[] {
  if (!body || typeof body !== "object") return [];
  const out: Ref[] = [];
  for (const key of fields) {
    const kind = FIELD_KINDS[key];
    if (!kind) continue;
    const value = (body as Record<string, unknown>)[key];
    for (const v of Array.isArray(value) ? value.slice(0, 100) : [value]) {
      const id = typeof v === "number" ? String(v) : v;
      const read = asStored(id);
      if (isStorableId(read)) out.push({ kind, id: read });
    }
  }
  return out;
}

type Found = {
  org_id: string | null;
  workspace_id: string | null;
  project_id: string | null;
};

const inWorkspace = (from: SQL, projectId: SQL, where: SQL) => sql`
  select w.org_id::text as org_id, w.id::text as workspace_id, ${projectId} as project_id
  from ${from} where ${where} limit 1`;

/** A row of `table` (alias t) that carries its project in `column`. */
const viaProject = (table: SQL, column: SQL, where: SQL) =>
  inWorkspace(
    sql`${table} join project p on p.id::text = ${column}::text
        join workspace w on w.id = p.workspace_id`,
    sql`p.id::text`,
    where,
  );

/**
 * A row that names a project, a workspace or neither (memories, insights). With neither
 * it is personal: the row comes back with no organisation.
 */
const viaEither = (table: SQL, id: string) => sql`
  select w.org_id::text as org_id, w.id::text as workspace_id, p.id::text as project_id
  from ${table} t
  left join project p on p.id::text = t.project_id::text
  left join workspace w on w.id::text = coalesce(p.workspace_id::text, t.workspace_id::text)
  where t.id = ${id}::uuid limit 1`;

function query(kind: Kind, id: string): SQL | null {
  if (kind === "public_report")
    return viaProject(sql`project_report t`, sql`t.project_id`, sql`t.public_token = ${id}`);
  if (kind === "report") {
    if (!SERIAL.test(id)) return null;
    return viaProject(sql`project_report t`, sql`t.project_id`, sql`t.id = ${id}::bigint`);
  }
  if (!UUID.test(id)) return null;
  switch (kind) {
    case "org":
      return sql`select id::text as org_id, null as workspace_id, null as project_id
        from org where id = ${id}::uuid`;
    case "workspace":
      return inWorkspace(sql`workspace w`, sql`null`, sql`w.id = ${id}::uuid`);
    case "project":
      return inWorkspace(
        sql`project p join workspace w on w.id = p.workspace_id`,
        sql`p.id::text`,
        sql`p.id = ${id}::uuid`,
      );
    case "conversation":
      return viaProject(sql`conversation t`, sql`t.project_id`, sql`t.id = ${id}::uuid`);
    case "chat":
      return viaProject(sql`project_chat t`, sql`t.project_id`, sql`t.id = ${id}::uuid`);
    case "tag":
      return viaProject(sql`project_tag t`, sql`t.project_id`, sql`t.id = ${id}::uuid`);
    case "map_result":
      return viaProject(sql`map_result t`, sql`t.project_id`, sql`t.id = ${id}::uuid`);
    case "agentic_run":
      return viaProject(sql`project_agentic_run t`, sql`t.project_id`, sql`t.id = ${id}::uuid`);
    case "analysis_run":
      return viaProject(sql`analysis_run t`, sql`t.project_id`, sql`t.id = ${id}::uuid`);
    case "analysis_snapshot":
      return viaProject(sql`analysis_snapshot t`, sql`t.project_id`, sql`t.id = ${id}::uuid`);
    case "artifact":
      return viaProject(
        sql`conversation_artifact a join conversation t on t.id = a.conversation_id`,
        sql`t.project_id`,
        sql`a.id = ${id}::uuid`,
      );
    case "insight":
      return viaEither(sql`agent_insight`, id);
    case "memory":
      return viaEither(sql`agent_memory`, id);
    // An internal ticket, or one not placed yet, is no organisation's.
    case "ticket":
      return sql`
        select case when t.kind <> 'internal' then coalesce(w.org_id, t.org_id)::text end as org_id,
          w.id::text as workspace_id, null as project_id
        from support_ticket t left join workspace w on w.id = t.workspace_id
        where t.id = ${id}::uuid`;
    case "billing_account":
      return sql`select coalesce(b.org_id, w.org_id)::text as org_id,
          b.workspace_id::text as workspace_id, null as project_id
        from billing_account b left join workspace w on w.id = b.workspace_id
        where b.id = ${id}::uuid`;
    case "license":
      return sql`select org_id::text as org_id, null as workspace_id, null as project_id
        from training_license where id = ${id}::uuid`;
    case "demo":
      return sql`select org_id::text as org_id, null as workspace_id, null as project_id
        from account_demo where id = ${id}::uuid`;
    case "invite":
      return sql`
        select w.org_id::text as org_id, w.id::text as workspace_id, i.project_id::text as project_id
        from workspace_invite i join workspace w on w.id = i.workspace_id where i.id = ${id}::uuid
        union all
        select org_id::text, null, null from org_invite where id = ${id}::uuid
        limit 1`;
    case "grant":
      return sql`select o.value as org_id, null as workspace_id, null as project_id
        from agent_grant g, json_array_elements_text(g.org_ids) o where g.id = ${id}::uuid`;
    case "prompt_template":
    case "methodology": {
      const table = kind === "methodology" ? sql`methodology` : sql`prompt_template`;
      return sql`select w.org_id::text as org_id, w.id::text as workspace_id, null as project_id
        from ${table} t left join workspace w on w.id = t.workspace_id where t.id = ${id}::uuid`;
    }
    default:
      return null;
  }
}

/** `personal`: the object exists and belongs to no organisation, only to its owner. */
export type Resolved = readonly Scope[] | "personal" | null;

const TTL_MS = 30_000;
const CACHE_MAX = 5_000;

/**
 * Where an object lives, looked up by primary key and remembered briefly: the same objects
 * are asked about on every request of a screen. A failed lookup is tried once more, since
 * without an answer the entry reaches no organisation's trail.
 *
 * A moved project or conversation can be placed in its old organisation for up to TTL_MS:
 * moves happen in several places and every process holds its own cache, so none drops it.
 */
export function scopeResolver(db: Db, now: () => number = Date.now) {
  const cache = new Map<string, { value: Resolved; until: number }>();
  return async (asked: Ref): Promise<Resolved> => {
    const ref = { ...asked, id: asStored(asked.id) as string };
    const key = `${ref.kind}:${ref.id}`;
    const hit = cache.get(key);
    if (hit && hit.until > now()) return hit.value;
    const q = query(ref.kind, ref.id);
    if (!q) return null;
    const find = async () => (await db.execute(q)) as unknown as Found[];
    const rows = await find().catch(find);
    const scopes = rows.flatMap((r) =>
      r.org_id ? [{ orgId: r.org_id, workspaceId: r.workspace_id, projectId: r.project_id }] : [],
    );
    const value: Resolved = scopes.length ? scopes : rows.length ? "personal" : null;
    if (cache.size >= CACHE_MAX) cache.clear();
    // A missing object is not remembered: it may be about to be created.
    if (value) cache.set(key, { value, until: now() + TTL_MS });
    return value;
  };
}
