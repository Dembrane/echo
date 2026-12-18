import { expect, test } from "bun:test";
import type { EmbeddingModelV4 } from "@ai-sdk/provider";
import { withPayer } from "@dembrane/observability";
import { fakeModels, type Models, vertexEmbedder } from "../src";

const cfg = { project: "p", location: "l", model: "text-embedding-004" };

/** fakeModels with an embedding model that takes `max` texts per call. */
function models(max: number | undefined): { m: Models; calls: number[] } {
  const base = fakeModels({ embeddingDimensions: 4 });
  const inner = base.embedding().model;
  const calls: number[] = [];
  const model: EmbeddingModelV4 = {
    ...inner,
    maxEmbeddingsPerCall: max,
    async doEmbed(o) {
      calls.push(o.values.length);
      return inner.doEmbed(o);
    },
  };
  return { m: { ...base, embedding: () => ({ model, dimensions: 4 }) }, calls };
}

test("embedMany sends several texts in one call, capped at 100, in input order", () =>
  withPayer({ ref: "project", id: "embedding-example" }, async () => {
    const { m, calls } = models(250);
    const e = vertexEmbedder(m, cfg);
    expect(e.batchMax).toBe(100);
    const many = await e.embedMany?.(["a", "b\nc"]);
    expect(calls).toEqual([2]);
    expect(many).toEqual([await e.embed("a"), await e.embed("b c")]);
  }));

test("a model of one text per call gets batchMax 1", () => {
  expect(vertexEmbedder(models(1).m, cfg).batchMax).toBe(1);
  expect(vertexEmbedder(models(undefined).m, cfg).batchMax).toBe(1);
});
