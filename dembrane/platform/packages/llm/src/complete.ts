import type {
  EmbeddingModelV4,
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Prompt,
} from "@ai-sdk/provider";
import { type Heads, headed, headsKey, type ModelGroup, type Models } from "./models";

/**
 * One chat completion the way the Python features asked LiteLLM for it: a system prompt, a
 * user message, and the few knobs they set. Features depend on this interface, never on a
 * vendor SDK, so tests hand in a fake that replays recorded answers.
 */
export interface CompletionRequest {
  readonly group: ModelGroup;
  readonly system?: string;
  /** The user turn; several strings are several user messages in order. */
  readonly user: string | readonly string[];
  readonly temperature?: number;
  readonly maxTokens?: number;
  /** Ask for a JSON answer shaped by this JSON schema (Vertex responseSchema). */
  readonly jsonSchema?: Record<string, unknown>;
  /** Gemini thinking budget; 0 turns thinking off for latency-bound calls. */
  readonly thinkingBudget?: number;
  /** Ground the answer with Google Search; its citations come back as `sources`. */
  readonly googleSearch?: boolean;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface Completion {
  readonly text: string;
  readonly finishReason: string | null;
  /** Token counts under the names the Python code recorded (prompt, completion, total). */
  readonly usage: Readonly<Record<string, number>>;
  /** Search citations of a grounded answer, deduplicated by URL, in answer order. */
  readonly sources: readonly { readonly url: string; readonly title: string }[];
}

export interface Completer {
  complete(request: CompletionRequest): Promise<Completion>;
  /** What a group resolves to, as the Python settings named it ("vertex_ai/<model>"). */
  modelIdentity(group: ModelGroup): string;
  /** The same for the payer in scope, where the provider depends on it; absent where it does not. */
  identityOf?(group: ModelGroup): Promise<string>;
  /** Whether a request for Google Search grounding can be answered for the payer in scope. */
  grounds?(): Promise<boolean>;
  /** The same completer without the fallback to the other provider's models; see `Models.standalone`. */
  readonly standalone?: Completer;
  /** The same completer with the given heads leading their groups and identity; see `Models.withModel`. */
  withModel?(heads: Heads): Completer;
}

/** Whether the payer in scope can have an answer grounded with Google Search. */
export const canGround = (completer: Completer): Promise<boolean> =>
  completer.grounds?.() ?? Promise.resolve(true);

/** What a group resolves to for the payer in scope. */
export const completerIdentity = (completer: Completer, group: ModelGroup): Promise<string> =>
  completer.identityOf?.(group) ?? Promise.resolve(completer.modelIdentity(group));

export interface Embedder {
  embed(text: string): Promise<number[]>;
  /**
   * Several texts in one request, vectors in input order, at most `batchMax` texts. Absent on
   * an embedder that takes one text per call.
   */
  embedMany?(texts: readonly string[]): Promise<number[][]>;
  readonly batchMax?: number;
  /** The deployment identity that keys stored vectors (model, endpoint, dimensions). */
  readonly model: string;
  readonly endpoint: string;
  /** The provider's base URL: the compatible API's own, or a Vertex region's host. */
  readonly baseUrl?: string | undefined;
  readonly dimensions: number;
  /** The identity of the embedder the payer in scope uses, where it depends on the payer. */
  identity?(): Promise<{ readonly model: string; readonly endpoint: string }>;
  /**
   * One decision for a whole batch, where the embedder depends on the payer: the identity and
   * every embed of the pin come from the same provider, so the vectors stored under the
   * identity's key were made by it. An embed after the payer's provider changed fails with
   * EmbeddingRouteChanged and the batch is dropped to be run again.
   */
  pinned?(): Promise<PinnedEmbedder>;
}

export interface PinnedEmbedder extends Pick<Embedder, "embedMany" | "batchMax"> {
  /** The provider the batch is pinned to. */
  readonly provider: string;
  readonly identity: {
    readonly model: string;
    readonly endpoint: string;
    /** The provider's base URL, as the run's pinned settings record it. */
    readonly baseUrl?: string | undefined;
  };
  /** What rate-limit pauses are shared by: the provider's own embedder. */
  readonly hold: object;
  embed(text: string): Promise<number[]>;
}

/** The payer's provider changed while a batch was being embedded; nothing of the batch is kept. */
export class EmbeddingRouteChanged extends Error {
  override name = "EmbeddingRouteChanged";
  constructor(
    readonly from: string,
    readonly to: string,
  ) {
    super(`the embedding provider changed from ${from} to ${to} during a batch`);
  }
}

const MAX_SOURCES = 5;

/**
 * Provider options that turn thinking off for a call that goes through the AI SDK instead of a
 * completer: Vertex reads the budget, and an OpenAI-compatible provider gets it as no reasoning
 * effort (compat.ts). Lightweight calls (titles, tags, suggestions) pay for thinking they never use.
 */
export const THINKING_OFF = { vertex: { thinkingConfig: { thinkingBudget: 0 } } } as const;

function prompt(request: CompletionRequest): LanguageModelV4Prompt {
  const users = typeof request.user === "string" ? [request.user] : [...request.user];
  return [
    ...(request.system ? [{ role: "system" as const, content: request.system }] : []),
    ...users.map((text) => ({ role: "user" as const, content: [{ type: "text" as const, text }] })),
  ];
}

interface GroundingChunk {
  readonly web?: { readonly uri?: string; readonly title?: string };
}

function groundingSources(metadata: unknown): { url: string; title: string }[] {
  const m = (metadata ?? {}) as Record<string, { groundingMetadata?: unknown } | undefined>;
  const grounding = (m.vertex?.groundingMetadata ?? m.google?.groundingMetadata ?? null) as {
    groundingChunks?: GroundingChunk[];
  } | null;
  const out: { url: string; title: string }[] = [];
  const seen = new Set<string>();
  for (const chunk of grounding?.groundingChunks ?? []) {
    const url = String(chunk.web?.uri ?? "").trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ url, title: String(chunk.web?.title || url).trim() });
    if (out.length === MAX_SOURCES) break;
  }
  return out;
}

