import type {
  EmbeddingModelV4,
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4GenerateResult,
  LanguageModelV4Prompt,
  LanguageModelV4StreamResult,
} from "@ai-sdk/provider";
import { type Payer, payer, type RoutingNote, withRouting } from "@dembrane/observability";
import { echoOptions } from "./compat";
import {
  type Completer,
  type Completion,
  type CompletionRequest,
  type Embedder,
  EmbeddingRouteChanged,
  type PinnedEmbedder,
} from "./complete";
import { watched } from "./fallback";
import { limitsOf } from "./limits";
import type { Heads, ModelGroup, Models } from "./models";
import {
  fallsBackTo,
  type Job,
  modelOf,
  modelsOf,
  PROVIDERS,
  type ProviderId,
  type RoutingPolicy,
  serves,
  tierOfGroup,
} from "./providers";

/** The models an analysis decision chose: the fast one and the smart one. */
export interface Tiers {
  readonly fast: string | null;
  readonly smart: string | null;
}

/**
 * Where one call goes, and why; what the call log keeps. A transcription decision names its
 * model in `model`. An analysis decision names `tiers` instead, because the model depends on
 * the group the call asks for; the call log's routing_model is the tier of that group.
 */
export interface RouteDecision extends RoutingNote {
  readonly provider: ProviderId;
  readonly job: Job;
  readonly tiers?: Tiers | undefined;
}

/** What a provider runs for a job when nothing the account chose applies: the catalog's firsts. */
export function chosenOf(
  policy: RoutingPolicy,
  provider: ProviderId,
  job: Job,
  stored?: Parameters<typeof modelsOf>[3],
): { model: string | null; tiers?: Tiers } {
  const m = modelsOf(policy, provider, job, stored);
  return job === "transcription"
    ? { model: m.transcription ?? null }
    : { model: null, tiers: { fast: m.fast ?? null, smart: m.smart ?? null } };
}

/**
 * Says which provider the calls of a payer go to. It reads the account's setting fresh for
 * every decision that reaches a provider needing an opt-in; only a decision for the default
 * may come from a cache.
 */
export type ProviderResolver = (who: Payer | undefined, job: Job) => Promise<RouteDecision>;

/** The decision for anything that cannot be resolved: the environment's default, never a guess. */
export function failClosed(policy: RoutingPolicy, cause: string, job: Job): RouteDecision {
  return {
    provider: policy.default,
    job,
    organisationId: null,
    ...chosenOf(policy, policy.default, job),
    reason: `fail-closed:${cause}`,
    allowed: null,
  };
}

/** The resolver that always answers the default, for a deployment with one provider. */
export const onlyProvider =
  (policy: RoutingPolicy): ProviderResolver =>
  async (_who, job) => ({
    provider: policy.default,
    job,
    organisationId: null,
    ...chosenOf(policy, policy.default, job),
    reason: "only-provider",
    allowed: null,
  });

/**
 * Asks the resolver for the current payer's decision. A resolver that throws, a payer that
 * names nothing, or an answer for a provider this deployment lacks all give the default.
 */
export async function decide(
  resolver: ProviderResolver,
  policy: RoutingPolicy,
  job: Job,
  who: Payer | undefined = payer(),
): Promise<RouteDecision> {
  let d: RouteDecision;
  try {
    d = await resolver(who, job);
  } catch {
    return failClosed(policy, "lookup-error", job);
  }
  // A provider the deployment lacks, or one that does not serve the job, is never used.
  if (!(policy.providers.includes(d.provider) && serves(d.provider, job) && d.job === job))
    return failClosed(policy, "provider-missing", job);
  // A model the catalog does not list for this provider and slot is never called: the provider's own are.
  const listed = (slot: "transcription" | "fast" | "smart", model: string | null | undefined) =>
    model && modelOf(policy, d.provider, slot, model) === model ? model : null;
  if (job === "transcription") {
    const model = listed("transcription", d.model);
    return model === (d.model ?? null) ? d : { ...d, model };
  }
  const fast = listed("fast", d.tiers?.fast);
  const smart = listed("smart", d.tiers?.smart);
  return fast === (d.tiers?.fast ?? null) && smart === (d.tiers?.smart ?? null)
    ? d
    : { ...d, tiers: { fast, smart } };
}

/**
 * The model the policy chose for one call: a transcription decision's model, and for analysis
 * the tier of the group the call asks for. Null where the call names no group (an embedding)
 * or the deployment names no catalog.
 */
export const chosenFor = (d: RouteDecision, group?: ModelGroup): string | null =>
  d.job === "transcription"
    ? (d.model ?? null)
    : group
      ? (d.tiers?.[tierOfGroup(group)] ?? null)
      : null;

