import { WB_END, WB_START } from "@dembrane/core/patterns";
import { dict, isRecord, type Json, list, orStr, truthy } from "../py";
import { norm, pySplit, pyStrip } from "../text";
import { nameHits, scrubNames } from "./flags";
import { MAX_PHRASE_CHARS, MAX_PHRASE_WORDS } from "./shapes";
import { errText, pyRepr, settle } from "./util";

/**
 * The second pass over a conversation's phrases (popcorn enrichment.py): two judgements
 * per phrase, evidence (the verbatim passage, checked by code) and kind (what the speaker
 * was doing, qualifiers, question form). A question written as a statement is rewritten and
 * validated again. Reasons and targets stay under `review`, names scrubbed.
 *
 * The judgements are asked for a conversation's phrases together, ENRICH_BATCH to a call,
 * so the transcript goes to the model once per batch and not once per phrase. Every phrase
 * is still judged on its own, and a phrase the answer leaves out is retried on the next read
 * like a phrase whose call failed.
 */

export const KINDS = [
  "observation",
  "distinction",
  "need",
  "practice",
  "idea",
  "objection",
  "question",
  "decision",
];
export const QUALIFIERS = ["tentative", "personal_experience", "not_implemented"];

/**
 * One answer row per phrase: `id` is the number the request printed before the phrase, and the
 * row copies the phrase back (`echo`), so an answer that lands on the wrong number is caught.
 */
const rows = (properties: Json, required: string[]): Json => ({
  type: "object",
  additionalProperties: false,
  required: ["results"],
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", ...required],
        properties: { id: { type: "integer" }, ...properties },
      },
    },
  },
});

const PHRASE_ECHO: Json = { type: "string", maxLength: MAX_PHRASE_CHARS * 2 };

export const VALIDATE_BATCH_SCHEMA: Json = rows(
  {
    phrase: PHRASE_ECHO,
    grounded: { type: "boolean" },
    quote: { type: "string", maxLength: 400 },
    reason: { type: "string", maxLength: 300 },
  },
  ["phrase", "grounded", "quote", "reason"],
);
export const KIND_BATCH_SCHEMA: Json = rows(
  {
    phrase: PHRASE_ECHO,
    kind: { type: "string", enum: KINDS },
    qualifiers: { type: "array", items: { type: "string", enum: QUALIFIERS } },
    question_form: { type: "boolean" },
    target: { type: "string", maxLength: 80 },
    reason: { type: "string", maxLength: 300 },
  },
  ["phrase", "kind", "qualifiers", "question_form", "target", "reason"],
);
export const QUESTION_BATCH_SCHEMA: Json = rows(
  { statement: PHRASE_ECHO, question: { type: "string", maxLength: MAX_PHRASE_CHARS } },
  ["statement", "question"],
);

/** Phrases a call judges at once: its answer stays short enough to read whole and to lose little when it fails. */
export const ENRICH_BATCH = 12;
/** The most calls one batch of phrases can take: evidence, kind, a rewrite, and the evidence again. */
export const CALLS_PER_BATCH = 4;
/** Calls the second pass of a conversation with this many phrases can take. */
export const enrichCalls = (phrases: number) => Math.ceil(phrases / ENRICH_BATCH) * CALLS_PER_BATCH;

const MIN_QUOTE_CHARS = 12;

// A modal the phrase carries that its source passage does not is a change of status.
const HEDGE = new RegExp(
  `${WB_START}(can|could|may|might|tends? to|often|sometimes|typically|usually|potentially)${WB_END}`,
  "giu",
);

const hedges = (s: string) =>
  new Set([...s.matchAll(HEDGE)].map((m) => (m[1] as string).toLowerCase()));

/** Hedges in the phrase that the source passage does not carry, sorted. */
export function hedgeAdded(phrase: string, quote: string): string[] {
  const inQuote = hedges(quote);
  return [...hedges(phrase)].filter((h) => !inQuote.has(h)).sort();
}

/** One validate answer: the quote counts only when it is verbatim. */
export function evidenceFrom(raw: Json, phrase: string, transcript: string): Json {
  const quote = pyStrip(orStr(raw.quote));
  const verbatim = [...quote].length >= MIN_QUOTE_CHARS && norm(transcript).includes(norm(quote));
  const grounded = truthy(raw.grounded) && verbatim;
  return {
    grounded,
    quote: grounded ? quote : "",
    hedge_added: grounded ? hedgeAdded(phrase, quote) : [],
    reason: pyStrip(orStr(raw.reason)),
    // the wording this evidence was checked against
    for: phrase,
  };
}

