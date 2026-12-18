/**
 * Abridged transcripts (decision 3): a much shorter version of one conversation, made only by
 * deleting words. The model picks the pieces to keep; `alignPieces` keeps a piece only when it is
 * found, in order, in the transcript, and copies the transcript's own characters. So every word
 * the writer reads is the participant's.
 */
import { clientOf } from "@dembrane/analysis";
import type { Db } from "@dembrane/db";
import { z } from "zod";
import { isUuid } from "../storage";
import type { ReportV2Spec } from "./contract";
import { callModel, type ExploreContext, type ExploreResult, toResponseSchema } from "./explore";
import type { SourceSnapshot } from "./types";

/** Conversations abridged per report, most Popcorns first. */
// ponytail: recomputed per report; store abridged text per conversation if reports get regenerated often.
export const ABRIDGE_MAX = 60;
export const ABRIDGE_CONCURRENCY = 8;
const ABRIDGE_TIMEOUT_MS = 120_000;
/** Words of transcript sent per call; an hour of talk is about 9000. */
const TRANSCRIPT_MAX_WORDS = 30_000;
/** All abridged transcripts of one report together stay near this many words. */
const REPORT_WORD_BUDGET = 40_000;
const CUT = " … ";

export const AbridgeAnswerSchema = z.object({ pieces: z.array(z.string()) });
export const ABRIDGE_JSON_SCHEMA = toResponseSchema(AbridgeAnswerSchema);

const ABRIDGE_SYSTEM = `You shorten one conversation transcript by deleting words. You never add, change or reorder a word.

Return "pieces": the parts of the transcript to keep, in the order they were said. Each piece is copied exactly from the transcript, a few words to a few sentences long. Leave out filler, repetition, false starts, greetings and logistics. Keep what people said about the subject: their points, reasons, numbers, decisions, doubts and disagreements, in their own words. Cover the whole conversation from start to end, not only its beginning.

Return valid JSON matching the schema and nothing else.`;

/** Target length: about an eighth of the transcript, smaller when the report has many conversations. */
export function abridgeTargetWords(transcriptWords: number, conversationCount: number): number {
  const share = Math.floor(REPORT_WORD_BUDGET / Math.max(1, conversationCount));
  return Math.max(40, Math.min(Math.round(transcriptWords / 8), 400, share));
}

function normalise(text: string): { norm: string; at: number[] } {
  let norm = " ";
  const at = [-1];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (/[\p{L}\p{N}]/u.test(ch)) {
      norm += ch.toLowerCase();
      at.push(i);
    } else if (!norm.endsWith(" ")) {
      norm += " ";
      at.push(i);
    }
  }
  if (!norm.endsWith(" ")) {
    norm += " ";
    at.push(text.length);
  }
  return { norm, at };
}

/**
 * Rebuilds the abridged text from the transcript itself: each piece is matched (ignoring case,
 * punctuation and spacing) after the previous one, and pieces that are not found are dropped.
 * A cut between two kept pieces is marked with " … "; a piece keeps a full stop, question mark or
 * exclamation mark that ends it in the transcript.
 */
export function alignPieces(transcript: string, pieces: readonly string[], maxWords = 400): string {
  const { norm, at } = normalise(transcript);
  let cursor = 0;
  let lastEnd = -1;
  let words = 0;
  let out = "";
  for (const piece of pieces) {
    const needle = normalise(piece).norm;
    if (needle.trim() === "") continue;
    const idx = norm.indexOf(needle, cursor);
    if (idx < 0) continue;
    const start = at[idx + 1] as number;
    let end = (at[idx + needle.length - 2] as number) + 1;
    while (end < transcript.length && /[.?!]/.test(transcript[end] as string)) end++;
    const text = transcript.slice(start, end).trim();
    const count = text.split(/\s+/).length;
    if (words + count > maxWords) break;
    const between = lastEnd < 0 ? "" : transcript.slice(lastEnd, start);
    // Adjacent pieces keep the transcript's own punctuation between them.
    out +=
      lastEnd < 0 ? "" : /[\p{L}\p{N}]/u.test(between) ? CUT : between.replace(/\s+/g, " ") || " ";
    out += text;
    words += count;
    lastEnd = end;
    cursor = idx + needle.length - 1;
  }
  return out;
}

/**
 * Transcripts of the conversations a report may quote from, in the report's projects: never a gated
 * conversation and never a project with anonymised transcripts (those give verified text only,
 * source.ts rule 4). Each conversation follows its own project's setting.
 */
