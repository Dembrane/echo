import { clientOf } from "@dembrane/analysis";
import { contextForPrompt } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { inRoomSql, usesAcceptedText } from "@dembrane/db";
import { verifyStorage } from "@dembrane/verify";
import { isUuid } from "../storage";
import {
  CONVERSATION_MAX,
  type Demographic,
  POPCORN_MAX,
  RECEIPT_KINDS,
  type ReceiptKind,
  type ReportV2Readiness,
} from "./contract";
import { conversationNodeId, popcornNodeId, projectNodeId, textKey } from "./keys";
import type { LiveSnapshot, SourceConversation, SourcePopcorn, SourceSnapshot } from "./types";

const VALID_KINDS = new Set<string>(RECEIPT_KINDS);
const PHRASE_MAX = 400;
const QUOTE_MAX = 1000;
const TITLE_MAX = 300;
const SUMMARY_MAX = 6000;

export interface RawConversationRow {
  conversation_id: string;
  created_at: Date | string | null;
  recording_started_at?: Date | string | null;
  is_anonymized?: boolean | null;
  landscape_status: string | null;
  host_title: string | null;
  host_summary: string | null;
  verified_title: string | null;
  verified_summary: string | null;
  demographics: unknown;
  tags: unknown;
}

export interface RawPopcornRow {
  conversation_id: string;
  popcorn_id: string;
  phrase: string | null;
  kind: string | null;
  quote: string | null;
  importance_rank: number | null;
  rev: number | null;
  /** The receipt item's status: "approved" or "pending" are read, anything else is skipped. */
  status: string | null;
  /** The conversation's landscape_status: a gated conversation shows approved items only. */
  landscape_status: string | null;
}

interface ProjectMeta {
  id: string;
  name: string | null;
  context: string | null;
  language: string | null;
  anonymize_transcripts: boolean | null;
  is_verify_enabled: boolean | null;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

function parseDemographics(raw: unknown): Demographic[] {
  if (!Array.isArray(raw)) return [];
  const out: Demographic[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const r = entry as Record<string, unknown>;
    if (typeof r.key !== "string" || typeof r.label !== "string" || typeof r.value !== "string") {
      continue;
    }
    const key = r.key.trim();
    const label = r.label.trim();
    const value = r.value.trim();
    if (!key || !label || !value) continue;
    out.push({ key, label, value });
  }
  return out;
}

function parseTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const t = entry.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

function toIso(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
  }
  return new Date(0).toISOString();
}

/**
 * Rule 4 text selection (and rule 4.1 item 8 for anonymize_transcripts projects):
 * - A gated conversation (`landscape_status IS NOT NULL`) uses only approved receipt items, never
 *   `conversation.title` or `conversation.summary`.
 * - On an `anonymize_transcripts = true` project, ungated conversations also use approved receipt
 *   items only, because `conversation.title`/`summary` are host-editable without redaction and
 *   pre-existing conversations with `is_anonymized = false` keep unredacted summaries.
 * - An ordinary conversation with a receipt uses only approved receipt text, even when
 *   every card has since been dropped. Only a conversation without a receipt can use
 *   `conversation.summary` with `provenance: "host"` and no title. `conversation.title` is never
 *   used: it often holds the participants' names, and the viewer shows "Conversation 04" instead.
 */
export function selectConversationText(
  row: Pick<
    RawConversationRow,
    "landscape_status" | "host_title" | "host_summary" | "verified_title" | "verified_summary"
  >,
  opts: { hasApprovedPopcorns: boolean; anonymizeTranscripts: boolean },
): { title: string; summary: string | null; provenance: "verified" | "host" } {
  const verifiedTitle = cleanText(row.verified_title, TITLE_MAX);
  const verifiedSummary = cleanText(row.verified_summary, SUMMARY_MAX);
  const gated = usesAcceptedText({ landscape_status: row.landscape_status });

  if (gated || opts.anonymizeTranscripts) {
    return {
      title: verifiedTitle ?? "",
      summary: verifiedSummary,
      provenance: "verified",
    };
  }

  if (verifiedTitle !== null || verifiedSummary !== null || opts.hasApprovedPopcorns) {
    return {
      title: verifiedTitle ?? "",
      summary: verifiedSummary,
      provenance: "verified",
    };
  }

  return {
    title: "",
    summary: cleanText(row.host_summary, SUMMARY_MAX),
    provenance: "host",
  };
}

