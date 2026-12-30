import type { Environment } from "../../src";

// Needs LLM_VERTEX_PROJECT in .env.local and a Google login.
export default {
  llm: { provider: "vertex", providers: ["google"] },
} satisfies Environment;
