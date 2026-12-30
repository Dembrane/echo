import { createVertex } from "@ai-sdk/google-vertex";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type {
  EmbeddingModelV4,
  LanguageModelV4,
  LanguageModelV4CallOptions,
} from "@ai-sdk/provider";
import { routing } from "@dembrane/observability";
import {
  CompatEmbeddingModel,
  CompatLanguageModel,
  echoOptions,
  languageHint,
  type SpeechRequestLog,
  type SpeechResult,
  transcribeAudio,
  transcribeSegments,
} from "./compat";
import { GroundingUnavailableError } from "./complete";
import { type Deployment, FallbackModel, type FallbackOptions } from "./fallback";
import { LimitedModel, limitsOf, type ModelLimits, type OwnLimits } from "./limits";
import { observedEmbedding, observeSafely, speechCall } from "./observe";
import type { ProviderId } from "./providers";
import { type SpeechGate, type SpeechPriority, speechGateFor } from "./speech-gate";

/** The model groups callers ask for by purpose, never by vendor model name. */
export type ModelGroup = "text_fast" | "multi_modal_fast" | "multi_modal_pro";

/** An OpenAI-compatible provider (Scaleway Generative APIs): chat, embeddings and speech-to-text. */
export interface OpenAICompatibleConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly transcriptionModel: string;
  readonly reasoningEffort?: string | undefined;
  readonly maxOutputTokens?: number | undefined;
  /** "auto" lets Whisper hear the language of each piece; "project" forces the project's language. */
  readonly transcriptionLanguage?: "auto" | "project" | undefined;
  /** Send the project's key terms as Whisper's prompt. Off by default: see LLM_WHISPER_KEY_TERMS. */
  readonly transcriptionKeyTerms?: boolean | undefined;
  readonly fetch?: typeof fetch | undefined;
  /** Audio seconds per minute the provider takes for this process; unset or 0 sets no such limit. */
  readonly speechSecondsPerMinute?: number | undefined;
  /** Requests in flight at once; unset keeps the gate's default. */
  readonly speechConcurrency?: number | undefined;
  readonly speechGate?: SpeechGate | undefined;
}

export interface ModelsConfig {
  /** Which provider serves the calls. Defaults to vertex. */
  readonly provider?: "vertex" | "openai-compatible";
  /** Required when provider is openai-compatible. */
  readonly openaiCompatible?: OpenAICompatibleConfig;
  readonly vertexProject: string;
  /** "eu" keeps processing inside the EU on Vertex's EU residency endpoint. */
  readonly vertexLocation: string;
  readonly groups: Readonly<Record<ModelGroup, readonly string[]>>;
  readonly embeddingModel: string;
  /** Embedding models are regional on Vertex (prod: europe-west4); the eu multi-region does not serve them. */
  readonly embeddingLocation: string;
  readonly embeddingDimensions: number;
  /** Token limits by model id that win over the measured ones. */
  readonly modelLimits?: OwnLimits | undefined;
  /** Replaces how Vertex requests are sent and signed; tests hand in a stub and no credentials. */
  readonly vertexClient?: {
    readonly fetch?: typeof fetch;
    readonly headers?: Record<string, string>;
  };
  /**
   * Vertex only: models a call falls back to after its Gemini list, on the OpenAI-compatible
   * provider. The other direction does not exist: a call on the compatible provider never
   * falls back to Vertex, because its list holds none. The tail has no Google Search: a
   * grounded request that reaches it fails with GroundingUnavailableError instead of being
   * answered without its sources.
   */
  readonly fallbackTo?: {
    readonly openaiCompatible: OpenAICompatibleConfig;
    readonly groups: Readonly<Record<ModelGroup, readonly string[]>>;
  };
}

/**
 * The model to put at the head of each group: one name for all of them, or a name per group
 * (the account's fast model for the two fast groups, its smart model for the pro group). A
 * group left out keeps its own models.
 */
export type Heads = string | Readonly<Partial<Record<ModelGroup, string>>>;

/** A stable key for `Heads`, for the caches of the models built from them. */
export const headsKey = (heads: Heads): string =>
  typeof heads === "string"
    ? heads
    : (["text_fast", "multi_modal_fast", "multi_modal_pro"] as const)
        .map((g) => `${g}=${heads[g] ?? ""}`)
        .join(",");

