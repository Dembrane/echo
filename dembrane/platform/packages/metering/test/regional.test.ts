import { describe, expect, test } from "bun:test";
import type { ModelCall } from "@dembrane/llm";
import { modelCosts } from "../src/model-cost";
import type { PriceRow, PriceSnapshot, UnitPrices } from "../src/prices/book";
import { loadOverrides } from "../src/prices/book";
import { priceCall, rowAt } from "../src/prices/pricer";
import { regionalPrices, vertexUplift } from "../src/prices/regional";

const list = (p: Partial<UnitPrices>): UnitPrices => ({
  currency: "USD",
  inputPerM: null,
  cachedInputPerM: null,
  audioInputPerM: null,
  outputPerM: null,
  longContext: null,
  perAudioSecond: null,
  perSearchQuery: null,
  ...p,
});
const PROMO = list({
  inputPerM: 0.75,
  cachedInputPerM: 0.075,
  audioInputPerM: 0.75,
  outputPerM: 3.75,
});
const STANDARD = list({
  inputPerM: 1.5,
  cachedInputPerM: 0.15,
  audioInputPerM: 1.5,
  outputPerM: 7.5,
});

describe("the regional endpoint uplift", () => {
  test("Vertex Gemini 3 and later cost 10% more off the global endpoint, and nothing else changes", () => {
    const p = regionalPrices("vertex", "gemini-3.8-flash", PROMO, "eu");
    // Google's page: 0.825 / 4.125 non-global against 0.75 / 3.75 global
    expect([p.inputPerM, p.cachedInputPerM, p.audioInputPerM, p.outputPerM]).toEqual([
      0.825, 0.0825, 0.825, 4.125,
    ]);
    for (const m of ["gemini-4-hydrogen", "gemini-4-neon", "gemini-4-carbon", "gemini-3.5-flash"])
      expect(regionalPrices("vertex", m, PROMO, "eu").inputPerM).toBe(0.825);
  });

  test("the global endpoint keeps the list price", () => {
    expect(vertexUplift("global")).toBe(1);
    expect(regionalPrices("vertex", "gemini-3.8-flash", PROMO, "global")).toBe(PROMO);
  });

  test("openai-compatible prices and Vertex embeddings are not uplifted", () => {
    const eur = list({ currency: "EUR", inputPerM: 1.8, outputPerM: 5.5 });
    expect(regionalPrices("openai-compatible", "glm-5.3", eur, "eu")).toBe(eur);
    expect(regionalPrices("openai-compatible", "gemini-3.8-flash", eur, "eu")).toBe(eur);
    const emb = list({ inputPerM: 0.1 });
    expect(regionalPrices("vertex", "text-embedding-004", emb, "eu")).toBe(emb);
  });

  test("a long-context tier is uplifted with the rest", () => {
    const lc = list({
      inputPerM: 2,
      outputPerM: 12,
      longContext: { threshold: 200000, inputPerM: 4, cachedInputPerM: null, outputPerM: 18 },
    });
    expect(regionalPrices("vertex", "gemini-3.8-flash", lc, "eu").longContext).toEqual({
      threshold: 200000,
      inputPerM: 4.4,
      cachedInputPerM: null,
      outputPerM: 19.8,
    });
  });
});

