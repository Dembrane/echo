import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Prompt,
} from "@ai-sdk/provider";
import { Tiktoken } from "js-tiktoken/lite";
import cl100k from "js-tiktoken/ranks/cl100k_base";
import { markNotSent } from "./estimate";

/**
 * How much one model takes per request. A provider refuses a request whose prompt plus
 * requested answer is over `maxTotal`, or whose prompt alone is over `maxInput`.
 */
export interface ModelLimits {
  readonly maxInput: number;
  readonly maxTotal: number;
  /** The most answer tokens one request may ask for. */
  readonly maxOutput: number;
  /**
   * What this model counts of a text as a share of `estimateTokens`, which is written to
   * over-count every model: the largest share any sample in test/token-gap/measured.json
   * reaches, divided by 0.95 so the estimate keeps the same 5% headroom over the model's own
   * count. 1 where a model's worst sample (pure digits, one token per byte) is the estimate.
   * Rerun scripts/measure-token-gap.ts and limits.test.ts when a model is added.
   */
  readonly tokenRatio: number;
}

/**
 * Measured 11 Dec 2026. Scaleway: the endpoint's own refusal of an oversized prompt names the
 * window ("maximum context length is 262144 tokens"), and its payload check names the answer
 * ceiling ("max_completion_tokens is limited to 24576"). Gemini: Google's model cards, 1,048,576
 * input and 65,536 answer tokens, counted separately. A model added to a catalog needs a row
 * here and a run of scripts/measure-token-gap.ts; limits.test.ts fails until both exist.
 */
const GEMINI: ModelLimits = {
  maxInput: 1_048_576,
  maxTotal: 1_048_576 + 65_536,
  maxOutput: 65_536,
  tokenRatio: 1,
};
export const MODEL_LIMITS: Readonly<Record<string, ModelLimits>> = {
  // Their worst sample is English interface text, at 87% (glm) and 89% (deepseek) of the estimate.
  "glm-5.3": { maxInput: 262_144, maxTotal: 262_144, maxOutput: 24_576, tokenRatio: 0.92 },
  "deepseek-v4.1-flash-1017": {
    maxInput: 262_144,
    maxTotal: 262_144,
    maxOutput: 32_768,
    tokenRatio: 0.95,
  },
  "qwen3.5-397b-a17b": { maxInput: 262_144, maxTotal: 262_144, maxOutput: 16_384, tokenRatio: 1 },
  "mistral-medium-3.5-128b": {
    maxInput: 180_000,
    maxTotal: 180_000,
    maxOutput: 16_384,
    tokenRatio: 1,
  },
  "gemini-3.5-flash": GEMINI,
  "gemini-3.7-flash": GEMINI,
  "gemini-3.8-flash": GEMINI,
  "gemini-4-hydrogen": GEMINI,
  "gemini-4-neon": GEMINI,
  "gemini-4-carbon": GEMINI,
};

/** A model nobody measured is treated as small: a prompt is cut too soon rather than refused. */
export const UNKNOWN_MODEL_LIMITS: ModelLimits = {
  maxInput: 131_072,
  maxTotal: 131_072,
  maxOutput: 8_192,
  tokenRatio: 1,
};

export const limitsOf = (modelId: string): ModelLimits =>
  MODEL_LIMITS[modelId] ?? UNKNOWN_MODEL_LIMITS;

/**
 * Tokens the chat template adds around the messages: per message (role markers) and once per
 * prompt (start and the reply's opening). Measured on every model above: at most 5 per message
 * (qwen3.5) and 30 per prompt (deepseek); these leave room for tool definitions' framing too.
 */
export const MESSAGE_OVERHEAD = 8;
export const PROMPT_OVERHEAD = 256;

/**
 * The fewest answer tokens a call is sent with. Below this the guard refuses the call instead:
 * an answer cut that short is no answer. Chat asks for more (see @dembrane/chats).
 */
export const MIN_OUTPUT_TOKENS = 2_048;

let encoder: Tiktoken | null = null;

/** Runs of one kind longer than this are encoded in slices: BPE time grows with a piece's square. */
const SLICE = 64;
const LONG_PIECE = /\S{65,}|\s{65,}/gu;
const ONE_CHARACTER = /^(.)\1*$/su;

