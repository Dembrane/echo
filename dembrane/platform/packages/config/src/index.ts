import local from "../environments/local";
import preview from "../environments/preview";
import prod from "../environments/prod";
import staging from "../environments/staging";
import test from "../environments/test";
import type { EnvironmentValues, Section, Values } from "./define";
import { type Loaded, load } from "./load";
import { localAiOf } from "./local-ai";
import { type Schema, schema, together } from "./schema";

export {
  connectionBudget,
  FIXED_CONNECTIONS,
  headroom,
  type Pools,
  perApi,
  perWorker,
  type Scale,
} from "./capacity";
export { ConfigError, describe, publicValues } from "./load";
export { googleOnly } from "./local-ai";
export { schema, together } from "./schema";

export type Config = Values<Schema>;
export type Environment = EnvironmentValues<Schema>;
export type EnvironmentName = Config["app"]["env"];

export const environments: Record<EnvironmentName, unknown> = {
  local,
  test,
  preview,
  staging,
  prod,
};

/** Every loader goes through here, so the API, the worker and the CLI read the same AI. */
export function resolve<T extends Section>(
  sections: T,
  processEnv: Record<string, string | undefined>,
): Loaded<T> {
  const name = processEnv.APP_ENV as EnvironmentName | undefined;
  const file = name && name in environments ? environments[name] : undefined;
  const ai = "llm" in sections ? localAiOf(processEnv) : null;
  return load(sections, file, ai?.env ?? processEnv, together, ai?.values);
}

/** Loads configuration for the environment named by APP_ENV. Call once at boot, in the composition root. */
export function loadConfig(
  processEnv: Record<string, string | undefined> = process.env,
): Loaded<Schema> {
  return resolve(schema, processEnv);
}

/**
 * Loads only the sections an app reads, so a process that never touches the database
 * (the web server) is not asked for its secrets.
 */
export function loadSections<K extends keyof Schema>(
  sections: readonly K[],
  processEnv: Record<string, string | undefined> = process.env,
): Loaded<Pick<Schema, K>> {
  const picked = Object.fromEntries(sections.map((s) => [s, schema[s]])) as Pick<Schema, K>;
  return resolve(picked, processEnv);
}