export async function readAbridgeTranscripts(
  db: Db,
  projectIds: readonly string[],
  conversationIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = conversationIds.filter(isUuid);
  const projects = projectIds.filter(isUuid);
  if (projects.length === 0 || ids.length === 0) return new Map();
  const sql = clientOf(db);
  const rows = await sql<{ id: string; text: string | null }[]>`
    SELECT c.id::text AS id,
           coalesce(
             (SELECT r.text FROM conversation_record_transcript r WHERE r.conversation_id = c.id),
             (SELECT string_agg(k.transcript, E'\n' ORDER BY k.timestamp NULLS LAST, k.id)
                FROM conversation_chunk k
               WHERE k.conversation_id = c.id AND k.transcript IS NOT NULL)
           ) AS text
      FROM conversation c
      JOIN project p ON p.id = c.project_id
     WHERE c.project_id = ANY(${projects}::uuid[]) AND c.id = ANY(${ids}::uuid[]) AND c.deleted_at IS NULL
       AND c.landscape_status IS NULL AND p.anonymize_transcripts IS NOT TRUE`;
  const out = new Map<string, string>();
  for (const row of rows) if (row.text?.trim()) out.set(row.id, row.text);
  return out;
}

/**
 * The conversations to abridge, at most ABRIDGE_MAX: those with the most Popcorns first, taken
 * round-robin per project so a small project keeps its share.
 */
export function abridgeCandidates(source: SourceSnapshot): string[] {
  const count = new Map<string, number>();
  for (const p of source.popcorns)
    count.set(p.conversationId, (count.get(p.conversationId) ?? 0) + 1);
  const byProject = new Map<string, string[]>();
  for (const c of source.conversations) {
    const key = c.projectId ?? source.projectId;
    const list = byProject.get(key);
    if (list) list.push(c.conversationId);
    else byProject.set(key, [c.conversationId]);
  }
  const queues = [...byProject.values()].map((ids) =>
    ids.sort((a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0)),
  );
  const out: string[] = [];
  for (let round = 0; out.length < ABRIDGE_MAX; round++) {
    const wave = queues.flatMap((q) => q[round] ?? []);
    if (wave.length === 0) break;
    out.push(...wave.slice(0, ABRIDGE_MAX - out.length));
  }
  return out;
}

/** Step `abridge:<conversation code>`: one conversation's abridged transcript, or null. */
export async function abridgeConversation(
  transcript: string,
  conversationCode: string,
  conversationCount: number,
  ctx: ExploreContext,
): Promise<ExploreResult<string>> {
  const words = transcript.split(/\s+/);
  const text =
    words.length > TRANSCRIPT_MAX_WORDS
      ? words.slice(0, TRANSCRIPT_MAX_WORDS).join(" ")
      : transcript;
  const target = abridgeTargetWords(
    Math.min(words.length, TRANSCRIPT_MAX_WORDS),
    conversationCount,
  );
  const res = await callModel(ctx, {
    step: `abridge:${conversationCode}`,
    group: "multi_modal_pro",
    system: ABRIDGE_SYSTEM,
    user: `Keep about ${target} words.\n\nTRANSCRIPT\n${text}`,
    schema: AbridgeAnswerSchema,
    jsonSchema: ABRIDGE_JSON_SCHEMA,
    temperature: 0.2,
    timeoutMs: ABRIDGE_TIMEOUT_MS,
  });
  if (!res.answer) return { answer: null, usage: res.usage };
  const abridged = alignPieces(text, res.answer.pieces, Math.round(target * 1.5));
  return { answer: abridged || null, usage: res.usage };
}

/**
 * Where each abridged transcript is read: in the writing step of its conversation's main theme,
 * or, when that theme is not written, in the first chapter. Every abridged conversation lands in
 * exactly one step. Keys are `theme:<id>` and `chapter:<id>`.
 */
export function abridgedHomes(
  spec: ReportV2Spec,
  abridgedConversationIds: readonly string[],
  chapterIds: readonly string[],
): Map<string, string[]> {
  const themeIds = new Set(spec.themes.map((t) => t.id));
  const convById = new Map(spec.conversations.map((c) => [c.id, c]));
  const homes = new Map<string, string[]>();
  for (const id of abridgedConversationIds) {
    const theme = convById.get(id)?.primaryThemeId;
    const key =
      theme && themeIds.has(theme)
        ? `theme:${theme}`
        : chapterIds[0] !== undefined
          ? `chapter:${chapterIds[0]}`
          : null;
    if (!key) continue;
    const list = homes.get(key);
    if (list) list.push(id);
    else homes.set(key, [id]);
  }
  return homes;
}