/** The groups with each head leading its group and the group's own models behind it as fallback, the chosen one not repeated. */
export function headed(
  groups: Readonly<Record<ModelGroup, readonly string[]>>,
  heads: Heads,
): Record<ModelGroup, string[]> {
  const lead = (group: ModelGroup) => {
    const model = typeof heads === "string" ? heads : heads[group];
    return model ? [model, ...groups[group].filter((id) => id !== model)] : [...groups[group]];
  };
  return {
    text_fast: lead("text_fast"),
    multi_modal_fast: lead("multi_modal_fast"),
    multi_modal_pro: lead("multi_modal_pro"),
  };
}

/** The limits a call on a group is sized for: those of the group's first model for the current payer. */
export interface GroupLimits extends ModelLimits {
  readonly model: string;
  /** The answer length a call that names none is sent with; undefined lets the provider decide. */
  readonly defaultOutput: number | undefined;
}

export interface Models {
  model(group: ModelGroup): LanguageModelV4;
  /**
   * The limits of the model a call on `group` goes to first, for the payer in scope. A call is
   * sized for these; should it fall back to a model that takes less, that model's guard
   * shortens the answer or refuses the call rather than send more than it takes.
   */
  limits?(group: ModelGroup): Promise<GroupLimits>;
  /**
   * The same models with the given heads leading their groups and the group's own models
   * behind them as fallback: what an account's chosen models run as. Built on first use and kept.
   */
  withModel?(heads: Heads): Models;
  /**
   * The group's model with another model leading it, for the account of the call in scope: the
   * model named for its provider runs first and the group's own models behind it as fallback.
   * Null where the provider has no model named, or the account's own model is that one already:
   * the call has nothing to lead with. Absent where the models are not routed per account.
   */
  leading?(
    group: ModelGroup,
    lead: Partial<Record<ProviderId, string>>,
  ): Promise<LanguageModelV4 | null>;
  /**
   * The same models without the fallback to the other provider's, for a call whose account
   * has not enabled that provider for the call's job. Absent when the models have no such tail.
   */
  readonly standalone?: Models;
  embedding(): { model: EmbeddingModelV4; dimensions: number };
  /** Per-call provider options naming the spoken language; only an OpenAI-compatible provider has any. */
  speechHint?(language: string | null | undefined): Record<string, Record<string, unknown>>;
  /**
   * Audio to text on a dedicated speech-to-text model, when the provider has one (the
   * OpenAI-compatible provider). Its text is the transcript as heard, word for word.
   */
  speechToText?: {
    readonly model: string;
    transcribe(
      audio: Uint8Array,
      opts?: {
        language?: string | null;
        prompt?: string;
        signal?: AbortSignal;
        priority?: SpeechPriority;
        seconds?: number;
      },
    ): Promise<string>;
    /** The same, as sentences with their start and end in seconds. */
    transcribeSegments(
      audio: Uint8Array,
      opts?: {
        language?: string | null;
        prompt?: string;
        signal?: AbortSignal;
        /** Sampling temperature: 0 is Whisper's default; a retry of a doubtful span raises it. */
        temperature?: number;
        /** Send this language even where the configuration leaves the language to Whisper: a retry names the language it heard. */
        forceLanguage?: string;
        priority?: SpeechPriority;
        /** Seconds of audio in this call, for the pacing; estimated from the size when absent. */
        seconds?: number;
      },
    ): Promise<SpeechResult>;
  };
}

/** The provider options that carry the spoken language, or none when the provider does not use them. */
export const speechHint = (models: Models, language: string | null | undefined) =>
  models.speechHint?.(language) ?? {};

/**
 * Builds the groups from config. text_fast falls back to multi_modal_pro after its own
 * deployments, as the Python router did for text-only work. `opts.observe` hears every
 * attempt of every group and the embedding model: the one place all model calls pass.
 */
