import { clientOf } from "@dembrane/analysis";
import { ConflictError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import type { JobSink } from "@dembrane/queue";
import type postgres from "postgres";
import { isUuid } from "../storage";
import { REPORT_V2_KIND, type StoryFrom } from "./contract";
import { generateReportV2 } from "./jobs";
import type { ViewPlan } from "./saved-views";

export interface ReportV2SummaryRow {
  id: number;
  status: "draft" | "archived" | "published" | "error";
  date_created: Date | string | null;
  date_updated: Date | string | null;
  language: string | null;
  error_code: string | null;
}

export interface ReportV2DetailRow extends ReportV2SummaryRow {
  show_portal_link: boolean | null;
  error_message: string | null;
  content: string | null;
}

export interface PublicReportV2Row {
  id: number;
  project_id: string;
  show_portal_link: boolean | null;
  is_share_gate_pending: boolean;
  content: string | null;
}

export function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.trim()) return value;
  return null;
}

async function hasActiveDraft(
  sql: postgres.Sql | postgres.TransactionSql,
  projectId: string,
): Promise<boolean> {
  if (!isUuid(projectId)) return false;
  const rows = await sql<{ id: number }[]>`
        SELECT id::int AS id
          FROM project_report
         WHERE project_id = ${projectId}
           AND kind = ${REPORT_V2_KIND}
           AND status = 'draft'
           AND deleted_at IS NULL
         LIMIT 1`;
  return rows.length > 0;
}

export function reportV2Storage(db: Db) {
  const sql = clientOf(db);

  return {
    hasActiveDraft: (projectId: string) => hasActiveDraft(sql, projectId),

    async projectLanguage(projectId: string): Promise<string | null> {
      if (!isUuid(projectId)) return null;
      const [row] = await sql<{ language: string | null }[]>`
        SELECT language FROM project WHERE id = ${projectId} AND deleted_at IS NULL LIMIT 1`;
      return row?.language ?? null;
    },

    /**
     * Inserts a new `report_v2` draft row and enqueues `generateReportV2` inside the same
     * database transaction (6.1).
     */
    async createDraftAndEnqueue(
      input: {
        projectId: string;
        language: string;
        userInstructions: string | null;
        storyFrom?: StoryFrom;
        savedViews?: ViewPlan;
        /** The other projects the map covers (decision B). */
        otherProjectIds?: readonly string[];
        userCreated: string | null;
        nowIso: string;
      },
      queue: JobSink,
    ): Promise<{ id: number; status: "draft" }> {
      return (await sql.begin(async (txSql) => {
        // Two tabs may both pass the route's early check. Only one should pay
        // for generation. The lock is scoped to the project's draft insertion.
        await txSql`SELECT pg_advisory_xact_lock(hashtext(${`report-v2:start:${input.projectId.toLowerCase()}`}))`;
        if (await hasActiveDraft(txSql, input.projectId)) {
          throw new ConflictError("report.already_generating");
        }
        const [created] = await txSql<{ id: number }[]>`
          INSERT INTO project_report (
            project_id, kind, status, content, show_portal_link,
            language, user_instructions, user_created, date_created
          )
          VALUES (
            ${input.projectId}, ${REPORT_V2_KIND}, 'draft', '', false,
            ${input.language}, ${input.userInstructions}, ${input.userCreated}, ${input.nowIso}
          )
          RETURNING id::int AS id`;
        const id = Number(created?.id);
        await queue.enqueue(
          generateReportV2,
          {
            projectId: input.projectId,
            reportId: id,
            language: input.language,
            userInstructions: input.userInstructions ?? "",
            storyFrom: input.storyFrom ?? "all",
            ...(input.savedViews && { savedViews: input.savedViews }),
            ...(input.otherProjectIds?.length
              ? { otherProjectIds: [...input.otherProjectIds] }
              : {}),
          },
          { tx: txSql },
        );
        return { id, status: "draft" as const };
      })) as { id: number; status: "draft" };
    },

    /** Lists a project's `report_v2` rows without selecting `content` (6.1). */
    async listByProject(projectId: string): Promise<ReportV2SummaryRow[]> {
      if (!isUuid(projectId)) return [];
      const rows = await sql<ReportV2SummaryRow[]>`
        SELECT id::int AS id, status, date_created, date_updated, language, error_code
          FROM project_report
         WHERE project_id = ${projectId}
           AND kind = ${REPORT_V2_KIND}
           AND deleted_at IS NULL
           AND status IN ('draft', 'archived', 'published', 'error')
         ORDER BY date_created DESC NULLS LAST, id DESC`;
      return [...rows];
    },

    /** Reads one `report_v2` row bound to `projectId` (6.1). */
    async detailInProject(projectId: string, reportId: number): Promise<ReportV2DetailRow | null> {
      if (!isUuid(projectId) || !Number.isInteger(reportId) || reportId <= 0) return null;
      const [row] = await sql<ReportV2DetailRow[]>`
        SELECT id::int AS id, status, date_created, date_updated, language, error_code,
               show_portal_link, error_message, content
          FROM project_report
         WHERE id = ${reportId}
           AND project_id = ${projectId}
           AND kind = ${REPORT_V2_KIND}
           AND deleted_at IS NULL
         LIMIT 1`;
      return row ?? null;
    },

    /**
     * Saves an extended Report v2 spec onto an existing archived or published row without
     * touching `date_created` (spec 4.8).
     */
    async saveExtended(
      id: number,
      content: string,
      at: string,
      targetStatus: "archived" | "published",
    ): Promise<boolean> {
      // The version may have been published or withdrawn during generation.
      const rows = await sql<{ id: number }[]>`
        UPDATE project_report
           SET content = ${content},
               date_updated = ${at}
         WHERE id = ${id}
           AND kind = ${REPORT_V2_KIND}
           AND status = ${targetStatus}
           AND deleted_at IS NULL
         RETURNING id::int AS id`;
      return rows.length > 0;
    },

    /**
     * Reads one published `report_v2` row for the public route (6.2): kind `report_v2`,
     * status `published`, neither report nor project soft-deleted.
     */
    async publishedPublic(projectId: string, reportId: number): Promise<PublicReportV2Row | null> {
      if (!isUuid(projectId) || !Number.isInteger(reportId) || reportId <= 0) return null;
      const [row] = await sql<PublicReportV2Row[]>`
        SELECT r.id::int AS id, r.project_id::text AS project_id,
               r.show_portal_link, p.is_share_gate_pending, r.content
          FROM project_report r
          JOIN project p ON p.id = r.project_id
         WHERE r.id = ${reportId}
           AND r.project_id = ${projectId}
           AND r.kind = ${REPORT_V2_KIND}
           AND r.status = 'published'
           AND r.deleted_at IS NULL
           AND p.deleted_at IS NULL
         LIMIT 1`;
      return row ?? null;
    },
  };
}

export type ReportV2Storage = ReturnType<typeof reportV2Storage>;
