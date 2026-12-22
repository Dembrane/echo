import { expect, test } from "bun:test";
import { type CompletionRequest, FakeCompleter } from "@dembrane/llm";
import { withPayer } from "@dembrane/observability";
import { structured } from "../src/tick/model";

const scoped = <T>(f: () => Promise<T>) => withPayer({ ref: "popcorn_loop", id: "l1" }, f);
const request = { system: "s", user: "u", schema: {}, maxTokens: 100, timeoutMs: 1000 };

test("an answer thinking used up whole is asked again without thinking, once", async () => {
  const seen: (number | undefined)[] = [];
  const fake = new FakeCompleter().on(
    () => true,
    (r: CompletionRequest) => {
      seen.push(r.thinkingBudget);
      return r.thinkingBudget === 0
        ? '{"ok": true}'
        : { text: "", finishReason: "length", usage: { completion_tokens: 100 } };
    },
  );
  expect(await scoped(() => structured(fake, { ...request, fast: false }))).toEqual({ ok: true });
  expect(seen).toEqual([undefined, 0]);
});

test("a fast call is not repeated, and an answer cut off with text in it is left to the caller", async () => {
  const seen: (number | undefined)[] = [];
  const fake = new FakeCompleter().on(
    () => true,
    (r: CompletionRequest) => {
      seen.push(r.thinkingBudget);
      return { text: '{"items": [', finishReason: "length" };
    },
  );
  await expect(scoped(() => structured(fake, { ...request, fast: true }))).rejects.toThrow(
    "did not parse",
  );
  await expect(scoped(() => structured(fake, { ...request, fast: false }))).rejects.toThrow(
    "did not parse",
  );
  expect(seen).toEqual([0, undefined]);
});