export function createModels(
  cfg: ModelsConfig,
  opts: Partial<FallbackOptions> & {
    /** Hears every request to the speech-to-text endpoint, for one structured log line each. */
    onSpeechRequest?: (e: SpeechRequestLog) => void;
  } = {},
): Models {
  const configured = cfg.provider === "openai-compatible" ? requireCompat(cfg) : null;
  const compat = configured && compatEndpoint(configured, opts);
  const chat = compat && chatClient(compat);
  const vertex = compat
    ? null
    : createVertex({
        project: cfg.vertexProject,
        location: cfg.vertexLocation,
        ...cfg.vertexClient,
      });
  // The same models, behind a Vertex call: after its Gemini list a call falls to these.
  const tailCompat =
    !compat && cfg.fallbackTo ? compatEndpoint(cfg.fallbackTo.openaiCompatible, opts) : null;
  const tailChat = tailCompat && chatClient(tailCompat);
  // Every deployment is kept inside its model's limits (limits.ts), whichever caller asks.
  const build = (id: string): LanguageModelV4 =>
    chat && compat
      ? new LimitedModel(
          new CompatLanguageModel(chat.languageModel(id) as LanguageModelV4, compat),
          limitsOf(id, cfg.modelLimits),
          compat.maxOutputTokens,
        )
      : new LimitedModel(
          new LabelledVertexModel((vertex as NonNullable<typeof vertex>)(id) as LanguageModelV4),
          limitsOf(id, cfg.modelLimits),
        );
  const provider = compat ? "openai-compatible" : "vertex";
  const deployments = (group: ModelGroup): Deployment[] => [
    ...cfg.groups[group].map((id, i) => ({
      label: `${group}[${i}]:${id}`,
      provider,
      model: build(id),
    })),
    ...(tailChat && tailCompat && cfg.fallbackTo
      ? cfg.fallbackTo.groups[group].map((id, i) => ({
          label: `${group}[scaleway ${i}]:${id}`,
          provider: "openai-compatible",
          model: new UngroundedModel(
            new LimitedModel(
              new CompatLanguageModel(tailChat.languageModel(id) as LanguageModelV4, tailCompat),
              limitsOf(id, cfg.modelLimits),
              tailCompat.maxOutputTokens,
            ),
          ),
        }))
      : []),
  ];
  const built: Record<ModelGroup, FallbackModel> = {
    text_fast: new FallbackModel(
      "text_fast",
      [...deployments("text_fast"), ...deployments("multi_modal_pro")],
      opts,
    ),
    multi_modal_fast: new FallbackModel("multi_modal_fast", deployments("multi_modal_fast"), opts),
    multi_modal_pro: new FallbackModel("multi_modal_pro", deployments("multi_modal_pro"), opts),
  };
  const raw =
    chat && compat
      ? new CompatEmbeddingModel(
          chat.embeddingModel(cfg.embeddingModel) as EmbeddingModelV4,
          cfg.embeddingDimensions,
        )
      : (createVertex({
          project: cfg.vertexProject,
          location: cfg.embeddingLocation,
          ...cfg.vertexClient,
        }).textEmbeddingModel(cfg.embeddingModel) as EmbeddingModelV4);
  const embedding = opts.observe
    ? observedEmbedding(
        raw,
        "embedding",
        (make) => observeSafely(opts.observe, opts.onObserverFault, make),
        provider,
      )
    : raw;
  // Without the tail, built from the same configuration: a call whose account lacks the tail's provider uses these.
  const { fallbackTo: _tail, ...withoutTail } = cfg;
  const tuned = new Map<string, Models>();
  return {
    model: (g) => built[g],
    limits: async (g) => {
      const head = cfg.groups[g][0] ?? cfg.groups.multi_modal_pro[0] ?? "";
      return {
        model: head,
        ...limitsOf(head, cfg.modelLimits),
        defaultOutput: compat ? compat.maxOutputTokens : undefined,
      };
    },
    withModel: (heads) => {
      const key = headsKey(heads);
      let m = tuned.get(key);
      if (!m) {
        m = createModels({ ...cfg, groups: headed(cfg.groups, heads) }, opts);
        tuned.set(key, m);
      }
      return m;
    },
    ...(tailChat && { standalone: createModels(withoutTail, opts) }),
    embedding: () => ({ model: embedding, dimensions: cfg.embeddingDimensions }),
    ...(compat && {
      speechHint: echoOptions,
      speechToText: {
        model: compat.transcriptionModel,
        transcribe: (audio, o = {}) =>
          transcribeAudio(
            compat,
            audio,
            whisperLanguage(compat, o.language),
            o.signal,
            whisperPrompt(compat, o.prompt),
            { priority: o.priority, seconds: o.seconds },
          ),
        transcribeSegments: (audio, o = {}) =>
          transcribeSegments(
            compat,
            audio,
            o.forceLanguage ?? whisperLanguage(compat, o.language),
            o.signal,
            whisperPrompt(compat, o.prompt),
            o.temperature,
            { priority: o.priority, seconds: o.seconds },
          ),
      },
    }),
  };
}

/**
 * The compatible provider's endpoint as the models use it. One gate per endpoint and process:
 * the worker builds several Models on the same Whisper endpoint and they share one limit.
 */
