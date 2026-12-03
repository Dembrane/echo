import { expect, test } from "bun:test";
import { DEFAULT_TOPICS, defaultTopicPrompt } from "../src/defaults";
import { newPopcornItem } from "../src/receipt/model";
import { receiptBlockSystem, receiptBlockText, receiptReviseSystem } from "../src/receipt/service";
import { audienceOf, generationInput, keyTermList, revisionSystem, selected } from "../src/service";

// ECHO-1052: the rendered Verify prompts, per built-in topic and language, with the project
// context and key terms present. The snapshots are what the model reads; a change to them is
// a change to what participants get, so it shows up in review.
const project = (language: string) => ({
  id: "p",
  name: "Benches for Lindenwijk",
  language,
  context: "A neighbourhood session about public seating.",
  default_conversation_transcript_prompt: "Lindenpad, Lindenwijk",
  anonymize_transcripts: false,
  template_key: "event",
});

for (const language of ["en", "nl"])
  for (const topic of DEFAULT_TOPICS)
    test(`${topic.key} renders in ${language}`, () => {
      const input = generationInput({
        project: project(language),
        conversationId: "c",
        topicPrompt: defaultTopicPrompt(topic.key, topic.prompt, language) ?? "",
        artifacts: [],
        transcript: "We need more benches along the Lindenpad.",
        audio: [],
      });
      expect(input.system).toMatchSnapshot();
      expect(input.text).toMatchSnapshot();
      expect(input.system).toContain(language === "nl" ? topic.promptNl : topic.prompt);
      expect(input.system).toContain("<key_terms>\nLindenpad, Lindenwijk\n</key_terms>");
      expect(input.system).toContain("A neighbourhood session about public seating.");
      expect(`${input.system}${input.text}`).not.toMatch(/Participant (name|email)/);
    });

test("the revision prompt carries the same reference material", () => {
  const system = revisionSystem({
    project: project("en"),
    transcript: "We need more benches.",
    outcome: "Draft for this table to correct.",
    feedback: "Add shade.",
  });
  expect(system).toMatchSnapshot();
  expect(system).toContain("<key_terms>\nLindenpad, Lindenwijk\n</key_terms>");
});

test("the PII rules point at the key terms that are now supplied", () => {
  const { system } = generationInput({
    project: { ...project("en"), anonymize_transcripts: true },
    conversationId: "c",
    topicPrompt: "x",
    artifacts: [],
    transcript: "t",
    audio: [],
  });
  expect(system).toContain("appears in the key terms in the reference material");
  expect(system).not.toContain("appears in keyterms");
});

test("without context or key terms there is no empty reference block", () => {
  const { system } = generationInput({
    project: { ...project("en"), context: null, default_conversation_transcript_prompt: null },
    conversationId: "c",
    topicPrompt: "x",
    artifacts: [],
    transcript: "t",
    audio: [],
  });
  expect(system).not.toContain("<reference_material>");
});

test("current templates speak to whom their setup records", () => {
  // ECHO-1053 retired event and conversation; the cards say how they are recorded.
  expect(audienceOf("world_cafe")).toBe("table");
  expect(audienceOf("resident_evening")).toBe("table");
  expect(audienceOf("interviews")).toBe("single");
  expect(audienceOf("focus_group")).toBe("single");
  for (const key of ["upload", "blank", "series", "no_such_template"])
    expect([key, audienceOf(key)]).toEqual([key, "neutral"]);
});

test("the first line follows who the draft is for", () => {
  expect(audienceOf("event")).toBe("table");
  expect(audienceOf("conversation")).toBe("single");
  expect(audienceOf(null)).toBe("neutral");
  const first = (template_key: string | null) =>
    generationInput({
      project: { ...project("en"), template_key },
      conversationId: "c",
      topicPrompt: "x",
      artifacts: [],
      transcript: "t",
      audio: [],
    }).system;
  expect(first("conversation")).toContain("First line: 'Draft for you to correct.'");
  expect(first(null)).toContain("First line: 'Draft to correct together.'");
});

test("an edited global topic keeps its own text in every language", () => {
  expect(defaultTopicPrompt("agreements", "Our own text.", "nl")).toBe("Our own text.");
  expect(defaultTopicPrompt("not-a-default", "Custom.", "nl")).toBe("Custom.");
});

