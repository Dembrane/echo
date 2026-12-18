import { expect, test } from "bun:test";
import { EMBED_BATCH_CHARS, EmbeddingService, inputHash } from "../src/embeddings";
import type { AnalysisStore } from "../src/store";

/** Just the two calls ensure() makes; the first text is stored already. */
function store() {
  const saved: string[] = [];
  const s = {
    async loadEmbeddings(_p: string, _k: string, hashes: string[]) {
      return new Map(
        hashes.filter((h) => h === inputHash("t0")).map((h) => [h, ["id-0", [1, 0]]] as const),
      );
    },
    async saveEmbedding(row: { inputHash: string; vector: number[] }) {
      saved.push(row.inputHash);
      return [`id-${saved.length}`, row.vector] as const;
    },
  };
  return { s: s as unknown as AnalysisStore, saved };
}

const identity = { model: "m", endpoint: "e", dims: 2, inputNormalization: "n", taskType: null };

test("ensure sends the missing texts in batches of at most `max` and saves every vector", async () => {
  const { s, saved } = store();
  const requests: number[] = [];
  const service = new EmbeddingService(s, identity, async () => [9, 9], 2, {
    max: 4,
    embed: async (texts) => {
      requests.push(texts.length);
      return texts.map(() => [0, 1]);
    },
  });
  const texts = Array.from({ length: 11 }, (_, i) => `t${i}`);
  const out = await service.ensure("p", texts);
  expect(requests.sort()).toEqual([2, 4, 4]);
  expect(saved).toHaveLength(10);
  expect(out.vectors.size).toBe(11);
  expect(out.reused).toBe(1);
});

test("a batch also stops at EMBED_BATCH_CHARS, and a short answer fails the run", async () => {
  const { s } = store();
  const requests: number[] = [];
  const long = "x".repeat(EMBED_BATCH_CHARS / 2);
  const service = new EmbeddingService(s, identity, async () => [9, 9], 1, {
    max: 100,
    embed: async (texts) => {
      requests.push(texts.length);
      return texts.slice(1).map(() => [0, 1]);
    },
  });
  await expect(service.ensure("p", [`${long}a`, `${long}b`, `${long}c`])).rejects.toThrow(
    "embeddings for",
  );
  expect(requests[0]).toBe(1);
});