function compatEndpoint(
  c: OpenAICompatibleConfig,
  opts: Partial<FallbackOptions> & { onSpeechRequest?: (e: SpeechRequestLog) => void },
) {
  return {
    ...c,
    speechGate: speechGateFor(c.baseUrl, {
      secondsPerMinute: c.speechSecondsPerMinute ?? 0,
      ...(c.speechConcurrency && { concurrency: c.speechConcurrency }),
    }),
    onSpeechRequest: opts.onSpeechRequest,
    // Only an answered request is billed; a 429 or a fault costs nothing.
    onSpeechAnswered: (e: SpeechRequestLog) =>
      observeSafely(opts.observe, opts.onObserverFault, () => speechCall(e)),
  };
}

const chatClient = (c: OpenAICompatibleConfig) =>
  createOpenAICompatible({
    name: "openai-compatible",
    baseURL: c.baseUrl,
    apiKey: c.apiKey,
    supportsStructuredOutputs: true,
    includeUsage: true,
    ...(c.fetch && { fetch: c.fetch }),
  });

const asksForSearch = (options: LanguageModelV4CallOptions) =>
  options.tools?.some((t) => t.type === "provider" && t.id === "google.google_search") ?? false;

/** A model that has no Google Search: a request for it fails here, before anything is sent. */
class UngroundedModel implements LanguageModelV4 {
  readonly specificationVersion = "v4";

  constructor(private readonly inner: LanguageModelV4) {}

  get provider() {
    return this.inner.provider;
  }
  get modelId() {
    return this.inner.modelId;
  }
  get supportedUrls() {
    return this.inner.supportedUrls;
  }

  doGenerate(options: LanguageModelV4CallOptions) {
    if (asksForSearch(options)) return Promise.reject(new GroundingUnavailableError());
    return this.inner.doGenerate(options);
  }
  doStream(options: LanguageModelV4CallOptions) {
    if (asksForSearch(options)) return Promise.reject(new GroundingUnavailableError());
    return this.inner.doStream(options);
  }
}

/** Vertex label values are lowercase letters, digits, hyphens and underscores, up to 63. */
const LABEL_VALUE = /^[a-z0-9_-]{1,63}$/;

/**
 * A Vertex model whose requests carry the organisation the routing policy named, as a label,
 * so Google's own billing export lists which organisations Google served. The label is read
 * where the request is made, from the routing scope the call runs in.
 */
export class LabelledVertexModel implements LanguageModelV4 {
  readonly specificationVersion = "v4";

  constructor(private readonly inner: LanguageModelV4) {}

  get provider() {
    return this.inner.provider;
  }
  get modelId() {
    return this.inner.modelId;
  }
  get supportedUrls() {
    return this.inner.supportedUrls;
  }

  private labelled(options: LanguageModelV4CallOptions): LanguageModelV4CallOptions {
    const org = routing()?.organisationId?.toLowerCase();
    if (!org || !LABEL_VALUE.test(org)) return options;
    // The Vertex client reads one options key: googleVertex, else vertex, else google. The
    // label goes under the key it reads, with whatever the call set under the others (a
    // thinking budget under `google`), so adding the label never hides the call's own options.
    const given = options.providerOptions ?? {};
    const target = given.googleVertex ? "googleVertex" : "vertex";
    const merged = {
      ...(given.google ?? {}),
      ...(given.vertex ?? {}),
      ...(given.googleVertex ?? {}),
    } as Record<string, unknown>;
    return {
      ...options,
      providerOptions: {
        ...given,
        [target]: {
          ...merged,
          labels: {
            ...(merged.labels as Record<string, string> | undefined),
            organisation_id: org,
          },
        },
      },
    };
  }

  doGenerate(options: LanguageModelV4CallOptions) {
    return this.inner.doGenerate(this.labelled(options));
  }
  doStream(options: LanguageModelV4CallOptions) {
    return this.inner.doStream(this.labelled(options));
  }
}

/** The language sent to Whisper: none lets it listen, which is how a piece that switches language is kept. */
const whisperLanguage = (c: OpenAICompatibleConfig, language: string | null | undefined) =>
  c.transcriptionLanguage === "auto" ? undefined : languageHint(language);
/** The key terms go to Whisper only when asked: as its prompt they made it return less text (measured). */
const whisperPrompt = (c: OpenAICompatibleConfig, prompt: string | undefined) =>
  c.transcriptionKeyTerms ? prompt : undefined;

function requireCompat(cfg: ModelsConfig): OpenAICompatibleConfig {
  if (!cfg.openaiCompatible?.baseUrl || !cfg.openaiCompatible.apiKey)
    throw new Error("LLM_PROVIDER=openai-compatible needs LLM_BASE_URL and LLM_API_KEY");
  return cfg.openaiCompatible;
}
