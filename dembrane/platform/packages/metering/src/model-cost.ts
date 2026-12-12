import type { Db } from "@dembrane/db";
import { AUDIO_TOKENS_PER_SECOND, type ModelCall, type Slot } from "@dembrane/llm";
import { sql } from "drizzle-orm";
import type { PriceSnapshot } from "./prices/book";
import { priceCall } from "./prices/pricer";
import { AUDIO_SECONDS, accountAudioSeconds, JOB_OF, WINDOW_DAYS } from "./provider-cost";

/**
 * What a Google model would cost an account, from the price book and the account's own last
 * 30 days of use. Amounts are micro-euros, the unit model_call carries; the screen rounds.
 * The prices are the book's: Vertex prices there already carry the regional endpoint uplift,
 * so the figure is what Google bills at LLM_VERTEX_LOCATION, and a dated price change (such as
 * Flash's on 1 Jan 2027) shows once it is in force.
 */
export interface ModelCost {
  /** Transcription: what one hour of audio costs on this model. */
  readonly per_hour_micro_eur: number | null;
  /** What the last 30 days of the account's use would have cost; null with no use. */
  readonly month_micro_eur: number | null;
}

/** For each slot (transcription, fast, smart), the cost of each model by id. */
export type ModelCosts = Record<Slot, Record<string, ModelCost>>;

export const NO_MODEL_COSTS = (): ModelCosts => ({
  transcription: Object.create(null),
  fast: Object.create(null),
  smart: Object.create(null),
});

