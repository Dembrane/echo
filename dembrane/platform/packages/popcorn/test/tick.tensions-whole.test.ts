import { expect, test } from "bun:test";
import { dict, type Json, list } from "../src/py";
import { promptText } from "../src/tick/model";
import { emptyCache } from "../src/tick/scale";
import { QuoteBook } from "../src/tick/shapes";
import { type LargeSession, PROMPT_NAMES, runPipeline } from "../src/tick/tensions";

// A session at or under the cap keeps its tensions between reads and asks about positions ten at a
// call. Given the same judgement of every pair, the tensions are the ones the one-call-each read
// gave; only the calls change, and a read after one table spoke asks about that table alone.

const TOPICS = ["night buses", "market square", "rent levels", "tree planting", "the library"];
/** Table n holds the "yes" side of a topic and table n+1 the "no" side, so neighbours collide. */
const said = (table: number, said: string) => `Table ${table} says ${said}.`;
const texts = (tables: number, extra: Record<number, string> = {}) =>
  new Map(
    Array.from({ length: tables }, (_, i) => {
      const topic = TOPICS[Math.floor(i / 2) % TOPICS.length] as string;
      const side = i % 2 === 0 ? "for" : "against";
      return [
        `t${i + 1}`,
        `${said(i + 1, `${topic} ${side}`)} ${said(i + 1, `we also talk about ${i + 1}`)} ${extra[i + 1] ?? ""}`.trim(),
      ] as const;
    }),
  );

type Ask = { label: string; user: string };
/** A model that judges by rule: neighbours on one topic collide, and every collision is verifiable. */
function judge(asked: Ask[]) {
  return async (o: {
    system: string;
    user: string;
    schema: Json;
    thinking: boolean;
  }): Promise<Json> => {
    const required = String((o.schema as { required: string[] }).required);
    const label = required.startsWith("valid") ? "verify" : required;
    asked.push({ label, user: o.user });
    if (required === "positions") {
      const id = o.user.match(/id: (t\d+)/)?.[1] as string;
      const sentences = o.user.match(/Table \d+ says [^.]+\./g) ?? [];
      return {
        positions: sentences.slice(0, 1).map((s) => ({
          position: s.slice(s.indexOf("says ") + 5, -1),
          holder: id,
          kind: "want",
          hedged: false,
          quote: s.slice(0, -1),
        })),
      };
    }
    const listing = new Map(
      [...o.user.matchAll(/^(P\d+) \[[^\]]*\] (.*)$/gm)].map((m) => [
        m[1] as string,
        m[2] as string,
      ]),
    );
    const topicOf = (t: string) => t.replace(/ (for|against)$/, "");
    const sideOf = (t: string) =>
      t.endsWith(" for") ? "for" : t.endsWith(" against") ? "against" : "";
    const opposing = (a: string, b: string) =>
      topicOf(a) === topicOf(b) && sideOf(a) !== sideOf(b) && sideOf(a) !== "" && sideOf(b) !== "";
    if (required === "collides") {
      const focal = o.user.match(/FOCAL POSITION: (P\d+)/)?.[1] as string;
      return {
        collides: [...listing]
          .filter(([id, text]) => id !== focal && opposing(listing.get(focal) as string, text))
          .map(([id]) => ({ id, why: "opposed", zero_sum: 0.9 })),
      };
    }
    if (required === "collisions") {
      const focals = (o.user.split("FOCAL POSITIONS: ")[1] ?? "").split(", ");
      return {
        collisions: focals.flatMap((focal) =>
          [...listing]
            .filter(([id, text]) => id !== focal && opposing(listing.get(focal) as string, text))
            .map(([other]) => ({ focal, other, why: "opposed", zero_sum: 0.9 })),
        ),
      };
    }
    if (label === "verify") {
      const a = o.user.match(/\nA \([^\n]*\n\s+said: "([^"]*)"/)?.[1] ?? "";
      const b = o.user.match(/\nB \([^\n]*\n\s+said: "([^"]*)"/)?.[1] ?? "";
      return {
        valid: true,
        why: "opposed",
        poleA: "for",
        poleB: "against",
        quotesA: [a],
        quotesB: [b],
      };
    }
    if (required.includes("same_as")) return { same_as: "", swapped: false, why: "" };
    if (required.includes("knot"))
      return { poleA: "For", poleB: "Against", knot: "a knot", toResolve: "to resolve?" };
    return {};
  };
}

