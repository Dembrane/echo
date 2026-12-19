import { expect, test } from "bun:test";
import { DEFAULT_TOPICS, defaultTopicPrompt } from "../src/defaults";
import { SUPERSEDED_PROMPTS } from "../src/previous-defaults";
import {
  newDemographicsItem,
  newPopcornItem,
  newSummaryItem,
  RECEIPT_KINDS,
} from "../src/receipt/model";
import {
  focusOf,
  receiptBlockSystem,
  receiptBlockText,
  receiptReviseSystem,
} from "../src/receipt/service";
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

test("a stored superseded prompt reads as the current text: Dutch for nl, English otherwise", () => {
  for (const [key, olds] of Object.entries(SUPERSEDED_PROMPTS)) {
    const topic = DEFAULT_TOPICS.find((t) => t.key === key);
    if (!topic) throw new Error(`no default topic ${key}`);
    for (const old of olds) {
      expect(old).not.toBe(topic.prompt);
      expect(defaultTopicPrompt(key, old, "nl")).toBe(topic.promptNl);
      expect(defaultTopicPrompt(key, old, "nl-NL")).toBe(topic.promptNl);
      expect(defaultTopicPrompt(key, old, "en")).toBe(topic.prompt);
      expect(defaultTopicPrompt(key, old, null)).toBe(topic.prompt);
    }
  }
  expect(Object.keys(SUPERSEDED_PROMPTS).sort()).toEqual(
    ["actions", "agreements", "disagreements", "heard", "moments", "truths"].sort(),
  );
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

const FOCUS = [
  { label: "Table check", prompt: "List the agreements." },
  { label: "Differences", prompt: "List where views stayed different." },
];

const blockInput = (block: "title" | "summary" | "demographics" | "popcorns") => ({
  project: project("nl"),
  block,
  tier: "fast" as const,
  prompt: "",
  focus: block === "summary" ? FOCUS : [],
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
    if (block === "title") {
      expect(system).toContain("Name the specific issue or proposed change in one short phrase.");
      expect(system).toContain("Keep proposals tentative.");
      expect(system).toContain("Use one plain line of at most 60 characters.");
      expect(system).not.toContain("check card by card");
      expect(system).not.toContain("When referring to the platform");
      expect(system).not.toContain("JSON field names");
    } else {
      expect(system).toContain('JSON field names and the values of "kind" stay in English.');
    }
    expect(system).toContain("<key_terms>\nLindenpad, Lindenwijk\n</key_terms>");
    expect(system).not.toContain("Draft for this table to correct.");
    expect(system).not.toContain("—");
    expect(system).not.toMatch(/Participant (name|email)/);
  });

test("the popcorn prompt lists locked and open popcorns, and says read-aloud is not a popcorn", () => {
  const first = receiptBlockSystem({ ...blockInput("popcorns"), kinds: ["need"] });
  expect(first).not.toContain("Already checked or on screen");
  expect(first).not.toContain("That speech is not a new popcorn.");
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
  expect(later).toContain("That speech is not a new popcorn.");
  expect(later).not.toContain("Return at most 8 items");
  expect(later).toContain("cover only part of the conversation");
  expect(later).toContain("one popcorn for every distinct point made, up to 40");
});

test("the popcorn prompt defines every kind the template allows, and only those", () => {
  const all = receiptBlockSystem({ ...blockInput("popcorns"), kinds: [...RECEIPT_KINDS] });
  for (const kind of RECEIPT_KINDS) expect(all).toMatch(new RegExp(`\\n  - ${kind}: \\S`));
  const two = receiptBlockSystem({ ...blockInput("popcorns"), kinds: ["need", "idea"] });
  expect(two).not.toContain("  - decision:");
});

test("no receipt prompt assumes a group or asks for a line that nobody disagreed", () => {
  const revise = (block: "title" | "summary" | "popcorn") =>
    receiptReviseSystem({
      project: project("en"),
      item:
        block === "popcorn"
          ? newPopcornItem("p1", { phrase: "Shade", kind: "need", quote: null }, 1, "ai_fast", "t")
          : newSummaryItem("summary", "", "Summary", "- Shade.", "ai_fast", "t"),
      transcript: "t",
      feedback: "f",
      clips: [],
      cardShownAt: "2026-12-01T10:00:50.000Z",
      kinds: ["need"],
    });
  const rendered = [
    ...(["title", "summary", "demographics", "popcorns"] as const).map((b) =>
      receiptBlockSystem(blockInput(b)),
    ),
    revise("summary"),
    revise("popcorn"),
  ];
  for (const text of rendered)
    for (const banned of [
      "this group",
      "suggested by some",
      "Nobody clearly disagreed",
      "'one person' or 'some'",
    ])
      expect([banned, text.includes(banned)]).toEqual([banned, false]);
});

test("a popcorn phrase is the thing itself, with no attribution in front", () => {
  const system = receiptBlockSystem(blockInput("popcorns"));
  expect(system).toContain("Task: popcorns from the conversation.");
  expect(system).toContain('no "One person suggests"');
  expect(system).not.toMatch(/\bmoments?\b/);
});

test("the summary is one list that names each focus once, not one section per topic", () => {
  const system = receiptBlockSystem(blockInput("summary"));
  expect(system).toContain("Task: one summary of this conversation, as a markdown list.");
  for (const f of FOCUS) {
    expect(system.split(f.label).length - 1).toBe(1);
    expect(system).toContain(`- ${f.label}: ${f.prompt}`);
  }
  const bare = receiptBlockSystem({ ...blockInput("summary"), focus: [] });
  expect(bare).not.toContain("Focus on these topics");
});

test("receipt topics guide one summary and preserve edited instructions", () => {
  const topics = DEFAULT_TOPICS.map(({ key, prompt, labels, icon, sort }) => ({
    key,
    prompt,
    icon,
    sort,
    is_custom: false,
    translations: { "en-US": { label: labels["en-US"] }, "nl-NL": { label: labels["nl-NL"] } },
  }));
  const table = topics.find((topic) => topic.key === "agreements");
  if (!table) throw new Error("Missing table check");
  const focus = focusOf(topics, ["agreements"], "nl");
  expect(focus[0]?.label).toBe("Tafelcheck");
  const system = receiptBlockSystem({ ...blockInput("summary"), focus });
  expect(system).toContain("Preserve explicit counts");
  expect(system).toContain("Keep an objection with its condition");
  expect(system).not.toMatch(/Also heard:|Ook gehoord:|3 to 5 main points/);
  const own = { ...table, prompt: "Keep both proposals." };
  for (const topic of [own, { ...table, is_custom: true }]) {
    expect(focusOf([topic], ["agreements"], "nl")[0]?.prompt).toBe(topic.prompt);
  }
});

test("the summary asks for left-out points after a mark, and a rewrite can move one in", () => {
  expect(receiptBlockSystem(blockInput("summary"))).toContain("a line with only ---LEFT_OUT---");
  const system = receiptReviseSystem({
    project: project("en"),
    item: newSummaryItem("summary", "", "Summary", "- Shade.", "ai_fast", "t", ["Parking"]),
    transcript: "t",
    feedback: "f",
    clips: [],
    cardShownAt: "2026-12-01T10:00:50.000Z",
    kinds: ["need"],
  });
  expect(system).toContain("- Shade.\n---LEFT_OUT---\n- Parking");
  expect(system).toContain("add it to the list and take it out of the left-out points");
});

test("who took part fills every field answered anywhere, short answers included", () => {
  expect(receiptBlockSystem(blockInput("demographics"))).toContain(
    "Fill every field someone answered anywhere in the conversation",
  );
  const system = receiptReviseSystem({
    project: project("en"),
    item: newDemographicsItem([{ key: "budget", label: "Budget", value: "" }], "ai_fast", "t"),
    transcript: "t",
    feedback: "f",
    clips: [],
    cardShownAt: "2026-12-01T10:00:50.000Z",
    kinds: ["need"],
  });
  expect(system).toContain("For this card the transcript counts too");
  expect(system).toContain("Transcript, a source for the values on this card:");
  expect(system).not.toContain("Transcript, for context only:");
  expect(system).toContain('"Something else"');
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

test("a draft, a full pass and a correction apply the same evidence tests for commitments and objections", () => {
  const kinds = [...RECEIPT_KINDS];
  const base = { ...blockInput("popcorns"), kinds };
  const fast = receiptBlockSystem(base);
  const pro = receiptBlockSystem({ ...base, tier: "pro" });
  const correction = receiptReviseSystem({
    project: project("en"),
    item: newPopcornItem(
      "p1",
      { phrase: "Review crossings", kind: "idea", quote: null },
      1,
      "ai_fast",
      "t",
    ),
    transcript: "We should review crossings.",
    feedback: "This is an idea.",
    clips: [],
    cardShownAt: "2026-12-01T10:00:50.000Z",
    kinds,
  });
  for (const text of [fast, pro, correction]) {
    expect(text).toContain("Require words confirming the choice");
    expect(text).toContain("Keep the target and the reason or harm");
    expect(text).toContain("An unassigned wish is still an idea");
  }
  expect(fast).toContain("Repetition and speaking time do not raise this score");
  expect(pro).toContain("whole transcript");
  expect(correction).toContain("Preserve uncertainty");
  expect(receiptBlockSystem(blockInput("summary"))).toContain("even when mentioned once");
});

test("receipt titles and summaries lead with substance and ask for the requested number of points", () => {
  expect(receiptBlockSystem(blockInput("title"))).toContain("Omit card numbers");
  const summary = receiptBlockSystem(blockInput("summary"));
  expect(summary).toContain("at most 80 words");
  expect(summary).toContain("the actual obstacle or solution");
  const prompt = receiptReviseSystem({
    project: project("en"),
    item: newSummaryItem("summary", "", "Summary", "- Shade.", "ai_fast", "t"),
    transcript: "Shade was proposed. We did not decide. A canopy could obstruct the view.",
    feedback: "Cut it to two short points. Keep the objection.",
    clips: [],
    cardShownAt: "2026-12-01T10:00:50.000Z",
    kinds: ["need"],
  });
  expect(prompt).toContain("Cut it to two short points. Keep the objection.");
  expect(prompt).toContain("Keep a proposal and its decision status on the same line");
  expect(prompt).toContain("Never exceed a requested number");
  expect(prompt).not.toContain("An edit changes only the claim it addresses");
  expect(prompt).toContain("Never include editing directions");
  expect(prompt).toContain("keeping material objections");
  expect(prompt).toContain("Never copy an earlier draft");
});
