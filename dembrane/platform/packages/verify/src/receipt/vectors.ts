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

export function phraseVectors(o: { store: AnalysisStore; embedder: Embedder }): PhraseVectors {
  // Probed once; a failed probe is tried again by the next read (popcorn/src/worker.ts).
  let service: Promise<EmbeddingService> | null = null;
  const serviceOf = () => {
    service ??= probeIdentity(o.embedder).then(
      // The plain embed, not embedWithRetry: a GET must not wait out a rate limit.
      (identity) => new EmbeddingService(o.store, identity, (text) => o.embedder.embed(text)),
      (err) => {
        service = null;
        throw err;
      },
    );
    return service;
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