export class UnknownKind extends Error {}

/** One kind answer; anything that could reach a screen is scrubbed. */
export function kindFrom(raw: Json, names: ReadonlySet<string>): Json {
  const kind = orStr(raw.kind);
  if (!KINDS.includes(kind)) throw new UnknownKind(`unknown popcorn kind ${pyRepr(kind)}`);
  return {
    kind,
    qualifiers: list(raw.qualifiers).filter((q) => QUALIFIERS.includes(q as string)),
    question: truthy(raw.question_form),
    target: scrubNames(orStr(raw.target), names),
    reason: scrubNames(orStr(raw.reason), names),
  };
}

/** The rewrite has to pass the extractor's own contract, plus the mark. */
export function questionOk(phrase: string): boolean {
  return (
    phrase.endsWith("?") &&
    [...phrase].length <= MAX_PHRASE_CHARS &&
    pySplit(phrase).length <= MAX_PHRASE_WORDS &&
    !phrase.includes('"') &&
    !phrase.includes("\n")
  );
}

/** A call over a conversation's phrases: the raw `{results: [{id, ...}]}`, ids counted from 1 in the order given. */
export type BatchCall = (o: {
  transcriptId: string;
  transcript: string;
  phrases: readonly string[];
}) => Promise<Json>;

/** errText cut the way the Python cut it: str(exc)[:200]. */
const cut = (exc: unknown) => [...errText(exc)].slice(0, 200).join("");

/** A row's copy of the phrase says it answers that phrase: the same words, give or take where the copy stops. */
const names = (copy: unknown, phrase: string) => {
  const a = norm(orStr(copy));
  const b = norm(phrase);
  return a !== "" && b !== "" && (a === b || a.includes(b) || b.includes(a));
};

/**
 * The answer row of each phrase, by its place in the request. A repeated or foreign id is
 * ignored, and so is a row whose copy of the phrase is another phrase: a quote on the wrong
 * phrase is worse than none, and the phrase is asked again on the next read.
 */
function answers(raw: Json, texts: readonly string[], echo: string): (Json | undefined)[] {
  const out: (Json | undefined)[] = texts.map(() => undefined);
  for (const row of list(raw.results)) {
    if (!isRecord(row)) continue;
    const at = Number(row.id) - 1;
    if (Number.isInteger(at) && at >= 0 && at < texts.length && out[at] === undefined)
      if (names(row[echo], texts[at] as string)) out[at] = row;
  }
  return out;
}

const NO_ANSWER = "the answer left this phrase out, or named another";

/**
 * Evidence and kind for up to ENRICH_BATCH phrases of one conversation, both asked at once.
 * A failed call is kept on every phrase it covered, under the same labels a failed call of
 * one phrase had, so the other judgement still lands and the phrase is retried on the next
 * read. Returns one result record per item, in order; nothing is applied here.
 */
