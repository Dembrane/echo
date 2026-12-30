#!/usr/bin/env bun
/**
 * Tests whether an OpenAI-style AI server does everything echo asks of one. Sends only made-up
 * text and a sample recording.
 *   bun run ai:check [--skip-limits]
 *   AI_CHECK_KEY=... bun run ai:check --url <base url> --chat <model> --speech <model> --embedding <model> [--limits input/total/answer]
 */
import { parseArgs } from "node:util";
import { loadSections } from "../packages/config/src";
import { groupsOf, limitsOf, type ModelLimits, providerModelsOf } from "../packages/llm/src";

export interface Target {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly chat: string;
  readonly speech: string;
  readonly embedding: string;
  /** Null when nobody declared them: then they are not tested. */
  readonly limits: ModelLimits | null;
  readonly dimensions: number;
}

export interface CheckResult {
  readonly name: string;
  readonly status: "pass" | "fail" | "warn";
  readonly detail: string;
}

interface Message {
  content?: string | null;
  reasoning_content?: string | null;
  reasoning?: string | null;
  tool_calls?: { index?: number; function?: { name?: string; arguments?: string } }[];
}
interface Answer {
  error?: unknown;
  choices?: { message?: Message }[];
  usage?: { prompt_tokens?: number };
}

const TIMEOUT_MS = 60_000;
/** What local mode sends in place of a key: not a secret, and part of the model names. */
const LOCAL_KEY = "local";
const CITY = {
  type: "object",
  properties: { city: { type: "string" } },
  required: ["city"],
  additionalProperties: false,
};
const user = (content: string) => ({ role: "user", content });
const system = (content: string) => ({ role: "system", content });

function need(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error(why);
}

function cityIn(json: string | undefined): string {
  let city: unknown;
  try {
    city = (JSON.parse(json ?? "") as { city?: unknown }).city;
  } catch {
    throw new Error("the answer is not JSON");
  }
  need(typeof city === "string" && city, "the JSON does not match the schema");
  return city;
}

/** The pieces of a streamed answer; refuses a stream that stops early. */
function deltasOf(stream: string): Message[] {
  const lines = stream.split("\n").filter((l) => l.startsWith("data: "));
  need(lines.at(-1)?.includes("[DONE]"), "the stream does not end");
  return lines.slice(0, -1).flatMap((l) => {
    const d = JSON.parse(l.slice(6)) as { choices?: { delta?: Message }[] };
    return d.choices?.[0]?.delta ?? [];
  });
}

