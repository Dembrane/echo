import { expect, test } from "bun:test";
import type { Json } from "../src/py";
import { ENRICH_BATCH, enrichBatch, enrichCalls } from "../src/tick/enrichment";
import { enrichItem } from "./fixtures/tick/one-phrase-enrichment";

// The second pass asks for a conversation's phrases together. What it leaves on each phrase has to be
// what the one-phrase pass left for the same judgement of that phrase, whatever else is in the batch.

const TRANSCRIPT = [
  "We need later buses on the night line because shifts end at midnight.",
  "Could we record only the synthesis, said somebody quietly.",
  "I think the market square should close to cars on Saturdays.",
  "Jorim said he would bring the rent figures next week.",
].join(" ");
const names = new Set(["Jorim"]);

/** What the model decides for one phrase, in the shape it answers it. */
interface Decision {
  validate?: Json | "fail" | "omit";
  classify?: Json | "fail" | "omit";
  rewrite?: Json | "fail" | "omit";
}
const quoted = (q: string, grounded = true) => ({ grounded, quote: q, reason: "said" });
const kind = (k: string, question_form = false) => ({
  kind: k,
  qualifiers: ["tentative"],
  question_form,
  target: "the plan",
  reason: "a participant said so",
});

const BUSES = "later buses on the night line";
const SYNTHESIS = "record only the synthesis";
const SQUARE = "market square closed to cars";
const FIGURES = "Jorim brings the rent figures";
const LEFT = "the answer left this phrase out, or named another";
const NOT_SAID = "a phrase nobody said";
const BROKEN = "a phrase whose calls fail";
const ODD = "a phrase of an unknown kind";
const LEFT_OUT = "a phrase the answers leave out";
const HALF = "a phrase whose kind call fails";
const REWRITE_FAILS = "a question whose rewrite fails";
const REWRITE_UNFIT = "a question whose rewrite is no question";
const REWRITE_UNCHECKED = "a question whose new words fail the check";

const quote = (s: string) => (TRANSCRIPT.includes(s) ? s : TRANSCRIPT.slice(0, 30));
const decisions: Record<string, Decision> = {
  [BUSES]: {
    validate: quoted("We need later buses on the night line"),
    classify: kind("need"),
  },
  [SYNTHESIS]: {
    validate: quoted("Could we record only the synthesis"),
    classify: kind("question"),
    rewrite: { phrase: "Could we record only the synthesis?" },
  },
  "Could we record only the synthesis": {
    validate: quoted("Could we record only the synthesis, said somebody quietly."),
  },
  [SQUARE]: {
    validate: quoted("the market square should close to cars on Saturdays"),
    classify: kind("idea"),
  },
  [FIGURES]: {
    validate: quoted(quote("Jorim said he would bring the rent figures")),
    classify: kind("decision"),
  },
  [NOT_SAID]: { validate: quoted("", false), classify: kind("observation") },
  [BROKEN]: { validate: "fail", classify: "fail" },
  [ODD]: { validate: quoted("We need later buses on the night line"), classify: kind("rumour") },
  [LEFT_OUT]: { validate: "omit", classify: "omit" },
  [HALF]: { validate: quoted("We need later buses on the night line"), classify: "fail" },
  [REWRITE_FAILS]: {
    validate: quoted("Could we record only the synthesis"),
    classify: kind("question"),
    rewrite: "fail",
  },
  [REWRITE_UNFIT]: {
    validate: quoted("Could we record only the synthesis"),
    classify: kind("question"),
    rewrite: { phrase: "This is a statement." },
  },
  [REWRITE_UNCHECKED]: {
    validate: quoted("Could we record only the synthesis"),
    classify: kind("question"),
    rewrite: { phrase: "Would Jorim record the synthesis?" },
  },
};
// The rewritten words are judged again: their own evidence.
decisions["Would Jorim record the synthesis"] = { validate: "fail" };
decisions["Could we record only the synthesis"] = {
  validate: quoted("Could we record only the synthesis, said somebody quietly."),
};

const answerOf = (d: Decision | undefined, pass: keyof Decision, phrase: string) => {
  const a = d?.[pass];
  if (a === "fail") throw new Error(`${pass} call failed for ${phrase}`);
  return a;
};

const items = (phrases: readonly string[]): Json[] =>
  phrases.map((phrase, i) => ({ id: `p${i + 1}`, phrase }));

