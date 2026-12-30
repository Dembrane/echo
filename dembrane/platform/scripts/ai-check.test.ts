import { afterAll, beforeEach, expect, test } from "bun:test";
import { report, runAiCheck, type Target, targetsOf } from "./ai-check";

type Json = Record<string, unknown>;
/** What the fake server gets wrong; empty is a good server. */
let broken = new Set<string>();
let auth: (string | null)[] = [];
let open = 0;
const KEY = "super-secret";

const text = (content: string, extra: Json = {}) =>
  Response.json({
    choices: [{ message: { content, ...extra }, finish_reason: "stop" }],
    usage: { prompt_tokens: 1 },
  });

async function chat(req: Request): Promise<Response> {
  const body = (await req.json()) as Json & { messages: { role: string; content: string }[] };
  const roles = body.messages.map((m) => m.role).join(",");
  const words = body.messages.reduce((n, m) => n + m.content.split(/\s+/).length, 0);
  if (words > 500) {
    if (broken.has("limits") && words > 2_000)
      return Response.json({ error: { message: "too long" } }, { status: 400 });
    const prompt_tokens = broken.has("cut") ? Math.min(words, 1_500) : words;
    return Response.json({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens } });
  }
  if (body.stream && body.tools) {
    const parts = [
      { index: 0, function: { name: "get_weather", arguments: '{"city":' } },
      { index: 0, function: { arguments: '"Paris"}' } },
    ];
    const lines = (broken.has("streamed tool call") ? [] : parts).map(
      (t) => `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [t] } }] })}\n\n`,
    );
    return new Response(`${lines.join("")}data: [DONE]\n\n`);
  }
  if (body.stream) {
    const pieces = broken.has("streaming") ? ["all at once"] : ["one ", "two ", "three"];
    const lines = pieces.map(
      (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
    );
    return new Response(`${lines.join("")}data: [DONE]\n\n`);
  }
  if (body.response_format)
    return text(broken.has("structured answer") ? "blue" : '{"city":"Paris"}');
  if (body.tools)
    return broken.has("tool call")
      ? text("I would look that up")
      : text("", {
          tool_calls: [{ function: { name: "get_weather", arguments: '{"city":"Paris"}' } }],
        });
  if (roles === "system,user,assistant,system,user" && broken.has("later system message"))
    return Response.json({ error: { message: `bad key ${KEY}` } }, { status: 400 });
  if (roles === "system" && broken.has("no user message"))
    return Response.json({ error: { message: "no user" } });
  if (roles === "system,user" && broken.has("chat")) return text("");
  if (body.reasoning_effort === "none")
    return text("ok", broken.has("thinking off") ? { reasoning_content: "hmm" } : {});
  return text("hello");
}

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    auth.push(req.headers.get("authorization"));
    const path = new URL(req.url).pathname;
    if (path === "/v1/chat/completions") {
      open++;
      try {
        await Bun.sleep(1);
        if (broken.has("sixteen at once") && open > 10)
          return new Response("Too many requests", { status: 429 });
        return await chat(req);
      } finally {
        open--;
      }
    }
    const dimensions = path === "/v1/embeddings" && ((await req.json()) as Json).dimensions;
    if (broken.has("embedding dimensions") && dimensions)
      return Response.json({ error: "unknown field dimensions" }, { status: 400 });
    if (path === "/v1/embeddings")
      return Response.json({
        data: [{ embedding: Array(broken.has("embeddings") ? 100 : 1024).fill(0.1) }],
      });
    if (path === "/v1/audio/transcriptions")
      return Response.json({
        text: broken.has("transcription") ? "" : "Ask what you can do for your country.",
        segments: [
          { start: 0, end: 5, text: "x", ...(!broken.has("score") && { compression_ratio: 1.2 }) },
        ],
      });
    return new Response("not found", { status: 404 });
  },
});
afterAll(() => server.stop(true));
beforeEach(() => {
  broken = new Set();
  auth = [];
});

const target: Target = {
  baseUrl: `http://localhost:${server.port}/v1`,
  apiKey: KEY,
  chat: "c",
  speech: "s",
  embedding: "e",
  limits: { maxInput: 4_000, maxTotal: 4_000, maxOutput: 500 },
  dimensions: 768,
};
const audio = new Blob([new Uint8Array(10)]);
const run = (t: Target = target, skipLimits = false) => runAiCheck(t, { audio, skipLimits });
const notPassed = (r: Awaited<ReturnType<typeof run>>) =>
  r.filter((x) => x.status !== "pass").map((x) => [x.name, x.status]);

test("a good server passes everything", async () => {
  const r = await run();
  expect(notPassed(r)).toEqual([]);
  expect(r.map((x) => x.name)).toEqual([
    "chat",
    "streaming",
    "structured answer",
    "tool call",
    "streamed tool call",
    "later system message",
    "no user message",
    "thinking off",
    "sixteen at once",
    "transcription",
    "repetition score",
    "embeddings",
    "limits",
  ]);
  expect(new Set(auth)).toEqual(new Set([`Bearer ${KEY}`]));
});