/** Tokens of one tier's calls, whichever model answered. */
export interface TierTokens {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/** The account's last 30 days of use that the estimates multiply. */
export interface ModelUsage {
  /** Seconds of audio in the conversations started in the window. */
  readonly audioSeconds: number;
  /** Tokens of the calls the fast model serves, and of the calls the smart model serves. */
  readonly fast: TierTokens;
  readonly smart: TierTokens;
}

/** The Gemini model whose measured ratio stands in for a model the log has too little of. */
export const REFERENCE_SPEECH_MODEL = "gemini-3.8-flash";

/**
 * Output tokens per audio second, calibrated from the measured Flash bill (USD 0.36 an audio
 * hour, 7 Dec, PR 1457) including thinking. That bill was at the regional price (0.825 in,
 * 4.125 out per million): 115,200 audio tokens cost 0.095, leaving 0.265 for about 64,200
 * output tokens an hour, 17.8 a second, rounded to 18. At the global price it read 20.
 */
export const OUTPUT_TOKENS_PER_AUDIO_SECOND_WITH_THINKING = 18;

/** Output tokens per second of audio, by model id. */
export type OutputRatios = ReadonlyMap<string, number>;

/**
 * A model's own ratio is trusted from this much audio in the window; below it Flash's ratio,
 * else the calibrated constant, stands in, as a few calls say nothing of a model.
 */
export const MIN_RATIO_AUDIO_SECONDS = 10 * 3600;

const call = (model: string, over: Partial<ModelCall>): ModelCall =>
  ({
    group: "estimate",
    provider: "vertex",
    model,
    kind: "generate",
    startedAt: new Date(0),
    ms: 0,
    inputTokens: null,
    cachedInputTokens: null,
    audioInputTokens: null,
    outputTokens: null,
    reasoningTokens: null,
    audioSeconds: null,
    searchQueries: null,
    usageEstimated: false,
    finishReason: "stop",
    status: "ok",
    error: null,
    attempt: 1,
    fallback: false,
    ...over,
  }) as ModelCall;

// Unit rates are read off a call big enough to round well and under any long-context tier.
const PROBE = 10_000;

/** Micro-euros per text input token and per output token of a model; null with no price. */
function tokenRates(snap: PriceSnapshot, model: string, now: Date) {
  const one = (over: Partial<ModelCall>) =>
    priceCall(call(model, { startedAt: now, ...over }), snap);
  const input = one({ inputTokens: PROBE });
  const output = one({ outputTokens: PROBE });
  if (input.priceMissing || output.priceMissing) return null;
  return { input: input.costMicroEur / PROBE, output: output.costMicroEur / PROBE };
}

/**
 * The estimates for the given Google models. Per hour of audio: the hour's audio input tokens
 * (AUDIO_TOKENS_PER_SECOND a second, as the call log counts them) and its output tokens (the
 * model's own ratio from the log, else Flash's from the same log, else
 * OUTPUT_TOKENS_PER_AUDIO_SECOND_WITH_THINKING), priced as the pricer
 * prices a call, so dollars become euros at the stored rate. For the month: the account's
 * audio hours times that, and each tier's tokens at the model's input and output prices.
 */
export function modelCosts(
  snap: PriceSnapshot,
  models: Readonly<Record<Slot, readonly string[]>>,
  ratios: OutputRatios,
  usage: ModelUsage,
  /** The price in force at this time is the one used. */
  now: Date = new Date(),
): ModelCosts {
  const out = NO_MODEL_COSTS();
  for (const model of models.transcription) {
    const perSecond =
      ratios.get(model) ??
      ratios.get(REFERENCE_SPEECH_MODEL) ??
      OUTPUT_TOKENS_PER_AUDIO_SECOND_WITH_THINKING;
    const hour = priceCall(
      call(model, {
        startedAt: now,
        kind: "speech",
        inputTokens: AUDIO_TOKENS_PER_SECOND * 3600,
        audioInputTokens: AUDIO_TOKENS_PER_SECOND * 3600,
        outputTokens: Math.round(perSecond * 3600),
      }),
      snap,
    );
    const perHour = hour.priceMissing ? null : hour.costMicroEur;
    out.transcription[model] = {
      per_hour_micro_eur: perHour,
      month_micro_eur:
        perHour === null || usage.audioSeconds <= 0
          ? null
          : Math.round((usage.audioSeconds / 3600) * perHour),
    };
  }
  for (const slot of ["fast", "smart"] as const) {
    const costs = out[slot];
    const tokens = usage[slot];
    const used = tokens.inputTokens + tokens.outputTokens > 0;
    for (const model of models[slot]) {
      const rate = tokenRates(snap, model, now);
      costs[model] = {
        per_hour_micro_eur: null,
        month_micro_eur:
          rate === null || !used
            ? null
            : Math.round(tokens.inputTokens * rate.input + tokens.outputTokens * rate.output),
      };
    }
  }
  return out;
}

/**
 * The groups whose calls each tier serves, as model_call.model_group records them: the model
 * group a feature asked for is what the fast and smart models are chosen by (the fast model
 * heads text_fast and multi_modal_fast, the smart model multi_modal_pro), so last month's
 * tokens per group are exactly what each tier would have carried.
 */
const FAST_GROUPS = ["text_fast", "multi_modal_fast"];
const SMART_GROUPS = ["multi_modal_pro"];

/**
 * The account's analysis tokens of the last 30 days, split by tier, into what went in and what
 * came out. Calls that carried a recording are transcription, not analysis, and are left out
 * whichever group asked for them.
 */
export async function analysisTokens(
  db: Db,
  organisationId: string,
  now: Date,
): Promise<{ fast: TierTokens; smart: TierTokens }> {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString();
  const rows = await db.execute<{
    model_group: string;
    input: number | null;
    output: number | null;
  }>(sql`
    select model_group,
      sum(coalesce(input_tokens, 0))::float8 as input,
      sum(coalesce(output_tokens, 0))::float8 as output
    from model_call
    where started_at >= ${since}::timestamptz and started_at <= ${now.toISOString()}::timestamptz
      and organisation_id = ${organisationId}::uuid
      and payer = 'account'
      and status = 'ok'
      and ${JOB_OF} = 'analysis'
      and model_group in (${sql.join(
        [...FAST_GROUPS, ...SMART_GROUPS].map((g) => sql`${g}`),
        sql`, `,
      )})
    group by model_group`);
  const total = (groups: readonly string[]): TierTokens => ({
    inputTokens: rows
      .filter((r) => groups.includes(r.model_group))
      .reduce((n, r) => n + Number(r.input ?? 0), 0),
    outputTokens: rows
      .filter((r) => groups.includes(r.model_group))
      .reduce((n, r) => n + Number(r.output ?? 0), 0),
  });
  return { fast: total(FAST_GROUPS), smart: total(SMART_GROUPS) };
}

/** What the account used in the last 30 days: two reads, each by organisation and time. */
export async function modelUsage(db: Db, organisationId: string, now: Date): Promise<ModelUsage> {
  const [audioSeconds, tokens] = await Promise.all([
    accountAudioSeconds(db, { organisationId }, now),
    analysisTokens(db, organisationId, now),
  ]);
  return { audioSeconds, ...tokens };
}

/**
 * How many output tokens each Google speech model wrote per second of audio over the last 30
 * days, across all accounts (a ratio of tokens, never an amount). A model with less audio than
 * MIN_RATIO_AUDIO_SECONDS has none here and a fallback stands in.
 */
export async function speechOutputRatios(db: Db, now: Date): Promise<Map<string, number>> {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString();
  const rows = await db.execute<{ model: string; output: number; seconds: number }>(sql`
    select model, sum(output_tokens)::float8 as output, sum(${AUDIO_SECONDS})::float8 as seconds
    from model_call
    where started_at >= ${since}::timestamptz and started_at <= ${now.toISOString()}::timestamptz
      and kind = 'speech' and provider = 'vertex' and status = 'ok'
      and output_tokens > 0
    group by model`);
  const out = new Map<string, number>();
  for (const r of rows)
    if (Number(r.seconds) >= MIN_RATIO_AUDIO_SECONDS)
      out.set(r.model, Number(r.output) / Number(r.seconds));
  return out;
}