/** Calls a model group directly (no SDK-side retries; the group's fallback retries). */
export async function completeWith(
  model: LanguageModelV4,
  request: CompletionRequest,
): Promise<Completion> {
  const signals = [
    ...(request.signal ? [request.signal] : []),
    ...(request.timeoutMs ? [AbortSignal.timeout(request.timeoutMs)] : []),
  ];
  const options: LanguageModelV4CallOptions = {
    prompt: prompt(request),
    ...(request.temperature !== undefined && { temperature: request.temperature }),
    ...(request.maxTokens !== undefined && { maxOutputTokens: request.maxTokens }),
    ...(request.jsonSchema && {
      responseFormat: { type: "json" as const, schema: request.jsonSchema as never },
    }),
    ...(request.googleSearch && {
      tools: [
        {
          type: "provider" as const,
          id: "google.google_search" as const,
          name: "google_search",
          args: {},
        },
      ],
    }),
    ...(request.thinkingBudget !== undefined && {
      providerOptions: {
        vertex: { thinkingConfig: { thinkingBudget: request.thinkingBudget } },
      },
    }),
    ...(signals.length && { abortSignal: AbortSignal.any(signals) }),
  };
  const result = await model.doGenerate(options);
  const text = result.content
    .filter((part) => part.type === "text")
    .map((part) => (part as { text: string }).text)
    .join("");
  const input = result.usage.inputTokens.total;
  const output = result.usage.outputTokens.total;
  const usage: Record<string, number> = {};
  if (typeof input === "number") usage.prompt_tokens = input;
  if (typeof output === "number") usage.completion_tokens = output;
  if (typeof input === "number" && typeof output === "number") usage.total_tokens = input + output;
  return {
    text,
    finishReason: result.finishReason?.raw ?? result.finishReason?.unified ?? null,
    usage,
    sources: groundingSources(result.providerMetadata),
  };
}

export interface VertexCompleterConfig {
  readonly groups: Readonly<Record<ModelGroup, readonly string[]>>;
  /** Names models "openai_compatible/<model>" instead of "vertex_ai/<model>". Defaults to vertex. */
  readonly provider?: "vertex" | "openai-compatible";
  /** False refuses requests that ask for Google Search grounding. Defaults to true. */
  readonly searchGrounding?: boolean;
}

