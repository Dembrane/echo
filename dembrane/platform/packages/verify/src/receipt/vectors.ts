import {
  type AnalysisStore,
  EmbeddingService,
  embeddingInputHash,
  probeIdentity,
} from "@dembrane/analysis";
import type { Embedder } from "@dembrane/llm";

/** Popcorn phrase vectors, stored in map_embedding per project (portal map spec, 2.4). */
export interface PhraseVectors {
  /** Stored vectors for these texts. Never embeds a phrase (the first read of a process probes the deployment once). */
  cached(projectId: string, texts: readonly string[]): Promise<Map<string, number[]>>;
  /** Embeds and stores these texts, one try each. Rejects on the first failure; what landed stays stored. */
  embed(projectId: string, texts: readonly string[]): Promise<void>;
}

export function phraseVectors(o: {
  store: AnalysisStore;
  embedder: Embedder;
  /** Several phrases per request when the embedder takes them (a report's thousands of Popcorns). */
  batch?: boolean;
}): PhraseVectors {
  // Dimensions can be reused per provider. A pin belongs to only one payer and one batch.
  const dimensions = new Map<string, number>();
  const serviceOf = async () => {
    const identity = await probeIdentity(o.embedder, dimensions);
    const target = identity.pin ?? o.embedder;
    const max = target.batchMax ?? 1;
    const batch = target.embedMany?.bind(target);
    const many = o.batch && batch && max > 1 ? { max, embed: batch } : undefined;
    return new EmbeddingService(o.store, identity, (text) => target.embed(text), undefined, many);
  };
  return {
    async cached(projectId, texts) {
      const out = new Map<string, number[]>();
      if (!texts.length) return out;
      const s = await serviceOf();
      const hashes = new Map(texts.map((t) => [embeddingInputHash(t), t]));
      const stored = await o.store.loadEmbeddings(projectId, s.key, [...hashes.keys()]);
      for (const [hash, [, vector]] of stored) {
        const text = hashes.get(hash);
        if (text !== undefined) out.set(text, vector);
      }
      return out;
    },
    async embed(projectId, texts) {
      if (!texts.length) return;
      await (await serviceOf()).ensure(projectId, texts);
    },
  };
}