test.each([
  "chat",
  "streaming",
  "structured answer",
  "tool call",
  "streamed tool call",
  "later system message",
  "no user message",
  "thinking off",
  "sixteen at once",
  "transcription",
  "embeddings",
  "limits",
])("a server that gets %s wrong fails that check alone", async (name) => {
  broken.add(name);
  expect(notPassed(await run())).toEqual([[name, "fail"]]);
});

test("a server that silently cuts a long prompt fails the limits check", async () => {
  broken.add("cut");
  expect(notPassed(await run())).toEqual([["limits", "fail"]]);
});

test("a missing repetition score is a warning, not a failure", async () => {
  broken.add("score");
  expect(notPassed(await run())).toEqual([["repetition score", "warn"]]);
});

test("a server that refuses the size echo asks vectors in fails the embeddings check", async () => {
  broken.add("embedding dimensions");
  expect(notPassed(await run())).toEqual([["embeddings", "fail"]]);
});

test("the stand-in key of local mode does not garble messages", async () => {
  broken.add("embeddings");
  const r = await run({
    ...target,
    apiKey: "local",
    chat: "qwen-local",
    baseUrl: "http://localhost:1/v1",
  });
  expect(r[0]?.detail).toContain("localhost:1");
  const lines = report(await run({ ...target, apiKey: "local" }));
  expect(lines).not.toContain("[key]");
});

test("the long prompt can be skipped, and the report says so", async () => {
  const last = (await run(target, true)).at(-1);
  expect(last).toMatchObject({ name: "limits", status: "warn", detail: "skipped" });
});

test("the key never appears in the report, even when the server repeats it", async () => {
  broken.add("later system message");
  const lines = report(await run());
  expect(lines).toContain("bad key");
  expect(lines).not.toContain(KEY);
});

test("a server that is down is one failure that says how to start it", async () => {
  const r = await run({ ...target, baseUrl: "http://localhost:1/v1" });
  expect(r).toHaveLength(1);
  expect(r[0]?.status).toBe("fail");
  expect(r[0]?.detail).toContain("nothing answers");
  const local = await runAiCheck(
    { ...target, baseUrl: "http://localhost:9292/v1" },
    {
      audio,
      fetch: (async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch,
    },
  );
  expect(local[0]?.detail).toContain("bun run local:models");
});

const one = (...a: Parameters<typeof targetsOf>) => targetsOf(...a)[0] as Target;
const env = { APP_ENV: "local", LLM_API_KEY: "ours" };
const other = ["--url", "http://other/v1", "--chat", "c", "--speech", "s", "--embedding", "e"];

test("our key is never sent to another address", () => {
  expect(one(other, { ...env, LOCAL_AI: "scaleway" }).apiKey).toBe("");
  expect(one(other, { ...env, AI_CHECK_KEY: "theirs" }).apiKey).toBe("theirs");
});

test("another address needs its model names", () => {
  expect(() => one(["--url", "http://other/v1", "--chat", "c"], env)).toThrow(
    "--speech, --embedding",
  );
  expect(() => one([...other, "--limits", "1/2"], env)).toThrow("--limits");
  expect(one([...other, "--limits", "10/20/5"], env).limits).toEqual({
    maxInput: 10,
    maxTotal: 20,
    maxOutput: 5,
  });
  expect(one(other, env).limits).toBeNull();
});

test("without --url it tests what echo is set to use", () => {
  expect(one([], { ...env, LOCAL_AI: "local" })).toEqual({
    baseUrl: "http://localhost:9292/v1",
    apiKey: "local",
    chat: "qwen3.5-4b-local",
    speech: "whisper-turbo-local",
    embedding: "qwen3-embedding-local",
    limits: { maxInput: 32_768, maxTotal: 32_768, maxOutput: 4_096 },
    dimensions: 768,
  });
  expect(() => one([], { ...env, LOCAL_AI: "google" })).toThrow("OpenAI-style");
});

test("it tests every model echo calls first", () => {
  const own = {
    APP_ENV: "local",
    LLM_PROVIDER: "openai-compatible",
    LLM_BASE_URL: "http://own/v1",
    LLM_API_KEY: "k",
    LLM_SCALEWAY_SMART_MODELS: "smart",
    LLM_SCALEWAY_FAST_MODELS: "fast,other",
    LLM_COMPAT_TEXT_FAST: "fast",
    LLM_COMPAT_MULTI_MODAL_FAST: "fast",
    LLM_COMPAT_MULTI_MODAL_PRO: "backup",
  };
  expect(targetsOf([], own).map((t) => t.chat)).toEqual(["smart", "fast", "backup"]);
});

test("a model name without --url is refused, not ignored", () => {
  expect(() => targetsOf(["--chat", "other"], { ...env, LOCAL_AI: "local" })).toThrow("--url");
});