/** Raised for a request that needs Google Search when grounding is off. */
export class GroundingUnavailableError extends Error {
  override name = "GroundingUnavailableError";
  readonly isRetryable = false;
  constructor() {
    super("search grounding is switched off on this deployment");
  }
}

/** The production completer over the configured model groups. */
export function vertexCompleter(models: Models, cfg: VertexCompleterConfig): Completer {
  const name = cfg.provider === "openai-compatible" ? compatName : vertexName;
  const tuned = new Map<string, Completer>();
  return {
    complete: (request) => {
      if (request.googleSearch && cfg.searchGrounding === false)
        return Promise.reject(new GroundingUnavailableError());
      return completeWith(models.model(request.group), request);
    },
    modelIdentity: (group) => name(cfg.groups[group][0] ?? group),
    grounds: async () => cfg.searchGrounding !== false,
    ...(models.standalone && { standalone: vertexCompleter(models.standalone, cfg) }),
    ...(models.withModel && {
      withModel: (heads: Heads) => {
        const key = headsKey(heads);
        let c = tuned.get(key);
        if (!c) {
          const own = models.withModel as NonNullable<Models["withModel"]>;
          c = vertexCompleter(own(heads), { ...cfg, groups: headed(cfg.groups, heads) });
          tuned.set(key, c);
        }
        return c;
      },
    }),
  };
}

export interface VertexEmbedderConfig {
  readonly project: string;
  readonly location: string;
  readonly model: string;
  readonly provider?: "vertex" | "openai-compatible";
  /** The API the vectors come from, recorded as the endpoint of an openai-compatible embedder. */
  readonly baseUrl?: string | undefined;
}

/**
 * Vertex embeddings; the identity strings match what the Python deployment recorded. The
 * model client is resolved on first use, so composing an app never touches it.
 */
export function vertexEmbedder(models: Models, cfg: VertexEmbedderConfig): Embedder {
  return {
    model: cfg.provider === "openai-compatible" ? compatName(cfg.model) : vertexName(cfg.model),
    endpoint:
      cfg.provider === "openai-compatible"
        ? `openai-compatible:${cfg.baseUrl ?? ""}`
        : `vertex:${cfg.project}:${cfg.location}`,
    baseUrl:
      cfg.provider === "openai-compatible"
        ? (cfg.baseUrl ?? "")
        : `https://${cfg.location}-aiplatform.googleapis.com`,
    get dimensions() {
      return models.embedding().dimensions;
    },
    async embed(text) {
      const { model } = models.embedding();
      const result = await (model as EmbeddingModelV4).doEmbed({
        values: [text.replaceAll("\n", " ").trim()],
      });
      const vector = result.embeddings[0];
      if (!vector) throw new Error("the embedding call returned no vector");
      return [...vector];
    },
    /** What the model takes per request (250 on Vertex's :predict, 1 on embedContent models), at most EMBED_BATCH_MAX. */
    get batchMax() {
      const max = models.embedding().model.maxEmbeddingsPerCall;
      return Math.max(1, Math.min(EMBED_BATCH_MAX, typeof max === "number" ? max : 1));
    },
    async embedMany(texts) {
      const { model } = models.embedding();
      const result = await (model as EmbeddingModelV4).doEmbed({
        values: texts.map((text) => text.replaceAll("\n", " ").trim()),
      });
      if (result.embeddings.length !== texts.length)
        throw new Error(
          `the embedding call returned ${result.embeddings.length} vectors for ${texts.length} texts`,
        );
      return result.embeddings.map((vector) => [...vector]);
    },
  };
}

/** Texts per embedding request, well under Vertex's 250 so a request of long texts stays small. */
export const EMBED_BATCH_MAX = 100;

/** A model name as the Python settings wrote it: "vertex_ai/<model>", whether or not config already carries the prefix. */
export const vertexName = (model: string) => `vertex_ai/${model.replace(/^vertex_ai\//, "")}`;

/** The same for an OpenAI-compatible provider: "openai_compatible/<model>". */
export const compatName = (model: string) =>
  `openai_compatible/${model.replace(/^openai_compatible\//, "")}`;
