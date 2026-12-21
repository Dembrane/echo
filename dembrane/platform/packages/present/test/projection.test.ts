import { expect, test } from "bun:test";
import {
  type PresentationSources,
  projectResults,
  type RehearsalDeck,
} from "../src/pilot/projection";

const conversation = {
  dbId: "raw",
  id: "opaque",
  title: null,
  recordedAt: null,
  acceptedText: null,
};
const receipt = {
  id: "a",
  conversationId: "opaque",
  phrase: "Keep the benches",
  kind: "idea",
  quote: "Private passage",
  rev: 1,
};
const sources: PresentationSources = { conversations: [conversation], points: [receipt] };

test("language faces follow one visible phrase without translated evidence or internal keys", () => {
  const translated = { language: "nl", text: "Een bank in de schaduw" };
  const original = {
    id: "bench",
    phrase: "A bench in the shade",
    verbatim: true,
    source: { text: "PRIVATE_SOURCE" },
  };
  const read = (item: unknown, hidden = false) =>
    projectResults(
      { ...sources, points: [] },
      {
        files: { "popcorn/raw.json": { revision: 1, items: [item] } },
        hidden: new Set(hidden ? ["bench"] : []),
        matchesAcceptedText: () => false,
      },
      "room",
      true,
    ).points;
  const item = {
    ...original,
    translations: [
      { ...translated, source_key: "PRIVATE" },
      { language: "fr", text: original.phrase },
      { language: "<bad>", text: "PRIVATE" },
      { ...translated, text: "duplicate" },
    ],
  };
  expect(read(item)).toHaveLength(1);
  expect(read(item)[0]?.translations).toEqual([translated]);
  expect(read(item, true)).toHaveLength(0);
  expect(JSON.stringify(read(item))).not.toContain("PRIVATE");
  expect(read(item)[0]?.id).toBe(read(original)[0]?.id);
  expect(read(item)[0]?.revision).not.toBe(read(original)[0]?.revision);
  expect(
    read({ ...original, translation: translated.text, translation_language: "nl" })[0]
      ?.translations,
  ).toEqual([translated]);
});

test("a missing deck needs no default, holds receipts back from the room and still detects edits", () => {
  const read = (input: PresentationSources) => projectResults(input, null, "host", true).points[0]!;
  const point = read(sources);
  expect(point.evidence).toBe("Private passage");
  expect(point.verified).toBe(true);
  expect(point.roomEligible).toBe(false);
  expect(projectResults(sources, null, "room", true).points).toEqual([]);
  for (const changed of [
    { ...sources, conversations: [{ ...conversation, title: "Better seating" }] },
    { ...sources, points: [{ ...receipt, rev: 2 }] },
    { ...sources, points: [{ ...receipt, phrase: "Keep the benches under cover" }] },
  ]) {
    expect(read(changed).revision).not.toEqual(point.revision);
    expect(read(changed).id).toBe(point.id);
  }
  expect(projectResults({ ...sources, points: [] }, null, "room", true).conversations).toEqual([]);
});

test("a dangling or mismatched quote never supplies a passage, and private conditions stay off screen", () => {
  const deck: RehearsalDeck = {
    files: {
      "popcorn/raw.json": {
        revision: 2,
        items: [
          { id: "live", objectId: "original", phrase: receipt.phrase, quoteId: "unrelated" },
          { id: "proposal", phrase: "There is a bench", qualifiers: ["not_implemented"] },
          { id: "first", phrase: "Another idea", source: { text: "Why I think so" } },
        ],
      },
      "quotes.json": { quotes: [{ id: "unrelated", transcript: "other", text: "Other speaker" }] },
    },
    hidden: new Set(["original"]),
    matchesAcceptedText: () => false,
  };
  const host = projectResults(sources, deck, "host", true);
  expect(host.points).toHaveLength(4);
  expect(host.points[1]?.id).toMatch(/^[a-zA-Z0-9_-]{12}$/);
  expect(host.points[1]).toMatchObject({
    origin: "present",
    verified: false,
    evidence: null,
    roomEligible: false,
  });
  expect(host.points[2]?.roomEligible).toBe(false);
  const room = projectResults(sources, deck, "room", true);
  expect(room.points.map((p) => p.phrase)).toEqual([receipt.phrase, "Another idea"]);
  expect(host.points.map((p) => p.number)).toEqual([1, 3, 4, 2]);
  expect(room.points.map((p) => p.number)).toEqual([1, 2]);
  expect(room.points.every((p) => p.evidence === null)).toBe(true);
  expect(projectResults(sources, deck, "room", false).points).toEqual([]);
});

test("a saved selection cannot resolve against orphaned or duplicate items", () => {
  const snapshot = projectResults(
    { ...sources, points: [receipt, receipt, { ...receipt, id: "other", conversationId: "gone" }] },
    null,
    "host",
    true,
  );
  expect(snapshot.points.map((p) => p.id)).toEqual(["a"]);
  expect(snapshot.truncated).toBe(false);
});
