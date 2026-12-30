import type { OwnLimits } from "./limits";
import type { ModelGroup, ModelsConfig } from "./models";
import { profileForProvider, profileOf, type TranscriptionProfile } from "./profiles";
import {
  isProviderId,
  JOBS,
  type PerSlot,
  PROVIDERS,
  type ProviderId,
  providerOfKind,
  type RoutingPolicy,
  serves,
} from "./providers";

/** The `llm` section of the platform config, as far as model wiring reads it. */
export interface LlmSettings {
  /** The environment's default provider: where a call goes when nothing says otherwise. */
  readonly provider: "vertex" | "openai-compatible";
  /**
   * The providers this deployment has credentials for (LLM_PROVIDERS). Unset: the default, and
   * Google beside a Scaleway default when the deployment holds a Google key.
   */
  readonly providers?: readonly string[] | undefined;
  /** GOOGLE_APPLICATION_CREDENTIALS: set where the deployment mounts a Google key. */
  readonly googleKeyFile?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly apiKey?: string | undefined;
  /** TRANSCRIPTION_PROFILE: the transcription pipeline by name (profiles.ts). */
  readonly transcriptionProfile?: string | undefined;
  readonly transcriptionKeyTerms?: boolean | undefined;
  readonly whisperSecondsPerMinute?: number | undefined;
  readonly whisperConcurrency?: number | undefined;
  readonly reasoningEffort?: string | undefined;
  readonly maxOutputTokens?: number | undefined;
  /** LLM_MODEL_LIMITS: token limits by model id that win over the measured ones. */
  readonly modelLimits?: OwnLimits | undefined;
  readonly searchGrounding: boolean;
  readonly textFast: readonly string[];
  readonly multiModalFast: readonly string[];
  readonly multiModalPro: readonly string[];
  readonly compatTextFast: readonly string[];
  readonly compatMultiModalFast: readonly string[];
  readonly compatMultiModalPro: readonly string[];
  readonly vertexProject: string;
  readonly vertexLocation: string;
  /**
   * The models an account can choose per provider and slot (transcription, fast, smart), first
   * being the default (LLM_GOOGLE_*_MODELS, LLM_SCALEWAY_*_MODELS). Unset: the one model the
   * provider ran before.
   */
  readonly googleTranscriptionModels?: readonly string[] | undefined;
  readonly googleFastModels?: readonly string[] | undefined;
  readonly googleSmartModels?: readonly string[] | undefined;
  readonly scalewayTranscriptionModels?: readonly string[] | undefined;
  readonly scalewayFastModels?: readonly string[] | undefined;
  readonly scalewaySmartModels?: readonly string[] | undefined;
  readonly embeddingModel: string;
  readonly compatEmbeddingModel: string;
  readonly embeddingLocation: string;
  readonly embeddingDimensions: number;
}

const isCompat = (s: Pick<LlmSettings, "provider">) => s.provider === "openai-compatible";

/** The model ids of each group on the selected provider. */
export function groupsOf(s: LlmSettings): Record<ModelGroup, readonly string[]> {
  return isCompat(s)
    ? {
        text_fast: s.compatTextFast,
        multi_modal_fast: s.compatMultiModalFast,
        multi_modal_pro: s.compatMultiModalPro,
      }
    : {
        text_fast: s.textFast,
        multi_modal_fast: s.multiModalFast,
        multi_modal_pro: s.multiModalPro,
      };
}

/** The embedding model id on the selected provider. */
export const embeddingModelOf = (s: LlmSettings) =>
  isCompat(s) ? s.compatEmbeddingModel : s.embeddingModel;

/**
 * Where vectors come from, for the identity stored beside them: a Vertex region, or on an
 * OpenAI-compatible provider the base URL itself.
 */
export const embeddingLocationOf = (s: LlmSettings) =>
  isCompat(s) ? (s.baseUrl ?? "") : s.embeddingLocation;

/** Search grounding exists only on Vertex, and only while the switch allows it. */
export const searchGroundingOn = (s: LlmSettings) => s.provider === "vertex" && s.searchGrounding;

/** The Whisper model and language a profile asks for, wherever Whisper runs in it. */
function whisperOf(p: TranscriptionProfile) {
  const model =
    p.live.provider === "whisper"
      ? p.live.model
      : p.redo?.provider === "whisper"
        ? p.redo.model
        : "whisper-large-v3";
  return { model, language: p.live.language };
}

/** Input of `createModels`, from the platform config; Whisper's model and language come from the transcription profile. */
export function modelsConfigOf(
  s: LlmSettings,
  profile: TranscriptionProfile = profileOf(s),
): ModelsConfig {
  const whisper = whisperOf(profile);
  return {
    provider: s.provider,
    ...(isCompat(s) && {
      openaiCompatible: {
        baseUrl: s.baseUrl ?? "",
        apiKey: s.apiKey ?? "",
        transcriptionModel: whisper.model,
        transcriptionLanguage: whisper.language,
        transcriptionKeyTerms: s.transcriptionKeyTerms,
        speechSecondsPerMinute: s.whisperSecondsPerMinute,
        speechConcurrency: s.whisperConcurrency,
        reasoningEffort: s.reasoningEffort,
        maxOutputTokens: s.maxOutputTokens,
      },
    }),
    vertexProject: s.vertexProject,
    vertexLocation: s.vertexLocation,
    groups: groupsOf(s),
    embeddingModel: embeddingModelOf(s),
    embeddingLocation: s.embeddingLocation,
    embeddingDimensions: s.embeddingDimensions,
    ...(s.modelLimits && { modelLimits: s.modelLimits }),
  };
}

