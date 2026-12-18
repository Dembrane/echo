import {
  type Embedder,
  EmbeddingRouteChanged,
  type PinnedEmbedder,
  retryAfterMs,
} from "@dembrane/llm";
import { AnalysisStoreError, type Json, type ObjectRevision } from "./contracts";
import { sha256Hex } from "./hashing";
import { sortedStrings } from "./registry";
import type { AnalysisStore } from "./store";
import { normalizeText } from "./text";
import { getObjectType } from "./types";

/**
 * Embeddings over Map's map_embedding table: one row per project, exact input hash and
 * configuration key; the input is the whitespace-collapsed text; a concurrent writer of
 * the same input gets the stored vector back. Vectors are compared only within one
 * configuration, whose key hashes the deployment identity exactly as the Python side did,
 * so vectors it stored are reused rather than recomputed.
 */

export const EMBEDDING_CONCURRENCY = 8;
/** Characters per batched request, so a batch of long texts stays far below a request's token limit. */
export const EMBED_BATCH_CHARS = 40_000;
export const INPUT_NORMALIZATION = "collapse-whitespace-v1";
export const PROBE_TEXT = "dembrane embedding dimension probe";

export class InvalidVector extends Error {}

export const embeddingInput = (text: string) => normalizeText(text);
export const inputHash = (text: string) => sha256Hex(embeddingInput(text));

/** A finite, nonzero vector of exactly `dims` numbers, or InvalidVector. */
export function validateVector(values: unknown, dims: number): number[] {
  if (!Array.isArray(values)) throw new InvalidVector("embedding is not a list");
  if (values.length !== dims)
    throw new InvalidVector(`embedding has ${values.length} dimensions, expected ${dims}`);
  const out = values.map((v) => {
    const n = Number(v);
    if (typeof v !== "number" && typeof v !== "string")
      throw new InvalidVector("embedding has a non-numeric value");
    if (!Number.isFinite(n)) throw new InvalidVector("embedding has a non-finite value");
    return n;
  });
  if (!out.some((x) => x !== 0)) throw new InvalidVector("embedding is the zero vector");
  return out;
}

/** Everything that decides which vector space an embedding lives in; `dims` is what the provider returned. */
export interface EmbeddingIdentity {
  /** The embedder this identity was probed on, when it depends on the project; its vectors are made by it alone. */
  readonly pin?: PinnedEmbedder | undefined;
  readonly model: string;
  readonly endpoint: string | null;
  readonly dims: number;
  readonly inputNormalization: string;
  readonly taskType: string | null;
}

