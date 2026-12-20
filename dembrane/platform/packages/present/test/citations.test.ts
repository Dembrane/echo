import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { PresentationSources } from "../src/pilot/projection";
import { projectCitations } from "../src/pilot/stakeholders";

function sample(name: string) {
  return JSON.parse(
    readFileSync(new URL(`../../popcorn/static/sample/${name}.json`, import.meta.url), "utf8"),
  );
}
const files = { "stakeholders.json": sample("stakeholders"), "quotes.json": sample("quotes") };
const sources: PresentationSources = {
  conversations: [1, 2, 3, 4, 5].map((i) => ({
    dbId: `t${i}`,
    id: `conversation-${i}`,
    title: null,
    recordedAt: null,
    acceptedText: null,
  })),
  points: [],
};

test("the workshop's three funder relationships share one passage, not three voices", () => {
  const result = projectCitations(files, sources);
  expect(result.conversationCount).toBe(5);
  expect(result.stakeholders).toHaveLength(6);
  expect(result.relations).toHaveLength(10);
  const passage = result.quotes.find((q) => q.text.startsWith("Grants are rent"));
  expect(passage?.conversationId).toBe("conversation-3");
  expect(result.relations.filter((r) => r.quoteIds.includes(passage!.id))).toHaveLength(3);
  const counts = result.relations.map(
    (r) =>
      new Set(result.quotes.filter((q) => r.quoteIds.includes(q.id)).map((q) => q.conversationId))
        .size,
  );
  expect(counts.sort()).toEqual([0, 1, 1, 1, 1, 1, 1, 1, 1, 2]);
  for (const key of ["intensity", "sentiment", "url", "context", "unowned"])
    expect(JSON.stringify(result)).not.toContain(`"${key}"`);
});

test("reversing a pair keeps one cell, and withdrawing a conversation removes its citations", () => {
  const slide = {
    stakeholders: [
      { id: "A", name: "Neighbours" },
      { id: "B", name: "Visitors" },
      { id: "C", name: "Staff", quoteIds: ["gone"] },
    ],
    relations: [
      { between: ["A", "B"], aspects: [{ quoteIds: ["one", "one"] }] },
      { between: ["B", "A"], aspects: [{ quoteIds: ["one", "two"] }] },
      { between: ["C", "B"], aspects: [{ quoteIds: ["gone"] }] },
      { between: ["B", "B"], aspects: [] },
    ],
  };
  const registry = {
    quotes: [
      { id: "one", text: "A new seat", transcript: "t1" },
      { id: "two", text: "A different size", transcript: "t1" },
      { id: "gone", text: "Private", transcript: "withdrawn" },
      { id: "extra", text: "Unused", transcript: "t1" },
    ],
  };
  const input = { "stakeholders.json": slide, "quotes.json": registry };
  const data = projectCitations(input, sources);
  expect(data.stakeholders).toHaveLength(2);
  expect(data.relations).toHaveLength(1);
  expect(data.quotes).toHaveLength(2);
  expect(data.relations[0]?.quoteIds).toHaveLength(2);
  const revised = projectCitations(input, {
    ...sources,
    conversations: sources.conversations.map((c) => ({ ...c, acceptedText: "A correction" })),
  });
  expect(revised.relations).toEqual([]);
  expect(revised.quotes).toEqual([]);
  expect(projectCitations({}, sources).stakeholders).toEqual([]);
});
