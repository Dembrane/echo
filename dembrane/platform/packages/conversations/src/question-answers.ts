import { createHash } from "node:crypto";
import { type Db, schema } from "@dembrane/db";
import { isoTimestamp } from "@dembrane/legacy-shape";
import { and, asc, eq, sql } from "drizzle-orm";

const { conversation_flow_event: events, conversation_chunk: chunks } = schema;

export const REACTIONS = [
  "positive",
  "repetitive",
  "unclear",
  "intrusive",
  "off_topic",
  "negative",
] as const;
export type QuestionReaction = (typeof REACTIONS)[number];

// Only whole remarks count. An adjective in a substantive answer is not a
// reaction. Keep uncertain language, reported speech and disagreement intact.
const specific: Record<QuestionReaction, RegExp> = {
  positive:
    /^(?:(?:that(?:'s| is)|this is|what) (?:a )?)?(?:(?:very|really|pretty|damn|particularly) )?(?:good|great|excellent|interesting|thoughtful|brilliant|important) question$|^(?:(?:dat is )?(?:een )?(?:hele? )?goede vraag|gute frage|bonne question|buena pregunta|bella domanda|гарне питання|dobrá otázka)$/u,
  repetitive:
    /^(?:(?:didn't|haven't) we (?:just |already )?answer(?:ed)? (?:this|that)(?: question)?(?: already)?|we(?:'ve)? (?:just |already )answered (?:this|that)(?: question)?|(?:this|that)(?:'s| is) the same question|we hebben (?:deze vraag|dit|dat) al beantwoord|dat hebben we al beantwoord)$/u,
  unclear:
    /^(?:what does (?:this|that)(?: question)? (?:even )?mean|(?:this|that|the) question (?:is|seems) (?:very |really )?(?:unclear|confusing|vague)|i (?:don't|do not) understand (?:the|this|that) question|wat betekent (?:dat|deze vraag)(?: eigenlijk)?|ik snap de vraag niet|ik begrijp de vraag niet)$/u,
  intrusive:
    /^(?:(?:this|that|the) question is (?:a bit |too |very )?(?:personal|intrusive|private)|(?:this|that)(?:'s| is) (?:a bit |too |very )?(?:personal|intrusive|private)|(?:dat is|deze vraag is) (?:een beetje |te )?persoonlijk)$/u,
  off_topic:
    /^(?:(?:(?:this|that|the) question is|(?:this|that)(?:'s| is)) (?:completely |totally )?(?:irrelevant|off[- ]topic)|(?:deze|die) vraag is (?:helemaal )?niet relevant)$/u,
  negative:
    /^(?:(?:this is|that(?:'s| is)|what) a )?(?:really |very )?(?:bad|terrible|awful|stupid|shit|shitty|poor) question$|^(?:wat een )?slechte vraag$/u,
};

// Common explicit forms in the other portal languages. Avoid sending any
// additional participant material to a model for the feedback counters.
const expressions: Record<QuestionReaction, readonly string[]> = {
  positive: [
    "wat een goede vraag",
    "das ist eine gute frage",
    "c'est une bonne question",
    "es una buena pregunta",
    "è una bella domanda",
    "to je dobrá otázka",
    "це гарне питання",
  ],
  repetitive: [
    "hebben we die vraag niet al beantwoord",
    "die frage haben wir schon beantwortet",
    "on a déjà répondu à cette question",
    "ya respondimos a esta pregunta",
    "abbiamo già risposto a questa domanda",
    "na tuto otázku jsme už odpověděli",
    "ми вже відповіли на це питання",
  ],
  unclear: [
    "ik begrijp deze vraag niet",
    "ich verstehe die frage nicht",
    "je ne comprends pas la question",
    "no entiendo la pregunta",
    "non capisco la domanda",
    "nerozumím otázce",
    "я не розумію запитання",
  ],
  intrusive: [
    "deze vraag is te persoonlijk",
    "die frage ist zu persönlich",
    "cette question est trop personnelle",
    "esa pregunta es demasiado personal",
    "questa domanda è troppo personale",
    "ta otázka je příliš osobní",
    "це надто особисте питання",
  ],
  off_topic: [
    "die frage ist irrelevant",
    "cette question est hors sujet",
    "esa pregunta no viene al caso",
    "questa domanda è fuori tema",
    "ta otázka je mimo téma",
    "це питання не по темі",
  ],
  negative: [
    "schlechte frage",
    "mauvaise question",
    "mala pregunta",
    "brutta domanda",
    "špatná otázka",
    "погане питання",
  ],
};

/** Split off a spoken aside without rewriting the answer that follows it. */
export function questionRemarks(text: string) {
  const signals = new Set<QuestionReaction>();
  const kept: string[] = [];
  for (const sentence of text.split(/(?<=[.!?…])\s+|\n+/u)) {
    const parts = sentence.split(/[,;]\s+|\s+[–—]\s+/u);
    let offset = 0;
    for (const part of parts) {
      const phrase = part
        .trim()
        .toLowerCase()
        .replace(/[’‘]/gu, "'")
        .replace(/[.!?…]+$/u, "")
        .replace(/^(?:oh|wow|well|um|hmm|ja|yeah)\s+/u, "");
      // "That's irrelevant" in the middle of an answer may refer to a
      // proposal. Only an explicit reference to the question is safe there.
      const explicit =
        /\b(?:question|vraag|frage|pregunta|domanda)\b|питання|запитання|otázk[auy]|otázce/u.test(
          phrase,
        );
      const signal =
        !kept.length || explicit
          ? REACTIONS.find((key) => specific[key].test(phrase) || expressions[key].includes(phrase))
          : undefined;
      if (!signal) {
        if (parts.length > 1 && /^(?:oh|wow|well|um|hmm|ja|yeah)$/u.test(phrase)) continue;
        break;
      }
      signals.add(signal);
      offset = sentence.indexOf(part, offset) + part.length;
    }
    const rest = offset ? sentence.slice(offset).replace(/^[,;\s–—]+/u, "") : sentence;
    if (rest.trim()) kept.push(rest);
  }
  return { text: signals.size ? kept.join("\n") : text, signals: [...signals] };
}

type Visit = {
  feedback_disclosed?: boolean;
  type: "explore";
  source: "host" | "ai";
  host_id?: string;
  kind?: "question" | "demographics";
  text?: string;
  reply_id?: string;
};
type LogRow = { event_id: string; occurred_at: string; payload: unknown };
export type QuestionWindow = Visit & {
  visit: string;
  from: number;
  until: number;
  closed: boolean;
};

/** The recorder timestamps a cut at its end. Never count the same cut twice,
 * even when a client replays a visit or reopens the question with Back. */
export function questionWindows(log: readonly LogRow[]): QuestionWindow[] {
  const ends = new Map<string, number>();
  const windows: QuestionWindow[] = [];
  for (const row of log) {
    const data = row.payload as Visit | { type: "left"; visit: string } | { type: "shown" };
    const at = Date.parse(row.occurred_at);
    if (data.type === "left") {
      if (!ends.has(data.visit)) ends.set(data.visit, at);
      continue;
    }
    if (data.type !== "explore" && data.type !== "shown") continue;
    const previous = windows.at(-1);
    if (previous) previous.until = Math.min(previous.until, at);
    if (data.type === "explore")
      windows.push({ ...data, visit: row.event_id, from: at, until: Infinity, closed: false });
  }
  for (const w of windows) {
    const end = ends.get(w.visit);
    if (end !== undefined) {
      w.until = Math.min(w.until, end);
      w.closed = true;
    }
  }
  return windows;
}

export async function readQuestionWindows(db: Db, id: string) {
  return questionWindows(
    await db
      .select({
        event_id: events.event_id,
        occurred_at: events.occurred_at,
        payload: events.payload,
      })
      .from(events)
      .where(
        and(
          eq(events.conversation_id, id),
          sql`${events.payload}->>'type' in ('explore','shown','left')`,
        ),
      )
      .orderBy(asc(events.occurred_at), asc(events.seq)),
  );
}

/** A prefetched card is not part of a conversation until it is opened.
 * Older clients have no visit log. Preserve their chronological history. */
export function shownReplies<T extends { id: string; date_created: string | null }>(
  replies: readonly T[],
  windows: readonly QuestionWindow[],
) {
  if (!windows.length) return replies;
  const byId = new Map(replies.map((r) => [r.id, r]));
  return windows
    .flatMap((w) => {
      const reply = w.reply_id && byId.get(w.reply_id);
      return reply ? [{ ...reply, date_created: new Date(w.from).toISOString() }] : [];
    })
    .slice(-8);
}

type Clip = { timestamp: string | null; transcript: string | null };
function visitFor(clip: Clip, windows: readonly QuestionWindow[]) {
  const at = Date.parse(isoTimestamp(clip.timestamp) ?? "");
  return windows.find((w) => at > w.from && at <= w.until);
}

/** Return a prompt-only copy. When a remark was the whole clip remove the
 * clip itself, or the model's audio fallback would put it straight back. */
export function answerClips<T extends Clip>(
  clips: readonly T[],
  windows: readonly QuestionWindow[],
  source?: { id: string; label?: string },
): T[] {
  return clips.flatMap((clip) => {
    const visit = visitFor(clip, windows);
    if (source) {
      if (!visit?.closed || visit.host_id !== source.id || visit.text !== source.label) return [];
    } else if (visit?.kind === "demographics") return [];
    if (!visit || clip.transcript === null) return [clip];
    if (!clip.transcript.trim()) return [];
    const { text } = questionRemarks(clip.transcript);
    return text.trim() ? [{ ...clip, transcript: text }] : [];
  });
}

/** Keep the stored transcript unchanged. Use time-aligned input for the host
 * summary when private fields are present, including with a later full recording. */
export async function summaryAnswers(db: Db, id: string, transcript: string) {
  if (!transcript) return "";
  const windows = await readQuestionWindows(db, id);
  if (!windows.length) return transcript;
  const timed = await db
    .select({ timestamp: chunks.timestamp, transcript: chunks.transcript })
    .from(chunks)
    .where(eq(chunks.conversation_id, id))
    .orderBy(asc(chunks.timestamp), asc(chunks.id));
  const text = (rows: readonly Clip[]) =>
    rows
      .map((c) => c.transcript?.trim())
      .filter(Boolean)
      .join("\n");
  if (text(timed) === transcript || windows.some((w) => w.kind === "demographics"))
    return text(answerClips(timed, windows));
  // A full-recording transcript has no per-card boundaries.
  return questionRemarks(transcript).text;
}

/** A signal contains no participant text or audio. A deterministic ID makes
 * upload retries and the two possible orders of transcription and closing safe. */
export async function collectQuestionFeedback(
  db: Db,
  id: string,
  only?: { visit?: string; chunk?: string },
) {
  const windows = (await readQuestionWindows(db, id)).filter(
    (w) => w.feedback_disclosed && w.closed && (!only?.visit || w.visit === only.visit),
  );
  const first = windows[0];
  if (!first) return;
  const clips = await db
    .select({ timestamp: chunks.timestamp, transcript: chunks.transcript })
    .from(chunks)
    .where(
      and(
        eq(chunks.conversation_id, id),
        only?.chunk ? eq(chunks.id, only.chunk) : undefined,
        only?.visit
          ? sql`${chunks.timestamp} > ${new Date(first.from).toISOString()} and ${chunks.timestamp} <= ${new Date(first.until).toISOString()}`
          : undefined,
      ),
    );
  const rows = [];
  for (const clip of clips) {
    if (!clip.transcript || !clip.timestamp) continue;
    const visit = visitFor(clip, windows);
    if (!visit) continue;
    for (const signal of questionRemarks(clip.transcript).signals) {
      const event_id = createHash("sha256")
        .update(`feedback/${id}/${visit.visit}/${signal}`)
        .digest("hex")
        .slice(0, 32);
      rows.push({
        event_id,
        conversation_id: id,
        occurred_at: clip.timestamp,
        payload: { type: "question_feedback", visit: visit.visit, signal },
      });
    }
  }
  if (rows.length) await db.insert(events).values(rows).onConflictDoNothing();
}
