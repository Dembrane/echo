import type { Logger } from "@dembrane/observability";
import { type Bucket, listConversationObjects, type ObjectDeps } from "./objects";
import { countAnalysisRows } from "./rows/analysis";
import { projectDerived, workspaceLogos } from "./rows/containers";
import { planDerived } from "./rows/derived";
import type { Effect } from "./rows/touched";
import { inTransaction, type Sql } from "./sql";
import type { Target } from "./types";

export interface ReportDeps {
  readonly sql: Sql;
  readonly objects: ObjectDeps;
  /** Where workspace logos are. */
  readonly files: Bucket;
  readonly logger: Logger;
}

const KINDS = ["reports", "chats", "analysis_rows", "objects"] as const;
type Kind = (typeof KINDS)[number];

/** What a destruction reaches. Keyed, so items that share something count it once. */
type Radius = Map<string, { kind: Kind; effect: Effect; n: number }>;

function add(into: Radius, kind: Kind, key: string, effect: Effect, n = 1) {
  const id = `${kind}:${key}`;
  if (into.get(id)?.effect !== "destroyed") into.set(id, { kind, effect, n });
}

const merge = (into: Radius, from: Radius) => {
  for (const [key, v] of from) if (into.get(key)?.effect !== "destroyed") into.set(key, v);
};

/** `reports_destroyed`, `reports_changed` and so on, as the log lines carry them. */
function totals(radius: Radius) {
  const out = Object.fromEntries(
    KINDS.flatMap((k) => [
      [`${k}_destroyed`, 0],
      [`${k}_changed`, 0],
    ]),
  );
  for (const { kind, effect, n } of radius.values()) {
    const key = `${kind}_${effect}`;
    out[key] = (out[key] ?? 0) + n;
  }
  return out;
}

const ids = async (query: PromiseLike<readonly Record<string, unknown>[]>) =>
  (await query).map((r) => r.id as string);

/**
 * Report mode: per item and for the whole run, what executing would destroy and change, from
 * the same plan an execution follows. Reads and lists only.
 */
export async function reportDestruction(d: ReportDeps, targets: readonly Target[], now: string) {
  const { sql } = d;
  /** The projects each project or workspace target takes with it. */
  const taken = new Map<Target, string[]>();
  for (const t of targets)
    if (t.type === "project") taken.set(t, [t.id]);
    else if (t.type === "workspace")
      taken.set(t, await ids(sql`select id from project where workspace_id = ${t.id}`));
  const whole = [...new Set([...taken.values()].flat())];
  const inWhole = whole.length
    ? await sql<{ id: string; project_id: string }[]>`
        select id, project_id from conversation where project_id = any(${whole}::uuid[])`
    : [];
  const single = targets.filter((t) => t.type === "conversation").map((t) => t.id);
  const doomed = [...new Set([...inWhole.map((c) => c.id), ...single])];
  const objects = await listConversationObjects(d.objects, doomed, doomed);

  const own = new Map<string, Radius>(single.map((id) => [id, new Map()]));
  const stored = (into: Radius, conversationId: string) => {
    const found = objects.get(conversationId);
    for (const key of found?.destroyed ?? []) add(into, "objects", key, "destroyed");
    for (const key of found?.changed ?? []) add(into, "objects", key, "changed");
  };
  for (const [id, radius] of own) stored(radius, id);

  // What was made from conversations in projects that stay.
  const kept = single.length
    ? await sql<{ id: string; project_id: string }[]>`
        select id, project_id from conversation
        where id = any(${single}::uuid[]) and project_id <> all(${whole}::uuid[])`
    : [];
  const byProject = Object.groupBy(kept, (c) => c.project_id);
  for (const [projectId, rows] of Object.entries(byProject)) {
    const mine = (rows ?? []).map((c) => c.id);
    const plan = await inTransaction(sql, async (tx) => {
      const asked = await ids(tx`select object_id as id from destruction_record
        where object_type = 'conversation' and object_id = any(${mine}::uuid[]) and with_reports`);
      return planDerived(tx, {
        projectId,
        ids: mine,
        doomed,
        withReports: new Set(asked),
        now,
      });
    });
    for (const t of plan.touched) {
      if (t.type !== "report" && t.type !== "chat") continue;
      for (const c of t.from) {
        const radius = own.get(c);
        if (radius) add(radius, `${t.type}s`, t.id, t.effect);
      }
    }
    for (const row of plan.analysis.rows)
      for (const c of row.from) {
        const radius = own.get(c);
        if (radius) add(radius, "analysis_rows", `${row.table}:${row.id}`, row.effect);
      }
  }

  /** Everything of a project that goes. */
  async function everything(projectId: string): Promise<Radius> {
    const radius: Radius = new Map();
    for (const item of await projectDerived(sql, [projectId]))
      if (item.type === "report" || item.type === "chat")
        add(radius, `${item.type}s`, item.id, "destroyed");
    const rows = await countAnalysisRows(sql, projectId);
    if (rows) add(radius, "analysis_rows", `project:${projectId}`, "destroyed", rows);
    for (const c of inWhole) if (c.project_id === projectId) stored(radius, c.id);
    return radius;
  }

  const run: Radius = new Map();
  const counted = { workspaces: new Set<string>(), projects: new Set(whole) };
  for (const target of targets) {
    let radius: Radius;
    if (target.type === "conversation") radius = own.get(target.id) as Radius;
    else {
      radius = new Map();
      for (const projectId of taken.get(target) ?? []) merge(radius, await everything(projectId));
      if (target.type === "workspace") {
        counted.workspaces.add(target.id);
        for (const logo of await workspaceLogos(sql, [target.id])) {
          if (logo.key) add(radius, "objects", `logo:${logo.key}`, "destroyed");
          for await (const o of d.files.list(logo.id))
            add(radius, "objects", `logo:${o.key}`, "destroyed");
        }
      }
    }
    merge(run, radius);
    d.logger.info(
      { signal: "destruction.report", type: target.type, id: target.id, ...totals(radius) },
      "would destroy",
    );
  }
  const counts = {
    workspaces: counted.workspaces.size,
    projects: counted.projects.size,
    conversations: doomed.length,
  };
  d.logger.info(
    { signal: "destruction.report.total", items: targets.length, ...counts, ...totals(run) },
    "would destroy in all",
  );
  return counts;
}
