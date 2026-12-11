import { expect, test } from "bun:test";
import type { LanguageModelV4CallOptions, LanguageModelV4Prompt } from "@ai-sdk/provider";
import { fakeModels } from "@dembrane/llm";
import { withPayer } from "@dembrane/observability";
import { renderPrompt } from "@dembrane/prompts";
import { isConversationLocked } from "../src/tiers";
import {
  cleanGeneratedTitle,
  generateConversationTitle,
  generateSummary,
  selectValidTagIds,
} from "../src/v1/llm";
import { buildTranscript, formatConversation, withStatus } from "../src/v1/reply";
import { countTokens } from "../src/v1/token-count";
import fixtures from "./v1-token-fixtures.json";

// Counted by litellm.token_counter(messages=[user text], model="vertex_ai/gemini-3.8-flash").
test.each(fixtures.map((f) => [f.text.slice(0, 30), f] as const))(
  "token count of %p matches litellm",
  (_n, f) => {
    expect(countTokens(f.text)).toBe(f.tokens);
  },
);

test("the retired over-cap stamp never locks, whatever the tier", () => {
  expect(isConversationLocked({ is_over_cap: true }, "free")).toBe(false);
  expect(isConversationLocked({ is_over_cap: true }, "innovator")).toBe(false);
  expect(isConversationLocked({ is_over_cap: true }, null)).toBe(false);
  expect(isConversationLocked({ is_over_cap: false }, "free")).toBe(false);
});

test("a generated title keeps the first candidate as plain text", () => {
  expect(cleanGeneratedTitle("Here are some options:\n1. Late buses\n2. Charging")).toBe(
    "Late buses",
  );
  expect(cleanGeneratedTitle('"Grid delays"')).toBe("Grid delays");
  expect(cleanGeneratedTitle("**Bold title**")).toBe("Bold title");
  expect(cleanGeneratedTitle("  \n ")).toBe("");
  expect(cleanGeneratedTitle("Options:")).toBe("Options:");
});

test("draft tags come only from the vocabulary, deduplicated, at most three", () => {
  const allowed = new Set(["a", "b", "c", "d"]);
  expect(selectValidTagIds('```json\n{"tag_ids": ["a", "x", "a", "b"]}\n```', allowed)).toEqual([
    "a",
    "b",
  ]);
  expect(selectValidTagIds('[{"id": " c "}, "d", "a", "b"]', allowed)).toEqual(["c", "d", "a"]);
  expect(selectValidTagIds('{"tags": ["b"]}', allowed)).toEqual(["b"]);
  expect(selectValidTagIds("not json", allowed)).toEqual([]);
});

test("reply transcripts interleave earlier replies by time", () => {
  const t = buildTranscript(
    [
      { timestamp: "2026-09-01 09:02:00+00", transcript: "second" },
      { timestamp: "2026-09-01 09:00:00+00", transcript: "first" },
      { timestamp: "2026-09-01 09:03:00+00", transcript: null },
    ],
    [{ date_created: "2026-09-01 09:01:00+00", content_text: "echo" }],
  );
  expect(t).toBe("first\n[Assistant Reply at this point in time: echo]\nsecond\n");
  expect(formatConversation({ name: "A", tags: ["x", "y"], transcript: "hi" })).toBe(
    "<conversation>\n\t<name>A</name>\n\t<tags>x, y</tags>\n\t<transcript>hi</transcript>\n</conversation>\n",
  );
});

test("a slow first part is preceded by one high-load event", async () => {
  async function* slow() {
    await Bun.sleep(40);
    yield '0:"a"\n';
    yield '0:"b"\n';
  }
  const out: string[] = [];
  for await (const l of withStatus(slow(), 10)) out.push(l);
  expect(out).toEqual([
    '2:[{"type": "high_load", "message": "High demand. Still working on your request..."}]\n',
    '0:"a"\n',
    '0:"b"\n',
  ]);
  const fast: string[] = [];
  async function* quick() {
    yield "x";
  }
  for await (const l of withStatus(quick(), 1000)) fast.push(l);
  expect(fast).toEqual(["x"]);
});

