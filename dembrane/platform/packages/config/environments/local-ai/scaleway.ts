import type { Environment } from "../../src";

// Needs LLM_API_KEY in .env.local.
export default {
  llm: {
    provider: "openai-compatible",
    providers: ["scaleway"],
    baseUrl: "https://api.scaleway.ai/v1",
  },
} satisfies Environment;
