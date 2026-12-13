import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Prompt,
} from "@ai-sdk/provider";
import { FallbackModel } from "../src/fallback";
import {
  ContextTooLongError,
  estimatePrompt,
  estimateTokens,
  LimitedModel,
  limitsOf,
  MESSAGE_OVERHEAD,
  MIN_OUTPUT_TOKENS,
  MODEL_LIMITS,
  outputRoom,
  PROMPT_OVERHEAD,
  UNKNOWN_MODEL_LIMITS,
  utf8Bytes,
} from "../src/limits";
import { corpus } from "./token-gap/corpus";

const measured = JSON.parse(
  readFileSync(new URL("./token-gap/measured.json", import.meta.url), "utf8"),
) as {
  models: Record<string, { base: number; perMessage: number }>;
  samples: Record<string, { sha256: string; real: Record<string, number> }>;
};

/** Deterministic random numbers, so a failing case can be replayed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("the token estimate against each model's own count", () => {
  const samples = corpus();

  test("measured.json covers every model with limits, on today's samples", () => {
    expect(Object.keys(measured.models).sort()).toEqual(Object.keys(MODEL_LIMITS).sort());
    for (const s of samples) {
      const m = measured.samples[s.id];
      expect(m, s.id).toBeDefined();
      // A changed sample text must be measured again: its counts would no longer be true.
      expect(m?.sha256, s.id).toBe(new Bun.CryptoHasher("sha256").update(s.text).digest("hex"));
      expect(Object.keys(m?.real ?? {}).sort(), s.id).toEqual(Object.keys(MODEL_LIMITS).sort());
    }
  });

  test("every model counts at most 95% of the estimate, on every sample", () => {
    for (const s of samples) {
      const est = estimateTokens(s.text);
      for (const [model, real] of Object.entries(measured.samples[s.id]?.real ?? {})) {
        // Pure digits are one token per byte in some models; there the byte bound is exact.
        const headroom = est === utf8Bytes(s.text) ? 1 : 0.95;
        expect(real, `${s.id} on ${model}: estimate ${est}`).toBeLessThanOrEqual(est * headroom);
      }
    }
  });

  test("the template overhead covers what each model adds per message and per prompt", () => {
    for (const [model, o] of Object.entries(measured.models)) {
      expect(o.perMessage, model).toBeLessThanOrEqual(MESSAGE_OVERHEAD);
      expect(o.base, model).toBeLessThanOrEqual(PROMPT_OVERHEAD);
    }
  });

  test("a whole prompt: every model's count stays under the prompt estimate", () => {
    // The samples as one chat, as the models were asked them one message each.
    const prompt: LanguageModelV4Prompt = samples.map((s, i) =>
      i === 0
        ? { role: "system", content: s.text }
        : { role: i % 2 ? "user" : "assistant", content: [{ type: "text", text: s.text }] },
    ) as LanguageModelV4Prompt;
    const est = estimatePrompt(prompt);
    for (const [model, o] of Object.entries(measured.models)) {
      const real =
        o.base +
        samples.reduce((n, s) => n + (measured.samples[s.id]?.real[model] ?? 0) + o.perMessage, 0);
      expect(real, model).toBeLessThanOrEqual(est);
    }
  });

  test("never more than the UTF-8 bytes, which no tokenizer exceeds", () => {
    const r = rng(7);
    for (let i = 0; i < 300; i++) {
      const len = Math.floor(r() * 400);
      let s = "";
      for (let j = 0; j < len; j++) s += String.fromCodePoint(Math.floor(r() * 0x2ffff));
      expect(estimateTokens(s)).toBeLessThanOrEqual(Buffer.byteLength(s, "utf8"));
      expect(utf8Bytes(s)).toBe(Buffer.byteLength(s, "utf8"));
    }
  });

  test("a long run without spaces is estimated quickly and not under-counted", () => {
    const blob = "x".repeat(200_000);
    const t0 = performance.now();
    const est = estimateTokens(blob);
    expect(performance.now() - t0).toBeLessThan(2_000);
    // Mistral counts one token per two repeated letters: the run weight covers it.
    expect(est).toBeGreaterThanOrEqual(100_000);
  });
});

describe("limits per model", () => {
  test("Scaleway's windows as its endpoints state them; Gemini's per Google", () => {
    expect(limitsOf("glm-5.3").maxTotal).toBe(262_144);
    expect(limitsOf("deepseek-v4.1-flash-1017").maxTotal).toBe(262_144);
    expect(limitsOf("mistral-medium-3.5-128b").maxTotal).toBe(180_000);
    expect(limitsOf("gemini-3.8-flash").maxInput).toBe(1_048_576);
    expect(limitsOf("a-model-nobody-measured")).toEqual(UNKNOWN_MODEL_LIMITS);
  });

  test("outputRoom: input plus answer never over the window, answer never under the floor", () => {
    const r = rng(11);
    const sizes = [
      0,
      1,
      1000,
      100_000,
      245_761,
      262_144,
      262_145,
      1e7,
      1e12,
      Number.MAX_SAFE_INTEGER,
    ];
    for (const limits of [...Object.values(MODEL_LIMITS), UNKNOWN_MODEL_LIMITS]) {
      for (let i = 0; i < 2_000; i++) {
        const input =
          i < sizes.length ? (sizes[i] as number) : Math.floor(r() * limits.maxTotal * 1.2);
        const wanted = Math.floor(r() * 70_000) + 1;
        const room = outputRoom(limits, input, wanted);
        if (room === null) {
          expect(
            input > limits.maxInput ||
              limits.maxTotal - input < Math.min(wanted, MIN_OUTPUT_TOKENS),
          ).toBe(true);
          continue;
        }
        expect(input).toBeLessThanOrEqual(limits.maxInput);
        expect(input + room).toBeLessThanOrEqual(limits.maxTotal);
        expect(room).toBeLessThanOrEqual(limits.maxOutput);
        expect(room).toBeGreaterThanOrEqual(Math.min(wanted, MIN_OUTPUT_TOKENS));
      }
    }
  });
});

describe("the estimate calibrated for each model", () => {
  const samples = corpus();
  const ratioOf = (model: string) => limitsOf(model).tokenRatio;
  const real = (id: string, model: string) => measured.samples[id]?.real[model] ?? Number.NaN;

  test("every model has a ratio, never above 1, and an unknown one has none to spare", () => {
    for (const [model, l] of Object.entries(MODEL_LIMITS)) {
      expect(l.tokenRatio, model).toBeGreaterThan(0.5);
      expect(l.tokenRatio, model).toBeLessThanOrEqual(1);
    }
    expect(UNKNOWN_MODEL_LIMITS.tokenRatio).toBe(1);
  });

  test("every model counts at most 95% of its own estimate, on every sample", () => {
    for (const s of samples) {
      for (const model of Object.keys(MODEL_LIMITS)) {
        const est = estimateTokens(s.text, ratioOf(model));
        // Pure digits are one token per byte in some models; there the ratio is 1 and the byte bound is exact.
        const headroom = est === utf8Bytes(s.text) ? 1 : 0.95;
        expect(real(s.id, model), `${s.id} on ${model}: estimate ${est}`).toBeLessThanOrEqual(
          est * headroom,
        );
      }
    }
  });

  test("a model's ratio is no looser than its measurements need, within three points", () => {
    for (const model of Object.keys(MODEL_LIMITS)) {
      const worst = Math.max(...samples.map((s) => real(s.id, model) / estimateTokens(s.text)));
      expect(ratioOf(model), model).toBeLessThanOrEqual(Math.min(1, worst / 0.95 + 0.03));
    }
  });

  test("the calibrated estimate is never above the plain one or the bytes, and ratio 1 is the plain one", () => {
    const r = rng(5);
    for (let i = 0; i < 300; i++) {
      const len = Math.floor(r() * 3_000);
      let text = "";
      for (let j = 0; j < len; j++) text += String.fromCodePoint(Math.floor(r() * 0x3000) + 32);
      const plain = estimateTokens(text);
      expect(estimateTokens(text, 1)).toBe(plain);
      for (const model of Object.keys(MODEL_LIMITS)) {
        const own = estimateTokens(text, ratioOf(model));
        expect(own).toBeLessThanOrEqual(plain);
        expect(own).toBeLessThanOrEqual(utf8Bytes(text));
        expect(own).toBeGreaterThanOrEqual(Math.floor(plain * ratioOf(model)));
      }
    }
  });

  test("a chat that fits a model by its own estimate fits it by that model's own count", () => {
    const r = rng(17);
    const est = new Map(
      Object.keys(MODEL_LIMITS).map((model) => [
        model,
        samples.map((s) => estimateTokens(s.text, ratioOf(model)) + MESSAGE_OVERHEAD),
      ]),
    );
    for (const [model, limits] of Object.entries(MODEL_LIMITS)) {
      const o = measured.models[model] as { base: number; perMessage: number };
      const perSample = est.get(model) as number[];
      for (let trial = 0; trial < 400; trial++) {
        // A random mix of samples, stopped where the model's own estimate reaches its window:
        // the worst chat the plan lets through. The first trials are the worst sample alone.
        const counts = new Array<number>(samples.length).fill(0);
        let total = PROMPT_OVERHEAD;
        let counted = o.base;
        for (;;) {
          const i = trial < samples.length ? trial : Math.floor(r() * samples.length);
          const cost = perSample[i] as number;
          if (total + cost > limits.maxInput) break;
          total += cost;
          counted += real(samples[i]?.id as string, model) + o.perMessage;
          counts[i] = (counts[i] ?? 0) + 1;
        }
        expect(counted, `${model}, trial ${trial}`).toBeLessThanOrEqual(limits.maxInput);
        // The same chat is no more than the window by the model's count with 5% to spare on the content.
        expect(counted, `${model}, trial ${trial}`).toBeLessThanOrEqual(total);
      }
    }
  });

  test("the guard measures with the model's own ratio: the same prompt is cut for one model and sent whole to another", async () => {
    // The same window, glm-5.3 counts fewer tokens than qwen3.5 for the same text.
    const text = "word ".repeat(230_000);
    const glm = estimatePrompt(ask(text).prompt, undefined, ratioOf("glm-5.3"));
    const qwen = estimatePrompt(ask(text).prompt, undefined, ratioOf("qwen3.5-397b-a17b"));
    const room = limitsOf("glm-5.3").maxTotal - 16_384;
    expect(glm).toBeLessThanOrEqual(room);
    expect(qwen).toBeGreaterThan(room);
    for (const [id, whole] of [
      ["glm-5.3", true],
      ["qwen3.5-397b-a17b", false],
    ] as const) {
      const { model, sent } = recorder(id);
      await new LimitedModel(model, limitsOf(id), 16_384).doGenerate(ask(text));
      expect(sent[0]?.maxOutputTokens === undefined, id).toBe(whole);
    }
  });
});

/** A model that records what it was sent. */
function recorder(id = "glm-5.3") {
  const sent: LanguageModelV4CallOptions[] = [];
  const answer = {
    content: [{ type: "text" as const, text: "ok" }],
    finishReason: { unified: "stop" as const, raw: "stop" },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
    warnings: [],
  };
  const model = {
    specificationVersion: "v4",
    provider: "test",
    modelId: id,
    supportedUrls: {},
    doGenerate: async (o: LanguageModelV4CallOptions) => {
      sent.push(o);
      return answer;
    },
    doStream: async (o: LanguageModelV4CallOptions) => {
      sent.push(o);
      return { stream: new ReadableStream() };
    },
  } as unknown as LanguageModelV4;
  return { model, sent };
}