const prompts = Object.fromEntries(PROMPT_NAMES.map((n) => [n, promptText(n)]));
const run = (t: ReadonlyMap<string, string>, asked: Ask[], large?: LargeSession) =>
  runPipeline(t, new QuoteBook(t), {
    generate: judge(asked),
    prompts,
    concurrency: 4,
    ...(large && { large }),
  });
const whole = (t: ReadonlyMap<string, string>, cache = emptyCache()): LargeSession => ({
  cache,
  texts: t,
  similar: null,
  whole: true,
});
const counts = (asked: readonly Ask[]) => {
  const out: Record<string, number> = {};
  for (const a of asked) out[a.label] = (out[a.label] ?? 0) + 1;
  return out;
};
const shape = (r: { tensions: Json }) =>
  list(dict(r.tensions).tensions).map((x) => {
    const t = dict(x);
    return [t.identity, t.poleA, t.poleB, [...list(t.quoteIds)].length, t.knot];
  });

test("a session read whole gives the tensions the one-call-each read gives, in fewer calls", async () => {
  const t = texts(24);
  const plain: Ask[] = [];
  const cached: Ask[] = [];
  const want = await run(t, plain);
  const got = await run(t, cached, whole(t));
  expect(shape(got)).toEqual(shape(want));
  expect(shape(want).length).toBeGreaterThan(0);
  expect(got.counts).toEqual(want.counts);
  expect(got.gate_flags).toEqual(want.gate_flags);
  // 24 positions: 24 collision calls one at a time, 3 batches of ten.
  expect(counts(plain).collides).toBe(24);
  expect(counts(cached).collisions).toBe(3);
  expect(counts(cached).collides).toBeUndefined();
  expect(cached.length).toBeLessThan(plain.length);
});

test("a read after one table spoke asks about that table alone, and keeps what it already knows", async () => {
  const t = texts(24);
  const cache = emptyCache();
  const first: Ask[] = [];
  await run(t, first, whole(t, cache));
  // An untouched session costs the read only the stages that run over what is kept.
  const quiet: Ask[] = [];
  const same = await run(t, quiet, whole(t, cache));
  expect(counts(quiet).positions).toBeUndefined();
  expect(counts(quiet).collisions).toBeUndefined();
  expect(counts(quiet).verify).toBeUndefined();
  // Table 3 says one more thing: its text, nothing else.
  const later = texts(24, { 3: "Table 3 adds a plan for a third bus line at night." });
  const again: Ask[] = [];
  const got = await run(later, again, whole(later, cache));
  expect(counts(again).positions).toBe(1);
  // Its position is the same sentence: nothing new to ask about, and only its own pairs are verified again.
  expect(counts(again).collisions).toBeUndefined();
  expect(counts(again).verify).toBeLessThanOrEqual(counts(first).verify as number);
  // The result is what a fresh read of the later session gives.
  const fresh = await run(later, [], undefined);
  expect(shape(got)).toEqual(shape(fresh));
  expect(shape(same).length).toBe(shape(got).length);
});

test("a table that says a new position is asked about once, against every position", async () => {
  const t = texts(24);
  const cache = emptyCache();
  await run(t, [], whole(t, cache));
  const later = new Map(t);
  later.set("t5", `${said(5, "tree planting for")} ${said(5, "the library for")}`);
  const asked: Ask[] = [];
  await run(
    later,
    asked,
    // One position per table: the model reads the first sentence, the new first one.
    whole(later, cache),
  );
  expect(counts(asked).positions).toBe(1);
  expect(counts(asked).collisions).toBe(1);
  const listing = asked.find((a) => a.label === "collisions")?.user ?? "";
  // Every position of the session is listed, no embeddings needed.
  expect([...listing.matchAll(/^P\d+ /gm)].length).toBe(24);
});

test("a verdict is asked again when a table of its pair said more", async () => {
  const t = texts(4);
  const cache = emptyCache();
  await run(t, [], whole(t, cache));
  const pairs = Object.values(cache.pairs);
  expect(pairs.length).toBeGreaterThan(0);
  expect(pairs.every((p) => p.verdict && typeof p.ctx === "string")).toBe(true);
  const later = new Map(t);
  later.set("t1", `${t.get("t1")} Table 1 adds one more thing.`);
  const asked: Ask[] = [];
  await run(later, asked, whole(later, cache));
  // Table 1's position is unchanged, so no collisions call; the pair holding it is verified again.
  expect(counts(asked).collisions).toBeUndefined();
  expect(counts(asked).verify).toBe(1);
});
