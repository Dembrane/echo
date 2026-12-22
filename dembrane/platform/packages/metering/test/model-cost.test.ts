import { describe, expect, test } from "bun:test";
import { type ModelUsage, modelCosts } from "../src/model-cost";
import type { PriceRow, PriceSnapshot, UnitPrices } from "../src/prices/book";

const none: UnitPrices = {
  currency: "USD",
  inputPerM: null,
  cachedInputPerM: null,
  audioInputPerM: null,
  outputPerM: null,
  longContext: null,
  perAudioSecond: null,
  perSearchQuery: null,
};
const row = (model: string, p: Partial<UnitPrices>): [string, PriceRow] => [
  `vertex/${model}`,
  {
    ...none,
    ...p,
    id: 1,
    provider: "vertex",
    model,
    source: "override",
    effectiveFrom: new Date("2026-12-01T00:00:00Z"),
  },
];
// Dollars at 0.9 euro: audio USD 1.00, text USD 0.75 in and USD 3.75 out per million tokens.
const snap = (usdToEur = 0.9): PriceSnapshot => ({
  prices: new Map([
    row("usd", { inputPerM: 0.75, audioInputPerM: 1, outputPerM: 3.75 }),
    row("eur", { currency: "EUR", inputPerM: 0.5, audioInputPerM: 0.5, outputPerM: 2 }),
  ]),
  usdToEur,
});
const all = ["usd", "eur", "unpriced"];
const models = { transcription: all, fast: all, smart: all };
const use = (over: Partial<ModelUsage> = {}): ModelUsage => ({
  audioSeconds: 0,
  fast: { inputTokens: 0, outputTokens: 0 },
  smart: { inputTokens: 0, outputTokens: 0 },
  ...over,
});

describe("what a Google model would cost an account", () => {
  test("an hour of audio is 115,200 audio tokens and 18 tokens a second out (thinking included), dollars turned to euros", () => {
    const c = modelCosts(snap(), models, new Map(), use()).transcription;
    // 115,200 x 1.00 x 0.9 + 64,800 x 3.75 x 0.9 micro-euros
    expect(c.usd?.per_hour_micro_eur).toBe(322_380);
    // Euro prices are not converted: 115,200 x 0.5 + 64,800 x 2
    expect(c.eur?.per_hour_micro_eur).toBe(187_200);
  });

  test("a model the log has too little of takes Flash's measured ratio before the constant", () => {
    const c = modelCosts(snap(), models, new Map([["gemini-3.8-flash", 5]]), use()).transcription;
    // 18,000 output tokens an hour, for every model without its own ratio
    expect(c.usd?.per_hour_micro_eur).toBe(103_680 + 60_750);
    const own = modelCosts(
      snap(),
      models,
      new Map([
        ["gemini-3.8-flash", 5],
        ["usd", 10],
      ]),
      use(),
    );
    expect(own.transcription.usd?.per_hour_micro_eur).toBe(103_680 + 121_500);
  });

  test("a model's own output ratio from the log replaces the assumption", () => {
    const c = modelCosts(snap(), models, new Map([["usd", 5]]), use()).transcription;
    // 18,000 output tokens a hour
    expect(c.usd?.per_hour_micro_eur).toBe(103_680 + 60_750);
  });

  test("the month is the account's audio hours at that rate", () => {
    const c = modelCosts(snap(), models, new Map(), use({ audioSeconds: 2 * 3600 })).transcription;
    expect(c.usd?.month_micro_eur).toBe(644_760);
    expect(c.eur?.month_micro_eur).toBe(374_400);
  });

  test("each tier is its own tokens at the model's prices, whatever model ran them", () => {
    const c = modelCosts(
      snap(),
      models,
      new Map(),
      use({
        fast: { inputTokens: 1_000_000, outputTokens: 200_000 },
        smart: { inputTokens: 100_000, outputTokens: 20_000 },
      }),
    );
    // 1M x 0.75 x 0.9 + 200k x 3.75 x 0.9
    expect(c.fast.usd?.month_micro_eur).toBe(675_000 + 675_000);
    expect(c.fast.eur?.month_micro_eur).toBe(500_000 + 400_000);
    // A tenth of the fast volume costs a tenth: the tiers are not pooled.
    expect(c.smart.usd?.month_micro_eur).toBe(67_500 + 67_500);
    expect(c.smart.eur?.month_micro_eur).toBe(50_000 + 40_000);
  });

  test("a tier with no use has no figure while the other keeps its own", () => {
    const c = modelCosts(
      snap(),
      models,
      new Map(),
      use({ fast: { inputTokens: 1_000_000, outputTokens: 0 } }),
    );
    expect(c.fast.usd?.month_micro_eur).toBe(675_000);
    expect(c.smart.usd?.month_micro_eur).toBeNull();
  });

  test("an account with no use has no monthly figure, and the rate stays", () => {
    const c = modelCosts(snap(), models, new Map(), use());
    expect(c.transcription.usd).toEqual({ per_hour_micro_eur: 322_380, month_micro_eur: null });
    expect(c.fast.usd?.month_micro_eur).toBeNull();
    expect(c.smart.usd?.month_micro_eur).toBeNull();
  });

  test("a model with no price has no figure at all", () => {
    const c = modelCosts(
      snap(),
      models,
      new Map(),
      use({
        audioSeconds: 3600,
        fast: { inputTokens: 1000, outputTokens: 1000 },
        smart: { inputTokens: 1000, outputTokens: 1000 },
      }),
    );
    expect(c.transcription.unpriced).toEqual({ per_hour_micro_eur: null, month_micro_eur: null });
    expect(c.fast.unpriced?.month_micro_eur).toBeNull();
    expect(c.smart.unpriced?.month_micro_eur).toBeNull();
  });

  test("the rate of the day moves the euros", () => {
    const c = modelCosts(snap(1), models, new Map(), use()).transcription;
    expect(c.usd?.per_hour_micro_eur).toBe(358_200);
  });
});