export async function runAiCheck(
  t: Target,
  o: { audio: Blob; skipLimits?: boolean; fetch?: typeof fetch },
): Promise<CheckResult[]> {
  const base = t.baseUrl.replace(/\/+$/, "");
  const hide = (s: string) =>
    (t.apiKey && t.apiKey !== LOCAL_KEY ? s.replaceAll(t.apiKey, "[key]") : s).slice(0, 300);
  const send = async (path: string, body: FormData | object): Promise<Response> => {
    const form = body instanceof FormData;
    const res = await (o.fetch ?? fetch)(`${base}${path}`, {
      method: "POST",
      headers: {
        ...(t.apiKey && { authorization: `Bearer ${t.apiKey}` }),
        ...(!form && { "content-type": "application/json" }),
      },
      body: form ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`answered ${res.status}: ${await res.text()}`);
    return res;
  };
  const ask = async (messages: object[], extra: object = {}): Promise<Answer> => {
    const body = { model: t.chat, messages, max_tokens: 200, reasoning_effort: "none", ...extra };
    const a = (await (await send("/chat/completions", body)).json()) as Answer;
    if (a.error) throw new Error(`answered with an error: ${JSON.stringify(a.error)}`);
    return a;
  };
  const said = (a: Answer): string => {
    const text = a.choices?.[0]?.message?.content?.trim();
    need(text, "the answer is empty");
    return text;
  };

  // A server that is not there is one finding, not thirteen.
  try {
    await (o.fetch ?? fetch)(`${base}/models`, {
      headers: t.apiKey ? { authorization: `Bearer ${t.apiKey}` } : {},
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    const hint = base === "http://localhost:9292/v1" ? ". Start it with: bun run local:models" : "";
    return [{ name: "server", status: "fail", detail: `nothing answers at ${base}${hint}` }];
  }

  const results: CheckResult[] = [];
  // One at a time: a local server takes one request at a time.
  const check = async (name: string, run: () => Promise<string | { warn: string }>) => {
    const began = Date.now();
    try {
      const r = await run();
      const took = `${((Date.now() - began) / 1000).toFixed(1)} s`;
      results.push(
        typeof r === "string"
          ? { name, status: "pass", detail: hide(r ? `${r}, ${took}` : took) }
          : { name, status: "warn", detail: hide(r.warn) },
      );
    } catch (err) {
      results.push({ name, status: "fail", detail: hide((err as Error).message) });
    }
  };

  await check("chat", async () => {
    said(await ask([system("Be brief."), user("Say hello.")]));
    return "";
  });
  await check("streaming", async () => {
    const res = await send("/chat/completions", {
      model: t.chat,
      messages: [user("Count from one to ten in words.")],
      max_tokens: 200,
      reasoning_effort: "none",
      stream: true,
    });
    const pieces = deltasOf(await res.text()).filter((d) => d.content).length;
    need(pieces >= 2, `the text came in ${pieces} piece(s)`);
    return `${pieces} pieces`;
  });
  await check("structured answer", async () =>
    cityIn(
      said(
        await ask([user("What is the capital of France?")], {
          response_format: {
            type: "json_schema",
            json_schema: { name: "answer", schema: CITY, strict: true },
          },
        }),
      ),
    ),
  );
  const weather = [user("What is the weather in Paris? Use the tool.")];
  const tools = {
    tools: [
      {
        type: "function",
        function: { name: "get_weather", description: "Weather in a city", parameters: CITY },
      },
    ],
    tool_choice: "auto",
  };
  await check("tool call", async () => {
    const a = await ask(weather, tools);
    const call = a.choices?.[0]?.message?.tool_calls?.[0]?.function;
    need(call?.name === "get_weather", "the tool was not called");
    return cityIn(call.arguments);
  });
  await check("streamed tool call", async () => {
    // The assistant streams, so its tool calls arrive in pieces.
    const res = await send("/chat/completions", {
      model: t.chat,
      messages: weather,
      max_tokens: 200,
      reasoning_effort: "none",
      stream: true,
      ...tools,
    });
    const calls = deltasOf(await res.text()).flatMap((d) => d.tool_calls ?? []);
    const name = calls.map((c) => c.function?.name ?? "").join("");
    need(name === "get_weather", "the tool was not called");
    return cityIn(calls.map((c) => c.function?.arguments ?? "").join(""));
  });
  await check("later system message", async () => {
    const hello = { role: "assistant", content: "Hello." };
    said(await ask([system("Be brief."), user("Hi."), hello, system("Be kind."), user("Thanks.")]));
    return "";
  });
  await check("no user message", async () => {
    said(await ask([system("Write one sentence about rivers.")]));
    return "";
  });
  await check("thinking off", async () => {
    const a = await ask([user("Is 17 a prime number? Yes or no.")], { reasoning_effort: "none" });
    const m = a.choices?.[0]?.message;
    need(!m?.reasoning_content && !m?.reasoning && !said(a).includes("<think>"), "it still thinks");
    return "";
  });
  await check("sixteen at once", async () => {
    // Popcorn reads up to sixteen conversations at the same time.
    const one = () => ask([user("Say yes.")], { max_tokens: 16 });
    const failed = (await Promise.allSettled(Array.from({ length: 16 }, one))).filter(
      (r) => r.status === "rejected",
    );
    need(!failed.length, `${failed.length} of 16 were refused: ${failed[0]?.reason?.message}`);
    return "";
  });

  let segments: Record<string, unknown>[] = [];
  await check("transcription", async () => {
    const form = new FormData();
    form.set("model", t.speech);
    form.set("response_format", "verbose_json");
    form.set("file", o.audio, "sample.wav");
    const a = (await (await send("/audio/transcriptions", form)).json()) as {
      text?: string;
      segments?: Record<string, unknown>[];
    };
    need(/country/i.test(a.text ?? ""), "the sample's words are not in the text");
    segments = a.segments ?? [];
    need(
      segments.length > 0 && segments.every((s) => Number(s.start) < Number(s.end)),
      "the sentences have no times",
    );
    return "";
  });
  if (segments.length)
    await check("repetition score", async () =>
      segments.every((s) => Number.isFinite(Number(s.compression_ratio ?? Number.NaN)))
        ? ""
        : { warn: "no compression_ratio, so echo cannot spot a transcript that repeats itself" },
    );
  await check("embeddings", async () => {
    const res = await send("/embeddings", {
      model: t.embedding,
      input: "a river in spring",
      dimensions: t.dimensions,
    });
    const a = (await res.json()) as { data?: { embedding?: unknown[] }[] };
    const n = a.data?.[0]?.embedding?.length ?? 0;
    need(n >= t.dimensions, `${n} values, and echo needs ${t.dimensions}`);
    return `${n} values`;
  });
  await check("limits", async () => {
    const limits = t.limits;
    if (o.skipLimits || !limits) return { warn: o.skipLimits ? "skipped" : "none declared" };
    const words = (n: number) => user("river ".repeat(n).trim());
    const tokensOf = async (n: number) =>
      (await ask([words(n)], { max_tokens: 16 })).usage?.prompt_tokens;
    const sample = await tokensOf(1_000);
    need(sample, "the server does not count tokens");
    const aim = Math.floor(0.95 * Math.min(limits.maxInput, limits.maxTotal - 16));
    const used = (await tokensOf(Math.floor((1_000 * aim) / sample))) ?? 0;
    need(used >= 0.9 * aim, `a prompt of ${aim} tokens was cut to ${used}`);
    return `${used} tokens taken`;
  });
  return results;
}

/** The report, one line per check. */
export const report = (results: readonly CheckResult[]): string =>
  results
    .map((r) => `${r.status.toUpperCase()}  ${r.name}${r.detail ? `: ${r.detail}` : ""}`)
    .join("\n");

/** What to test: another address with its own key, or every model echo is set to call first. */
export function targetsOf(argv: string[], env: Record<string, string | undefined>): Target[] {
  const s = { type: "string" } as const;
  const { values: v } = parseArgs({
    args: argv,
    options: {
      url: s,
      chat: s,
      speech: s,
      embedding: s,
      limits: s,
      "skip-limits": { type: "boolean" },
    },
  });
  if (v.url) {
    const { chat, speech, embedding } = v;
    const missing = Object.entries({ chat, speech, embedding }).filter(([, x]) => !x);
    if (!chat || !speech || !embedding)
      throw new Error(`--url also needs ${missing.map(([k]) => `--${k}`).join(", ")}`);
    const m = /^(\d+)\/(\d+)\/(\d+)$/.exec(v.limits ?? "");
    if (v.limits && !m) throw new Error("--limits is input/total/answer, such as 32768/32768/4096");
    const other: Target = {
      baseUrl: v.url,
      // Never LLM_API_KEY: that one is for our own provider.
      apiKey: env.AI_CHECK_KEY ?? "",
      chat,
      speech,
      embedding,
      limits: m && { maxInput: Number(m[1]), maxTotal: Number(m[2]), maxOutput: Number(m[3]) },
      dimensions: 768,
    };
    return [other];
  }
  if (v.chat || v.speech || v.embedding || v.limits)
    throw new Error("--chat, --speech, --embedding and --limits need --url");
  const { llm } = loadSections(["llm"], env).values;
  if (llm.provider !== "openai-compatible" || !llm.baseUrl)
    throw new Error("echo is set to use Google; this only tests OpenAI-style servers");
  const { smart, fast, transcription } = providerModelsOf(llm, "scaleway");
  const groups = groupsOf(llm);
  const first = [smart, fast, groups.multi_modal_pro, groups.multi_modal_fast, groups.text_fast];
  const chats = [...new Set(first.flatMap((ids) => ids.slice(0, 1)))];
  const baseUrl = llm.baseUrl;
  return chats.map((chat) => ({
    baseUrl,
    apiKey: llm.apiKey ?? "",
    chat,
    speech: transcription[0] ?? "",
    embedding: llm.compatEmbeddingModel,
    limits: limitsOf(chat, llm.modelLimits),
    dimensions: llm.embeddingDimensions,
  }));
}

if (import.meta.main) {
  try {
    const argv = process.argv.slice(2);
    let failed = false;
    for (const target of targetsOf(argv, process.env)) {
      process.stdout.write(`Testing ${target.chat} at ${target.baseUrl}\n`);
      const results = await runAiCheck(target, {
        audio: Bun.file(new URL("../local-ai/sample.wav", import.meta.url).pathname),
        skipLimits: argv.includes("--skip-limits"),
      });
      process.stdout.write(`${report(results)}\n`);
      failed ||= results.some((r) => r.status === "fail");
    }
    process.exit(failed ? 1 : 0);
  } catch (err) {
    process.stderr.write(`${(err as Error).message}\n`);
    process.exit(2);
  }
}