const noteOf = (d: RouteDecision, group?: ModelGroup, lead?: string): RoutingNote => ({
  organisationId: d.organisationId,
  provider: d.provider,
  job: d.job,
  model: lead ?? chosenFor(d, group),
  reason: d.reason,
  allowed: d.allowed,
  conversationId: d.conversationId ?? null,
});

/**
 * Runs `fn` as the decision says: inside its routing note, so the call log records it. The
 * group the call asks for says which of an analysis decision's models the note names.
 */
export const routed = <T>(d: RouteDecision, fn: () => T, group?: ModelGroup, lead?: string): T =>
  withRouting(noteOf(d, group, lead), fn);

/** The project of a call left its provider while the call was retrying; `rerouted` runs it again where it belongs now. */
export class RouteMoved extends Error {
  override name = "RouteMoved";
  readonly isRetryable = false;
  constructor(
    readonly scope: object,
    readonly to: RouteDecision,
  ) {
    super(`the call's provider changed to ${to.provider} while it was retrying`);
  }
}

/** How many times one call may be moved before it fails instead. */
const MAX_MOVES = 3;

/**
 * Runs a call as `first` decided, and for a provider that needs an opt-in decides again before
 * every attempt after the first (a retry, the next deployment, the next model group, the second
 * pass over the same audio). When the call no longer resolves there it is run again from the
 * start on the new decision, which its rows record: a project that moved back to Scaleway never
 * sends the next attempt to Google. Every path that retries a call for a Google-routed payer
 * goes through here; `run` is the one call, made for the decision it is given.
 */
export async function rerouted<T>(
  first: RouteDecision,
  decideNow: () => Promise<RouteDecision>,
  run: (decision: RouteDecision) => PromiseLike<T>,
  group?: ModelGroup,
  lead?: (decision: RouteDecision) => string | undefined,
): Promise<T> {
  let at = first;
  for (let moves = 0; ; moves++) {
    const here = at;
    const scope = {};
    const recheck = PROVIDERS[here.provider].optIn
      ? async () => {
          const now = await decideNow();
          if (now.provider !== here.provider) throw new RouteMoved(scope, now);
        }
      : null;
    try {
      return await routed(here, () => watched(recheck, () => run(here)), group, lead?.(here));
    } catch (err) {
      if (!(err instanceof RouteMoved) || err.scope !== scope || moves >= MAX_MOVES) throw err;
      at = err.to;
    }
  }
}

/** Media types of a file part that carry no recording: pictures, text and documents. */
const NOT_A_RECORDING = /^(image\/|text\/|application\/(pdf|json)$)/;

/**
 * Which job a language-model call is. A request that carries audio (or any file that is not a
 * picture, text or a document) is a transcription of its conversation, whatever model group
 * asked for it: it is decided, and logged, as transcription, so recordings only ever reach a
 * provider the account enabled for transcription. Every other call is analysis.
 */
export function jobOfPrompt(prompt: LanguageModelV4Prompt): Job {
  const carriesRecording = prompt.some(
    (m) =>
      m.role !== "system" &&
      Array.isArray(m.content) &&
      m.content.some((p) => p.type === "file" && !NOT_A_RECORDING.test(p.mediaType)),
  );
  return carriesRecording ? "transcription" : "analysis";
}

/**
 * Whether a decision lets a call fall back to the models of another provider: only when the
 * account has every such provider enabled for the call's job. Anything not positively
 * resolved (`allowed` null) has no fallback.
 */
const mayFallBack = (d: RouteDecision) =>
  fallsBackTo(d.provider).every((id) => d.allowed?.includes(id) ?? false);

/**
 * The models a decision puts at the head of the groups. A speech-to-text model (Scaleway's
 * transcription) is no chat model, so only a Google transcription call, which Gemini hears
 * through the chat models, leads every group with its model. An analysis call leads the two
 * fast groups with the fast model and the pro group with the smart one. A recording is a
 * transcription call whatever group asked for it, so the fast and smart models never hear audio.
 */
const headsOf = (d: RouteDecision): Heads | null => {
  if (d.job === "transcription")
    return d.model && PROVIDERS[d.provider].kind === "vertex" ? d.model : null;
  const { fast, smart } = d.tiers ?? {};
  if (!fast && !smart) return null;
  return {
    ...(fast && { text_fast: fast, multi_modal_fast: fast }),
    ...(smart && { multi_modal_pro: smart }),
  };
};

/**
 * The models or completer of a provider, without its fallback tail when the decision does not
 * allow it, and with the decision's models leading their groups when it names them.
 */