function cl100kTokens(text: string): number {
  encoder ??= new Tiktoken(cl100k);
  // Slicing a long run only ever adds tokens (merges across a cut are lost), so the count stays
  // an over-estimate while a pasted blob without spaces cannot stall the event loop.
  let n = 0;
  let last = 0;
  for (const m of text.matchAll(LONG_PIECE)) {
    const at = m.index ?? 0;
    if (at > last) n += encoder.encode(text.slice(last, at), [], []).length;
    // One character repeated: cl100k takes about eight per token, so a quarter over-counts it,
    // and encoding it would cost a second per few hundred thousand characters for nothing.
    if (ONE_CHARACTER.test(m[0])) n += Math.ceil(m[0].length / 4);
    else
      for (let i = 0; i < m[0].length; i += SLICE)
        n += encoder.encode(m[0].slice(i, i + SLICE), [], []).length;
    last = at + m[0].length;
  }
  if (last < text.length) n += encoder.encode(text.slice(last), [], []).length;
  return n;
}

/** UTF-8 bytes of a string, without encoding it (a lone surrogate is written as U+FFFD, 3 bytes). */
export function utf8Bytes(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next < 0xe000) {
        n += 4;
        i++;
      } else n += 3;
    } else n += 3;
  }
  return n;
}

const DIGIT = /\p{Nd}/gu;
const WHITESPACE_RUN = /\s{2,}/gu;
const PICTOGRAPH = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}️‍]/gu;
const SAME_CHARACTER_RUN = /(\S)\1{3,}/gu;
const PUNCTUATION = /[\p{P}\p{S}]/gu;

const count = (text: string, re: RegExp) => {
  let n = 0;
  for (const _ of text.matchAll(re)) n++;
  return n;
};

/**
 * Tokens a text takes in any of the models above, rounded up: never fewer than the model
 * counts. Our tokenizer (cl100k) is the base; the other tokenizers spend more on a few kinds of
 * text, so those are weighted on top: digits (one token each in Gemini, Qwen and Mistral, three
 * per token in cl100k), runs of whitespace, emoji, one character repeated, punctuation. A text
 * never takes more tokens than its UTF-8 bytes (every token covers at least one byte), so that
 * bound caps the estimate. The weights come from test/token-gap/measured.json: on every sample,
 * in eight languages and the generated worst cases, every model counted at most 95% of this
 * (pure digits excepted, where the byte bound is exact).
 *
 * `ratio` is a model's `tokenRatio`: the estimate for that model, which counts fewer tokens
 * than the worst of them. Left out it is the estimate that holds for every model.
 */
export function estimateTokens(text: string, ratio = 1): number {
  const est = estimateUncalibrated(text);
  return ratio >= 1 ? est : Math.min(Math.ceil(est * ratio), est);
}

function estimateUncalibrated(text: string): number {
  if (!text) return 0;
  const bytes = utf8Bytes(text);
  // A text this short costs nothing to over-count; skip the tokenizer.
  if (bytes <= 16) return bytes;
  const key = text.length >= MEMO_MIN_LENGTH ? `${text.length}:${Bun.hash(text)}` : null;
  const cached = key ? memo.get(key) : undefined;
  if (cached !== undefined) return cached;
  let whitespace = 0;
  for (const m of text.matchAll(WHITESPACE_RUN)) whitespace += m[0].length - 1;
  let runs = 0;
  for (const m of text.matchAll(SAME_CHARACTER_RUN)) runs += m[0].length;
  const est = Math.ceil(
    1.12 * cl100kTokens(text) +
      0.7 * count(text, DIGIT) +
      0.5 * whitespace +
      2 * count(text, PICTOGRAPH) +
      0.5 * runs +
      0.1 * count(text, PUNCTUATION),
  );
  const out = Math.min(est, bytes);
  if (key) remember(key, out);
  return out;
}

/**
 * Long texts (transcripts, chat history, a rendered prompt) are estimated again by the model
 * guard right after the chat sized them, and again on the chat's next turn. The last few
 * thousand are kept by length and hash, never the text itself.
 */
const memo = new Map<string, number>();
const MEMO_MIN_LENGTH = 2_000;
const MEMO_MAX = 4_096;
function remember(key: string, est: number) {
  memo.set(key, est);
  while (memo.size > MEMO_MAX) {
    const oldest = memo.keys().next().value;
    if (oldest === undefined) break;
    memo.delete(oldest);
  }
}

/** The text a prompt message carries, as the estimate sees it; files and images are not counted. */
function partsText(content: LanguageModelV4Prompt[number]["content"]): string[] {
  if (typeof content === "string") return [content];
  const out: string[] = [];
  for (const p of content as { type: string; text?: string; input?: unknown; output?: unknown }[]) {
    if (p.type === "text" || p.type === "reasoning") out.push(p.text ?? "");
    else if (p.type === "tool-call") out.push(JSON.stringify(p.input ?? null));
    else if (p.type === "tool-result") out.push(JSON.stringify(p.output ?? null));
  }
  return out;
}

