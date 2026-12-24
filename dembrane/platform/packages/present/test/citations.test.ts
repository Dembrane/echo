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
  expect(result.relations.find((r) => r.label === "the subsidy nobody chose")).toMatchObject({
    intensity: 0.7,
    sentiment: -0.5,
  });
  const uncited = result.relations.find((r) => !r.quoteIds.length);
  expect(uncited).toBeDefined();
  for (const field of ["sentiment", "intensity", "keyword"])
    expect(uncited).not.toHaveProperty(field);
  for (const key of ["detail", "aspects", "url", "context", "unowned"])
    expect(JSON.stringify(result)).not.toContain(`"${key}"`);
});

test("the private slides can annotate a cited pair without changing the heatmap's counts", () => {
  const grid = projectCitations(files, sources);
  const slides = projectCitations(files, sources, "slides");
  expect(slides.quotes).toEqual(grid.quotes);
  expect(slides.relations.map((r) => r.quoteIds)).toEqual(grid.relations.map((r) => r.quoteIds));
  const members = slides.stakeholders.find((s) => s.name === "Individual members");
  expect(members?.role).toContain("Freelancers");
  expect(grid.stakeholders.find((s) => s.id === members?.id)?.role).toBeUndefined();
  const relation = slides.relations.find((r) => r.label === "the subsidy nobody chose");
  expect(relation).toMatchObject({ sentiment: -0.5, intensity: 0.7, unowned: true });
  expect(relation?.aspects?.[0]?.kind).toBe("power");
  for (const aspect of relation?.aspects ?? []) {
    for (const ref of aspect.quoteIds) expect(relation?.quoteIds).toContain(ref);
  }
  for (const key of ["url", "context", "weight", "transcript"])
    expect(JSON.stringify(slides)).not.toContain(`"${key}"`);
});

test("a partial withdrawal removes the interpretation and retains the remaining citation", () => {
  const input = {
    "stakeholders.json": {
      stakeholders: [
        {
          id: "a",
          name: "Riders",
          role: "Removed role",
          quoteIds: ["one", "gone"],
          evidence: { rung: "voiced" },
        },
        { id: "b", name: "Planners" },
      ],
      relations: [
        {
          between: ["a", "b"],
          label: "Removed label",
          keyword: "Removed",
          detail: "Removed detail",
          sentiment: -1,
          intensity: 1,
          unowned: true,
          aspects: [{ kind: "power", note: "Removed note", quoteIds: ["one", "gone"] }],
        },
      ],
    },
    "quotes.json": {
      quotes: [
        { id: "one", text: "Early buses", transcript: "t1" },
        { id: "gone", text: "Removed text", transcript: "withdrawn" },
      ],
    },
  };
  const slide = projectCitations(input, sources, "slides");
  expect(slide.quotes).toHaveLength(1);
  expect(slide.stakeholders[0]?.rung).toBe("unknown");
  expect(slide.relations[0]?.quoteIds).toEqual([slide.quotes[0]!.id]);
  expect(JSON.stringify(slide)).not.toContain("Removed");
  for (const key of ["intensity", "sentiment", "unowned", "aspects", "keyword"])
    expect(slide.relations[0]).not.toHaveProperty(key);
  const grid = projectCitations(input, sources);
  expect(grid.relations[0]?.label).toBe("");
  expect(JSON.stringify(grid)).not.toContain("Removed");
  for (const key of ["keyword", "intensity", "sentiment"])
    expect(grid.relations[0]).not.toHaveProperty(key);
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
