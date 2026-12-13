/**
 * Measures how many tokens each model really counts for the samples in test/token-gap, beside
 * our own cl100k count, and writes test/token-gap/measured.json. Rerun it when a model is added
 * to a provider's catalog; limits.test.ts then checks the estimate still covers every model.
 * It prints the `tokenRatio` the model's row in MODEL_LIMITS (src/limits.ts) needs.
 *
 *   LLM_BASE_URL=... LLM_API_KEY=... bun packages/llm/scripts/measure-token-gap.ts glm-5.3 deepseek-v4.1-flash-1017
 *   VERTEX_ACCESS_TOKEN=$(gcloud auth print-access-token) VERTEX_PROJECT=... bun ... gemini-3.8-flash
 *
 * Scaleway answers each sample with max_tokens 1, so a full run costs a few cents per model.
 * Gemini is counted with countTokens, which is free.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Tiktoken } from "js-tiktoken/lite";
import cl100k from "js-tiktoken/ranks/cl100k_base";
import { estimateTokens } from "../src/limits";
import { corpus } from "../test/token-gap/corpus";

const OUT = join(import.meta.dir, "../test/token-gap/measured.json");
const enc = new Tiktoken(cl100k);

type Msg = { role: "system" | "user" | "assistant"; content: string };

async function scaleway(model: string, messages: Msg[]): Promise<number> {
  const base = process.env.LLM_BASE_URL;
  const key = process.env.LLM_API_KEY;
  if (!base || !key) throw new Error("LLM_BASE_URL and LLM_API_KEY are needed");
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages, max_tokens: 1 }),
    });
    if (res.ok) {
      const body = (await res.json()) as { usage: { prompt_tokens: number } };
      return body.usage.prompt_tokens;
    }
    if (attempt >= 4 || (res.status !== 429 && res.status < 500))
      throw new Error(`${model}: ${res.status} ${(await res.text()).slice(0, 300)}`);
    await Bun.sleep(2000 * attempt);
  }
}

async function gemini(model: string, messages: Msg[]): Promise<number> {
  const token = process.env.VERTEX_ACCESS_TOKEN;
  const project = process.env.VERTEX_PROJECT;
  if (!token || !project) throw new Error("VERTEX_ACCESS_TOKEN and VERTEX_PROJECT are needed");
  const system = messages.filter((m) => m.role === "system").map((m) => m.content);
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));
  const url = `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/${model}:countTokens`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents,
      ...(system.length && { systemInstruction: { parts: system.map((text) => ({ text })) } }),
    }),
  });
  if (!res.ok) throw new Error(`${model}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return ((await res.json()) as { totalTokens: number }).totalTokens;
}

const count = (model: string, messages: Msg[]) =>
  model.startsWith("gemini") ? gemini(model, messages) : scaleway(model, messages);

interface ModelOverhead {
  /** Tokens of a prompt holding one user message "x", beyond the message's own token. */
  readonly base: number;
  /** Tokens each further message adds beyond its own text, measured over 40 one-token messages. */
  readonly perMessage: number;
}

async function overhead(model: string): Promise<ModelOverhead> {
  const one = await count(model, [{ role: "user", content: "x" }]);
  const many: Msg[] = Array.from({ length: 41 }, (_, i) => ({
    role: i % 2 === 0 ? "user" : "assistant",
    content: "x",
  }));
  const forty = await count(model, many);
  return { base: one - 1, perMessage: (forty - one) / 40 - 1 };
}

const models = process.argv.slice(2);
if (!models.length) throw new Error("name the models to measure");
const previous = (() => {
  try {
    return JSON.parse(readFileSync(OUT, "utf8"));
  } catch {
    return { models: {}, samples: {} };
  }
})();
const out = {
  note: "Real prompt tokens per model for the samples in corpus.ts; written by scripts/measure-token-gap.ts.",
  models: { ...previous.models } as Record<string, ModelOverhead & { measuredAt: string }>,
  samples: { ...previous.samples } as Record<
    string,
    { chars: number; bytes: number; cl100k: number; sha256: string; real: Record<string, number> }
  >,
};
const samples = corpus();
for (const model of models) {
  const o = await overhead(model);
  out.models[model] = { ...o, measuredAt: new Date().toISOString().slice(0, 10) };
  process.stdout.write(`${model} ${JSON.stringify(o)}\n`);
  for (const s of samples) {
    const total = await count(model, [{ role: "user", content: s.text }]);
    const real = total - o.base;
    const prior = out.samples[s.id];
    const sha256 = new Bun.CryptoHasher("sha256").update(s.text).digest("hex");
    out.samples[s.id] = {
      chars: [...s.text].length,
      bytes: Buffer.byteLength(s.text, "utf8"),
      cl100k: enc.encode(s.text).length,
      sha256,
      real: { ...(prior?.sha256 === sha256 ? prior.real : {}), [model]: real },
    };
    const r = real / (out.samples[s.id]?.cl100k ?? 1);
    process.stdout.write(
      `  ${s.id.padEnd(20)} cl100k ${out.samples[s.id]?.cl100k} real ${real} ratio ${r.toFixed(3)}` +
        "\n",
    );
  }
  // The share of the estimate the model's worst sample reaches, with the 5% headroom the estimate keeps.
  const worst = Math.max(
    ...samples.map((s) => (out.samples[s.id]?.real[model] ?? 0) / estimateTokens(s.text)),
  );
  process.stdout.write(
    `  tokenRatio for ${model}: ${Math.min(1, Math.ceil((worst / 0.95) * 100) / 100)}\n`,
  );
}
writeFileSync(OUT, `${JSON.stringify(out, null, 2)}\n`);
