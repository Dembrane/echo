import { expect, test } from "bun:test";
import { loadConfig, schema, together } from "../src";
import { walk } from "../src/define";

// Every deployed environment keeps customer data and telemetry in the EU. The infrastructure
// side (regions, log bucket, secret replicas) is in dembrane/infra/; these are the choices the
// application makes itself.
const secrets = Object.fromEntries(
  [...walk(schema)]
    .filter(([path, k]) => k.meta.secret && !together.flat().includes(path))
    .map(([, k]) => [
      k.meta.env,
      k.meta.env.endsWith("_URL") ? "postgres://u@h/d" : "s".repeat(48),
    ]),
);

for (const env of ["preview", "staging", "prod"] as const) {
  test(`${env} keeps data in the EU`, () => {
    const { values } = loadConfig({ APP_ENV: env, ...secrets });
    // Vertex's EU multi-region endpoint for generation, a European region for embeddings.
    expect(values.llm.vertexLocation).toBe("eu");
    expect(values.llm.embeddingLocation).toMatch(/^europe-/);
    expect(values.mail.sendgridRegion).toBe("eu");
    // Cloud Trace stores spans outside the EU, so nothing is exported and nothing recorded.
    expect(values.observability.otlpEndpoint).toBeUndefined();
    expect(values.observability.traceSampleRatio).toBe(0);
  });
}

test("providers default to today's, and the Scaleway switches load", () => {
  const { values } = loadConfig({ APP_ENV: "prod", ...secrets });
  expect(values.llm.provider).toBe("vertex");
  expect(values.mail.provider).toBe("sendgrid");
  expect(values.llm.searchGrounding).toBe(true);
  expect(values.web.analytics).toBeUndefined();
  expect(values.web.portalNext).toBe(false);
  expect(values.web.storageOrigins).toEqual([
    "https://storage.googleapis.com",
    "https://ams3.digitaloceanspaces.com",
  ]);
  const eu = loadConfig({
    APP_ENV: "prod",
    ...secrets,
    LLM_PROVIDER: "openai-compatible",
    LLM_BASE_URL: "https://api.scaleway.ai/v1",
    MAIL_PROVIDER: "scaleway",
    WEB_ANALYTICS: "false",
    WEB_STORAGE_ORIGINS: "https://*.s3.fr-par.scw.cloud",
  }).values;
  expect(eu.llm.compatMultiModalPro).toEqual(["glm-5.3"]);
  // The light calls and the clean-up pass stay on glm-5.3 unless a deployment names the flash model.
  expect(eu.llm.compatTextFast).toEqual(["glm-5.3"]);
  expect(eu.llm.compatMultiModalFast).toEqual(["glm-5.3"]);
  expect(eu.llm.compatEmbeddingModel).toBe("qwen3-embedding-8b");
  expect(eu.llm.transcriptionProfile).toBeUndefined();
  expect(eu.mail.provider).toBe("scaleway");
  expect(eu.web.analytics).toBe(false);
  expect(eu.web.storageOrigins).toEqual(["https://*.s3.fr-par.scw.cloud"]);
});

test("the light calls move to the flash model only when a deployment says so", () => {
  const scaleway = {
    APP_ENV: "prod",
    ...secrets,
    LLM_PROVIDER: "openai-compatible",
    LLM_BASE_URL: "https://api.scaleway.ai/v1",
  };
  expect(loadConfig(scaleway).values.llm.compatTextFast).toEqual(["glm-5.3"]);
  const flash = loadConfig({ ...scaleway, LLM_COMPAT_TEXT_FAST: "deepseek-v4.1-flash-1017" });
  expect(flash.values.llm.compatTextFast).toEqual(["deepseek-v4.1-flash-1017"]);
});

test("production on Scaleway reads the Google key its chart mounts and sets no provider list", () => {
  const { llm } = loadConfig({
    APP_ENV: "prod",
    ...secrets,
    LLM_PROVIDER: "openai-compatible",
    LLM_BASE_URL: "https://api.scaleway.ai/v1",
    GOOGLE_APPLICATION_CREDENTIALS: "/var/run/secrets/dembrane/gcp-sa.json",
  }).values;
  expect(llm.providers).toBeUndefined();
  expect(llm.googleKeyFile).toBe("/var/run/secrets/dembrane/gcp-sa.json");
});

test("an account on Scaleway that chose no fast model runs glm-5.3, with the flash model on offer", () => {
  const { llm } = loadConfig({
    APP_ENV: "prod",
    ...secrets,
    LLM_PROVIDER: "openai-compatible",
    LLM_BASE_URL: "https://api.scaleway.ai/v1",
  }).values;
  expect(llm.scalewayFastModels?.[0]).toBe("glm-5.3");
  expect(llm.scalewayFastModels).toContain("deepseek-v4.1-flash-1017");
  expect(llm.scalewaySmartModels?.[0]).toBe("glm-5.3");
});

test("the mail allowlist is unset by default and reads a comma-separated list", () => {
  expect(loadConfig({ APP_ENV: "prod", ...secrets }).values.mail.allowedRecipients).toBeUndefined();
  const { values } = loadConfig({
    APP_ENV: "staging",
    ...secrets,
    MAIL_ALLOWED_RECIPIENTS: "dembrane.com, qa@example.com",
  });
  expect(values.mail.allowedRecipients).toEqual(["dembrane.com", "qa@example.com"]);
});
