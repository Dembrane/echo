import { expect, test } from "bun:test";
import {
  approvedMapForAsk,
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

test("Ask gets only approved point text in focus, using the same numbers and revisions as Map", () => {
  const project = {
    conversations: [
      conversation,
      { ...conversation, id: "second", dbId: "second-db", title: "A private conversation title" },
    ],
    points: [
      receipt,
      { ...receipt, id: "other", conversationId: "second", phrase: "Save the shelter" },
    ],
  };
  const map = projectResults(project, null, "host", false);
  expect(approvedMapForAsk(project, new Set(["second-db"]))).toEqual({
    truncated: false,
    points: [
      {
        conversation: 2,
        id: "other",
        kind: "idea",
        phrase: "Save the shelter",
        revision: map.points[1]?.revision ?? "",
      },
    ],
  });
  expect(approvedMapForAsk(project, new Set()).points).toEqual([]);
  expect(approvedMapForAsk(project, null).points).toHaveLength(2);
});

test("the first approved title or summary plays as a conversation, never as a made-up point", () => {
  const deck: RehearsalDeck = {
    files: {},
    beforeFirstPhrase: true,
    opening: true,
    hidden: new Set(),
    matchesAcceptedText: () => true,
  };
  const ready = {
    conversations: [
      conversation,
      { ...conversation, id: "two", title: "Where to wait", textIds: ["title-ref"] },
      {
        ...conversation,
        id: "three",
        summary: "The evening bus needs a stop.",
        recordedAt: "2026-10-12T10:00:00Z",
      },
    ],
    points: [],
  };
  const host = projectResults(ready, deck, "host", true);
  expect(host.points).toEqual([]);
  expect(host.awaiting).toBeUndefined();
  expect(host.canOpenConversations).toBe(true);
  expect(host.conversations.map((c) => c.number)).toEqual([2, 3]);
  expect(projectResults(ready, null, "host", false).conversations).toEqual(host.conversations);
  expect(projectResults(ready, deck, "room", true).conversations).toEqual([]);
  const audience = projectResults(ready, deck, "room", true, true);
  expect(audience.conversations).toEqual([
    { id: "two", title: "Where to wait", recordedAt: null, number: 2 },
    {
      id: "three",
      title: null,
      summary: "The evening bus needs a stop.",
      recordedAt: "2026-10-12",
      number: 3,
    },
  ]);
  expect(projectResults(ready, null, "room", true, true).conversations).toEqual([]);
  expect(projectResults(ready, deck, "room", false, true).conversations).toEqual([]);
  const mixed = projectResults({ ...ready, points: [receipt] }, deck, "host", true);
  expect(mixed.points).toHaveLength(1);
  expect(mixed.conversations.map((c) => c.number)).toEqual([1, 2, 3]);
  expect(mixed.canOpenConversations).toBeUndefined();
  expect(mixed.conversations[2]?.revision).toBe(host.conversations[1]?.revision);
  expect(
    projectResults({ ...ready, points: [receipt] }, deck, "room", true, true).conversations,
  ).toEqual([{ id: "opaque", title: null, recordedAt: null, number: 1 }]);
  deck.hidden.add("title-ref");
  expect(projectResults(ready, deck, "host", true).canOpenConversations).toBeUndefined();
  expect(projectResults(ready, deck, "room", true, true).conversations).toEqual([]);
});

test("the live opening describes activity to the host without disclosing counts to the room", () => {
  const deck: RehearsalDeck = {
    files: { "session.json": { waiting: { recording: 11, being_read: 2 } } },
    opening: true,
    hidden: new Set(),
    matchesAcceptedText: () => true,
  };
  const empty = { ...sources, points: [] };
  expect(projectResults(empty, deck, "host", true).awaiting).toBe("reading");
  expect(projectResults(empty, deck, "host", false).awaiting).toBeUndefined();
  expect(projectResults(empty, deck, "room", true)).toEqual({
    audience: "room",
    awaiting: "first",
    conversations: [],
    points: [],
    truncated: false,
  });
  expect(projectResults(sources, deck, "room", true).awaiting).toBeUndefined();
  expect(projectResults(empty, null, "room", true).awaiting).toBeUndefined();
});

test("precise point and conversation times never reach the room or change its references", () => {
  const deck: RehearsalDeck = {
    files: {
      "session.json": { transcripts: [{ id: "raw", duration: 123.5, label: "PRIVATE" }] },
      "popcorn/raw.json": {
        items: [
          { id: "p1", phrase: "Open the hall", at: "2026-03-15T10:52:00+02:00" },
          { id: "p2", phrase: "Every Sunday", at: "PRIVATE" },
        ],
      },
    },
    hidden: new Set(),
    matchesAcceptedText: () => true,
  };
  const host = projectResults(sources, deck, "host", true);
  const room = projectResults(sources, deck, "room", true);
  expect(host.conversations[0]?.durationSeconds).toBe(123.5);
  expect(host.points[1]?.spokenAt).toBe("2026-03-15T08:52:00.000Z");
  expect(host.points[2]?.spokenAt).toBeUndefined();
  expect(JSON.stringify(room)).not.toMatch(/PRIVATE|spokenAt|durationSeconds|08:52/);
  expect(room.points.map((p) => p.revision)).toEqual(host.points.map((p) => p.revision));
});

test("the question-form flag applies only to live phrases and only once", () => {
  const deck: RehearsalDeck = {
    files: {
      "popcorn/raw.json": {
        items: [
          {
            id: "why",
            phrase: "Why now",
            question: true,
            translations: [{ language: "nl", text: "Waarom nu" }],
          },
          { id: "when", phrase: "When?", question: true },
          { id: "where", phrase: "أين؟", question: true },
          { id: "what", phrase: "We wonder what happens next", kind: "question" },
        ],
      },
    },
    hidden: new Set(),
    matchesAcceptedText: () => true,
  };
  const { points } = projectResults(sources, deck, "room", true);
  expect(points.map((p) => p.phrase)).toEqual([
    receipt.phrase,
    "Why now?",
    "When?",
    "أين؟",
    "We wonder what happens next",
  ]);
  expect(points[1]?.translations?.[0]?.text).toBe("Waarom nu?");
});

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
  expect(host.points[0]?.possibleSource).toBeUndefined();
  expect(host.points[3]).toMatchObject({ evidence: "Why I think so", possibleSource: true });
  const room = projectResults(sources, deck, "room", true);
  expect(room.points.every((p) => !("possibleSource" in p))).toBe(true);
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