const ask = (text: string, maxOutputTokens?: number): LanguageModelV4CallOptions => ({
  prompt: [{ role: "user", content: [{ type: "text", text }] }],
  ...(maxOutputTokens !== undefined && { maxOutputTokens }),
});

describe("the guard on every deployment", () => {
  test("a prompt that fits is passed on untouched, the same object", async () => {
    const { model, sent } = recorder();
    const guarded = new LimitedModel(model, limitsOf("glm-5.3"), 16_384);
    const options = ask("What did people say about the park?");
    await guarded.doGenerate(options);
    expect(sent[0]).toBe(options);
  });

  test("a long prompt gets a shorter answer, never more than the window", async () => {
    const { model, sent } = recorder();
    const limits = limitsOf("glm-5.3");
    const guarded = new LimitedModel(model, limits, 16_384);
    const text = "word ".repeat(250_000);
    await guarded.doGenerate(ask(text));
    const est = estimatePrompt(ask(text).prompt, undefined, limits.tokenRatio);
    const out = sent[0]?.maxOutputTokens ?? 0;
    expect(out).toBeLessThan(16_384);
    expect(out).toBeGreaterThanOrEqual(MIN_OUTPUT_TOKENS);
    expect(est + out).toBeLessThanOrEqual(limits.maxTotal);
  });

  test("a prompt that cannot fit is refused before it is sent", async () => {
    const { model, sent } = recorder();
    const guarded = new LimitedModel(model, limitsOf("glm-5.3"), 16_384);
    // The failing chat of 11 Dec: about 264k tokens of history.
    const err = await guarded.doGenerate(ask("word ".repeat(264_000))).catch((e) => e);
    expect(err).toBeInstanceOf(ContextTooLongError);
    expect(sent).toHaveLength(0);
  });

  test("the fallback list moves past a model the prompt does not fit", async () => {
    const small = recorder("mistral-medium-3.5-128b");
    const big = recorder("glm-5.3");
    const fb = new FallbackModel(
      "multi_modal_pro",
      [
        { label: "a", model: new LimitedModel(small.model, limitsOf("mistral-medium-3.5-128b")) },
        { label: "b", model: new LimitedModel(big.model, limitsOf("glm-5.3"), 16_384) },
      ],
      { sleep: async () => {} },
    );
    await fb.doGenerate(ask("word ".repeat(190_000)));
    expect(small.sent).toHaveLength(0);
    expect(big.sent).toHaveLength(1);
  });

  test("any prompt size: whatever is sent fits the window, everything else is refused", async () => {
    const r = rng(3);
    // Prompts built from copies of one chunk, so sizes up to absurd stay quick to estimate.
    const chunk = "Participants talked about the new park, 12 benches and the 2026 budget. ".repeat(
      300,
    );
    const chunkTokens = estimateTokens(chunk, 0.5) + MESSAGE_OVERHEAD;
    const distinct = new Map(
      [...Object.entries(MODEL_LIMITS), ["unknown", UNKNOWN_MODEL_LIMITS] as const].map(
        ([id, l]) => [JSON.stringify(l), [id, l] as const],
      ),
    );
    for (const [id, limits] of distinct.values()) {
      const most = Math.ceil((limits.maxTotal * 1.3) / chunkTokens);
      for (let i = 0; i < 30; i++) {
        const copies = i === 0 ? 1 : i === 1 ? most * 4 : Math.floor(r() * most);
        const defaultOutput = r() < 0.5 ? 16_384 : undefined;
        const asked = r() < 0.3 ? Math.floor(r() * 80_000) + 1 : undefined;
        const options: LanguageModelV4CallOptions = {
          prompt: Array.from({ length: copies }, () => ({
            role: "user" as const,
            content: [{ type: "text" as const, text: chunk }],
          })),
          ...(asked !== undefined && { maxOutputTokens: asked }),
        };
        const { model, sent } = recorder(id);
        const res = await new LimitedModel(model, limits, defaultOutput)
          .doGenerate(options)
          .catch((e) => e);
        const est = estimatePrompt(options.prompt, undefined, limits.tokenRatio);
        if (res instanceof ContextTooLongError) {
          expect(sent).toHaveLength(0);
          expect(outputRoom(limits, est, asked ?? defaultOutput)).toBeNull();
          continue;
        }
        // What the provider is asked for: the guard's number, else the call's, else its default.
        const effective = sent[0]?.maxOutputTokens ?? asked ?? defaultOutput ?? limits.maxOutput;
        expect(est).toBeLessThanOrEqual(limits.maxInput);
        expect(effective).toBeLessThanOrEqual(
          Math.max(asked ?? 0, defaultOutput ?? 0, limits.maxOutput),
        );
        expect(est + Math.min(effective, limits.maxOutput)).toBeLessThanOrEqual(limits.maxTotal);
        if (sent[0] !== options) expect(est + effective).toBeLessThanOrEqual(limits.maxTotal);
      }
    }
  });
});