test("key terms are listed once each", () => {
  expect(keyTermList(" Lindenpad,lindenpad , Lindenwijk,, ")).toBe("Lindenpad, Lindenwijk");
});

test("nothing selected means the table check alone; a selection is kept", () => {
  const topics = DEFAULT_TOPICS.map((t) => ({ key: t.key }));
  expect(selected(null, topics)).toEqual(["agreements"]);
  expect(selected("", topics)).toEqual(["agreements"]);
  expect(selected("gone-custom-topic", topics)).toEqual(["agreements"]);
  expect(selected("heard, actions", topics)).toEqual(["heard", "actions"]);
});

// ── the receipt's prompts (portal-receipt spec, 3.6) ──────────────────

const blockInput = (block: "title" | "summary" | "demographics" | "popcorns") => ({
  project: project("nl"),
  block,
  tier: "fast" as const,
  prompt: block === "summary" ? "List the agreements." : "",
  kinds: ["need", "idea"] as const,
  fields: [{ key: "age", label: "Leeftijd" }],
  locked: [] as { id: string; phrase: string }[],
  open: [] as { id: string; phrase: string }[],
});

for (const block of ["title", "summary", "demographics", "popcorns"] as const)
  test(`the receipt ${block} prompt renders, in English, answering in the project language`, () => {
    const system = receiptBlockSystem({ ...blockInput(block), kinds: ["need", "idea"] });
    expect(system).toMatchSnapshot();
    expect(system).toContain("Project language: nl");
    expect(system).toContain('JSON field names and the values of "kind" stay in English.');
    expect(system).toContain("<key_terms>\nLindenpad, Lindenwijk\n</key_terms>");
    expect(system).not.toContain("Draft for this table to correct.");
    expect(system).not.toContain("—");
    expect(system).not.toMatch(/Participant (name|email)/);
  });

test("the popcorn prompt lists locked and open popcorns, and says read-aloud is not a moment", () => {
  const first = receiptBlockSystem({ ...blockInput("popcorns"), kinds: ["need"] });
  expect(first).not.toContain("Already checked or on screen");
  expect(first).not.toContain("That speech is not a new moment.");
  expect(first).toContain("Return at most 8 items");
  const later = receiptBlockSystem({
    ...blockInput("popcorns"),
    kinds: ["need"],
    tier: "pro",
    locked: [{ id: "p1", phrase: "Shade" }],
    open: [{ id: "p2", phrase: "Bins" }],
  });
  expect(later).toContain(
    "Already checked or on screen: do not repeat or rephrase these.\n- p1: Shade",
  );
  expect(later).toContain('return it with "replaces" set to its id.\n- p2: Bins');
  expect(later).toContain("That speech is not a new moment.");
  expect(later).not.toContain("Return at most 8 items");
});

test("the rewrite prompt names when the card appeared and each clip's window", () => {
  const system = receiptReviseSystem({
    project: { ...project("en"), anonymize_transcripts: true },
    item: newPopcornItem("p1", { phrase: "Shade", kind: "need", quote: null }, 1, "ai_fast", "t"),
    transcript: "We need more benches along the Lindenpad.",
    feedback: "[2026-12-01T10:01:00.000Z] Make it trees, not roofs.",
    clips: [{ from: "2026-12-01T10:00:30.000Z", until: "2026-12-01T10:01:30.000Z" }],
    cardShownAt: "2026-12-01T10:00:50.000Z",
    kinds: ["need", "idea"],
  });
  expect(system).toMatchSnapshot();
  expect(system).toContain("The card appeared on screen at 2026-12-01T10:00:50.000Z.");
  expect(system).toContain("- from 2026-12-01T10:00:30.000Z to 2026-12-01T10:01:30.000Z");
  expect(system).toContain("need: Shade");
  expect(system).toContain("PII Redaction (MANDATORY)");
});

test("the block text says what audio is attached", () => {
  expect(receiptBlockText("", [])).toBe(
    "Conversation transcript:\nNo transcript available.\n\nAudio attachments: None.",
  );
  expect(receiptBlockText("t", [{ id: "c1", timestamp: "2026-12-01 10:00:00+00" }])).toContain(
    "- chunk_id=c1 timestamp=2026-12-01T10:00:00.000Z",
  );
});