/**
 * Filters and normalises raw popcorn rows into `SourcePopcorn` values. An approved item is
 * verified. A pending item (the participant has not decided yet) is kept unverified only for an
 * ungated conversation on a project without `anonymize_transcripts`, the same rule 4 that lets
 * such a conversation show host text. Dropped and unknown statuses never pass.
 */
export function normalizePopcorns(
  rows: readonly RawPopcornRow[],
  opts: { anonymizeTranscripts: boolean },
): SourcePopcorn[] {
  const out: SourcePopcorn[] = [];
  for (const row of rows) {
    if (!row.kind || !VALID_KINDS.has(row.kind)) continue;
    const verified = row.status === "approved";
    if (!verified) {
      if (row.status !== "pending" || opts.anonymizeTranscripts) continue;
      if (usesAcceptedText({ landscape_status: row.landscape_status })) continue;
    }
    const phrase = cleanText(row.phrase, PHRASE_MAX);
    if (!phrase) continue;
    const rev =
      typeof row.rev === "number" && Number.isInteger(row.rev) && row.rev >= 1 ? row.rev : 1;
    out.push({
      popcornId: row.popcorn_id,
      conversationId: row.conversation_id,
      kind: row.kind as ReceiptKind,
      phrase,
      quote: cleanText(row.quote, QUOTE_MAX),
      rev,
      importanceRank: typeof row.importance_rank === "number" ? row.importance_rank : null,
      verified,
    });
  }
  return out;
}

/** One project's eligible conversations and Popcorns, uncapped (rules 3, 4, 4.1 item 8). */
function eligibleOf(
  rawConversations: readonly RawConversationRow[],
  rawPopcorns: readonly RawPopcornRow[],
  anonymizeTranscripts: boolean,
  projectId?: string,
): { conversations: SourceConversation[]; popcorns: SourcePopcorn[] } {
  const normalizedPopcorns = normalizePopcorns(rawPopcorns, { anonymizeTranscripts });
  const popcornsByConv = new Map<string, SourcePopcorn[]>();
  for (const p of normalizedPopcorns) {
    const list = popcornsByConv.get(p.conversationId);
    if (list) list.push(p);
    else popcornsByConv.set(p.conversationId, [p]);
  }

  // Rule 3 + Rule 4: keep conversations that have at least one Popcorn or a non-empty summary.
  // Pending Popcorns alone never make the text verified.
  const conversations: SourceConversation[] = [];
  for (const row of rawConversations) {
    const convPopcorns = popcornsByConv.get(row.conversation_id) ?? [];
    const text = selectConversationText(row, {
      hasApprovedPopcorns: convPopcorns.some((p) => p.verified),
      anonymizeTranscripts,
    });
    if (convPopcorns.length === 0 && !text.summary) continue;
    conversations.push({
      ...(projectId ? { projectId } : {}),
      conversationId: row.conversation_id,
      createdAt: toIso(row.created_at),
      recordedAt: toIso(row.recording_started_at ?? row.created_at),
      title: text.title,
      summary: text.summary,
      provenance: text.provenance,
      tags: parseTags(row.tags),
      demographics: parseDemographics(row.demographics),
    });
  }

  const eligibleConvIds = new Set(conversations.map((c) => c.conversationId));
  const popcorns = normalizedPopcorns
    .filter((p) => eligibleConvIds.has(p.conversationId))
    .map((p) => (projectId ? { projectId, ...p } : p));
  return { conversations, popcorns };
}

