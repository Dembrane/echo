import { describe, expect, test } from "bun:test";
import { limitsOf } from "@dembrane/llm";
import { contentBudget, ESTIMATE_PER_COUNTED_TOKEN, forModel } from "../src/budget";
import { getContext } from "../src/service";
import { fakeDeps, host, P1 } from "./fakes";

const CHAT = "c3000000-0000-4000-8000-00000000000c";

function setup(
  mode: string,
  counts: Record<string, number>,
  summaries: Record<string, string>,
  limits?: string,
) {
  const store = {
    chat: async () => ({
      id: CHAT,
      name: null,
      chat_mode: mode,
      deleted_at: null,
      is_private: false,
      user_created: null,
      project_id: { id: P1, directus_user_id: null },
      used_conversations: Object.keys(counts).map((id, i) => ({
        id: i + 1,
        conversation_id: { id, participant_name: id.toUpperCase(), deleted_at: null },
      })),
    }),
    messages: async () => [
      { id: "m1", message_from: "user", text: "Q", tokens_count: 100, used_conversations: [] },
      { id: "m2", message_from: "assistant", text: "A", tokens_count: 300, used_conversations: [] },
    ],
    updateMessage: async () => {},
  };
  const reads = {
    storedTokenCounts: async (ids: string[]) =>
      new Map(ids.filter((i) => i in counts).map((i) => [i, counts[i] as number])),
    summaries: async (ids: string[]) => new Map(ids.map((i) => [i, summaries[i] ?? null])),
  };
  return fakeDeps({ store, reads, ...(limits && { limits }) });
}

describe("the context bar follows the model the chat is answered by", () => {
  // Stored (cl100k) tokens that make three conversations 40% of glm-5.3's room each.
  const room = contentBudget(limitsOf("glm-5.3"));
  const each = Math.floor((room * 0.4) / ESTIMATE_PER_COUNTED_TOKEN);
  const counts = { a: each, b: each, c: each };
  const summaries = { a: "About a.", b: "About b.", c: "About c." };

  test("shares are of the model's room, not of the old Gemini budget", async () => {
    const glm = await getContext(setup("deep_dive", counts, summaries, "glm-5.3"), host, CHAT);
    expect(glm.conversations.filter((c) => c.token_usage > 0.39)).toHaveLength(2);
    expect(glm.messages[0]?.token_usage).toBeCloseTo(forModel(100) / room, 6);
    // The same three conversations on Gemini's million tokens fill a third as much.
    const gemini = await getContext(
      setup("deep_dive", counts, summaries, "gemini-3.8-flash"),
      host,
      CHAT,
    );
    for (const c of gemini.conversations) expect(c.token_usage).toBeLessThan(0.15);
  });

  test("a chat that does not fit whole says which conversations are read as summaries", async () => {
    const glm = await getContext(setup("deep_dive", counts, summaries, "glm-5.3"), host, CHAT);
    // 120% of the room: one conversation goes to its summary, the others stay whole.
    expect(glm.summarized_conversation_ids).toHaveLength(1);
    expect(glm.omitted_conversation_ids).toEqual([]);
    // The bar shows what is sent: the two whole ones and the summary's small share, under full.
    const shares = glm.conversations.map((c) => c.token_usage).sort((x, y) => y - x);
    expect(shares[0]).toBeCloseTo(0.4, 2);
    expect(shares[2]).toBeLessThan(0.02);
    expect(shares.reduce((a, b) => a + b, 0)).toBeLessThan(1);
    const gemini = await getContext(
      setup("deep_dive", counts, summaries, "gemini-3.8-flash"),
      host,
      CHAT,
    );
    expect(gemini.summarized_conversation_ids).toEqual([]);
  });

  test("nothing is said about summaries where the reply cuts nothing", async () => {
    const small = { a: 1000, b: 2000 };
    const ctx = await getContext(setup("deep_dive", small, summaries, "glm-5.3"), host, CHAT);
    expect(ctx.summarized_conversation_ids).toEqual([]);
    for (const mode of ["overview", "agentic"]) {
      const other = await getContext(setup(mode, counts, summaries, "glm-5.3"), host, CHAT);
      expect(other.summarized_conversation_ids).toEqual([]);
    }
  });

  test("a model that cannot be read leaves the bar sized for an unknown, smaller one", async () => {
    const ctx = await getContext(setup("deep_dive", counts, summaries), host, CHAT);
    // Sized as the unknown model (131k tokens): three of these cannot all be whole.
    expect(ctx.summarized_conversation_ids.length).toBeGreaterThanOrEqual(2);
  });
});