/** sha256 of json.dumps(asdict(identity), sort_keys=True, separators=(",", ":")). */
export function identityKey(i: EmbeddingIdentity): string {
  const esc = (s: string | null) =>
    s === null
      ? "null"
      : JSON.stringify(s).replace(
          /[\u0080-\uffff]/g,
          (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
        );
  return sha256Hex(
    `{"dims":${i.dims},"endpoint":${esc(i.endpoint)},"input_normalization":${esc(i.inputNormalization)},"model":${esc(i.model)},"task_type":${esc(i.taskType)}}`,
  );
}

export function identityConfig(i: EmbeddingIdentity): Json {
  return {
    model: i.model,
    endpoint: i.endpoint,
    dims: i.dims,
    input_normalization: i.inputNormalization,
    task_type: i.taskType,
    key: identityKey(i),
  };
}

/**
 * One small request to learn the deployment's real dimensions. Which embedder answers
 * depends on the project's AI provider: the identity keys the project's stored vectors, so
 * it is taken from the one decision every embed of the batch then follows (`pin`), and a
 * project that switches embeds again on its next analysis. `known` remembers dimensions per
 * provider, so a provider already probed costs no request.
 */
export async function probeIdentity(
  embedder: Embedder,
  known?: Map<string, number>,
): Promise<EmbeddingIdentity> {
  const pin = await embedder.pinned?.();
  const key = pin?.provider ?? "default";
  let dims = known?.get(key);
  if (!dims) {
    const vector = await embedWithRetry(pin ?? embedder, PROBE_TEXT);
    if (!vector.length) throw new Error("Embedding probe returned no vector.");
    dims = vector.length;
    known?.set(key, dims);
  }
  const { model, endpoint } = pin?.identity ?? embedder;
  return {
    pin,
    model,
    endpoint,
    dims,
    inputNormalization: INPUT_NORMALIZATION,
    taskType: null,
  };
}

/** Tries for a rate limit: the quota is per minute, so the wait has to span most of one. */
export const RATE_LIMIT_TRIES = 8;
/** No single wait on a rate limit is longer than this, whatever Retry-After asks for. */
export const MAX_WAIT_MS = 60_000;
/** One embedding gives up after this long on rate limits, so a stuck quota fails the run instead of stalling it. */
export const RETRY_DEADLINE_MS = 180_000;

export interface RetryOptions {
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  readonly random?: () => number;
}

/** When each embedder may be called again after a 429: one answer slows every worker on it. */
const pausedUntil = new WeakMap<object, number>();

/** Seconds or HTTP date from a Retry-After header on the error the model client raised. */
function retryAfterOf(err: unknown, now: number): number | null {
  const headers = (err as { responseHeaders?: Record<string, string> } | null)?.responseHeaders;
  return retryAfterMs(headers?.["retry-after"], now);
}

const isRateLimit = (err: unknown) => (err as { statusCode?: number } | null)?.statusCode === 429;

/**
 * Embeds one text, retrying a failure. The Python embed_text retried every failure up to five
 * tries with exponential backoff; a rate limit now waits as Retry-After says (else a growing,
 * jittered while) and holds every other caller of the same embedder, so a large run slows down
 * instead of failing after seconds against a per-minute quota.
 */
export async function embedWithRetry(
  embedder: Pick<Embedder, "embed"> & { readonly hold?: object },
  text: string,
  tries = 5,
  opts: RetryOptions = {},
): Promise<number[]> {
  const sleep = opts.sleep ?? Bun.sleep;
  const now = opts.now ?? Date.now;
  const random = opts.random ?? Math.random;
  const limitTries = Math.max(tries, RATE_LIMIT_TRIES);
  const held = embedder.hold ?? embedder;
  const deadline = now() + RETRY_DEADLINE_MS;
  let last: unknown;
  for (let attempt = 0; attempt < limitTries; attempt++) {
    const hold = (pausedUntil.get(held) ?? 0) - now();
    if (hold > 0) await sleep(hold);
    try {
      return await embedder.embed(text);
    } catch (err) {
      // A batch dropped because the project's provider changed is run again, not retried here.
      if (err instanceof EmbeddingRouteChanged) throw err;
      last = err;
      const limited = isRateLimit(err);
      if (attempt + 1 >= (limited ? limitTries : tries)) break;
      if (!limited) {
        await sleep(Math.min(2 ** attempt, 30) * 1000 * random());
        continue;
      }
      const grown = Math.min(2 ** attempt, 30) * 1000;
      const wait = Math.min(
        MAX_WAIT_MS,
        Math.max(retryAfterOf(err, now()) ?? 0, grown / 2 + (grown / 2) * random()),
      );
      if (now() + wait > deadline) break;
      pausedUntil.set(held, Math.max(pausedUntil.get(held) ?? 0, now() + wait));
    }
  }
  throw last;
}

export interface EmbeddingRef {
  readonly embeddingId: string;
  readonly inputHash: string;
  readonly configKey: string;
  readonly projectionVersion: string;
}

export const refJson = (r: EmbeddingRef): Json => ({
  embeddingId: r.embeddingId,
  inputHash: r.inputHash,
  configKey: r.configKey,
  projectionVersion: r.projectionVersion,
});

export interface EmbeddingBatch {
  /** input hash -> embedding row id */
  readonly ids: Map<string, string>;
  /** input hash -> vector */
  readonly vectors: Map<string, number[]>;
  reused: number;
  computed: number;
}

export class EmbeddingService {
  constructor(
    readonly store: AnalysisStore,
    readonly identity: EmbeddingIdentity,
    readonly embed: (text: string) => Promise<number[]>,
    readonly concurrency = EMBEDDING_CONCURRENCY,
    /** Several texts per request, at most `max`; without it each text is its own request. */
    readonly many?: {
      readonly max: number;
      readonly embed: (texts: readonly string[]) => Promise<number[][]>;
    },
  ) {}

  get key(): string {
    return identityKey(this.identity);
  }

  /** Every text's vector for this configuration: stored ones in one read, missing ones embedded and saved as each lands. */
  async ensure(projectId: string, texts: Iterable<string>): Promise<EmbeddingBatch> {
    const wanted = new Map<string, string>();
    for (const text of texts) wanted.set(inputHash(text), embeddingInput(text));
    const batch: EmbeddingBatch = { ids: new Map(), vectors: new Map(), reused: 0, computed: 0 };
    if (!wanted.size) return batch;
    const stored = await this.store.loadEmbeddings(
      projectId,
      this.key,
      sortedStrings(wanted.keys()),
    );
    for (const [hashed, [id, vector]] of stored) {
      batch.ids.set(hashed, id);
      batch.vectors.set(hashed, validateVector(vector, this.identity.dims));
    }
    batch.reused = stored.size;
    const missing = sortedStrings(wanted.keys()).filter((h) => !stored.has(h));
    const pin = this.identity.pin;
    const embedOne = pin ? (text: string) => embedWithRetry(pin, text) : this.embed;
    const many = pin
      ? this.many && pin.embedMany && pin.batchMax && pin.batchMax > 1
        ? { max: pin.batchMax, embed: pin.embedMany.bind(pin) }
        : undefined
      : this.many;
    // One request per text, or per batch of up to `many.max` texts and EMBED_BATCH_CHARS.
    const requests: string[][] = [];
    let chars = 0;
    for (const hashed of missing) {
      const size = (wanted.get(hashed) as string).length;
      const last = requests.at(-1);
      if (last && many && last.length < many.max && chars + size <= EMBED_BATCH_CHARS) {
        last.push(hashed);
        chars += size;
      } else {
        requests.push([hashed]);
        chars = size;
      }
    }
    let next = 0;
    const worker = async () => {
      while (next < requests.length) {
        const hashes = requests[next++] as string[];
        const texts = hashes.map((h) => wanted.get(h) as string);
        const vectors = many ? await many.embed(texts) : [await embedOne(texts[0] as string)];
        if (vectors.length !== hashes.length)
          throw new InvalidVector(`${vectors.length} embeddings for ${hashes.length} texts`);
        for (const [i, hashed] of hashes.entries()) {
          const vector = validateVector(vectors[i], this.identity.dims);
          const [id, kept] = await this.store.saveEmbedding({
            projectId,
            inputHash: hashed,
            configKey: this.key,
            model: this.identity.model,
            dims: this.identity.dims,
            vector,
          });
          batch.ids.set(hashed, id);
          batch.vectors.set(hashed, validateVector(kept, this.identity.dims));
          batch.computed++;
        }
      }
    };
    const results = await Promise.allSettled(
      Array.from({ length: Math.min(this.concurrency, requests.length) }, worker),
    );
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
    return batch;
  }

  /** Every referenced vector reads back from the database, or the output is not publishable. */
  async verifyDurable(projectId: string, embeddingIds: Iterable<string>): Promise<void> {
    const ids = sortedStrings(new Set(embeddingIds));
    const durable = await this.store.vectorsByIds(projectId, ids);
    if (durable.size !== ids.length)
      throw new AnalysisStoreError(
        `${ids.length - durable.size} embeddings are missing after saving`,
      );
  }

  /** Refs for each map-capable revision's projection text, by revision id. */
  async embedRevisions(
    projectId: string,
    revisions: Iterable<ObjectRevision>,
  ): Promise<Map<string, EmbeddingRef>> {
    const texts = new Map<string, [string, string]>();
    for (const revision of revisions) {
      const capability = getObjectType(revision.type).map;
      if (!capability) continue;
      texts.set(revision.id, [
        capability.embeddingText(revision.payload),
        capability.projectionVersion,
      ]);
    }
    const batch = await this.ensure(
      projectId,
      [...texts.values()].map(([t]) => t),
    );
    return new Map(
      [...texts.entries()].map(([id, [text, version]]) => [
        id,
        {
          embeddingId: batch.ids.get(inputHash(text)) as string,
          inputHash: inputHash(text),
          configKey: this.key,
          projectionVersion: version,
        },
      ]),
    );
  }
}