/** Completer settings from the platform config. */
export const completerConfigOf = (s: LlmSettings) => ({
  groups: groupsOf(s),
  provider: s.provider,
  searchGrounding: searchGroundingOn(s),
});

/** Embedder settings from the platform config. */
export const embedderConfigOf = (s: LlmSettings) => ({
  project: s.vertexProject,
  location: s.embeddingLocation,
  model: embeddingModelOf(s),
  provider: s.provider,
  baseUrl: s.baseUrl,
});

/**
 * The providers this deployment has and its default. The environment decides this, never the
 * database: an account can only choose among what is listed here.
 */
export function routingPolicyOf(
  s: Pick<LlmSettings, "provider" | "providers"> & Partial<LlmSettings>,
): RoutingPolicy {
  const def = providerOfKind(s.provider);
  const named = (s.providers ?? providersByDefault(s)).map((p) => p.trim()).filter(Boolean);
  const unknown = named.filter((p) => !isProviderId(p));
  if (unknown.length)
    throw new Error(`LLM_PROVIDERS names ${unknown.join(", ")}, which is not a provider`);
  const lacking = JOBS.filter((j) => !serves(def, j));
  if (lacking.length)
    throw new Error(`The default provider ${def} does not serve ${lacking.join(" and ")}`);
  const providers = [...new Set<ProviderId>([def, ...(named as ProviderId[])])];
  // Settings without model lists (a test's) name no catalog: every call runs the provider's own models.
  if (!s.textFast || !s.compatTextFast) return { providers, default: def };
  const full = s as LlmSettings;
  const catalog = Object.fromEntries(providers.map((id) => [id, providerModelsOf(full, id)]));
  return { providers, default: def, catalog };
}

/**
 * The providers of a deployment that does not list them: Google beside a Scaleway default when
 * the deployment holds a Google key. Production on Scaleway holds one, so staff can move an
 * account to Google there with no setting of its own; a deployment without the key, like the EU
 * one, stays on Scaleway alone. Accounts start on the default either way.
 */
const providersByDefault = (s: Partial<LlmSettings>): string[] =>
  s.provider === "openai-compatible" && s.googleKeyFile ? ["google"] : [];

/** The settings as one provider sees them: its own kind, its own model lists. */
export const settingsFor = (s: LlmSettings, id: ProviderId): LlmSettings => ({
  ...s,
  provider: PROVIDERS[id].kind,
});

/**
 * What a deployment lacks to call a provider, as one line, or null when it has it all.
 * Scaleway needs its URL and key; Google needs a Vertex project.
 */
export function providerGaps(
  s: Pick<LlmSettings, "baseUrl" | "apiKey" | "vertexProject">,
  id: ProviderId,
): string | null {
  const missing =
    id === "scaleway"
      ? [...(s.baseUrl ? [] : ["LLM_BASE_URL"]), ...(s.apiKey ? [] : ["LLM_API_KEY"])]
      : s.vertexProject
        ? []
        : ["LLM_VERTEX_PROJECT"];
  return missing.length
    ? `provider ${id} needs ${missing.join(" and ")}, which ${missing.length > 1 ? "are" : "is"} not set`
    : null;
}

/**
 * The models an account can choose for each slot on a provider, from the deployment's catalog
 * (the first is the default), else the one model the provider ran before the catalog: the
 * profile's live speech model, the lead text_fast model for the fast slot and the lead
 * multi_modal_pro model for the smart one. The fallbacks behind a model are not a choice.
 * Embeddings and the Whisper clean-up model are fixed and never listed.
 */
export function providerModelsOf(s: LlmSettings, id: ProviderId): PerSlot<string[]> {
  const lead = (model: string | undefined) => (model ? [model] : []);
  const catalog =
    id === "google"
      ? {
          transcription: s.googleTranscriptionModels,
          fast: s.googleFastModels,
          smart: s.googleSmartModels,
        }
      : {
          transcription: s.scalewayTranscriptionModels,
          fast: s.scalewayFastModels,
          smart: s.scalewaySmartModels,
        };
  const listed = (own: readonly string[] | undefined, fallback: string[]) => {
    const ids = [...new Set((own ?? []).map((m) => m.trim()).filter(Boolean))];
    return ids.length ? ids : fallback;
  };
  const groups = groupsOf(settingsFor(s, id));
  return {
    transcription: listed(catalog.transcription, lead(profileForProvider(s, id).live.model)),
    fast: listed(catalog.fast, lead(groups.text_fast[0])),
    smart: listed(catalog.smart, lead(groups.multi_modal_pro[0])),
  };
}
