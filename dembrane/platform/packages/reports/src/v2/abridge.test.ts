import { expect, test } from "bun:test";
import { abridgedHomes, abridgeTargetWords } from "./abridge";
import type { ReportV2Spec } from "./contract";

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
