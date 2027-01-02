import { NotFoundError, newId } from "@dembrane/core";
import type { Signed } from "@dembrane/http";
import { projectFor } from "@dembrane/http";
import {
  PARTICIPANT_EMAIL_FIELDS,
  PROJECT_UPDATE_FIELDS,
  projectsStorage,
} from "@dembrane/projects";
import { agentProject } from "../access";
import {
  type DataDeps,
  isUuid,
  projectRow,
  projectWorkspaceId,
  type Row,
  row,
  sqlOf,
} from "./deps";

/** The project must exist before anything else is said about it, staff included. */
async function existingProject(d: DataDeps, projectId: string): Promise<Row> {
  const p = await projectRow(d, projectId);
  if (!p) throw new NotFoundError("project.not_found");
  return p;
}

/**
 * GET /agentic/projects/{p}/settings: the editable settings, read-only. With
 * ENABLE_PARTICIPANT_EMAIL off, an email setting that is off is left out, so the assistant
 * neither sees it nor can propose it (proposeProjectUpdate offers only what this lists); one
 * a project already has on stays, so the assistant can suggest switching it off.
 */
export async function projectSettings(d: DataDeps, who: Signed, projectId: string) {
  const project = await existingProject(d, projectId);
  await agentProject(d.access, who, projectId);
  const hidden = new Set<string>(
    d.participantEmail ? [] : PARTICIPANT_EMAIL_FIELDS.filter((f) => project[f] !== true),
  );
  // Grouping tags into categories is done in the portal editor, where the categories are.
  hidden.add("tag_categories_enabled");
  return Object.fromEntries(
    PROJECT_UPDATE_FIELDS.filter((f) => !hidden.has(f)).map((f) => [f, project[f] ?? null]),
  );
}

/** Read-only participant admission state for getPortalLink; kept separate from projectSettings. */
export async function portalAdmission(d: DataDeps, who: Signed, projectId: string) {
  const project = await existingProject(d, projectId);
  await agentProject(d.access, who, projectId);
  return {
    is_conversation_allowed: project.is_conversation_allowed === true,
    is_share_gate_pending: project.is_share_gate_pending === true,
  };
}

/** GET /v2/bff/tags?project_id=: the tag vocabulary participants pick from. */
export async function projectTags(d: DataDeps, who: Signed, projectId: string) {
  await projectFor(d.access, who, projectId, "project:read");
  return tagRows(d, projectId);
}

/** The tags, each with its category's name while the project groups them. */
async function tagRows(d: DataDeps, projectId: string): Promise<Row[]> {
  const store = projectsStorage(d.db);
  const [project, tags] = await Promise.all([store.project(projectId), store.tags(projectId)]);
  const names = new Map(
    project?.tag_categories_enabled
      ? (await store.tagCategories(projectId)).map((c) => [c.id, c.name])
      : [],
  );
  return tags.map(({ category_id, ...tag }) => {
    const category = names.get(String(category_id));
    return category === undefined ? tag : { ...tag, category };
  });
}

/**
 * POST /agentic/projects/{p}/tags. Adds are deduplicated case-insensitively against the
 * vocabulary and each other; removes match exact text case-insensitively and take the
 * tag's conversation links with them, so no reference dangles.
 */
