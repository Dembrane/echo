import { expect, test } from "bun:test";
import type { LanguageModelV4CallOptions } from "@ai-sdk/provider";
import { fakeLanguageModel } from "@dembrane/llm";
import { fakeDeps } from "./fakes";
import { ensureConversationSummaries } from "./scoped";

// A project whose conversations have no summaries yet, as overview mode finds it.
function project() {
  const calls: LanguageModelV4CallOptions[] = [];
  const written: string[] = [];
  const reads = {
    summaries: async () => new Map(),
    liveConversation: async (id: string) => ({ id, project_id: "p1" }),
    projectTier: async () => "changemaker",
    project: async () => ({ name: "City", language: "en" }),
    transcriptChunks: async () => [{ transcript: "We want buses." }],
    verifiedArtifacts: async () => [],
    updateConversation: async (id: string) => {
      written.push(id);
    },
  };
  const d = fakeDeps({
    reads,
    models: { multi_modal_pro: fakeLanguageModel({ text: "Wants buses.", calls }) },
  });
  return { d, calls, written, ids: Array.from({ length: 200 }, (_, i) => `c${i}`) };
}

test("one request writes at most twenty summaries, in the order it was given", async () => {
  const { d, calls, written, ids } = project();
  const res = await ensureConversationSummaries(d, ids);
  expect(calls.length).toBe(20);
  expect(res.succeeded).toEqual(ids.slice(0, 20));
  expect(written.sort()).toEqual(ids.slice(0, 20).sort());
});

test("requests that overlap share the summaries being written", async () => {
  const { d, calls, ids } = project();
  const [a, b] = await Promise.all([
    ensureConversationSummaries(d, ids),
    ensureConversationSummaries(d, ids),
  ]);
  expect(calls.length).toBe(20);
  expect(a.succeeded).toEqual(b.succeeded);
});
