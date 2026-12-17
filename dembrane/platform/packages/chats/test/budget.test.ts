import { describe, expect, test } from "bun:test";
import { limitsOf, MODEL_LIMITS, type ModelLimits, UNKNOWN_MODEL_LIMITS } from "@dembrane/llm";
import {
  CHAT_MIN_OUTPUT,
  type FitInput,
  fitChat,
  MAX_CHAT_MESSAGE_LENGTH,
  noteOf,
} from "../src/budget";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** A random chat of any size, from empty to absurd. */
function randomChat(r: () => number, limits: ModelLimits, desiredOutput: number): FitInput {
  const scale = [0.001, 0.1, 0.5, 1, 2, 10, 1000][Math.floor(r() * 7)] as number;
  const size = () => Math.floor(r() * r() * limits.maxTotal * scale);
  const conversations = Array.from({ length: Math.floor(r() * 40) }, () => {
    const full = size() + 20;
    return {
      full,
      summary: r() < 0.8 ? Math.min(full * 2, Math.floor(r() * 3_000) + 50) : null,
    };
  });
  const history = Array.from({ length: Math.floor(r() * 700) }, (_, i) => ({
    role: (i % 2 ? "assistant" : "user") as "user" | "assistant",
    tokens: Math.floor((size() / 200) * r()) + 8,
  }));
  return {
    limits,
    desiredOutput,
    // Now and then a fixed part (instructions, project, message) beyond any model.
    fixed: r() < 0.02 ? Math.floor(limits.maxTotal * (1 + r())) : Math.floor(r() * 30_000) + 300,
    conversations,
    history,
  };
}

/** The plan's input as its parts add up. */
function inputOf(input: FitInput, plan: NonNullable<ReturnType<typeof fitChat>>) {
  const conv = plan.conversations.map((how, i) => {
    const c = input.conversations[i];
    return how === "full" ? (c?.full ?? 0) : how === "summary" ? (c?.summary ?? 0) : 0;
  });
  return input.fixed + sum(conv) + sum(input.history.slice(plan.historyFrom).map((h) => h.tokens));
}

const allLimits: [string, ModelLimits][] = [
  ...Object.entries(MODEL_LIMITS),
  ["unknown", UNKNOWN_MODEL_LIMITS],
];

