import { describe, expect, test } from "bun:test";
import {
  lintAbridgement,
  numberedPassages,
  planAbridgement,
  selectPassages,
  summarySelection,
} from "../src/abridgement";

describe("abridged transcripts", () => {
  const source =
    "It’s €3.25. We can't pay more.\nA bus at 11:15? Another speaker asked for shelter.";
  test("independent word lint rejects edits, partial words, extra occurrences and reordering", () => {
    for (const bad of [
      "",
      "…",
      "busier",
      "bus bus",
      "pay can't",
      "can",
      "3",
      "3.20",
      "11:30",
      "can't pay less",
      "not more",
    ]) {
      expect(lintAbridgement(source, bad)).toBe(false);
    }
    expect(lintAbridgement(source, "It’s €3.25 … can't pay more … 11:15?")).toBe(true);
    expect(lintAbridgement("École … café Привіт мир مرحبا", "École café мир مرحبا")).toBe(true);
  });
  test("copies original characters, sorts and deduplicates selected passages, marks omissions", () => {
    const plan = planAbridgement(source);
    const result = selectPassages(plan, [4, 3, 1, 1, 999, -1, 2.4]);
    expect(result.text).toBe("It’s €3.25. … A bus at 11:15? Another speaker asked for shelter.");
    expect(result.passages).toEqual([1, 3, 4]);
    expect(planAbridgement(`New ${source}`).key).not.toBe(plan.key);
  });
  test("the prompt is bounded and keeps both ends, with no passage invented outside the sample", () => {
    const plan = planAbridgement(Array.from({ length: 200 }, (_, i) => `Item ${i}.`).join("\n"));
    const offered = numberedPassages(plan, 130);
    expect([...offered.values()].join("\n").length).toBeLessThanOrEqual(130);
    expect(offered.has(1)).toBe(true);
    expect(offered.has(200)).toBe(true);
    expect(
      selectPassages(
        plan,
        plan.passages.map((_, i) => i + 1),
        offered,
      ).passages,
    ).toEqual([...offered.keys()]);
  });
});

test("a summary can select original speech without a second model call or metadata leaking into the summary", () => {
  const plan = planAbridgement("Keep the seats. We disagree. Only under cover.");
  const pair = summarySelection(plan);
  if (!pair) throw new Error("Missing pairing");
  expect(pair.transcript).toContain("[3] Only under cover.");
  expect(pair.split("- Some disagreed.\r\n---PASSAGES---\r\n3, 1,1")).toEqual({
    summary: "- Some disagreed.",
    passages: [1, 3],
  });
  for (const ids of ["1,90000", "1,0", "1,perhaps", "", "1.5", "[1,2]", "2\nA new word"]) {
    expect(pair.split(`Summary\n---PASSAGES---\n${ids}`)).toEqual({
      summary: "Summary",
      passages: [],
    });
  }
  expect(pair.split("Plain summary")).toEqual({ summary: "Plain summary", passages: [] });
  expect(summarySelection(planAbridgement("Many passages. ".repeat(6000)))).toBeNull();
});

test("a summary after filtering offers only original answer IDs", () => {
  const plan = planAbridgement("Great question. We need seats. Forty minutes. We disagree.");
  const pair = summarySelection(plan, "We need seats. We disagree.");
  expect(pair?.transcript).toBe("[2] We need seats.\n[4] We disagree.");
  expect(pair?.split("Text\n---PASSAGES---\n2,4").passages).toEqual([2, 4]);
  expect(pair?.split("Text\n---PASSAGES---\n1,2").passages).toEqual([]);
  expect(summarySelection(plan, "We need seats. Different words.")).toBeNull();
});
