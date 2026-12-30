import { expect, test } from "bun:test";
import {
  checkProfileModels,
  compatibleModelsOf,
  improves,
  OWN_MODELS_PROFILE,
  PROFILES,
  profileForProvider,
  profileGaps,
  profileOf,
} from "../src/profiles";
import { modelsConfigOf, providerModelsOf, routingPolicyOf } from "../src/settings";

const eu = PROFILES["dembrane-26-10-whisper-eu"];
const gcp = PROFILES["dembrane-26-10-gemini"];

test("a stack without a named profile gets its own: Gemini on Vertex, the EU profile on a compatible provider", () => {
  expect(profileOf({ provider: "vertex" }).name).toBe("dembrane-26-12-gemini");
  expect(profileOf({ provider: "openai-compatible" }).name).toBe(eu.name);
  expect(profileOf({ provider: "vertex", transcriptionProfile: eu.name }).name).toBe(eu.name);
  expect(() => profileOf({ provider: "vertex", transcriptionProfile: "nope" })).toThrow(
    /TRANSCRIPTION_PROFILE nope is not a profile/,
  );
});

test("the EU profile improves recordings and uploads; the Gemini profile neither", () => {
  expect(improves(eu, false)).toBe(true);
  expect(improves(eu, true)).toBe(true);
  expect(eu.uploads).toBe("first-pass");
  expect(improves(gcp, false)).toBe(false);
  expect(improves(gcp, true)).toBe(false);
});

test("the boot check names the profile and what the deployment lacks", () => {
  expect(profileGaps(eu, { vertexProject: "p" })).toBe(
    "transcription profile dembrane-26-10-whisper-eu needs LLM_BASE_URL and LLM_API_KEY, which are not set",
  );
  expect(profileGaps(eu, { baseUrl: "https://x/v1", apiKey: "k" })).toBeNull();
  expect(profileGaps(gcp, { vertexProject: "" })).toBe(
    "transcription profile dembrane-26-10-gemini needs LLM_VERTEX_PROJECT, which is not set",
  );
  expect(profileGaps(gcp, { vertexProject: "p" })).toBeNull();
  expect(compatibleModelsOf(eu)).toEqual(["whisper-large-v3", "glm-5.3"]);
  expect(compatibleModelsOf(gcp)).toEqual([]);
});

test("a model the provider does not list is a warning; a network error is silent", async () => {
  const lines: string[] = [];
  const listed = (async () =>
    new Response(
      JSON.stringify({ data: [{ id: "whisper-large-v3" }] }),
    )) as unknown as typeof fetch;
  await checkProfileModels(
    eu,
    { baseUrl: "https://x/v1", apiKey: "k" },
    (l) => lines.push(l),
    listed,
  );
  expect(lines).toEqual([
    "transcription profile dembrane-26-10-whisper-eu: the provider does not list glm-5.3; those calls will fail",
  ]);
  const down = (async () => {
    throw new Error("offline");
  }) as unknown as typeof fetch;
  await checkProfileModels(
    eu,
    { baseUrl: "https://x/v1", apiKey: "k" },
    (l) => lines.push(l),
    down,
  );
  expect(lines).toHaveLength(1);
});

test("Whisper's model and language come from the profile", () => {
  const base = {
    provider: "openai-compatible" as const,
    baseUrl: "https://x/v1",
    apiKey: "k",
    searchGrounding: false,
    textFast: [],
    multiModalFast: [],
    multiModalPro: [],
    compatTextFast: ["glm-5.3"],
    compatMultiModalFast: ["glm-5.3"],
    compatMultiModalPro: ["glm-5.3"],
    vertexProject: "p",
    vertexLocation: "eu",
    embeddingModel: "e",
    compatEmbeddingModel: "q",
    embeddingLocation: "europe-west4",
    embeddingDimensions: 768,
  };
  const c = modelsConfigOf(base).openaiCompatible;
  expect(c?.transcriptionModel).toBe("whisper-large-v3");
  expect(c?.transcriptionLanguage).toBe("auto");
});

test("only the Gemini profile of December reads two live pieces per call", () => {
  expect(
    Object.values(PROFILES)
      .filter((p) => p.live.pairPieces)
      .map((p) => p.name),
  ).toEqual(["dembrane-26-12-gemini"]);
  expect(profileOf({ provider: "vertex", transcriptionProfile: gcp.name })).toBe(gcp);
});

