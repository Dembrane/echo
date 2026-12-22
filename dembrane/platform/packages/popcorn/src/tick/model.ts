import { readFileSync } from "node:fs";
import { popcornShared } from "@dembrane/analysis";
import { assetPath } from "@dembrane/core";
import {
  type Completer,
  type Completion,
  LANGUAGE_NAMES,
  translateTexts,
  withoutClosingFence,
} from "@dembrane/llm";
import { type Json, pyJson } from "../py";
import { KIND_BATCH_SCHEMA, QUESTION_BATCH_SCHEMA, VALIDATE_BATCH_SCHEMA } from "./enrichment";
import { POPCORN_SCHEMA, STAKEHOLDERS_SCHEMA } from "./shapes";
import { AnswerError, PROMPT_NAMES as TENSION_PROMPTS } from "./tensions";
import { withTimeout } from "./util";

/**
 * Model calls for popcorn (popcorn model.py). The prompt files under packages/popcorn/
 * prompts are the versions in use; a prompt iteration is a new file and a new version
 * constant, never an edit in place. Every call goes through the fast text group,
 * temperature 0, a JSON schema, thinking off, and a timeout per kind of call. With thinking on,
 * the evidence and tension calls on the fast model were slower and dearer, and one batched
 * call spent its whole limit thinking.
 */

export const POPCORN_PROMPT = "popcorn-v1.10";
export const VALIDATE_PROMPT = "popcorn-validate-batch";
const KIND_PROMPT = "popcorn-kind-batch";
const QUESTION_PROMPT = "popcorn-question-batch";
const STAKEHOLDERS_PROMPT = "stakeholders-v0.9";
const TRANSLATE_PROMPT = "popcorn-translate";

/** Every prompt file a tick reads, for the boot check of the app that runs ticks. */
export const POPCORN_TICK_ASSETS: readonly string[] = [
  POPCORN_PROMPT,
  VALIDATE_PROMPT,
  KIND_PROMPT,
  QUESTION_PROMPT,
  STAKEHOLDERS_PROMPT,
  TRANSLATE_PROMPT,
  ...TENSION_PROMPTS,
].map((name) => `popcorn/prompts/${name}.md`);

// Gemini counts thinking against maxOutputTokens; 65,536 is the model's own ceiling.
const ANALYSIS_MAX_TOKENS = 65536;
// A batch of phrases answers at ten to twelve times a phrase's length; evidence quotes as well.
const EVIDENCE_MAX_TOKENS = 16_000;
const ENRICH_MAX_TOKENS = 8000;
const EXTRACT_TIMEOUT_MS = 60_000;
const ENRICH_TIMEOUT_MS = 300_000;
const ANALYSIS_TIMEOUT_MS = 300_000;
const TRANSLATE_TIMEOUT_MS = 120_000;
/** Texts per translation call, and calls at once. */
const TRANSLATE_BATCH = 40;
const TRANSLATE_PARALLEL = 4;
const TRANSLATE_MAX_TOKENS = 16000;

const prompts = new Map<string, string>();

export function promptText(name: string): string {
  let text = prompts.get(name);
  if (text === undefined) {
    text = readFileSync(assetPath("popcorn", "prompts", `${name}.md`), "utf8");
    prompts.set(name, text);
  }
  return text;
}

