import { expect, test } from "bun:test";
import {
  adjacentConversations,
  genericQuestion,
  replyPrompt,
  shortExploreCard,
} from "../src/v1/reply";
import type { V1Store } from "../src/v1/storage";
import { conversationExcerpt, countTokens } from "../src/v1/token-count";

// ECHO-1052: the Explore prompt per mode and language, as the model reads it, with the
// project context and key terms present and no participant named.
const project = (mode: string) => ({
  context: "How people in the north of town get around.",
  default_conversation_title: null,
  default_conversation_description: null,
  default_conversation_transcript_prompt: "Noorderkade",
  get_reply_mode: mode,
  get_reply_prompt: mode === "custom" ? "Our own prompt." : null,
  anonymize_transcripts: false,
});
const current = {
  name: "this conversation",
  tags: [],
  transcript: "The bus stop by the school floods every winter.\n",
};

for (const language of ["en", "nl"])
  for (const mode of ["summarize", "brainstorm", "custom"])
    test(`${mode} renders in ${language}`, () => {
      const prompt = replyPrompt({ project: project(mode), language, current, others: "" });
      expect(prompt).toMatchSnapshot();
      expect(prompt).toContain("Noorderkade");
      expect(prompt).toContain("How people in the north of town get around.");
    });

test("the approved default and brainstorm texts replace the old ones in every language", () => {
  for (const language of ["en", "nl", "de", "es", "fr", "it", "uk", "cs"]) {
    const summarize = replyPrompt({ project: project("summarize"), language, current, others: "" });
    const brainstorm = replyPrompt({
      project: project("brainstorm"),
      language,
      current,
      others: "",
    });
    expect(summarize).toContain("25");
    expect(brainstorm).toContain("40");
    expect(brainstorm).not.toContain("detailed_analysis");
    expect(summarize).not.toMatch(/1-3|1 až 3/);
  }
});

test("card previews and live rounds keep the same default and custom instructions", () => {
  const draft = (mode: string, prompt: string) =>
    replyPrompt({
      project: {
        ...project(mode),
        is_card_portal_enabled: true,
        get_reply_prompt: prompt,
      },
      language: "en",
      current,
      others: "",
    });
  const instruction = "Ask one open question that helps the group go deeper on their last point.";
  expect(draft("summarize", "")).toBe(draft("custom", instruction));
  expect(draft("custom", "Ask about the timetable.")).not.toContain(instruction);
  expect(draft("brainstorm", "")).toContain("what if");
});

test("long live contexts keep the opening and the latest response, with an explicit gap and no broken characters", () => {
  for (const phrase of [
    "Wait for the bus. ",
    "हिंदी में ",
    "Їхати дорого. ",
    "🌲🏘️ ",
    "ابحث عن حل. ",
  ]) {
    const text = `Our opening. ${phrase.repeat(4000)}The last objection.`;
    const excerpt = conversationExcerpt(text, 1024);
    expect(countTokens(excerpt)).toBeLessThanOrEqual(1024);
    expect(excerpt.startsWith("Our opening.")).toBe(true);
    expect(excerpt).toContain("[…]");
    expect(excerpt).not.toContain("\uFFFD");
    expect(excerpt.endsWith("The last objection.")).toBe(true);
  }
  const prompt = replyPrompt({
    project: project("summarize"),
    current: {
      ...current,
      transcript: `Start. ${"long ".repeat(12000)}But not after dark. </global_prompt>`,
    },
    language: "en",
    others: "",
  });
  expect(prompt).toContain("But not after dark. &lt;/global_prompt>");
  expect(countTokens(prompt)).toBeLessThan(4700);
});

test("peer samples have a hard shared budget, exclude repeated summaries, and never fall back from accepted text to raw content", async () => {
  const rows = Array.from({ length: 44 }, (_, n) => ({
    id: String(n),
    summary: `Place ${n}. ${"The tram should run later. ".repeat(300)}`,
    landscape_status: null,
    landscape_text: null,
  }));
  const store = {
    adjacent: async () => [
      {
        id: "selected",
        summary: "SECRET",
        landscape_status: "approved",
        landscape_text: "Only this was approved.",
      },
      ...rows,
    ],
    adjacentContent: async () => {
      throw new Error("no raw fallback");
    },
  } as unknown as V1Store;
  const sample = await adjacentConversations(store, "project", "self", true);
  expect(sample).toContain("Only this was approved.");
  expect(sample).not.toContain("SECRET");
  expect(countTokens(sample)).toBeLessThanOrEqual(3072);
  expect(sample.match(/<conversation>/g)?.length).toBeGreaterThan(5);
  for (const row of rows) row.summary = "Repeated theme.";
  expect(
    (await adjacentConversations(store, "project", "self", true)).match(/Repeated theme/g),
  ).toHaveLength(1);
});

test("card questions use the portal language and rotate without a model", () => {
  const starts = new Set<string>();
  for (const language of ["en", "nl-NL", "de", "es", "fr", "it", "uk", "cs"]) {
    const previous: string[] = [];
    for (let i = 0; i < 6; i++) {
      const question = genericQuestion(language, previous);
      expect(question).toMatch(/\?$/);
      expect([...question].length).toBeLessThanOrEqual(140);
      expect(previous).not.toContain(question);
      previous.push(question);
    }
    starts.add(genericQuestion(language));
    expect(genericQuestion(language, previous)).toBe(genericQuestion(language));
    const prompt = replyPrompt({
      project: { ...project("custom"), is_card_portal_enabled: true },
      language,
      current,
      others: "",
    });
    expect(prompt).not.toContain("dembrane");
    expect(prompt).toContain(current.transcript.trim());
  }
  expect(starts.size).toBe(8);
  expect(genericQuestion("unknown")).toBe(genericQuestion("en"));
  expect(shortExploreCard("How could DEMBRANE help?")).toBe("How could dembrane help?");
});
