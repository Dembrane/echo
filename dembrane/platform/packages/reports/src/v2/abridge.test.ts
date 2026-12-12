import { describe, expect, test } from "bun:test";
import { abridgedHomes, abridgeTargetWords, alignPieces } from "./abridge";
import type { ReportV2Spec } from "./contract";

const transcript =
  "Um, so, I think the last bus, it leaves way too early. Like at eleven! " +
  "Anyway. We measured it: forty people wait at the stop after midnight.";

describe("alignPieces", () => {
  test("keeps the transcript's own characters and marks cuts", () => {
    const out = alignPieces(transcript, [
      "I think the last bus",
      "leaves way too early",
      "forty people wait at the stop",
    ]);
    expect(out).toBe(
      "I think the last bus … leaves way too early. … forty people wait at the stop",
    );
  });

  test("ignores case, punctuation and spacing when matching, and joins adjacent pieces with a space", () => {
    expect(alignPieces(transcript, ["WE MEASURED IT", "forty people"])).toBe(
      "We measured it: forty people",
    );
  });

  test("drops a piece that is not in the transcript or comes before the previous one", () => {
    expect(
      alignPieces(transcript, ["forty people", "the night bus is great", "the last bus"]),
    ).toBe("forty people");
  });

  test("matches whole words only and stops at the word limit", () => {
    expect(alignPieces(transcript, ["ast bus"])).toBe("");
    expect(alignPieces(transcript, ["the last bus", "forty people wait"], 4)).toBe("the last bus");
  });
});

test("abridgeTargetWords is an eighth of the transcript, within 40 to 400 and the report share", () => {
  expect(abridgeTargetWords(8000, 10)).toBe(400);
  expect(abridgeTargetWords(1600, 10)).toBe(200);
  expect(abridgeTargetWords(100, 10)).toBe(40);
  expect(abridgeTargetWords(8000, 400)).toBe(100);
});

test("abridgedHomes puts each conversation in its main theme, or the first chapter without one", () => {
  const spec = {
    themes: [{ id: "t1" }, { id: "t2" }],
    conversations: [
      { id: "c1", primaryThemeId: "t2" },
      { id: "c2", primaryThemeId: "t1" },
      { id: "c3", primaryThemeId: "t9" },
    ],
  } as unknown as ReportV2Spec;
  const homes = abridgedHomes(spec, ["c1", "c2", "c3"], ["ch-intro", "ch-2"]);
  expect([...homes.entries()]).toEqual([
    ["theme:t2", ["c1"]],
    ["theme:t1", ["c2"]],
    ["chapter:ch-intro", ["c3"]],
  ]);
});