function jsonFromText(text: string): Json {
  let cleaned = text.trim();
  if (cleaned.startsWith("```"))
    cleaned = withoutClosingFence(cleaned.replace(/^```(?:json)?\s*/i, ""));
  const parsed: unknown = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("Popcorn model response was not a JSON object");
  return parsed as Json;
}

/** finish_reason and the token counts, for the outcome line about a bad answer. */
function answerFacts(c: Completion): string {
  const completion = c.usage.completion_tokens ?? "None";
  return `finish_reason=${c.finishReason ?? "None"}, ${[...c.text].length} chars, completion_tokens=${completion}, reasoning_tokens=None`;
}

export interface Structured {
  readonly system: string;
  readonly user: string;
  readonly schema: Json;
  readonly maxTokens: number;
  /** Thinking off: the first pass is a latency product. */
  readonly fast: boolean;
  readonly timeoutMs: number;
}

/** An answer the model cut off at its limit: all of it went to thinking, or the list ran on. */
const cutOff = (c: Completion) => /^(length|max_tokens)$/i.test(c.finishReason ?? "");

export async function structured(completer: Completer, s: Structured): Promise<Json> {
  const ask = (thinkingOff: boolean) =>
    withTimeout(
      (signal) =>
        completer.complete({
          group: "text_fast",
          system: s.system,
          user: s.user,
          temperature: 0,
          maxTokens: s.maxTokens,
          jsonSchema: s.schema,
          ...(thinkingOff && { thinkingBudget: 0 }),
          signal,
        }),
      s.timeoutMs,
    );
  let response = await ask(s.fast);
  // A fast model that thought through the whole limit has no answer to read: the same request
  // without thinking is one more call, and an answer, where asking again with thinking would
  // run out the same way.
  if (!s.fast && cutOff(response) && !response.text.trim()) response = await ask(true);
  try {
    return jsonFromText(response.text);
  } catch (exc) {
    // A cut-off answer (the budget went to thinking) reads as a JSON error; say which.
    throw new AnswerError(
      `model answer did not parse (${answerFacts(response)}): ${(exc as Error).message}`,
    );
  }
}

export const { transcriptMessage } = popcornShared;

/**
 * The transcript first, then the phrases: what stays the same between the calls about one
 * conversation leads, so a provider that caches the start of a prompt reads it once.
 */
const phrasesMessage = (
  tid: string,
  transcript: string,
  phrases: readonly string[],
  label: string,
) =>
  `TRANSCRIPT id: ${tid}\n${transcript}\nEND TRANSCRIPT\n\n${label}:\n${phrases.map((p, i) => `[${i + 1}] ${p}`).join("\n")}`;

export interface PhrasesArgs {
  readonly transcriptId: string;
  readonly transcript: string;
  readonly phrases: readonly string[];
}

export class PopcornModel {
  constructor(readonly completer: Completer) {}

  /** One fast extractor per transcript; the raw `{items: [...]}`. The eval names other prompts. */
  extract(o: { transcriptId: string; transcript: string; hostNote: string; prompt?: string }) {
    return structured(this.completer, {
      system: promptText(o.prompt ?? POPCORN_PROMPT),
      user: transcriptMessage(o.transcriptId, o.transcript, o.hostNote),
      schema: POPCORN_SCHEMA,
      maxTokens: 2000,
      fast: true,
      timeoutMs: EXTRACT_TIMEOUT_MS,
    });
  }

  private phrases(prompt: string, schema: Json, label: string, maxTokens: number, o: PhrasesArgs) {
    return structured(this.completer, {
      system: promptText(prompt),
      user: phrasesMessage(o.transcriptId, o.transcript, o.phrases, label),
      schema,
      maxTokens,
      fast: true,
      timeoutMs: ENRICH_TIMEOUT_MS,
    });
  }

  /** Evidence for each phrase: a phrase without a verbatim quote leaves the deck. */
  validate = (o: PhrasesArgs) =>
    this.phrases(VALIDATE_PROMPT, VALIDATE_BATCH_SCHEMA, "POPCORN PHRASES", EVIDENCE_MAX_TOKENS, o);
  /** What each phrase was doing in the conversation. */
  classify = (o: PhrasesArgs) =>
    this.phrases(KIND_PROMPT, KIND_BATCH_SCHEMA, "PHRASES", ENRICH_MAX_TOKENS, o);
  /** Each statement-form question as the question that was asked. */
  rewrite = (o: PhrasesArgs) =>
    this.phrases(
      QUESTION_PROMPT,
      QUESTION_BATCH_SCHEMA,
      "POPCORN PHRASES (written as statements)",
      ENRICH_MAX_TOKENS,
      o,
    );

  /**
   * One judgement of the analysis kind: the caller's prompt and schema. The tension stages
   * still say whether they would think; popcorn answers them all without.
   */
  analysis = (o: { system: string; user: string; schema: Json; thinking: boolean }) =>
    structured(this.completer, {
      system: o.system,
      user: o.user,
      schema: o.schema,
      maxTokens: ANALYSIS_MAX_TOKENS,
      fast: true,
      timeoutMs: ANALYSIS_TIMEOUT_MS,
    });

  /** The stakeholders slide over the whole session, with the checks a previous answer failed. */
  stakeholders(corpus: string, feedback: readonly string[] = []) {
    let system = promptText(STAKEHOLDERS_PROMPT);
    if (feedback.length) {
      const lines = feedback.map((x) => `- ${x}\n`).join("");
      system = `${system}\n\n## Your previous answer failed these checks\n\n${lines}\nFix every one of them and return the complete output again.`;
    }
    return structured(this.completer, {
      system,
      user: transcriptMessage("session", corpus),
      schema: STAKEHOLDERS_SCHEMA,
      maxTokens: ANALYSIS_MAX_TOKENS,
      fast: true,
      timeoutMs: ANALYSIS_TIMEOUT_MS,
    });
  }

  /**
   * `texts` in the target language, in order; a text left out comes back null and is asked
   * for again next tick. `onBatch` is awaited as each batch lands; a failed batch skips it.
   */
  /** The room's texts in `target`, through the shared batched translator in @dembrane/llm. */
  async translate(
    texts: readonly string[],
    target: string,
    onBatch?: (batch: string[], answers: (string | null)[]) => Promise<void>,
    warn: (msg: string) => void = () => {},
  ): Promise<(string | null)[]> {
    return translateTexts(this.completer, texts, {
      system: promptText(TRANSLATE_PROMPT),
      target: LANGUAGE_NAMES[target] ?? target,
      render: (payload) => pyJson(payload as Json),
      batch: TRANSLATE_BATCH,
      parallel: TRANSLATE_PARALLEL,
      maxTokens: TRANSLATE_MAX_TOKENS,
      timeoutMs: TRANSLATE_TIMEOUT_MS,
      group: "text_fast",
      // One failed batch leaves its texts in the original until the next tick.
      warn: (message) => warn(`popcorn translation batch failed: ${message}`),
      ...(onBatch && { onBatch }),
    });
  }
}
