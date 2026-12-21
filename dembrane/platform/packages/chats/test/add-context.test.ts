import { describe, expect, test } from "bun:test";
import { limitsOf } from "@dembrane/llm";
import { contentBudget, ESTIMATE_PER_COUNTED_TOKEN } from "../src/budget";
import { addContext } from "../src/service";
import { fakeDeps, host, P1 } from "./fakes";

const CHAT = "c3000000-0000-4000-8000-000000000009";

/** The room in stored (cl100k) tokens glm-5.3's replies leave for conversations. */
const ROOM = Math.floor(contentBudget(limitsOf("glm-5.3")) / ESTIMATE_PER_COUNTED_TOKEN);

function setup(
  mode: string,
  counts: Record<string, number>,
  rows: Record<string, unknown>[],
  summaries: Record<string, string> = {},
) {
  const attached: string[][] = [];
  const store = {
    chat: async () => ({
      id: CHAT,
      name: null,
      chat_mode: mode,
      deleted_at: null,
      is_private: false,
      user_created: null,
      project_id: { id: P1, directus_user_id: null },
      used_conversations: [
        { id: 1, conversation_id: { id: "in", participant_name: "In", deleted_at: null } },
      ],
    }),
    messages: async () => [],
    attachConversations: async (_c: string, ids: string[]) => {
      attached.push(ids);
    },
  };
  const reads = {
    projectTier: async () => "free",
    withContent: async (ids: string[]) => new Set(ids.filter((i) => i !== "empty")),
    storedTokenCounts: async (ids: string[]) =>
      new Map(ids.filter((i) => i in counts).map((i) => [i, counts[i] as number])),
    liveConversation: async () => null,
    listWithFilters: async () => rows,
    summaries: async (ids: string[]) => new Map(ids.map((i) => [i, summaries[i] ?? null])),
  };
  return { d: fakeDeps({ store, reads, limits: "glm-5.3" }), attached };
}

const body = {
  conversation_id: null,
  conversation_ids: null,
  select_all: true,
  project_id: null,
  tag_ids: null,
  verified_only: null,
  search_text: null,
};

describe("add-context budget", () => {
  test("walks the budget once, in order, and reports every skip reason", async () => {
    const half = Math.floor(ROOM * 0.45);
    const { d, attached } = setup(
      "deep_dive",
      { in: 0, stamped: 0, a: half, b: half, c: half, long: ROOM + 1000 },
      [
        { id: "in", participant_name: "In" },
        { id: "stamped", participant_name: "S", is_over_cap: true },
        { id: "empty", participant_name: null },
        { id: "long", participant_name: "Long" },
        { id: "a", participant_name: "A" },
        { id: "b", participant_name: "B" },
        { id: "c", participant_name: "C" },
        { id: "gone", participant_name: "G" },
      ],
    );
    const res = await addContext(d, host, CHAT, body);
    // The retired over-cap stamp never locks: a stamped conversation is added like any other.
    expect(attached).toEqual([["stamped", "a", "b"]]);
    expect(res.added?.map((r) => r.conversation_id)).toEqual(["stamped", "a", "b"]);
    expect(res.skipped?.map((r) => [r.conversation_id, r.reason])).toEqual([
      ["in", "already_in_context"],
      ["empty", "empty"],
      ["long", "too_long"],
      ["c", "context_limit_reached"],
      ["gone", "context_limit_reached"],
    ]);
    expect(res.skipped?.find((r) => r.conversation_id === "empty")?.participant_name).toBe(
      "Unknown",
    );
    expect(res.context_limit_reached).toBe(true);
    expect(res.total_processed).toBe(8);
  });

  test("a chat takes conversations past what fits whole while their summaries still fit", async () => {
    const big = Math.floor(ROOM * 0.6);
    const rows = ["a", "b", "c", "d"].map((id) => ({ id, participant_name: id.toUpperCase() }));
    const sizes = { in: 0, a: big, b: big, c: big, d: big };
    // Whole, only the first fits (the second would make 120% of the room): without summaries the chat is full.
    const bare = setup("deep_dive", sizes, rows);
    const r1 = await addContext(bare.d, host, CHAT, body);
    expect(r1.added?.map((r) => r.conversation_id)).toEqual(["a"]);
    expect(r1.context_limit_reached).toBe(true);
    // With a summary each, all four are taken: a reply reads three of them as summaries.
    const summarized = setup("deep_dive", sizes, rows, {
      a: "A short summary.",
      b: "A short summary.",
      c: "A short summary.",
      d: "A short summary.",
    });
    const r2 = await addContext(summarized.d, host, CHAT, body);
    expect(r2.added?.map((r) => r.conversation_id)).toEqual(["a", "b", "c", "d"]);
    expect(r2.context_limit_reached).toBe(false);
  });

  test("agentic chats skip the budget and never count tokens", async () => {
    const { d, attached } = setup("agentic", {}, [
      { id: "a", participant_name: "A" },
      { id: "b", participant_name: "B" },
    ]);
    const res = await addContext(d, host, CHAT, body);
    expect(attached).toEqual([["a", "b"]]);
    expect(res.context_limit_reached).toBe(false);
  });

  test("option rules", async () => {
    const { d } = setup("deep_dive", {}, []);
    await expect(addContext(d, host, CHAT, { ...body, select_all: null })).rejects.toThrow(
      "One of conversation_id, conversation_ids or select_all is required",
    );
    await expect(addContext(d, host, CHAT, { ...body, conversation_ids: [] })).rejects.toThrow(
      "Only one of conversation_id, conversation_ids or select_all can be provided",
    );
    await expect(addContext(d, host, CHAT, { ...body, project_id: "p2" })).rejects.toThrow(
      "project_id does not match this chat",
    );
    await expect(
      addContext(d, host, CHAT, { ...body, select_all: null, conversation_id: "x" }),
    ).rejects.toThrow("Conversation not found");
  });
});