/**
 * Upper estimate of a prompt's input tokens, template overhead included. Media parts (audio,
 * images) are not counted: they reach a model only as short pieces, and a compatible provider
 * receives audio as its transcript.
 */
export function estimatePrompt(
  prompt: LanguageModelV4Prompt,
  tools?: LanguageModelV4CallOptions["tools"],
  ratio = 1,
): number {
  let n = PROMPT_OVERHEAD;
  for (const m of prompt) {
    n += MESSAGE_OVERHEAD;
    for (const t of partsText(m.content)) n += estimateTokens(t, ratio);
  }
  if (tools?.length) n += estimateTokens(JSON.stringify(tools), ratio);
  return n;
}

/** A prompt too long for the model: refused here, before it is sent, so it costs nothing. */
export class ContextTooLongError extends Error {
  override name = "ContextTooLongError";
  /** What the call log records as the call's error. */
  readonly code = "context_too_long";
  readonly isRetryable = false;
  constructor(
    readonly model: string,
    readonly estimatedInput: number,
    readonly limits: ModelLimits,
  ) {
    super(
      `prompt of about ${estimatedInput} tokens does not fit ${model} (input ${limits.maxInput}, total ${limits.maxTotal})`,
    );
  }
}

/**
 * The most answer tokens a call may ask for with a prompt of `estimatedInput` tokens: what the
 * model allows after the prompt, never more. Null when the prompt is over the model's input
 * limit or leaves fewer than `floor` answer tokens (or fewer than `wanted`, when that is less).
 */
export function outputRoom(
  limits: ModelLimits,
  estimatedInput: number,
  wanted: number = limits.maxOutput,
  floor = MIN_OUTPUT_TOKENS,
): number | null {
  if (estimatedInput > limits.maxInput) return null;
  const room = Math.min(limits.maxOutput, limits.maxTotal - estimatedInput);
  return room < Math.min(wanted, floor) ? null : room;
}

/**
 * One deployment's model, kept inside its limits: every call's prompt is estimated, and its
 * answer length lowered when prompt plus answer would not fit. A call that cannot fit even
 * with MIN_OUTPUT_TOKENS is refused with ContextTooLongError, which the fallback list answers
 * by trying a deployment that takes more. A call that fits is passed on untouched.
 *
 * `defaultOutput` is the answer length the provider is sent when a call names none (the
 * compatible provider's LLM_MAX_OUTPUT_TOKENS); undefined lets the provider decide.
 */
export class LimitedModel implements LanguageModelV4 {
  readonly specificationVersion = "v4";

  constructor(
    private readonly inner: LanguageModelV4,
    readonly limits: ModelLimits,
    private readonly defaultOutput?: number,
  ) {}

  get provider() {
    return this.inner.provider;
  }
  get modelId() {
    return this.inner.modelId;
  }
  get supportedUrls() {
    return this.inner.supportedUrls;
  }

  private fit(options: LanguageModelV4CallOptions): LanguageModelV4CallOptions {
    const asked = options.maxOutputTokens ?? this.defaultOutput;
    const wanted = asked ?? this.limits.maxOutput;
    // Fast path: a prompt's tokens never exceed its bytes, so a small prompt needs no tokenizer.
    let bytes = PROMPT_OVERHEAD;
    for (const m of options.prompt) {
      bytes += MESSAGE_OVERHEAD;
      for (const t of partsText(m.content)) bytes += utf8Bytes(t);
    }
    if (options.tools?.length) bytes += utf8Bytes(JSON.stringify(options.tools));
    const sure = outputRoom(this.limits, bytes, wanted);
    if (sure !== null && sure >= wanted) return options;
    const est = estimatePrompt(options.prompt, options.tools, this.limits.tokenRatio);
    const room = outputRoom(this.limits, est, wanted);
    if (room === null) throw markNotSent(new ContextTooLongError(this.modelId, est, this.limits));
    return room >= wanted ? options : { ...options, maxOutputTokens: room };
  }

  async doGenerate(options: LanguageModelV4CallOptions) {
    return this.inner.doGenerate(this.fit(options));
  }
  async doStream(options: LanguageModelV4CallOptions) {
    return this.inner.doStream(this.fit(options));
  }
}