const within = <T extends { readonly standalone?: T | undefined; withModel?(heads: Heads): T }>(
  x: T,
  d: RouteDecision,
  lead?: { readonly group: ModelGroup; readonly model: string },
): T => {
  const base = mayFallBack(d) ? x : (x.standalone ?? x);
  const heads = led(headsOf(d), lead);
  return heads && base.withModel ? base.withModel(heads) : base;
};

/** The heads with one group's model replaced by the one a call asks to lead it. */
const led = (
  heads: Heads | null,
  lead: { readonly group: ModelGroup; readonly model: string } | undefined,
): Heads | null =>
  lead ? { ...(typeof heads === "object" && heads ? heads : {}), [lead.group]: lead.model } : heads;

type Registry = Readonly<Partial<Record<ProviderId, Models>>>;

/**
 * One model name that sends each call to the provider its payer resolves to. The group's
 * fallback list belongs to the provider chosen: a call routed to Scaleway can only ever fall
 * back among Scaleway's models, because Google's are not in its list.
 */
class RoutingLanguageModel implements LanguageModelV4 {
  readonly specificationVersion = "v4";
  readonly provider = "echo-routing";
  readonly modelId: string;

  constructor(
    private readonly group: ModelGroup,
    private readonly registry: Registry,
    private readonly policy: RoutingPolicy,
    private readonly resolver: ProviderResolver,
    private readonly lead: Partial<Record<ProviderId, string>> = {},
  ) {
    this.modelId = group;
  }

  /** The model asked to lead on the provider a decision chose; only an analysis call takes one. */
  private leadOf(d: RouteDecision): string | undefined {
    return d.job === "analysis" ? this.lead[d.provider] : undefined;
  }

  get supportedUrls() {
    const models = this.registry[this.policy.default];
    if (!models) throw new Error(`no models for provider ${this.policy.default}`);
    return models.model(this.group).supportedUrls;
  }

  private of(d: RouteDecision): LanguageModelV4 {
    const models = this.registry[d.provider] ?? this.registry[this.policy.default];
    if (!models) throw new Error(`no models for provider ${d.provider}`);
    const model = this.leadOf(d);
    return within(models, d, model ? { group: this.group, model } : undefined).model(this.group);
  }

  async doGenerate(options: LanguageModelV4CallOptions): Promise<LanguageModelV4GenerateResult> {
    const who = payer();
    const job = jobOfPrompt(options.prompt);
    const d = await decide(this.resolver, this.policy, job, who);
    return rerouted(
      d,
      () => decide(this.resolver, this.policy, job, who),
      (at) => this.of(at).doGenerate(options),
      this.group,
      (at) => this.leadOf(at),
    );
  }

  async doStream(options: LanguageModelV4CallOptions): Promise<LanguageModelV4StreamResult> {
    const who = payer();
    const job = jobOfPrompt(options.prompt);
    const d = await decide(this.resolver, this.policy, job, who);
    return rerouted(
      d,
      () => decide(this.resolver, this.policy, job, who),
      (at) => this.of(at).doStream(options),
      this.group,
      (at) => this.leadOf(at),
    );
  }
}

/** The embedding model of the provider the payer resolves to. */
class RoutingEmbeddingModel implements EmbeddingModelV4 {
  readonly specificationVersion = "v4";
  readonly provider = "echo-routing";
  readonly modelId = "embedding";

  constructor(
    private readonly registry: Registry,
    private readonly policy: RoutingPolicy,
    private readonly resolver: ProviderResolver,
  ) {}

  private of(id: ProviderId): EmbeddingModelV4 {
    const models = this.registry[id] ?? this.registry[this.policy.default];
    if (!models) throw new Error(`no models for provider ${id}`);
    return models.embedding().model;
  }

  get maxEmbeddingsPerCall() {
    return this.of(this.policy.default).maxEmbeddingsPerCall;
  }
  get supportsParallelCalls() {
    return this.of(this.policy.default).supportsParallelCalls;
  }

  async doEmbed(options: Parameters<EmbeddingModelV4["doEmbed"]>[0]) {
    const d = await decide(this.resolver, this.policy, "analysis");
    return routed(d, () => this.of(d.provider).doEmbed(options));
  }
}

/**
 * The models every feature package receives, in place of one provider's. Each call asks
 * which project it is for (the payer context every request, job and workflow already
 * carries) and goes to that project's provider. `registry` holds one `Models` per provider
 * the deployment has; `resolver` is the policy.
 */