const settings = {
  provider: "openai-compatible",
  searchGrounding: false,
  textFast: ["gemini-3.8-flash"],
  multiModalFast: ["gemini-3.8-flash"],
  multiModalPro: ["gemini-3.8-flash"],
  compatTextFast: ["glm-5.3"],
  compatMultiModalFast: ["glm-5.3"],
  compatMultiModalPro: ["glm-5.3"],
  vertexProject: "p",
  vertexLocation: "eu",
  embeddingModel: "text-embedding-004",
  compatEmbeddingModel: "qwen3-embedding-8b",
  embeddingLocation: "europe-west4",
  embeddingDimensions: 768,
} as const;

test("each provider offers one model per slot: its live speech model, its lead text_fast model and its lead pro model", () => {
  expect(providerModelsOf(settings, "scaleway")).toEqual({
    transcription: ["whisper-large-v3"],
    fast: ["glm-5.3"],
    smart: ["glm-5.3"],
  });
  expect(
    providerModelsOf(
      { ...settings, compatTextFast: ["deepseek-x", "glm-5.3"], compatMultiModalPro: ["glm-5.3"] },
      "scaleway",
    ),
  ).toEqual({ transcription: ["whisper-large-v3"], fast: ["deepseek-x"], smart: ["glm-5.3"] });
  expect(providerModelsOf({ ...settings, textFast: ["gemini-3.8-flash"] }, "google")).toEqual({
    transcription: ["gemini-3.8-flash"],
    fast: ["gemini-3.8-flash"],
    smart: ["gemini-3.8-flash"],
  });
});

test("a deployment's catalog lists each tier on its own, the first being the tier's default", () => {
  expect(
    providerModelsOf(
      {
        ...settings,
        scalewayFastModels: ["deepseek-v4.1-flash-1017", "glm-5.3"],
        scalewaySmartModels: ["glm-5.3", "deepseek-v4.1-flash-1017"],
      },
      "scaleway",
    ),
  ).toMatchObject({
    fast: ["deepseek-v4.1-flash-1017", "glm-5.3"],
    smart: ["glm-5.3", "deepseek-v4.1-flash-1017"],
  });
});

test("the models follow the deployment's config when it runs Vertex by default", () => {
  expect(providerModelsOf({ ...settings, provider: "vertex" }, "scaleway")).toEqual({
    transcription: ["whisper-large-v3"],
    fast: ["glm-5.3"],
    smart: ["glm-5.3"],
  });
});

test("a Scaleway default offers Google beside it only where the deployment holds a Google key", () => {
  const key = "/var/run/secrets/dembrane/gcp-sa.json";
  // Production on Scaleway: its chart mounts the Google key, so no provider list is set.
  expect(routingPolicyOf({ provider: "openai-compatible", googleKeyFile: key }).providers).toEqual([
    "scaleway",
    "google",
  ]);
  // The EU deployment mounts no key and stays on Scaleway alone.
  expect(routingPolicyOf({ provider: "openai-compatible" }).providers).toEqual(["scaleway"]);
  // Production on Google needs no Scaleway key for the key it holds.
  expect(routingPolicyOf({ provider: "vertex", googleKeyFile: key }).providers).toEqual(["google"]);
  // A list that is set still decides.
  expect(
    routingPolicyOf({ provider: "openai-compatible", providers: [], googleKeyFile: key }).providers,
  ).toEqual(["scaleway"]);
  // Every account starts on the default.
  expect(routingPolicyOf({ provider: "openai-compatible", googleKeyFile: key }).default).toBe(
    "scaleway",
  );
});

const own = {
  provider: "openai-compatible" as const,
  transcriptionProfile: OWN_MODELS_PROFILE,
  scalewayTranscriptionModels: ["my-whisper"],
  compatTextFast: ["my-text", "other"],
};

test("the own-models profile runs the EU steps on the models from settings", () => {
  const p = profileOf(own);
  expect(p).toEqual({
    ...eu,
    name: OWN_MODELS_PROFILE,
    live: { ...eu.live, model: "my-whisper" },
    redo: { provider: "whisper", model: "my-whisper" },
    cleanUp: { model: "my-text" },
  });
  expect(compatibleModelsOf(p)).toEqual(["my-whisper", "my-text"]);
  expect(profileForProvider(own, "scaleway")).toEqual(p);
});

test("the own-models profile refuses to run without both models", () => {
  expect(() => profileOf({ ...own, scalewayTranscriptionModels: [] })).toThrow(
    "LLM_SCALEWAY_TRANSCRIPTION_MODELS",
  );
  expect(() => profileOf({ ...own, compatTextFast: undefined })).toThrow("LLM_COMPAT_TEXT_FAST");
});

test("an unknown profile's error lists the own-models one", () => {
  expect(() => profileOf({ provider: "vertex", transcriptionProfile: "nope" })).toThrow(
    OWN_MODELS_PROFILE,
  );
});