export async function enrichBatch(
  items: readonly Json[],
  o: {
    transcriptId: string;
    transcript: string;
    names: ReadonlySet<string>;
    validate: BatchCall;
    classify: BatchCall;
    rewrite: BatchCall;
  },
): Promise<Json[]> {
  const phrases = items.map((item) => orStr(item.phrase));
  const results: Json[] = items.map((item, i) => ({
    id: item.id ?? null,
    phrase: phrases[i],
    errors: [] as string[],
  }));
  const fail = (at: readonly number[], label: string, why: string) => {
    for (const i of at) ((results[i] as Json).errors as string[]).push(`${label}: ${why}`);
  };
  const call = (fn: BatchCall, texts: readonly string[]) =>
    fn({ transcriptId: o.transcriptId, transcript: o.transcript, phrases: texts });
  /** The evidence of the phrases at `at`, written as `texts[k]`; a phrase with no usable answer gets an error. */
  const evidence = async (at: readonly number[], texts: readonly string[]) => {
    let raw: Json;
    try {
      raw = await call(o.validate, texts);
    } catch (exc) {
      fail(at, "evidence", cut(exc));
      return;
    }
    answers(raw, texts, "phrase").forEach((row, k) => {
      const i = at[k] as number;
      if (!row) fail([i], "evidence", NO_ANSWER);
      else
        results[i] = {
          ...results[i],
          evidence: evidenceFrom(row, texts[k] as string, o.transcript),
        };
    });
  };
  const everyone = phrases.map((_, i) => i);
  const kinds = async (): Promise<number[]> => {
    let raw: Json;
    try {
      raw = await call(o.classify, phrases);
    } catch (exc) {
      fail(everyone, "kind", cut(exc));
      return [];
    }
    const toRewrite: number[] = [];
    answers(raw, phrases, "phrase").forEach((row, i) => {
      if (!row) {
        fail([i], "kind", NO_ANSWER);
        return;
      }
      try {
        const kind = kindFrom(row, o.names);
        results[i] = { ...results[i], kind };
        if (kind.kind === "question" && !kind.question) toRewrite.push(i);
      } catch (exc) {
        fail([i], "kind", cut(exc));
      }
    });
    return toRewrite;
  };
  const [, asked] = await settle<unknown>([evidence(everyone, phrases), kinds()]);
  const toRewrite = asked instanceof Error ? [] : (asked as number[]);
  if (!toRewrite.length) return results;
  // A question written as a statement is rewritten, and the words the room reads are checked.
  const rewritten: number[] = [];
  try {
    const raw = await call(
      o.rewrite,
      toRewrite.map((i) => phrases[i] as string),
    );
    const statements = toRewrite.map((i) => phrases[i] as string);
    answers(raw, statements, "statement").forEach((row, k) => {
      const i = toRewrite[k] as number;
      if (!row) {
        fail([i], "question", NO_ANSWER);
        return;
      }
      const candidate = pyStrip(orStr(row.question));
      if (!questionOk(candidate) || nameHits(candidate, o.names).length) return;
      const kind = results[i]?.kind as Json;
      kind.question = true;
      results[i] = { ...results[i], rewritten: candidate.slice(0, -1).trimEnd() };
      rewritten.push(i);
    });
  } catch (exc) {
    fail(toRewrite, "question", cut(exc));
  }
  if (rewritten.length) {
    for (const i of rewritten) {
      const r = results[i] as Json;
      delete r.evidence;
      // The answer on the old words no longer stands, nor the failure to get one.
      r.errors = (r.errors as string[]).filter((e) => !e.startsWith("evidence:"));
    }
    // The words changed under the evidence: a phrase whose new words get no answer has none.
    await evidence(
      rewritten,
      rewritten.map((i) => results[i]?.rewritten as string),
    );
  }
  return results;
}

/**
 * Write the results onto the items, in place, once. `register(tid, text)` puts a
 * verified passage in the quote registry and returns its id.
 */
export function applyResults(
  items: Json[],
  results: readonly Json[],
  transcriptId: string,
  register: (tid: string, text: string) => string | null,
): { rooted: number; classified: number; rewritten: number } {
  const byId = new Map(results.map((r) => [String(r.id), r]));
  let rooted = 0;
  let classified = 0;
  let rewritten = 0;
  for (const item of items) {
    const r = byId.get(String(item.id));
    // The phrase changed under the pass; leave it for the next tick.
    if (r === undefined || r.phrase !== item.phrase) continue;
    const review: Json = { ...dict(item.review) };
    const evidence = r.evidence as Json | undefined;
    if (evidence !== undefined && evidence !== null) {
      if (evidence.grounded && evidence.quote) {
        const qid = register(transcriptId, String(evidence.quote));
        if (qid) {
          item.quoteId = qid;
          rooted++;
        } else delete item.quoteId;
      } else delete item.quoteId;
      // The pass answered: rooted or not. A failed call leaves this unset, to be retried.
      item.rooted = truthy(item.quoteId);
      review.evidence = evidence.reason;
      if (list(evidence.hedge_added).length) review.hedge_added = evidence.hedge_added;
    }
    const kind = r.kind as Json | undefined;
    if (kind !== undefined && kind !== null) {
      item.kind = kind.kind;
      item.question = kind.question;
      item.qualifiers = kind.qualifiers;
      review.kind = kind.reason;
      if (kind.target) review.target = kind.target;
      classified++;
      if (r.rewritten) {
        review.was = item.phrase;
        item.phrase = r.rewritten;
        rewritten++;
      }
    }
    if (list(r.errors).length) review.errors = [...list(r.errors)];
    else delete review.errors; // a retry that landed clears the old failure
    if (Object.keys(review).length) item.review = review;
  }
  return { rooted, classified, rewritten };
}