const DUTCH =
  "De buurt wil een moestuin achter de speeltuin, maar niemand wil de sleutel beheren. " +
  "Ze spraken af dat de gemeente het hek betaalt en dat drie bewoners samen het rooster maken.";
const ENGLISH =
  "The neighbourhood wants a vegetable garden behind the playground, but nobody wants to hold " +
  "the key. They agreed that the council pays for the fence and three residents share the rota.";

const paid = <T>(f: () => Promise<T>) => withPayer({ internal: "test" }, f);

const sent = (o: LanguageModelV4CallOptions | undefined) =>
  (o?.prompt ?? []).map((m) => ({
    role: m.role,
    text:
      typeof m.content === "string"
        ? m.content
        : m.content.map((c) => ("text" in c ? c.text : "")).join(""),
  }));
const userText = (p: LanguageModelV4Prompt) =>
  sent({ prompt: p } as LanguageModelV4CallOptions).at(-1)?.text ?? "";

test("a summary for a fixed language names it before the prompt and again at its end", async () => {
  const calls: LanguageModelV4CallOptions[] = [];
  const out = await paid(() =>
    generateSummary(fakeModels({ text: DUTCH, calls }), "q", "nl-NL", null, [], null),
  );
  expect(out).toBe(DUTCH);
  expect(calls).toHaveLength(1);
  const [system, user] = sent(calls[0]);
  expect(system).toEqual({ role: "system", text: "Always write in Dutch." });
  const template = renderPrompt("generate_conversation_summary", "nl", {
    quote_text_joined: "q",
    project_context: null,
    verified_artifacts: [],
    conversation_title: null,
  });
  expect(user?.text).toBe(
    `Write your answer in Dutch.\n\n${template}\n\nWrite the summary in Dutch, even if the text above is in another language.`,
  );
});

test("a project without a fixed language gets exactly the summary prompt it got before", async () => {
  for (const language of ["multi", null, ""]) {
    const calls: LanguageModelV4CallOptions[] = [];
    await paid(() =>
      generateSummary(fakeModels({ text: DUTCH, calls }), "q", language, null, [], null),
    );
    expect(calls).toHaveLength(1);
    expect(sent(calls[0])).toEqual([
      {
        role: "user",
        text: renderPrompt("generate_conversation_summary", language || "en", {
          quote_text_joined: "q",
          project_context: null,
          verified_artifacts: [],
          conversation_title: null,
        }),
      },
    ]);
  }
});

test("a summary that comes back in another language is rewritten once", async () => {
  const calls: LanguageModelV4CallOptions[] = [];
  const models = fakeModels({
    calls,
    text: (p) => (userText(p).startsWith("Rewrite this summary in English.") ? ENGLISH : DUTCH),
  });
  expect(await paid(() => generateSummary(models, "q", "en", null, [], null))).toBe(ENGLISH);
  expect(calls).toHaveLength(2);
});

test("titles name the project language in words and repeat it, Czech included", async () => {
  const calls: LanguageModelV4CallOptions[] = [];
  await paid(() =>
    generateConversationTitle(fakeModels({ text: "Titulek", calls }), ENGLISH, "cs", [], null),
  );
  const [system, user] = sent(calls[0]);
  expect(system?.text).toBe("Always write in Czech.");
  expect(user?.text).toContain("- The title should be in Czech language");
  expect(
    user?.text.endsWith("Write the title in Czech, even if the text above is in another language."),
  ).toBe(true);
});

test("titles for a project without a fixed language keep the old English prompt", async () => {
  const calls: LanguageModelV4CallOptions[] = [];
  await paid(() =>
    generateConversationTitle(fakeModels({ text: "T", calls }), ENGLISH, "multi", [], null),
  );
  expect(sent(calls[0])).toEqual([
    {
      role: "user",
      text: renderPrompt("generate_conversation_title", "en", {
        summary: ENGLISH,
        language_name: "English",
        existing_titles: [],
        custom_prompt: null,
      }),
    },
  ]);
});
