import { describe, expect, test } from "bun:test";
import conversations from "../fixtures/front-door/conversations.json";
import project from "../fixtures/front-door/project.json";
import { approvedReceipt, FRONT_DOOR } from "../src/front-door";

const KINDS = [
  "need",
  "observation",
  "distinction",
  "practice",
  "idea",
  "objection",
  "question",
  "decision",
  "todo",
];

const everything = [
  project.project,
  project.description,
  project.goal,
  project.context,
  ...conversations.flatMap((c) => [
    c.name,
    c.title,
    c.summary,
    ...c.chunks,
    ...c.popcorns.flatMap((p) => [p.phrase, p.quote]),
  ]),
].join("\n");

describe("the front door fixture", () => {
  test("twelve conversations and 36 to 44 Popcorns of all nine kinds", () => {
    expect(conversations).toHaveLength(12);
    expect(new Set(conversations.map((c) => c.key)).size).toBe(12);
    expect(FRONT_DOOR.popcorns).toBeGreaterThanOrEqual(36);
    expect(FRONT_DOOR.popcorns).toBeLessThanOrEqual(44);
    expect(new Set(conversations.flatMap((c) => c.popcorns.map((p) => p.kind)))).toEqual(
      new Set(KINDS),
    );
  });

  test("every Popcorn fits the room and quotes its own transcript", () => {
    for (const c of conversations) {
      const transcript = c.chunks.join("\n");
      for (const p of c.popcorns) {
        expect(KINDS).toContain(p.kind);
        expect(p.phrase.split(/\s+/).length).toBeLessThanOrEqual(21);
        expect(transcript).toContain(p.quote);
      }
      expect([...c.title].length).toBeLessThanOrEqual(60);
      expect(c.days_ago).toBeGreaterThanOrEqual(1);
      expect(c.days_ago).toBeLessThanOrEqual(14);
    }
  });

  test("the description asks three numbered questions", () => {
    const questions = project.description.split("\n").filter((l) => /^\d\. .+\?$/.test(l));
    expect(questions.map((q) => q.slice(0, 2))).toEqual(["1.", "2.", "3."]);
  });

  test("dembrane in lowercase, no em dashes", () => {
    expect(everything).not.toContain("—");
    expect(everything).not.toMatch(/Dembrane/);
  });

  test("a receipt holds approved title, summary and Popcorns, rendered as verify renders it", () => {
    const c = conversations[0] as (typeof conversations)[number];
    const { receipt, content, approved_at } = approvedReceipt(c, Date.parse("2026-11-20T09:00Z"));
    expect(receipt.items.map((i) => i.id)).toEqual(["title", "summary", "p1", "p2", "p3", "p4"]);
    expect(receipt.items.every((i) => i.status === "approved" && i.rev === 1)).toBe(true);
    expect(receipt.next_popcorn).toBe(5);
    expect(approved_at).toBe(receipt.unlocked_at);
    expect(content).toBe(
      [
        `# ${c.title}`,
        `## Summary\n\n${c.summary}`,
        "## Popcorns",
        c.popcorns
          .map((p, i) => `- **${["Observation", "Need", "Practice", "To do"][i]}:** ${p.phrase}`)
          .join("\n"),
      ].join("\n\n"),
    );
  });
});
