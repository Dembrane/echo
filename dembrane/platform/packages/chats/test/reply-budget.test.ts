import { describe, expect, test } from "bun:test";
import type { LanguageModelV4CallOptions, LanguageModelV4Prompt } from "@ai-sdk/provider";
import { estimatePrompt, estimateTokens, fakeLanguageModel, limitsOf } from "@dembrane/llm";
import { CHAT_MIN_OUTPUT, CONTEXT_NOTE_PREFIX, MAX_CHAT_MESSAGE_LENGTH } from "../src/budget";
import { pyFloat, renderPrompt } from "../src/prompts/render";
import { fakeDeps, fakeFreeChats, host, P1 } from "./fakes";
import { reply } from "./scoped";

const CHAT = "c3000000-0000-4000-8000-000000000002";

type Stored = { message_from: string; text: string | null };

/** Words that tokenize like ordinary English: about one cl100k token each. */
function prose(words: number, seed: number) {
  const vocab =
    "the people in the neighbourhood said they want more green space safer crossings and a place where young and old can meet after work while the council listens".split(
      " ",
    );
  let s = seed;
  const out: string[] = [];
  for (let i = 0; i < words; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    out.push(vocab[s % vocab.length] as string);
  }
  return out.join(" ");
}

interface Conv {
  id: string;
  name: string;
  transcript: string;
  summary: string | null;
}

function world(opts: { history: Stored[]; conversations?: Conv[]; mode?: string }) {
  const created: Record<string, unknown>[] = [];
  const deleted: string[] = [];
  const conversations = opts.conversations ?? [];
  const store = {
    chat: async () => ({
      id: CHAT,
      name: "Existing",
      chat_mode: opts.mode ?? "deep_dive",
      deleted_at: null,
      is_private: false,
      user_created: null,
      project_id: { id: P1, directus_user_id: null },
      used_conversations: conversations.map((c, i) => ({
        id: i + 1,
        conversation_id: { id: c.id, participant_name: c.name, deleted_at: null },
      })),
    }),
    createMessage: async (v: Record<string, unknown>) => {
      created.push(v);
      return v;
    },
    messages: async () => [
      ...opts.history.map((m, i) => ({
        id: `m${i + 1}`,
        ...m,
        tokens_count: 5,
        used_conversations: [],
      })),
      ...created
        .filter((c) => !deleted.includes(c.id as string))
        .map((c) => ({
          id: c.id,
          message_from: c.from ?? "user",
          text: c.text,
          tokens_count: 5,
          used_conversations: [],
        })),
    ],
    updateMessage: async () => {},
    setChatName: async () => {},
    deleteMessage: async (id: string) => {
      deleted.push(id);
    },
  };
  const reads = {
    projectTier: async () => "changemaker",
    storedTokenCounts: async (ids: string[]) => new Map(ids.map((id) => [id, 100])),
    listByIds: async (ids: string[]) =>
      ids.map((id) => ({
        id,
        participant_name: conversations.find((c) => c.id === id)?.name,
        created_at: "2026-01-01T00:00:00.000Z",
        duration: 3600,
        tags: [],
      })),
    approvedArtifacts: async () => [],
    project: async () => ({ name: "City listening", language: "en", context: "Energy." }),
    transcriptChunks: async (id: string) => [
      { transcript: conversations.find((c) => c.id === id)?.transcript ?? "" },
    ],
    summaries: async (ids: string[]) =>
      new Map(ids.map((id) => [id, conversations.find((c) => c.id === id)?.summary ?? null])),
    appUserEmail: async () => "host@example.com",
  };
  return { store, reads, created, deleted };
}

const ask = (content: string) => ({
  messages: [{ role: "user" as const, content }],
  template_key: null,
});

/** The messages as the model received them, back in the shape the chat built them. */
const textOf = (prompt: LanguageModelV4Prompt): { role: string; content: string }[] =>
  prompt.map((m) => ({
    role: m.role,
    content:
      typeof m.content === "string"
        ? m.content
        : (m.content as { type: string; text?: string }[]).map((p) => p.text ?? "").join(""),
  }));

