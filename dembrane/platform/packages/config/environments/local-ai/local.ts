import type { Environment } from "../../src";

const TEXT = "qwen3.5-4b-local";

// The models `bun run local:models` serves. One request at a time, 32,768 tokens each.
export default {
  llm: {
    provider: "openai-compatible",
    // The routing layer calls every OpenAI-style server scaleway.
    providers: ["scaleway"],
    baseUrl: "http://localhost:9292/v1",
    compatTextFast: [TEXT],
    compatMultiModalFast: [TEXT],
    compatMultiModalPro: [TEXT],
    compatEmbeddingModel: "qwen3-embedding-local",
    scalewayTranscriptionModels: ["whisper-turbo-local"],
    scalewayFastModels: [TEXT],
    scalewaySmartModels: [TEXT],
    transcriptionProfile: "dembrane-26-12-own-models",
    modelLimits: `${TEXT}=32768/32768/4096`,
    maxOutputTokens: 4096,
    searchGrounding: false,
    whisperSecondsPerMinute: 0,
    whisperConcurrency: 1,
  },
  agentic: { lookupModel: "off", readingBudgetTokens: 16_000 },
  reports: { maxContextTokens: 22_000 },
} satisfies Environment;