/** Takes items round-robin from each list, in list order, until `max` are taken. */
function roundRobin<T>(lists: readonly (readonly T[])[], max: number): T[][] {
  const picked: T[][] = lists.map(() => []);
  let taken = 0;
  for (let round = 0; taken < max; round++) {
    let progressed = false;
    for (let i = 0; i < lists.length && taken < max; i++) {
      const item = lists[i]?.[round];
      if (item !== undefined) {
        picked[i]?.push(item);
        taken++;
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  return picked;
}

/**
 * The caps of 5.1 over one or more projects' eligible sets: conversations round-robin per
 * project (so a small project never vanishes), then Popcorns round-robin per conversation.
 */
export function capEligible(
  perProject: readonly { conversations: SourceConversation[]; popcorns: SourcePopcorn[] }[],
): { conversations: SourceConversation[]; popcorns: SourcePopcorn[]; capped: boolean } {
  let capped = false;
  let keptConvs = perProject.flatMap((p) => p.conversations);
  if (keptConvs.length > CONVERSATION_MAX) {
    keptConvs = roundRobin(
      perProject.map((p) => p.conversations),
      CONVERSATION_MAX,
    ).flat();
    capped = true;
  }

  const allPopcorns = perProject.flatMap((p) => p.popcorns);
  const popcornsByConv = new Map<string, SourcePopcorn[]>();
  for (const p of allPopcorns) {
    const list = popcornsByConv.get(p.conversationId);
    if (list) list.push(p);
    else popcornsByConv.set(p.conversationId, [p]);
  }
  const perConvQueues = keptConvs.map((c) => popcornsByConv.get(c.conversationId) ?? []);
  const totalPopcorns = perConvQueues.reduce((n, list) => n + list.length, 0);

  let keptPopcorns: SourcePopcorn[];
  if (totalPopcorns > POPCORN_MAX) {
    capped = true;
    // Preserve 5.1 order: conversation order, then importance order within each conversation.
    keptPopcorns = roundRobin(perConvQueues, POPCORN_MAX).flat();
  } else {
    const keptConvIds = new Set(keptConvs.map((c) => c.conversationId));
    keptPopcorns = allPopcorns.filter((p) => keptConvIds.has(p.conversationId));
  }

  // Drop any conversation that lost all Popcorns during capping and has no summary.
  if (capped) {
    const convsWithKeptPopcorn = new Set(keptPopcorns.map((p) => p.conversationId));
    keptConvs = keptConvs.filter(
      (c) => convsWithKeptPopcorn.has(c.conversationId) || c.summary !== null,
    );
  }

  return { conversations: keptConvs, popcorns: keptPopcorns, capped };
}

/**
 * The eligible set of a report over one or more projects (decision B): each project's rows follow
 * that project's own anonymize_transcripts and gating, then the caps apply across all of them.
 * Rows of a report of 2+ projects carry their project's id.
 */
export function eligibleAcrossProjects(
  projects: readonly {
    id: string;
    anonymizeTranscripts: boolean;
    rawConversations: readonly RawConversationRow[];
    rawPopcorns: readonly RawPopcornRow[];
  }[],
): { conversations: SourceConversation[]; popcorns: SourcePopcorn[]; capped: boolean } {
  const multi = projects.length > 1;
  return capEligible(
    projects.map((p) =>
      eligibleOf(
        p.rawConversations,
        p.rawPopcorns,
        p.anonymizeTranscripts,
        multi ? p.id : undefined,
      ),
    ),
  );
}

/**
 * Pure assembly of one project's eligible conversations and Popcorns (rules 3, 4, 4.1 item 8),
 * optionally applying the `CONVERSATION_MAX` and `POPCORN_MAX` round-robin caps (5.1).
 */
export function buildEligibleSet(input: {
  rawConversations: readonly RawConversationRow[];
  rawPopcorns: readonly RawPopcornRow[];
  anonymizeTranscripts: boolean;
  applyCaps: boolean;
}): {
  conversations: SourceConversation[];
  popcorns: SourcePopcorn[];
  capped: boolean;
} {
  const eligible = eligibleOf(
    input.rawConversations,
    input.rawPopcorns,
    input.anonymizeTranscripts,
  );
  return input.applyCaps ? capEligible([eligible]) : { ...eligible, capped: false };
}

async function readProjectMeta(db: Db, projectId: string): Promise<ProjectMeta | null> {
  if (!isUuid(projectId)) return null;
  const sql = clientOf(db);
  const [row] = await sql<ProjectMeta[]>`
    SELECT id::text AS id, name, context, language, anonymize_transcripts, is_verify_enabled
      FROM project
     WHERE id = ${projectId} AND deleted_at IS NULL
     LIMIT 1`;
  return row ?? null;
}

/**
 * The conversation read of section 4.1 verbatim: never reads participant_name or participant_email,
 * applies inRoomSql (`c.landscape_status IS NULL OR c.landscape_entered_at IS NOT NULL`), and
 * pulls approved receipt text items only.
 */
async function readRawConversations(db: Db, projectId: string): Promise<RawConversationRow[]> {
  if (!isUuid(projectId)) return [];
  const sql = clientOf(db);
  const rows = await sql<RawConversationRow[]>`
    SELECT c.id::text AS conversation_id,
           c.created_at,
           c.recording_started_at,
           c.is_anonymized,
           c.landscape_status,
           c.title AS host_title,
           CASE WHEN a.receipt IS NULL THEN c.summary END AS host_summary,
           (SELECT i->>'text' FROM jsonb_array_elements(a.receipt->'items') i
             WHERE a.approved_at IS NOT NULL AND i->>'block' = 'title' AND i->>'status' = 'approved' LIMIT 1) AS verified_title,
           (SELECT i->>'text' FROM jsonb_array_elements(a.receipt->'items') i
             WHERE a.approved_at IS NOT NULL AND i->>'block' = 'summary' AND i->>'status' = 'approved' LIMIT 1) AS verified_summary,
           (SELECT i->'rows' FROM jsonb_array_elements(a.receipt->'items') i
             WHERE a.approved_at IS NOT NULL AND i->>'block' = 'demographics' AND i->>'status' = 'approved' LIMIT 1) AS demographics,
           coalesce((SELECT array_agg(t.text ORDER BY ct.id) FROM conversation_project_tag ct
                      JOIN project_tag t ON t.id = ct.project_tag_id
                     WHERE ct.conversation_id = c.id), '{}') AS tags
      FROM conversation c
      LEFT JOIN conversation_artifact a
             ON a.conversation_id = c.id AND a.key = 'receipt'
     WHERE c.project_id = ${projectId} AND c.deleted_at IS NULL
       AND (c.landscape_status IS NULL OR c.landscape_entered_at IS NOT NULL)
     ORDER BY c.created_at, c.id`;
  return [...rows];
}

/**
 * Same room gate, receipt item versions and opaque IDs as the report map. Keep
 * old conversations with no receipt so their Present phrases still have a home.
 * The room never needs host summaries, tags or demographics.
 */
export async function readPresentationSources(db: Db, projectId: string) {
  if (!isUuid(projectId)) return { conversations: [], points: [] };
  const sql = clientOf(db);
  type Row = Pick<
    RawConversationRow,
    | "conversation_id"
    | "recording_started_at"
    | "created_at"
    | "verified_title"
    | "verified_summary"
  > & {
    accepted_text: string | null;
    text_ids: string[] | null;
  };
  const [conversations, rows] = await Promise.all([
    sql<Row[]>`
      SELECT c.id::text AS conversation_id, c.created_at, c.recording_started_at,
             CASE WHEN c.landscape_status IS NOT NULL THEN coalesce(c.landscape_text, '') END AS accepted_text,
             approved.verified_title, approved.verified_summary, approved.text_ids
        FROM conversation c
        LEFT JOIN conversation_artifact a
               ON a.conversation_id = c.id AND a.key = 'receipt' AND a.approved_at IS NOT NULL
        LEFT JOIN LATERAL (
          SELECT (array_agg(i->>'text' ORDER BY ord) FILTER (WHERE i->>'block' = 'title'))[1] AS verified_title,
                 (array_agg(i->>'text' ORDER BY ord) FILTER (WHERE i->>'block' = 'summary'))[1] AS verified_summary,
                 array_agg(i->>'id') AS text_ids
            FROM jsonb_array_elements(CASE WHEN jsonb_typeof(a.receipt->'items') = 'array'
                                           THEN a.receipt->'items' ELSE '[]'::jsonb END)
                 WITH ORDINALITY AS item(i, ord)
           WHERE i->>'block' IN ('title', 'summary') AND i->>'status' = 'approved'
             AND jsonb_typeof(i->'text') = 'string' AND btrim(i->>'text') <> ''
        ) approved ON true
       WHERE c.project_id = ${projectId} AND c.deleted_at IS NULL AND ${sql.unsafe(inRoomSql("c"))}
       ORDER BY c.created_at, c.id`,
    verifyStorage(db).reportPopcorns(projectId),
  ]);
  return {
    conversations: conversations.map((c) => ({
      dbId: c.conversation_id,
      acceptedText: c.accepted_text,
      id: conversationNodeId(projectId, c.conversation_id),
      title: cleanText(c.verified_title, TITLE_MAX),
      summary: cleanText(c.verified_summary, SUMMARY_MAX),
      textIds: (c.text_ids ?? []).filter(Boolean),
      recordedAt:
        c.recording_started_at || c.created_at
          ? toIso(c.recording_started_at ?? c.created_at)
          : null,
    })),
    points: normalizePopcorns(
      rows.filter((r) => r.status === "approved" && r.popcorn_id),
      {
        anonymizeTranscripts: true,
      },
    ).map((p) => ({
      id: popcornNodeId(projectId, p.conversationId, p.popcornId),
      conversationId: conversationNodeId(projectId, p.conversationId),
      phrase: p.phrase,
      rev: p.rev,
      kind: p.kind,
      quote: p.quote,
    })),
  };
}

/**
 * The report's project and the other projects it covers (decision B), in that order, each read
 * with its own privacy rules. A project that no longer exists is left out.
 */
async function readProjects(
  db: Db,
  projectId: string,
  otherProjectIds: readonly string[],
): Promise<
  { meta: ProjectMeta; conversations: RawConversationRow[]; popcorns: RawPopcornRow[] }[]
> {
  const ids = [...new Set([projectId, ...otherProjectIds])];
  const read = await Promise.all(
    ids.map(async (id) => {
      const meta = await readProjectMeta(db, id);
      if (!meta) return null;
      const [conversations, popcorns] = await Promise.all([
        readRawConversations(db, id),
        verifyStorage(db).reportPopcorns(id),
      ]);
      return { meta, conversations, popcorns: [...popcorns] };
    }),
  );
  return read.filter((r) => r !== null);
}

function verifyEnabledForAll(projects: readonly { meta: ProjectMeta }[]): boolean {
  return projects.length > 0 && projects.every((p) => p.meta.is_verify_enabled === true);
}

/** Reads the capped `SourceSnapshot` used to build one Report v2 spec (4.1). */
export async function readSourceSnapshot(
  db: Db,
  projectId: string,
  languageOverride?: string | null,
  otherProjectIds: readonly string[] = [],
): Promise<SourceSnapshot | null> {
  const projects = await readProjects(db, projectId, otherProjectIds);
  const proj = projects[0]?.meta;
  if (!proj || proj.id !== projectId) return null;
  const multi = projects.length > 1;

  const { conversations, popcorns, capped } = eligibleAcrossProjects(
    projects.map((p) => ({
      id: p.meta.id,
      anonymizeTranscripts: p.meta.anonymize_transcripts === true,
      rawConversations: p.conversations,
      rawPopcorns: p.popcorns,
    })),
  );

  return {
    projectId: proj.id,
    projectName: proj.name?.trim() || "",
    verifyEnabled: verifyEnabledForAll(projects),
    projectContext: contextForPrompt(proj.context),
    language: languageOverride?.trim() || proj.language?.trim() || "en",
    conversations,
    popcorns,
    capped,
    ...(multi
      ? { projects: projects.map((p) => ({ id: p.meta.id, name: p.meta.name?.trim() || "" })) }
      : {}),
  };
}

/**
 * Counts eligible Popcorns, pending ones included where a build would hold them, up to `atLeast`
 * (used by POST create to enforce the 3-Popcorn minimum before creating a draft).
 */
export async function countEligiblePopcorns(
  db: Db,
  projectId: string,
  atLeast = 3,
): Promise<number> {
  if (!isUuid(projectId)) return 0;
  const [proj, rows] = await Promise.all([
    readProjectMeta(db, projectId),
    verifyStorage(db).reportPopcorns(projectId),
  ]);
  const valid = normalizePopcorns(rows, {
    anonymizeTranscripts: proj?.anonymize_transcripts !== false,
  });
  return Math.min(valid.length, Math.max(atLeast, valid.length));
}

/**
 * Reads the current live eligible Popcorns and conversations for read-time hydration and
 * `extendReportV2` (spec 3.7, 4.1). Same three statements as `readSourceSnapshot`, uncapped,
 * keeping live text so the stored spec carries no participant text.
 */
export async function readLiveSnapshot(
  db: Db,
  projectId: string,
  otherProjectIds: readonly string[] = [],
): Promise<LiveSnapshot> {
  const projects = await readProjects(db, projectId, otherProjectIds);
  const multi = otherProjectIds.some((id) => id !== projectId);

  const livePopcorns = new Map<
    string,
    LiveSnapshot["popcorns"] extends ReadonlyMap<string, infer V> ? V : never
  >();
  const liveConversations = new Map<
    string,
    LiveSnapshot["conversations"] extends ReadonlyMap<string, infer V> ? V : never
  >();

  for (const project of projects) {
    const pid = project.meta.id;
    const { conversations, popcorns } = eligibleOf(
      project.conversations,
      project.popcorns,
      project.meta.anonymize_transcripts === true,
    );
    for (const p of popcorns) {
      livePopcorns.set(popcornNodeId(pid, p.conversationId, p.popcornId), {
        conversationId: conversationNodeId(pid, p.conversationId),
        kind: p.kind,
        phrase: p.phrase,
        quote: p.quote,
        rev: p.rev,
        importanceRank: p.importanceRank,
        verified: p.verified,
      });
    }
    for (const c of conversations) {
      liveConversations.set(conversationNodeId(pid, c.conversationId), {
        dbId: c.conversationId,
        ...(multi ? { projectId: projectNodeId(pid) } : {}),
        title: c.title,
        summary: c.summary,
        provenance: c.provenance,
        textKey: textKey(c.title, c.summary),
        tags: c.tags,
        demographics: c.demographics,
        createdAt: c.createdAt,
        recordedAt: c.recordedAt,
      });
    }
  }

  return {
    verifyEnabled: verifyEnabledForAll(projects),
    popcorns: livePopcorns,
    conversations: liveConversations,
  };
}

interface ReadinessRow {
  readonly total: number | string;
  readonly recording: number | string;
  readonly unverified: number | string;
  readonly upgrading: number | string;
  readonly awaiting_gate: number | string;
  readonly unfinished: number | string;
}

/**
 * Counts eligible Popcorns and conversations still in progress so the host sees what a report
 * made now would leave out (spec 4.1). Three statements: the project row, one readiness count
 * query and `verifyStorage(db).reportPopcorns(projectId)`.
 */
export async function readReadiness(db: Db, projectId: string): Promise<ReportV2Readiness> {
  if (!isUuid(projectId)) {
    return {
      eligible_popcorns: 0,
      conversations: {
        total: 0,
        recording: 0,
        unverified: 0,
        upgrading: 0,
        awaiting_gate: 0,
        unfinished: 0,
      },
    };
  }

  const [proj, rows, rawPopcorns] = await Promise.all([
    readProjectMeta(db, projectId),
    clientOf(db)<ReadinessRow[]>`
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE c.is_finished IS NOT TRUE)::int AS recording,
             count(*) FILTER (WHERE c.is_finished AND p.is_verify_enabled AND a.id IS NULL)::int AS unverified,
             count(*) FILTER (WHERE a.receipt->'upgrade'->>'state' = 'running')::int AS upgrading,
             count(*) FILTER (WHERE c.landscape_status = 'pending'
                                 OR (c.landscape_status = 'accepted' AND c.landscape_entered_at IS NULL))::int AS awaiting_gate,
             count(*) FILTER (WHERE c.is_finished IS NOT TRUE
                                 OR (c.is_finished AND p.is_verify_enabled AND a.id IS NULL)
                                 OR a.receipt->'upgrade'->>'state' = 'running'
                                 OR c.landscape_status = 'pending'
                                 OR (c.landscape_status = 'accepted' AND c.landscape_entered_at IS NULL))::int AS unfinished
        FROM conversation c
        JOIN project p ON p.id = c.project_id
        LEFT JOIN conversation_artifact a
               ON a.conversation_id = c.id
              AND a.key = 'receipt'
              AND a.approved_at IS NOT NULL
       WHERE c.project_id = ${projectId}
         AND c.deleted_at IS NULL
    `,
    verifyStorage(db).reportPopcorns(projectId),
  ]);

  const row = rows[0];
  return {
    eligible_popcorns: normalizePopcorns(rawPopcorns, {
      anonymizeTranscripts: proj?.anonymize_transcripts !== false,
    }).length,
    conversations: {
      total: Number(row?.total ?? 0),
      recording: Number(row?.recording ?? 0),
      unverified: Number(row?.unverified ?? 0),
      upgrading: Number(row?.upgrading ?? 0),
      awaiting_gate: Number(row?.awaiting_gate ?? 0),
      unfinished: Number(row?.unfinished ?? 0),
    },
  };
}