export function routingModels(
  registry: Registry,
  policy: RoutingPolicy,
  resolver: ProviderResolver,
): Models {
  const def = registry[policy.default];
  if (!def) throw new Error(`the default provider ${policy.default} has no models`);
  const groups = new Map<ModelGroup, LanguageModelV4>();
  const embedding = new RoutingEmbeddingModel(registry, policy, resolver);
  return {
    model: (g) => {
      let m = groups.get(g);
      if (!m) {
        m = new RoutingLanguageModel(g, registry, policy, resolver);
        groups.set(g, m);
      }
      return m;
    },
    leading: async (g, lead) => {
      const d = await decide(resolver, policy, "analysis");
      const model = lead[d.provider];
      return model && model !== chosenFor(d, g)
        ? new RoutingLanguageModel(g, registry, policy, resolver, lead)
        : null;
    },
    // Decided as a call on the group would be: the same payer, the same provider and models.
    limits: async (g) => {
      const d = await decide(resolver, policy, "analysis");
      const scoped = within(registry[d.provider] ?? def, d);
      if (scoped.limits) return scoped.limits(g);
      return { model: "", ...limitsOf(""), defaultOutput: undefined };
    },
    embedding: () => ({ model: embedding, dimensions: def.embedding().dimensions }),
    // Provider options naming the spoken language; the Gemini models ignore them.
    speechHint: echoOptions,
  };
}

type Completers = Readonly<Partial<Record<ProviderId, Completer>>>;

/** The completer that hands each request to the completer of the provider its payer resolves to. */
export function routingCompleter(
  completers: Completers,
  policy: RoutingPolicy,
  resolver: ProviderResolver,
): Completer {
  const of = (d: RouteDecision) => {
    const c = completers[d.provider] ?? completers[policy.default];
    if (!c) throw new Error(`no completer for provider ${d.provider}`);
    return within(c, d);
  };
  const def = (id: ProviderId) => {
    const c = completers[id] ?? completers[policy.default];
    if (!c) throw new Error(`no completer for provider ${id}`);
    return c;
  };
  return {
    async complete(request: CompletionRequest): Promise<Completion> {
      const who = payer();
      const d = await decide(resolver, policy, "analysis", who);
      return rerouted(
        d,
        () => decide(resolver, policy, "analysis", who),
        (at) => of(at).complete(request),
        request.group,
      );
    },
    modelIdentity: (group) => def(policy.default).modelIdentity(group),
    async identityOf(group) {
      const d = await decide(resolver, policy, "analysis");
      return of(d).modelIdentity(group);
    },
    async grounds() {
      const d = await decide(resolver, policy, "analysis");
      return (await of(d).grounds?.()) ?? true;
    },
  };
}

type Embedders = Readonly<Partial<Record<ProviderId, Embedder>>>;

/** The embedder of the provider the payer resolves to; its identity keys the project's stored vectors. */
export function routingEmbedder(
  embedders: Embedders,
  policy: RoutingPolicy,
  resolver: ProviderResolver,
): Embedder {
  const of = (id: ProviderId) => {
    const e = embedders[id] ?? embedders[policy.default];
    if (!e) throw new Error(`no embedder for provider ${id}`);
    return e;
  };
  const base = of(policy.default);
  const pinned = async (): Promise<PinnedEmbedder> => {
    const who = payer();
    const d = await decide(resolver, policy, "analysis", who);
    const e = of(d.provider);
    const embedMany = e.embedMany?.bind(e);
    // Checked on both sides of the call: nothing is sent to the old provider after the
    // project moved, and nothing the old provider made is kept after it.
    const same = async () => {
      const now = await decide(resolver, policy, "analysis", who);
      if (now.provider !== d.provider) throw new EmbeddingRouteChanged(d.provider, now.provider);
    };
    return {
      provider: d.provider,
      identity: { model: e.model, endpoint: e.endpoint, baseUrl: e.baseUrl },
      hold: e,
      ...(embedMany && e.batchMax && e.batchMax > 1
        ? {
            batchMax: e.batchMax,
            embedMany: async (texts: readonly string[]) => {
              await same();
              const vectors = await routed(d, () => embedMany(texts));
              await same();
              return vectors;
            },
          }
        : {}),
      async embed(text) {
        await same();
        const vector = await routed(d, () => e.embed(text));
        await same();
        return vector;
      },
    };
  };
  return {
    model: base.model,
    endpoint: base.endpoint,
    get dimensions() {
      return base.dimensions;
    },
    async identity() {
      return (await pinned()).identity;
    },
    pinned,
    async embed(text) {
      const d = await decide(resolver, policy, "analysis");
      return routed(d, () => of(d.provider).embed(text));
    },
  };
}
