import { expect, test } from "bun:test";
import { Writable } from "node:stream";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { fakeLanguageModel } from "@dembrane/llm";
import { createLogger, withPayer } from "@dembrane/observability";
import { applyProposals, EDIT_BATCH, editSentences, proposeEdits, type Sentence } from "../src";
import { BATCH as OLD_BATCH, proposeEdits as proposeEchoed } from "./full-echo-edit";

// The text pass asks the model for only the sentences it changed. For the same decisions of the
// model about each sentence, applying its edits must leave the transcript the full-echo pass left.

const logger = createLogger(
  { service: "t", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);
const payer = { ref: "conversation", id: "c1" } as const;
const KEY_TERMS = ["Dembrane", "Jorim", "Toki Pona"];

/** A transcript of N sentences with every kind of decision a model makes about one. */
function transcript(n: number): {
  sentences: Sentence[];
  decide: (i: number) => string | undefined;
} {
  const kinds = [
    // Most sentences are right as Whisper wrote them.
    (i: number) => [`we praten over de roadmap voor week ${i}`, undefined],
    (i: number) => [`the weather is fine today ${i}`, undefined],
    (i: number) => [`ik denk dat het goed is ${i}`, undefined],
    (i: number) => [`let us look at the numbers again ${i}`, undefined],
    (i: number) => [`ja precies zo was het ${i}`, undefined],
    (i: number) => [
      `ik werk bij dem brane en praat met yorim ${i}`,
      `Ik werk bij Dembrane en praat met Jorim ${i}.`,
    ],
    (i: number) => [`salam aleikum ${i}`, `Salam aleikum ${i}.`],
    (i: number) => [`maybe toki ponna works ${i}`, `Maybe Toki Pona works ${i}.`],
    // A rewrite the guard refuses, and an answer with no text at all.
    (i: number) => [
      `het verhaal achter de film ${i}`,
      `Completely different: a summary of everything said in part ${i}.`,
    ],
    (i: number) => [`ze zag hem lopen ${i}`, ""],
  ] as const;
  // About one sentence in six is touched: the first six kinds are plain, the rest are not.
  const pick = (i: number) => (i % 6 === 5 ? 5 + (Math.floor(i / 6) % 5) : i % 5);
  const picked = Array.from(
    { length: n },
    (_, i) => kinds[pick(i)]?.(i) as unknown as readonly [string, string | undefined],
  );
  return {
    sentences: picked.map(([text], i) => ({ start: i * 5, end: i * 5 + 4.5, text })),
    decide: (i) => picked[i]?.[1],
  };
}

type Reply = { kind: "sentences" | "edits"; entries: { id: number; text: string }[] };

/** A model that decides by `decide` and records every request and what it sent back. */
function model(
  decide: (i: number) => string | undefined,
  sentences: readonly Sentence[],
  shape: "sentences" | "edits",
  recorded: Reply[] = [],
) {
  const seen = { calls: 0, replyChars: 0, promptChars: 0 };
  const m: LanguageModelV4 = fakeLanguageModel({
    modelId: "decide",
    text: (prompt) => {
      const user = (prompt[1] as { content: { text: string }[] }).content[0]?.text ?? "";
      seen.calls++;
      seen.promptChars += JSON.stringify(prompt).length;
      const asked = (user.split(/(?:Correct these|Look over these):\n/)[1] ?? "")
        .split("\n")
        .map((l) => Number(l.split(":")[0]));
      const entries = asked
        .map((id) => ({ id, text: decide(id) ?? (sentences[id]?.text as string) }))
        .filter(
          (e) =>
            shape === "sentences" || e.text.trim() !== (sentences[e.id] as Sentence).text.trim(),
        );
      recorded.push({ kind: shape, entries });
      const reply = JSON.stringify(
        shape === "sentences" ? { sentences: entries } : { edits: entries },
      );
      seen.replyChars += reply.length;
      return reply;
    },
  });
  return { models: { model: () => m, embedding: () => ({}) as never } as never, seen };
}

const scoped = <T>(f: () => Promise<T>) => withPayer(payer, f);
const guarded = (s: {
  sentences: Sentence[];
  stats: { edited: number; changedWords: number; rejected: number };
}) => ({
  sentences: s.sentences,
  edited: s.stats.edited,
  changedWords: s.stats.changedWords,
  rejected: s.stats.rejected,
});

test("applying only the edits leaves the transcript the full-echo pass left, with the times unchanged", async () => {
  const { sentences, decide } = transcript(250);
  const old = model(decide, sentences, "sentences");
  const now = model(decide, sentences, "edits");
  const want = applyProposals(
    sentences,
    await scoped(() =>
      proposeEchoed(old.models, sentences, { keyTerms: KEY_TERMS, language: "nl" }, logger),
    ),
    KEY_TERMS,
  );
  const got = await scoped(() =>
    editSentences(now.models, sentences, { keyTerms: KEY_TERMS, language: "nl" }, logger),
  );
  expect(guarded(got)).toEqual(guarded(want));
  expect(got.sentences.map((s) => [s.start, s.end])).toEqual(
    sentences.map((s) => [s.start, s.end]),
  );
  // The pass did something: edits kept, edits refused.
  expect(got.stats.edited).toBeGreaterThan(20);
  expect(got.stats.rejected).toBeGreaterThan(0);
  expect(got.stats.failedBatches).toBe(0);
  // Fewer requests, and a reply that no longer carries the sentences it left alone.
  expect(old.seen.calls).toBe(Math.ceil(250 / OLD_BATCH));
  expect(now.seen.calls).toBe(Math.ceil(250 / EDIT_BATCH));
  expect(now.seen.replyChars).toBeLessThan(old.seen.replyChars / 4);
  expect(now.seen.promptChars).toBeLessThan(old.seen.promptChars);
});

test("recorded replies converted either way give the same transcript", async () => {
  const { sentences, decide } = transcript(250);
  const echoed: Reply[] = [];
  const edited: Reply[] = [];
  // The pass in each shape, recorded.
  const echoModel = model(decide, sentences, "sentences", echoed);
  const editModel = model(decide, sentences, "edits", edited);
  const want = applyProposals(
    sentences,
    await scoped(() => proposeEchoed(echoModel.models, sentences, { keyTerms: KEY_TERMS }, logger)),
    KEY_TERMS,
  );
  await scoped(() => editSentences(editModel.models, sentences, { keyTerms: KEY_TERMS }, logger));
  const textOf = (id: number) => (sentences[id] as Sentence).text;

  // Old to new: keep of each recorded full-echo reply only the sentences it changed, and replay them.
  const asEdits = new Map(
    echoed
      .flatMap((r) => r.entries.filter((e) => e.text.trim() !== textOf(e.id).trim()))
      .map((e) => [e.id, e.text]),
  );
  const fromEchoed = await scoped(() =>
    editSentences(
      model((i) => asEdits.get(i), sentences, "edits").models,
      sentences,
      { keyTerms: KEY_TERMS },
      logger,
    ),
  );
  expect(guarded(fromEchoed)).toEqual(guarded(want));

  // New to old: give back every sentence, the unchanged ones as they were, and replay them.
  const asEdited = new Map(edited.flatMap((r) => r.entries).map((e) => [e.id, e.text]));
  const fromEdits = applyProposals(
    sentences,
    await scoped(() =>
      proposeEchoed(
        model((i) => asEdited.get(i), sentences, "sentences").models,
        sentences,
        { keyTerms: KEY_TERMS },
        logger,
      ),
    ),
    KEY_TERMS,
  );
  expect(guarded(fromEdits)).toEqual(guarded(want));
  expect(asEdits.size).toBe(asEdited.size);
});

test("a reply that is empty, cut short, unreadable or only partly usable never loses text", async () => {
  const { sentences, decide } = transcript(100);
  const good = await scoped(() =>
    editSentences(model(decide, sentences, "edits").models, sentences, {}, logger),
  );
  const original = sentences.map((s) => s.text);
  const withReply = async (reply: (id: number[]) => string) => {
    const m: LanguageModelV4 = fakeLanguageModel({
      text: (prompt) => {
        const user = (prompt[1] as { content: { text: string }[] }).content[0]?.text ?? "";
        const asked = (user.split("Look over these:\n")[1] ?? "")
          .split("\n")
          .map((l) => Number(l.split(":")[0]));
        return reply(asked);
      },
    });
    return scoped(() =>
      editSentences(
        { model: () => m, embedding: () => ({}) as never } as never,
        sentences,
        {},
        logger,
      ),
    );
  };

  // Nothing to change: the list is empty, and the text is Whisper's.
  const none = await withReply(() => JSON.stringify({ edits: [] }));
  expect(none.sentences.map((s) => s.text)).toEqual(original);
  expect(none.stats).toMatchObject({ edited: 0, failedBatches: 0 });

  // Unreadable replies fail their batch, and a failed batch leaves its sentences alone.
  for (const reply of [
    "not json at all",
    '{"edits": [{"id": 3, "text": "cut off in the mid',
    "{}",
    '{"edits": "sentence three changed"}',
    '{"edits": null}',
    "null",
    "[]",
  ]) {
    const out = await withReply(() => reply);
    expect(out.sentences.map((s) => s.text)).toEqual(original);
    expect(out.stats.failedBatches).toBe(Math.ceil(100 / EDIT_BATCH));
    expect(out.stats.edited).toBe(0);
  }

  // The first batch is cut short, the second is whole: the second still lands, the first changes nothing.
  let call = 0;
  const half = await withReply((ids) => {
    call++;
    if (call === 1) return '{"edits": [{"id": 0, "text": "cut';
    return JSON.stringify({ edits: ids.map((id) => ({ id, text: decide(id) ?? original[id] })) });
  });
  expect(half.stats.failedBatches).toBe(1);
  expect(half.sentences.slice(0, EDIT_BATCH).map((s) => s.text)).toEqual(
    original.slice(0, EDIT_BATCH),
  );
  expect(half.sentences.slice(EDIT_BATCH).map((s) => s.text)).toEqual(
    good.sentences.slice(EDIT_BATCH).map((s) => s.text),
  );

  // Entries that cannot be read are set aside one by one; the readable ones apply.
  const mixed = await withReply((ids) =>
    JSON.stringify({
      edits: [
        { id: ids[0], text: `${original[ids[0] as number]}.` },
        { id: 9999, text: "a sentence nobody was asked about" },
        { id: "x", text: "no number" },
        { id: ids[1], text: 42 },
        { id: ids[0], text: "the same sentence twice" },
        { text: "no id" },
        "not an entry",
        null,
      ],
    }),
  );
  expect(mixed.sentences[0]?.text).not.toBe(original[0]);
  expect(mixed.sentences[1]?.text).toBe(original[1]);
  expect(mixed.stats.failedBatches).toBe(0);
  expect(mixed.stats.rejected).toBeGreaterThanOrEqual(6);

  // A model that still answers with every sentence under the old name changes nothing but what it changed.
  const old = await withReply((ids) =>
    JSON.stringify({ sentences: ids.map((id) => ({ id, text: decide(id) ?? original[id] })) }),
  );
  expect(old.sentences.map((s) => s.text)).toEqual(good.sentences.map((s) => s.text));
});

test("the batch is a parameter, and a longer one is fewer requests for the same edits", async () => {
  const { sentences, decide } = transcript(300);
  const calls: Record<number, number> = {};
  const texts: Record<number, string[]> = {};
  for (const batch of [30, 80, 100]) {
    const m = model(decide, sentences, "edits");
    const p = await scoped(() =>
      proposeEdits(m.models, sentences, { keyTerms: KEY_TERMS }, logger, { batch }),
    );
    calls[batch] = m.seen.calls;
    texts[batch] = applyProposals(sentences, p, KEY_TERMS).sentences.map((s) => s.text);
  }
  expect(calls).toEqual({ 30: 10, 80: 4, 100: 3 });
  expect(texts[80]).toEqual(texts[30] as string[]);
  expect(texts[100]).toEqual(texts[30] as string[]);
});