describe("fitChat, for every model and any size", () => {
  test("input plus the answer asked for never over the window; the answer never under the floor", () => {
    const r = rng(42);
    let cut = 0;
    let refused = 0;
    for (const [id, limits] of allLimits) {
      for (let i = 0; i < 3_000; i++) {
        const desired = r() < 0.5 ? 16_384 : limits.maxOutput;
        const input = randomChat(r, limits, desired);
        const margin = r() < 0.2 ? Math.floor(r() * 5_000) : 0;
        const plan = fitChat(input, margin);
        if (!plan) {
          // Only when the fixed part alone leaves no room for the answer floor.
          refused++;
          const floor = Math.min(desired, CHAT_MIN_OUTPUT);
          expect(input.fixed + margin, id).toBeGreaterThan(
            Math.min(limits.maxInput, limits.maxTotal - floor),
          );
          continue;
        }
        const output = plan.output ?? desired;
        expect(plan.input, id).toBe(inputOf(input, plan));
        expect(plan.input + margin, id).toBeLessThanOrEqual(limits.maxInput);
        expect(plan.input + margin + output, id).toBeLessThanOrEqual(limits.maxTotal);
        expect(output, id).toBeLessThanOrEqual(Math.max(desired, 0));
        expect(output, id).toBeGreaterThanOrEqual(Math.min(desired, CHAT_MIN_OUTPUT));
        // A summary is only ever chosen where it is shorter than the transcript.
        plan.conversations.forEach((how, k) => {
          if (how === "summary") {
            const c = input.conversations[k];
            expect(c?.summary).not.toBeNull();
            expect(c?.summary ?? 0).toBeLessThan(c?.full ?? 0);
          }
        });
        // History kept is the newest run, and begins with a host's message.
        if (plan.historyFrom < input.history.length)
          expect(input.history[plan.historyFrom]?.role).toBe("user");
        if (noteOf(plan)) cut++;
      }
    }
    // The generator reaches every branch: chats cut and chats beyond saving.
    expect(cut).toBeGreaterThan(1_000);
    expect(refused).toBeGreaterThan(0);
  });

  test("a chat that fits is not touched: no shorter answer, nothing cut", () => {
    const limits = limitsOf("glm-5.3");
    const input: FitInput = {
      limits,
      desiredOutput: 16_384,
      fixed: 3_000,
      conversations: [
        { full: 40_000, summary: 800 },
        { full: 30_000, summary: 700 },
      ],
      history: Array.from({ length: 40 }, (_, i) => ({
        role: (i % 2 ? "assistant" : "user") as "user" | "assistant",
        tokens: 500,
      })),
    };
    const plan = fitChat(input);
    expect(plan).toEqual({
      output: undefined,
      conversations: ["full", "full"],
      historyFrom: 0,
      input: 93_000,
    });
    expect(plan && noteOf(plan)).toBeNull();
  });

  test("a little over: only the answer gets shorter, the chat is whole", () => {
    const limits = limitsOf("glm-5.3");
    const plan = fitChat({
      limits,
      desiredOutput: 16_384,
      fixed: 250_000,
      conversations: [],
      history: [],
    });
    expect(plan?.output).toBe(12_144);
    expect(plan && noteOf(plan)).toBeNull();
  });

  test("the failing chat of 11 Dec: 620 earlier messages, oldest left out, newest kept", () => {
    const limits = limitsOf("glm-5.3");
    // Its shape from production: 310 questions of ~260 tokens, 310 answers of ~590.
    const history = Array.from({ length: 620 }, (_, i) => ({
      role: (i % 2 ? "assistant" : "user") as "user" | "assistant",
      tokens: i % 2 ? 590 : 262,
    }));
    const plan = fitChat({
      limits,
      desiredOutput: 16_384,
      fixed: 3_500,
      conversations: [{ full: 60, summary: 30 }],
      history,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.conversations).toEqual(["full"]);
    expect(plan.historyFrom).toBeGreaterThan(0);
    expect(plan.historyFrom % 2).toBe(0);
    expect(plan.input + (plan.output ?? 16_384)).toBeLessThanOrEqual(262_144);
    expect(plan.output).toBeGreaterThanOrEqual(CHAT_MIN_OUTPUT);
    expect(noteOf(plan)).toEqual({ summarized: 0, omitted: 0, earlier: plan.historyFrom });
  });

  test("too many transcripts: the longest are read as summaries, the rest stay whole", () => {
    const limits = limitsOf("glm-5.3");
    const plan = fitChat({
      limits,
      desiredOutput: 16_384,
      fixed: 4_000,
      conversations: [
        { full: 20_000, summary: 900 },
        { full: 150_000, summary: 1_200 },
        { full: 90_000, summary: 1_000 },
        { full: 10_000, summary: 600 },
      ],
      history: [
        { role: "user", tokens: 100 },
        { role: "assistant", tokens: 900 },
      ],
    });
    expect(plan?.conversations).toEqual(["full", "summary", "full", "full"]);
    expect(plan?.historyFrom).toBe(0);
    expect(plan && noteOf(plan)).toEqual({ summarized: 1, omitted: 0, earlier: 0 });
  });

  test("a long history does not push out the conversations: recent turns keep a quarter", () => {
    const limits = limitsOf("glm-5.3");
    const history = Array.from({ length: 400 }, (_, i) => ({
      role: (i % 2 ? "assistant" : "user") as "user" | "assistant",
      tokens: 1_000,
    }));
    const plan = fitChat({
      limits,
      desiredOutput: 16_384,
      fixed: 4_000,
      conversations: [{ full: 120_000, summary: 2_000 }],
      history,
    });
    expect(plan?.conversations).toEqual(["full"]);
    const keptHistory = sum(history.slice(plan?.historyFrom).map((h) => h.tokens));
    expect(keptHistory).toBeGreaterThan(60_000);
  });

  test("the message limit fits the smallest model with room left, whatever the text", () => {
    const smallest = Math.min(...Object.values(MODEL_LIMITS).map((l) => l.maxTotal));
    // At most three UTF-8 bytes per character, and no model counts more tokens than bytes.
    const worst = MAX_CHAT_MESSAGE_LENGTH * 3;
    const instructions = 4_000;
    expect(worst + instructions + CHAT_MIN_OUTPUT).toBeLessThan(smallest * 0.65);
  });
});