const when = (iso: string) => new Date(iso);
const row = (id: number, from: string, p: UnitPrices): PriceRow => ({
  ...regionalPrices("vertex", "gemini-3.8-flash", p, "eu"),
  id,
  provider: "vertex",
  model: "gemini-3.8-flash",
  source: "override",
  effectiveFrom: when(from),
});
// The scheduled row as overrides.json stores it: 1 Jan 2027 00:00 Europe/Amsterdam is 23:00 UTC on 31 Dec.
const DEC = row(1, "2026-11-01T00:00:00Z", PROMO);
const JAN = row(2, "2026-12-31T23:00:00Z", STANDARD);
const snap: PriceSnapshot = {
  prices: new Map([["vertex/gemini-3.8-flash", DEC]]),
  history: new Map([["vertex/gemini-3.8-flash", [JAN, DEC]]]),
  usdToEur: 1,
};
const call = (startedAt: string, over: Partial<ModelCall> = {}) =>
  ({
    group: "g",
    provider: "vertex",
    model: "gemini-3.8-flash",
    kind: "generate",
    startedAt: when(startedAt),
    ms: 0,
    inputTokens: 1_000_000,
    cachedInputTokens: null,
    audioInputTokens: null,
    outputTokens: 1_000_000,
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

describe("a dated price change", () => {
  test("a call is priced at the row in force when it started", () => {
    expect(rowAt(snap, "vertex/gemini-3.8-flash", when("2026-12-31T22:59:59Z"))).toBe(DEC);
    expect(rowAt(snap, "vertex/gemini-3.8-flash", when("2026-12-31T23:00:00Z"))).toBe(JAN);
    expect(rowAt(snap, "vertex/gemini-3.8-flash", when("2026-10-01T00:00:00Z"))).toBe(DEC);
  });

  test("December usage stays at the promo price and January uses the new one, from one snapshot", () => {
    // 1M in and 1M out: 0.825 + 4.125 in December, 1.65 + 8.25 from the turn of the year
    expect(priceCall(call("2026-12-31T22:59:59Z"), snap).costMicroEur).toBe(4_950_000);
    expect(priceCall(call("2027-01-01T00:00:00+01:00"), snap).costMicroEur).toBe(9_900_000);
    expect(priceCall(call("2027-01-01T00:00:00+01:00"), snap).priceId).toBe(2);
    expect(priceCall(call("2026-12-31T22:59:59Z"), snap).priceId).toBe(1);
  });

  test("a snapshot without history prices at the one row, as before", () => {
    const flat: PriceSnapshot = { prices: snap.prices, usdToEur: 1 };
    expect(priceCall(call("2027-02-01T00:00:00Z"), flat).costMicroEur).toBe(4_950_000);
  });

  test("overrides.json schedules Flash's standard price from 1 Jan 2027 Europe/Amsterdam", () => {
    const e = loadOverrides().models["vertex/gemini-3.8-flash"];
    const item = e?.schedule?.[0];
    expect(new Date(item?.effectiveFrom as string).toISOString()).toBe("2026-12-31T23:00:00.000Z");
    expect(item?.prices).toMatchObject({ inputPerM: 1.5, outputPerM: 7.5, audioInputPerM: 1.5 });
  });
});

describe("the estimate on the AI models page", () => {
  const flat = (r: PriceRow): PriceSnapshot => ({
    prices: new Map([["vertex/gemini-3.8-flash", r]]),
    history: new Map([["vertex/gemini-3.8-flash", [JAN, DEC]]]),
    usdToEur: 1,
  });
  const hour = (now: string) =>
    modelCosts(
      flat(DEC),
      { transcription: ["gemini-3.8-flash"], fast: [], smart: [] },
      new Map(),
      {
        audioSeconds: 0,
        fast: { inputTokens: 0, outputTokens: 0 },
        smart: { inputTokens: 0, outputTokens: 0 },
      },
      when(now),
    ).transcription["gemini-3.8-flash"]?.per_hour_micro_eur;

  test("Flash an audio hour matches the measured bill of about USD 0.36, at the regional price", () => {
    // 115,200 x 0.825 + 64,800 x 4.125 micro-dollars
    expect(hour("2026-12-08T12:00:00Z")).toBe(362_340);
    expect(Math.abs((hour("2026-12-08T12:00:00Z") as number) / 1e6 - 0.36)).toBeLessThan(0.005);
  });

  test("the figure follows the price in force, so January shows the standard price", () => {
    // 115,200 x 1.65 + 64,800 x 8.25
    expect(hour("2027-01-01T00:00:00+01:00")).toBe(724_680);
  });
});
