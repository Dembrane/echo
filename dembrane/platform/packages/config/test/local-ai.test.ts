import { describe, expect, test } from "bun:test";
import { loadConfig, loadSections, schema, together } from "../src";
import { walk } from "../src/define";

const secrets = Object.fromEntries(
  [...walk(schema)]
    .filter(([path, k]) => k.meta.secret && !together.flat().includes(path))
    .filter(([, k]) => k.meta.env !== "LLM_API_KEY")
    .map(([, k]) => [
      k.meta.env,
      k.meta.env.endsWith("_URL") ? "postgres://u@h/d" : "s".repeat(48),
    ]),
);
const base = { APP_ENV: "local", ...secrets };

/** The settings as the API reads them, and as the worker does. */
const both = (e: Record<string, string>) =>
  [
    loadConfig({ ...base, ...e }).values,
    loadSections(["llm", "agentic", "reports"], { ...base, ...e }).values,
  ] as const;

describe("LOCAL_AI", () => {
  test.each(["local", "scaleway", "google"])(
    "the API and the worker get the same AI in %s mode",
    (LOCAL_AI) => {
      const [api, worker] = both({ LOCAL_AI });
      expect(worker.llm).toEqual(api.llm);
      expect(worker.agentic).toEqual(api.agentic);
      expect(worker.reports).toEqual(api.reports);
    },
  );

  test("each mode names its own address and models", () => {
    const [local] = both({ LOCAL_AI: "local" });
    expect(local.llm).toMatchObject({
      provider: "openai-compatible",
      providers: ["scaleway"],
      baseUrl: "http://localhost:9292/v1",
      compatTextFast: ["qwen3.5-4b-local"],
      compatMultiModalFast: ["qwen3.5-4b-local"],
      compatMultiModalPro: ["qwen3.5-4b-local"],
      scalewayTranscriptionModels: ["whisper-turbo-local"],
      scalewayFastModels: ["qwen3.5-4b-local"],
      scalewaySmartModels: ["qwen3.5-4b-local"],
      compatEmbeddingModel: "qwen3-embedding-local",
      transcriptionProfile: "dembrane-26-12-own-models",
      maxOutputTokens: 4096,
      searchGrounding: false,
      whisperSecondsPerMinute: 0,
      whisperConcurrency: 1,
    });
    expect(local.agentic).toMatchObject({ lookupModel: "off", readingBudgetTokens: 16_000 });
    expect(both({ LOCAL_AI: "scaleway" })[0].llm).toMatchObject({
      provider: "openai-compatible",
      providers: ["scaleway"],
      baseUrl: "https://api.scaleway.ai/v1",
    });
    expect(both({ LOCAL_AI: "google" })[0].llm).toMatchObject({
      provider: "vertex",
      providers: ["google"],
    });
  });

  test("local mode needs no key and never passes on a real one", () => {
    expect(both({ LOCAL_AI: "local" })[0].llm.apiKey).toBe("local");
    expect(both({ LOCAL_AI: "local", LLM_API_KEY: "real" })[1].llm.apiKey).toBe("local");
    expect(both({ LOCAL_AI: "scaleway", LLM_API_KEY: "real" })[1].llm.apiKey).toBe("real");
  });

  test("one error names every conflicting setting and none of their values", () => {
    const e = {
      ...base,
      LOCAL_AI: "local",
      LLM_PROVIDER: "vertex",
      LLM_BASE_URL: "https://api.scaleway.ai/v1",
      LLM_COMPAT_TEXT_FAST: "glm-5.3",
      AGENTIC_LOOKUP_MODEL: "deepseek",
    };
    for (const read of [() => loadConfig(e), () => loadSections(["llm"], e)]) {
      expect(read).toThrow(
        /LLM_PROVIDER[\s\S]*LLM_BASE_URL[\s\S]*LLM_COMPAT_TEXT_FAST[\s\S]*AGENTIC_LOOKUP_MODEL/,
      );
      expect(read).not.toThrow(/glm-5\.3|deepseek|api\.scaleway/);
    }
  });

  test("scaleway mode takes its own address only", () => {
    const url = (LLM_BASE_URL: string) => () =>
      loadConfig({ ...base, LOCAL_AI: "scaleway", LLM_BASE_URL }).values.llm.baseUrl;
    expect(url("https://api.scaleway.ai/proj/v1")()).toBe("https://api.scaleway.ai/proj/v1");
    for (const bad of [
      "http://localhost:9292/v1",
      "http://api.scaleway.ai/v1",
      "https://api.scaleway.ai.evil.example/v1",
      "https://api.scaleway.ai@evil.example/v1",
      "nonsense",
    ])
      expect(url(bad)).toThrow("LLM_BASE_URL");
  });

  test("tuning values can still be overridden", () => {
    const [api] = both({ LOCAL_AI: "local", LLM_WHISPER_CONCURRENCY: "2" });
    expect(api.llm.whisperConcurrency).toBe(2);
  });

  test("a local report fits the local model, with room for its answer", () => {
    const [, w] = both({ LOCAL_AI: "local" });
    expect(w.reports.maxContextTokens).toBe(22_000);
    expect(w.reports.maxContextTokens + 4_096).toBeLessThan(
      w.llm.modelLimits?.["qwen3.5-4b-local"]?.maxTotal ?? 0,
    );
  });

  test.each(["prod", "staging", "preview", "test"])("is refused in %s", (APP_ENV) => {
    const e = { ...base, APP_ENV, LOCAL_AI: "local" };
    expect(() => loadSections(["llm"], e)).toThrow("LOCAL_AI");
    expect(() => loadConfig(e)).toThrow("LOCAL_AI");
  });

  test("an unknown mode lists the known ones", () => {
    expect(() => loadConfig({ ...base, LOCAL_AI: "lokal" })).toThrow("local, scaleway, google");
    expect(() => loadConfig({ ...base, LOCAL_AI: "toString" })).toThrow("local, scaleway, google");
  });

  test("a process that does not load llm ignores it", () => {
    const e = { ...base, LOCAL_AI: "lokal", LLM_PROVIDER: "vertex" };
    expect(() => loadSections(["app", "http"], e)).not.toThrow();
  });

  test("unset or empty changes nothing", () => {
    expect(loadConfig({ ...base, LOCAL_AI: "" }).values).toEqual(loadConfig(base).values);
    expect(loadConfig(base).values.llm.provider).toBe("vertex");
  });

  test("the values say they came from the mode", () => {
    const { resolved } = loadConfig({ ...base, LOCAL_AI: "local" });
    expect(resolved.find((r) => r.path === "llm.baseUrl")?.source).toBe("local-ai");
    expect(resolved.find((r) => r.path === "popcorn.showFlow")?.source).toBe("environment-file");
  });
});