/** The one-phrase pass over the decisions. */
async function oneByOne(phrases: readonly string[]) {
  const call = (pass: keyof Decision) => async (o: { phrase: string }) => {
    const a = answerOf(decisions[o.phrase] ?? decisions[""], pass, o.phrase);
    if (a === undefined || a === "omit") return {} as Json;
    return a as Json;
  };
  return Promise.all(
    items(phrases).map((item) =>
      enrichItem(item, {
        transcriptId: "t1",
        transcript: TRANSCRIPT,
        names,
        validate: call("validate"),
        classify: call("classify"),
        rewrite: call("rewrite"),
      }),
    ),
  );
}

/** The batched pass over the same decisions; `calls` counts the requests it makes. */
async function together(phrases: readonly string[], calls: Record<string, number> = {}) {
  const call = (pass: keyof Decision) => async (o: { phrases: readonly string[] }) => {
    calls[pass] = (calls[pass] ?? 0) + 1;
    // A call fails when any phrase in it is one the model fails on, as one request does.
    const rows: Json[] = [];
    o.phrases.forEach((phrase, i) => {
      const a = answerOf(decisions[phrase], pass, phrase);
      const d = decisions[phrase]?.[pass];
      if (d === "omit") return;
      const row = ((a as Json | undefined) ?? {}) as Json;
      // A row copies the phrase it answers; a rewrite names its question `question`.
      rows.push(
        pass === "rewrite"
          ? { id: i + 1, statement: phrase, question: row.phrase }
          : { id: i + 1, phrase, ...row },
      );
    });
    return { results: rows } as Json;
  };
  return enrichBatch(items(phrases), {
    transcriptId: "t1",
    transcript: TRANSCRIPT,
    names,
    validate: call("validate"),
    classify: call("classify"),
    rewrite: call("rewrite"),
  });
}

const canon = (rs: readonly Json[]): Json[] =>
  rs.map((r) => ({ ...r, errors: [...(r.errors as string[])].sort() }));
const at = (rs: readonly Json[], i: number): Json => rs[i] as Json;

test("each phrase leaves the record the one-phrase pass left, whichever phrases it shares a request with", async () => {
  // Phrases whose calls fail are asked on their own (below): one failed request fails every phrase in it.
  const fine = [BUSES, SYNTHESIS, SQUARE, FIGURES, NOT_SAID, ODD, REWRITE_UNFIT, REWRITE_UNCHECKED];
  const want = canon(await oneByOne(fine));
  const calls: Record<string, number> = {};
  expect(canon(await together(fine, calls))).toEqual(want);
  // Evidence and kind once each; one rewrite for the four questions; one check of the new words.
  expect(calls).toEqual({ validate: 2, classify: 1, rewrite: 1 });
  // The record itself, not only the agreement: grounded, kinds, a rewrite and what it left.
  const rec = (phrase: string): Json => want.find((r) => r.phrase === phrase) as Json;
  expect((rec(BUSES).evidence as Json).grounded).toBe(true);
  expect((rec(NOT_SAID).evidence as Json).grounded).toBe(false);
  expect(rec(SYNTHESIS).rewritten).toBe("Could we record only the synthesis");
  expect((rec(SYNTHESIS).kind as Json).question).toBe(true);
  expect(rec(REWRITE_UNFIT).rewritten).toBeUndefined();
  expect(rec(ODD).kind).toBeUndefined();
  expect(String((rec(ODD).errors as string[])[0])).toContain("unknown popcorn kind");
});

test("a request that fails costs its phrases only the judgement it carried", async () => {
  for (const phrase of [BROKEN, REWRITE_FAILS, HALF]) {
    expect(canon(await together([phrase]))).toEqual(canon(await oneByOne([phrase])));
  }
  // The kind request failed, the evidence request did not: the evidence stands and only the kind is owed.
  const [one, two] = await together([HALF, BUSES]);
  expect(at([one as Json], 0).errors).toEqual([
    expect.stringContaining("kind: classify call failed"),
  ]);
  expect((at([one as Json], 0).evidence as Json).grounded).toBe(true);
  expect(at([one as Json], 0).kind).toBeUndefined();
  // ...and it fails the phrases that share its request, as one request does: they are asked again next read.
  expect(at([two as Json], 0).errors).toEqual([
    expect.stringContaining("kind: classify call failed"),
  ]);
  expect((at([two as Json], 0).evidence as Json).grounded).toBe(true);
});

