import google from "../environments/local-ai/google";
import local from "../environments/local-ai/local";
import scaleway from "../environments/local-ai/scaleway";
import { ConfigError } from "./load";

type Env = Record<string, string | undefined>;

const MODES = { local, scaleway, google } as const;
export type LocalAi = keyof typeof MODES;

/** Settings that decide where data goes or which model gets it: the mode alone sets these. */
const DECIDED_BY_MODE = [
  "LLM_PROVIDER",
  "LLM_PROVIDERS",
  "LLM_BASE_URL",
  "LLM_COMPAT_TEXT_FAST",
  "LLM_COMPAT_MULTI_MODAL_FAST",
  "LLM_COMPAT_MULTI_MODAL_PRO",
  "LLM_COMPAT_EMBEDDING_MODEL",
  "LLM_TEXT_FAST",
  "LLM_MULTI_MODAL_FAST",
  "LLM_MULTI_MODAL_PRO",
  "EMBEDDING_MODEL",
  "LLM_SCALEWAY_TRANSCRIPTION_MODELS",
  "LLM_SCALEWAY_FAST_MODELS",
  "LLM_SCALEWAY_SMART_MODELS",
  "LLM_GOOGLE_TRANSCRIPTION_MODELS",
  "LLM_GOOGLE_FAST_MODELS",
  "LLM_GOOGLE_SMART_MODELS",
  "TRANSCRIPTION_PROFILE",
  "AGENTIC_LOOKUP_MODEL",
];

/** Scaleway's address can carry a project id, so that one may be set by hand. */
function isScalewayAddress(v: string): boolean {
  if (!URL.canParse(v)) return false;
  const u = new URL(v);
  return u.protocol === "https:" && u.host === "api.scaleway.ai";
}

/**
 * What LOCAL_AI sets on a developer's machine: the mode's values, and the environment to read
 * with them. Null when unset. Throws when the environment also says where data should go.
 */
export function localAiOf(env: Env): { mode: LocalAi; values: unknown; env: Env } | null {
  const mode = env.LOCAL_AI?.trim();
  if (!mode) return null;
  if (!Object.hasOwn(MODES, mode))
    throw new ConfigError([`LOCAL_AI must be one of ${Object.keys(MODES).join(", ")}`]);
  if (env.APP_ENV !== "local")
    throw new ConfigError([
      "LOCAL_AI works only with APP_ENV=local; name the AI with LLM_PROVIDER",
    ]);
  const clashes = DECIDED_BY_MODE.filter(
    (name) =>
      env[name] !== undefined &&
      !(name === "LLM_BASE_URL" && mode === "scaleway" && isScalewayAddress(env[name] ?? "")),
  );
  if (clashes.length)
    throw new ConfigError([
      `LOCAL_AI=${mode} already decides ${clashes.join(", ")}. Remove them from .env.local or your shell, or unset LOCAL_AI`,
    ]);
  return {
    mode: mode as LocalAi,
    values: MODES[mode as LocalAi],
    // The local server checks no key, and a real one must never reach it.
    env: mode === "local" ? { ...env, LLM_API_KEY: "local" } : env,
  };
}

/** For scripts that only know Google: stops them when LOCAL_AI says data should go elsewhere. */
export function googleOnly(env: Env = process.env): void {
  const mode = env.LOCAL_AI?.trim();
  if (mode && mode !== "google")
    throw new ConfigError([
      "this script only uses Google, and LOCAL_AI is not google. To run it anyway, put LOCAL_AI= before the command",
    ]);
}