describe("a reply is sized for the model that answers it", () => {
  test("a normal chat is sent exactly as before: same prompt, no answer limit set", async () => {
    const conv = {
      id: "c1000000-0000-4000-8000-000000000001",
      name: "Resident 1",
      transcript: "We need charging points.",
      summary: "Charging points.",
    };
    const history: Stored[] = [
      { message_from: "user", text: "Earlier question" },
      { message_from: "assistant", text: "Earlier answer" },
    ];
    const w = world({ history, conversations: [conv] });
    const calls: LanguageModelV4CallOptions[] = [];
    const d = fakeDeps({
      store: w.store,
      reads: w.reads,
      limits: "glm-5.3",
      model: fakeLanguageModel({ stream: ["ok"], calls }),
    });
    const res = await reply(d, host, CHAT, ask("What now?"), "data", "en");
    expect(await res.text()).toBe('0:"ok"\n');
    // What the old builder sent: three system messages, then the turns.
    const expected = [
      { role: "system", content: renderPrompt("system_chat", "en", { is_overview_mode: false }) },
      {
        role: "system",
        content: renderPrompt("context_project", "en", {
          project_context: "name: City listening\nlanguage: en\ncontext: Energy.",
        }),
      },
      {
        role: "system",
        content: renderPrompt("context_conversations", "en", {
          conversations: [
            {
              name: "Resident 1",
              tags: "",
              created_at: "2026-01-01T00:00:00.000Z",
              duration: pyFloat(3600),
              transcript: "We need charging points.",
              artifacts: [],
            },
          ],
          is_overview_mode: false,
        }),
      },
      { role: "user", content: "Earlier question" },
      { role: "assistant", content: "Earlier answer" },
      { role: "user", content: "What now?" },
    ];
    expect(textOf(calls[0]?.prompt ?? [])).toEqual(expected);
    expect(calls[0]?.maxOutputTokens).toBeUndefined();
    expect(w.created.filter((c) => c.from === "dembrane")).toEqual([]);
  });

  test("the failing chat of 11 Dec: oldest messages left out, the reply arrives, the host is told", async () => {
    // Its shape from production: 310 questions and 310 answers, about 264k tokens in all.
    const history: Stored[] = Array.from({ length: 620 }, (_, i) => ({
      message_from: i % 2 ? "assistant" : "user",
      text: `${i}: ${prose(i % 2 ? 600 : 250, i)}`,
    }));
    const w = world({ history, conversations: [] });
    const calls: LanguageModelV4CallOptions[] = [];
    const d = fakeDeps({
      store: w.store,
      reads: w.reads,
      limits: "glm-5.3",
      model: fakeLanguageModel({ stream: ["Answer"], calls }),
    });
    const before = estimatePrompt(
      history.map((m) => ({
        role: m.message_from as "user",
        content: [{ type: "text" as const, text: m.text ?? "" }],
      })),
    );
    expect(before).toBeGreaterThan(262_144);
    const res = await reply(d, host, CHAT, ask("What did people say most?"), "data", "en");
    expect(await res.text()).toBe('0:"Answer"\n');
    const sent = calls[0] as LanguageModelV4CallOptions;
    const input = estimatePrompt(sent.prompt, undefined, limitsOf("glm-5.3").tokenRatio);
    const output = sent.maxOutputTokens ?? 16_384;
    expect(input + output).toBeLessThanOrEqual(limitsOf("glm-5.3").maxTotal);
    expect(output).toBeGreaterThanOrEqual(CHAT_MIN_OUTPUT);
    const turns = textOf(sent.prompt).filter((m) => m.role !== "system");
    // The newest turns, whole and in order, ending with the new question.
    expect(turns.at(-1)?.content).toBe("What did people say most?");
    expect(turns.at(-2)?.content).toBe(history.at(-1)?.text ?? "");
    expect(turns[0]?.role).toBe("user");
    const first = Number(turns[0]?.content.split(":")[0]);
    expect(turns.length - 1).toBe(620 - first);
    const notes = w.created.filter((c) => c.from === "dembrane");
    expect(notes).toEqual([
      expect.objectContaining({
        text: `${CONTEXT_NOTE_PREFIX}summarized=0,omitted=0,earlier=${first}`,
      }),
    ]);
  });

  test("too many transcripts: the longest are read as summaries and the model is told", async () => {
    const conversations: Conv[] = [70_000, 150_000, 60_000].map((words, i) => ({
      id: `c1000000-0000-4000-8000-00000000000${i + 1}`,
      name: `Resident ${i + 1}`,
      transcript: prose(words, i + 7),
      summary: `Resident ${i + 1} wants more green space.`,
    }));
    const w = world({ history: [], conversations });
    const calls: LanguageModelV4CallOptions[] = [];
    const d = fakeDeps({
      store: w.store,
      reads: w.reads,
      limits: "glm-5.3",
      model: fakeLanguageModel({ stream: ["Answer"], calls }),
    });
    const res = await reply(d, host, CHAT, ask("Compare them."), "data", "en");
    expect(await res.text()).toBe('0:"Answer"\n');
    const sent = calls[0] as LanguageModelV4CallOptions;
    expect(estimatePrompt(sent.prompt) + (sent.maxOutputTokens ?? 16_384)).toBeLessThanOrEqual(
      262_144,
    );
    const context = textOf(sent.prompt)[2]?.content ?? "";
    expect(context).toContain("<summary>\n   Resident 2 wants more green space.");
    expect(context).toContain("given as summaries in <summary> tags");
    expect(context).toContain(conversations[0]?.transcript ?? "x");
    expect(context).toContain(conversations[2]?.transcript ?? "x");
    expect(w.created.find((c) => c.from === "dembrane")?.text).toBe(
      `${CONTEXT_NOTE_PREFIX}summarized=1,omitted=0,earlier=0`,
    );
  });

  test("a model's own estimate keeps a transcript whole that the plain estimate would cut", async () => {
    // About 255k tokens by the estimate that holds for every model; glm-5.3 counts fewer (its
    // tokenRatio), qwen3.5 has the same window and no ratio.
    const conversations: Conv[] = [0, 1, 2].map((i) => ({
      id: `c1000000-0000-4000-8000-00000000000${i + 1}`,
      name: `Resident ${i + 1}`,
      transcript: prose(76_000, i + 3),
      summary: `Resident ${i + 1} wants more green space.`,
    }));
    const room = limitsOf("glm-5.3").maxTotal - 16_384;
    const plain = conversations.reduce((n, c) => n + estimateTokens(c.transcript), 0);
    const own = conversations.reduce(
      (n, c) => n + estimateTokens(c.transcript, limitsOf("glm-5.3").tokenRatio),
      0,
    );
    expect(plain).toBeGreaterThan(room);
    expect(own).toBeLessThan(room - 5_000);
    const sendTo = async (limits: string) => {
      const w = world({ history: [], conversations });
      const calls: LanguageModelV4CallOptions[] = [];
      const d = fakeDeps({
        store: w.store,
        reads: w.reads,
        limits,
        model: fakeLanguageModel({ stream: ["Answer"], calls }),
      });
      await (await reply(d, host, CHAT, ask("Compare them."), "data", "en")).text();
      const sent = calls[0] as LanguageModelV4CallOptions;
      return {
        context: textOf(sent.prompt)[2]?.content ?? "",
        note: w.created.find((c) => c.from === "dembrane")?.text,
        input: estimatePrompt(sent.prompt, undefined, limitsOf(limits).tokenRatio),
        output: sent.maxOutputTokens ?? 16_384,
      };
    };
    const glm = await sendTo("glm-5.3");
    for (const c of conversations) expect(glm.context).toContain(c.transcript);
    expect(glm.note).toBeUndefined();
    expect(glm.input + glm.output).toBeLessThanOrEqual(limitsOf("glm-5.3").maxTotal);
    const qwen = await sendTo("qwen3.5-397b-a17b");
    expect(qwen.context).toContain("<summary>");
    expect(qwen.note).toBe(`${CONTEXT_NOTE_PREFIX}summarized=1,omitted=0,earlier=0`);
    expect(qwen.input + qwen.output).toBeLessThanOrEqual(limitsOf("qwen3.5-397b-a17b").maxTotal);
  });

  test("on Gemini, with its million tokens, the same long chat is sent whole", async () => {
    const history: Stored[] = Array.from({ length: 620 }, (_, i) => ({
      message_from: i % 2 ? "assistant" : "user",
      text: `${i}: ${prose(i % 2 ? 600 : 250, i)}`,
    }));
    const w = world({ history, conversations: [] });
    const calls: LanguageModelV4CallOptions[] = [];
    const d = fakeDeps({
      store: w.store,
      reads: w.reads,
      limits: "gemini-3.8-flash",
      model: fakeLanguageModel({ stream: ["Answer"], calls }),
    });
    await (await reply(d, host, CHAT, ask("And now?"), "data", "en")).text();
    expect(textOf(calls[0]?.prompt ?? []).filter((m) => m.role !== "system")).toHaveLength(621);
    expect(calls[0]?.maxOutputTokens).toBeUndefined();
    expect(w.created.filter((c) => c.from === "dembrane")).toEqual([]);
  });

  test("a message over the limit is refused before anything is stored or sent", async () => {
    const w = world({ history: [] });
    const calls: LanguageModelV4CallOptions[] = [];
    const free = fakeFreeChats(w.store);
    const d = fakeDeps({
      store: w.store,
      reads: w.reads,
      limits: "glm-5.3",
      freeChats: free,
      model: fakeLanguageModel({ stream: ["x"], calls }),
    });
    const err = await reply(
      d,
      host,
      CHAT,
      ask("a".repeat(MAX_CHAT_MESSAGE_LENGTH + 1)),
      "data",
      "en",
    )
      .then(() => null)
      .catch((e) => e);
    expect(err?.code).toBe("chat.message_too_long");
    expect(err?.status).toBe(400);
    expect(w.created).toEqual([]);
    expect(calls).toEqual([]);
    // At the limit is fine.
    await (
      await reply(d, host, CHAT, ask("a".repeat(MAX_CHAT_MESSAGE_LENGTH)), "data", "en")
    ).text();
    expect(calls).toHaveLength(1);
  });

  test("a failed reply after a cut removes the note with the host's message", async () => {
    const history: Stored[] = Array.from({ length: 620 }, (_, i) => ({
      message_from: i % 2 ? "assistant" : "user",
      text: `${i}: ${prose(i % 2 ? 600 : 250, i)}`,
    }));
    const w = world({ history, conversations: [] });
    const d = fakeDeps({
      store: w.store,
      reads: w.reads,
      limits: "glm-5.3",
      model: fakeLanguageModel({ fail: Object.assign(new Error("boom"), { isRetryable: false }) }),
    });
    const res = await reply(d, host, CHAT, ask("Hi"), "data", "en");
    expect(await res.text()).toContain("3:");
    const note = w.created.find((c) => c.from === "dembrane");
    expect(note).toBeDefined();
    expect(w.deleted).toContain(note?.id as string);
  });
});