export async function editProjectTags(
  d: DataDeps,
  who: Signed,
  projectId: string,
  add: readonly string[],
  remove: readonly string[],
) {
  await agentProject(d.access, who, projectId);
  const sql = sqlOf(d);
  const existing = await tagRows(d, projectId);
  const byLower = new Map<string, Row>();
  let maxSort = 0;
  for (const r of existing) {
    const t = String(r.text ?? "").trim();
    if (t && !byLower.has(t.toLowerCase())) byLower.set(t.toLowerCase(), r);
    const n = Number.parseInt(String(r.sort ?? 0), 10);
    if (!Number.isNaN(n)) maxSort = Math.max(maxSort, n);
  }
  const added: string[] = [];
  const seen = new Set<string>();
  for (const raw of add) {
    const t = String(raw ?? "").trim();
    if (!t) continue;
    const lower = t.toLowerCase();
    if (byLower.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    maxSort += 1;
    await sql`
      insert into project_tag (id, project_id, text, sort, created_at)
      values (${newId()}, ${projectId}, ${t}, ${maxSort}, ${d.now().toISOString()})`;
    added.push(t);
  }
  const removed: string[] = [];
  for (const raw of remove) {
    const t = String(raw ?? "").trim();
    if (!t) continue;
    const r = byLower.get(t.toLowerCase());
    if (!r?.id) continue;
    await sql`delete from conversation_project_tag where project_tag_id = ${String(r.id)}`;
    await sql`delete from project_tag where id = ${String(r.id)}`;
    removed.push(String(r.text ?? t));
  }
  const tags = await tagRows(d, projectId);
  return { project_id: projectId, added, removed, count: tags.length, tags };
}

/** GET /agentic/projects/{p}/goal */
export async function projectGoal(d: DataDeps, who: Signed, projectId: string) {
  await agentProject(d.access, who, projectId);
  const revisions = await projectsStorage(d.db).goalRevisions(projectId);
  return { project_id: projectId, current: revisions[0] ?? null, revisions };
}

/** GET /agentic/projects/{p}/methodologies: what the workspace may pick, with version counts. */
export async function methodologies(d: DataDeps, who: Signed, projectId: string) {
  await agentProject(d.access, who, projectId);
  const workspaceId = await projectWorkspaceId(d, projectId);
  if (workspaceId === null) return { project_id: projectId, methodologies: [] };
  const store = projectsStorage(d.db);
  const out = [];
  for (const m of await store.visibleMethodologies(workspaceId, who.directusUserId)) {
    const versions = await store.methodologyVersions(m.id);
    const latest = versions[0];
    out.push({
      id: m.id,
      name: m.name ?? null,
      description: m.description ?? null,
      framing: m.framing ?? null,
      is_seeded: Boolean(m.is_seeded),
      latest_version: latest
        ? {
            id: latest.id ?? null,
            note: latest.note ?? null,
            created_at: latest.created_at ?? null,
          }
        : null,
      versions_count: versions.length,
    });
  }
  return { project_id: projectId, methodologies: out };
}

// Reports: the host's deliverable. `kind` is filtered because a canvas is also a
// project_report row; without it canvases would read as untitled reports.
const VISIBLE_STATUSES = ["published", "scheduled", "draft", "archived"];

const reportFields = (r: Row) => ({
  id: r.id ?? null,
  status: r.status ?? null,
  date_created: r.date_created ?? null,
  language: r.language ?? null,
  user_instructions: r.user_instructions ?? null,
});

/** First markdown H1, which is how the dashboard titles a report. */
export function reportTitle(content: unknown): string | null {
  for (const line of String(content ?? "").split(/\r\n|\r|\n/)) {
    const s = line.trim();
    if (s.startsWith("# ")) return s.slice(2).trim() || null;
  }
  return null;
}

/** GET /agentic/projects/{p}/reports: newest 20, without content, which would crowd the turn. */
export async function reports(d: DataDeps, who: Signed, projectId: string) {
  await agentProject(d.access, who, projectId);
  const rows = isUuid(projectId)
    ? await sqlOf(d)`
        select id, status, date_created, language, user_instructions from project_report
        where project_id = ${projectId} and kind = 'report'
          and status = any(${VISIBLE_STATUSES}) and deleted_at is null
        order by date_created desc limit 20`
    : [];
  return { project_id: projectId, reports: rows.map((r) => reportFields(row(r as Row))) };
}

/** GET /agentic/projects/{p}/reports/{id}: one report with content and its title. */
export async function report(d: DataDeps, who: Signed, projectId: string, reportId: string) {
  await agentProject(d.access, who, projectId);
  const [r] =
    /^\d+$/.test(reportId.trim()) && isUuid(projectId)
      ? await sqlOf(d)`
          select id, status, date_created, language, user_instructions, content
          from project_report
          where id = ${reportId.trim()} and project_id = ${projectId} and kind = 'report'
            and deleted_at is null
          limit 1`
      : [];
  if (!r) throw new NotFoundError("report.not_found");
  const out = row(r as Row);
  return { ...reportFields(out), content: out.content ?? null, title: reportTitle(out.content) };
}
