import { clientOf } from "@dembrane/analysis";
import { ConflictError, NotFoundError, ValidationError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { z } from "zod";
import {
  type MapStory,
  type MapStoryStep,
  type MapStorySummary,
  MapStoryWrite,
  type PilotSnapshot,
} from "./contract";

export function storyId(value: string) {
  const id = z.uuid().safeParse(value);
  if (!id.success) throw new NotFoundError("report.not_found");
  return id.data;
}

export function versionOf(value: string | undefined) {
  if (value === undefined) return null;
  if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2_147_483_647)
    throw new NotFoundError("report.not_found");
  return Number(value);
}

export function checkSources(snapshot: PilotSnapshot) {
  const points = new Map(snapshot.points.map((p) => [p.id, p]));
  return (step: MapStoryStep) => {
    let selected = !step.selectedId;
    for (const [i, id] of step.ids.entries()) {
      const p = points.get(id);
      if (!p || p.revision !== step.revisions[i]) return false;
      if ((step.entity === "points" ? p.id : p.conversationId) === step.selectedId) selected = true;
    }
    return selected;
  };
}

type SummaryRow = {
  story_id: string;
  version: number;
  title: string;
  step_count: number;
  created_at: Date;
};

function summary(row: SummaryRow): MapStorySummary {
  return {
    id: row.story_id,
    version: row.version,
    title: row.title,
    stepCount: row.step_count,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

// A list never hydrates notes or reads a transcript. Only an explicit open
// resolves the references. Both paths are scoped to the authorized project.
export async function listStories(db: Db, projectId: string, id?: string) {
  const sql = clientOf(db);
  const rows = id
    ? await sql<SummaryRow[]>`
        SELECT story_id, version, title, created_at, jsonb_array_length(steps) AS step_count
        FROM project_map_story_revision
        WHERE project_id = ${projectId} AND story_id = ${id}
        ORDER BY version DESC`
    : await sql<SummaryRow[]>`
        SELECT * FROM (
          SELECT DISTINCT ON (story_id)
            story_id, version, title, created_at, jsonb_array_length(steps) AS step_count
          FROM project_map_story_revision
          WHERE project_id = ${projectId}
          ORDER BY story_id, version DESC
        ) latest ORDER BY created_at DESC, story_id`;
  return rows.map(summary);
}

export async function readStory(
  db: Db,
  projectId: string,
  id: string,
  version: number | null,
  read: () => Promise<PilotSnapshot>,
): Promise<MapStory> {
  const sql = clientOf(db);
  const [row] = await sql<(SummaryRow & { steps: MapStoryStep[] })[]>`
    SELECT story_id, version, title, created_at, steps, jsonb_array_length(steps) AS step_count
    FROM project_map_story_revision
    WHERE project_id = ${projectId} AND story_id = ${id}
      ${version === null ? sql`` : sql`AND version = ${version}`}
    ORDER BY version DESC LIMIT 1`;
  if (!row) throw new NotFoundError("report.not_found");
  const current = checkSources(await read());
  return {
    ...summary(row),
    // A withdrawn or rewritten source still occupies its place in the
    // running order. Never substitute the new text under an old caption.
    steps: row.steps.map((s) => (current(s) ? s : { ...s, title: null, body: null })),
  };
}

export async function saveStory(
  db: Db,
  projectId: string,
  id: string,
  person: string,
  body: unknown,
  read: () => Promise<PilotSnapshot>,
): Promise<MapStorySummary> {
  const parsed = MapStoryWrite.safeParse(body);
  if (!parsed.success) throw new ValidationError("map.invalid_request");
  const { baseVersion, title, steps } = parsed.data;
  if (!steps.every(checkSources(await read())))
    throw new ConflictError("map.selection_other_snapshot");
  const sql = clientOf(db);
  // Two editors may have started from the same version. The primary key
  // settles concurrent inserts, and the predicate rejects gaps and old tabs.
  const [row] = await sql<SummaryRow[]>`
    INSERT INTO project_map_story_revision (project_id, story_id, version, title, steps, created_by)
    SELECT ${projectId}, ${id}, ${baseVersion + 1}, ${title}, ${JSON.stringify(steps)}::jsonb, ${person}
    WHERE ${baseVersion} = (
      SELECT coalesce(max(version), 0) FROM project_map_story_revision
      WHERE project_id = ${projectId} AND story_id = ${id}
    )
    ON CONFLICT (project_id, story_id, version) DO NOTHING
    RETURNING story_id, version, title, created_at, jsonb_array_length(steps) AS step_count`;
  if (!row) throw new ConflictError("present.draft_conflict");
  return summary(row);
}