test("a phrase an answer leaves out is retried like one whose call failed, and the rest stand", async () => {
  const got = await together([BUSES, LEFT_OUT, SQUARE]);
  expect(at(got, 0).errors).toEqual([]);
  expect(at(got, 2).errors).toEqual([]);
  expect(at(got, 1).errors).toEqual([`evidence: ${LEFT}`, `kind: ${LEFT}`]);
  expect(at(got, 1).evidence).toBeUndefined();
});

test("a repeated, foreign or non-numeric id in an answer is ignored", async () => {
  const phrases = [BUSES, SQUARE];
  const got = await enrichBatch(items(phrases), {
    transcriptId: "t1",
    transcript: TRANSCRIPT,
    names,
    validate: async () =>
      ({
        results: [
          {
            id: 2,
            phrase: SQUARE,
            ...quoted("the market square should close to cars on Saturdays"),
          },
          { id: 2, phrase: SQUARE, ...quoted("We need later buses on the night line") },
          { id: 9, phrase: BUSES, ...quoted("We need later buses on the night line") },
          { id: "x", phrase: BUSES, ...quoted("We need later buses on the night line") },
        ],
      }) as Json,
    classify: async () => ({ results: [{ id: 1, phrase: BUSES, ...kind("need") }] }) as Json,
    rewrite: async () => ({}) as Json,
  });
  expect((at(got, 1).evidence as Json).quote).toBe(
    "the market square should close to cars on Saturdays",
  );
  expect(at(got, 0).evidence).toBeUndefined();
  expect(at(got, 0).errors).toEqual([`evidence: ${LEFT}`]);
  expect((at(got, 0).kind as Json).kind).toBe("need");
});

test("a row that copies another phrase than the one its number names is not taken", async () => {
  // Numbered from zero instead of one: every row lands on its neighbour.
  const phrases = [BUSES, SQUARE, FIGURES];
  const q = [
    quoted("We need later buses on the night line"),
    quoted("the market square should close to cars on Saturdays"),
    quoted("Jorim said he would bring the rent figures"),
  ];
  const got = await enrichBatch(items(phrases), {
    transcriptId: "t1",
    transcript: TRANSCRIPT,
    names,
    validate: async () =>
      ({ results: phrases.map((phrase, i) => ({ id: i, phrase, ...q[i] })) }) as Json,
    classify: async () =>
      ({ results: phrases.map((phrase, i) => ({ id: i + 1, phrase, ...kind("need") })) }) as Json,
    rewrite: async () => ({}) as Json,
  });
  // Row 0 is dropped as foreign; rows 1 and 2 name the phrases of numbers 2 and 3, not 1 and 2: the
  // phrase of number 2 is answered by its own row, and no phrase gets the quote of another.
  expect(at(got, 0).evidence).toBeUndefined();
  expect(at(got, 0).errors).toEqual([`evidence: ${LEFT}`]);
  expect(at(got, 1).evidence).toBeUndefined();
  expect(at(got, 2).evidence).toBeUndefined();
  // The kind answers were numbered right, and stand.
  expect(got.map((r) => (r.kind as Json).kind)).toEqual(["need", "need", "need"]);
  // A copy that stops short, or runs on, still names its phrase.
  const near = await enrichBatch(items([BUSES]), {
    transcriptId: "t1",
    transcript: TRANSCRIPT,
    names,
    validate: async () =>
      ({
        results: [
          {
            id: 1,
            phrase: `${BUSES}, copied with more`,
            ...quoted("We need later buses on the night line"),
          },
        ],
      }) as Json,
    classify: async () =>
      ({ results: [{ id: 1, phrase: "later buses on", ...kind("need") }] }) as Json,
    rewrite: async () => ({}) as Json,
  });
  expect(at(near, 0).errors).toEqual([]);
});

test("a conversation's phrases go in batches of ENRICH_BATCH, up to four calls each", () => {
  expect(ENRICH_BATCH).toBe(12);
  expect(enrichCalls(0)).toBe(0);
  expect(enrichCalls(1)).toBe(4);
  expect(enrichCalls(12)).toBe(4);
  expect(enrichCalls(13)).toBe(8);
  expect(enrichCalls(40)).toBe(16);
});
