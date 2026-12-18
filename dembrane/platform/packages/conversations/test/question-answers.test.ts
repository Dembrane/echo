import { describe, expect, test } from "bun:test";
import {
  answerClips,
  questionRemarks,
  questionWindows,
  shownReplies,
} from "../src/question-answers";

const stamp = (second: number) => new Date(Date.UTC(2026, 1, 1, 0, 0, second)).toISOString();
const event = (at: number, event_id: string, payload: object) => ({
  event_id,
  occurred_at: stamp(at),
  payload,
});
const host = (host_id: string, kind = "question") => ({
  source: "host",
  type: "explore",
  text: "What matters?",
  host_id,
  kind,
  feedback_disclosed: true,
});
const left = (visit: string) => ({ type: "left", visit });
const clip = (at: number, transcript: string | null) => ({ timestamp: stamp(at), transcript });
describe("only remarks on the prompt", () => {
  test("counts spontaneous comments and preserves the actual answers", () => {
    expect(
      questionRemarks("Oh, that’s a really good question, keep route 14. Great question!"),
    ).toEqual({ signals: ["positive"], text: "keep route 14." });
    expect(questionRemarks("Didn't we just answer that? One of us disagrees.")).toEqual({
      signals: ["repetitive"],
      text: "One of us disagrees.",
    });
    expect(questionRemarks("What does that even mean?")).toEqual({
      signals: ["unclear"],
      text: "",
    });
    expect(questionRemarks("That's a bit personal. I prefer not to say.")).toEqual({
      signals: ["intrusive"],
      text: "I prefer not to say.",
    });
    expect(questionRemarks("That's irrelevant.")).toEqual({ signals: ["off_topic"], text: "" });
    expect(questionRemarks("That's a shit question!")).toEqual({ signals: ["negative"], text: "" });
  });
  test("keeps opinions, uncertainty, quotes and silence out of feedback", () => {
    for (const text of [
      "",
      "The bus is great.",
      "I think it was a good question for them.",
      "That is not a great question for a doctor.",
      "She said, ‘Great question!’",
      "The fare? That’s irrelevant.",
      "Some of us still disagree.",
    ]) {
      expect(questionRemarks(text)).toEqual({ text, signals: [] });
    }
  });
  test("handles explicit reactions in each translated portal", () => {
    for (const text of [
      "Ik begrijp deze vraag niet.",
      "Ich verstehe die Frage nicht.",
      "Je ne comprends pas la question.",
      "No entiendo la pregunta.",
      "Non capisco la domanda.",
      "Nerozumím otázce.",
      "Я не розумію запитання.",
    ])
      expect(questionRemarks(text).signals).toEqual(["unclear"]);
  });
});

describe("answers follow the displayed question", () => {
  const windows = questionWindows([
    event(1, "original", host("A")),
    event(3, "close", left("original")),
    event(3, "private", host("B", "demographics")),
    event(5, "exit", left("private")),
    event(5, "followup", { type: "explore", source: "ai", reply_id: "seen" }),
    event(8, "left", left("followup")),
    event(8, "again", host("A")),
    event(10, "back", left("again")),
    event(10, "unclosed", host("A")),
  ]);
  const clips = [
    clip(1, "Before"),
    clip(3, "Good question. One"),
    clip(5, "Private"),
    clip(6, "Great question."),
    clip(7, "Two"),
    clip(9, "Actually, three"),
    clip(11, "Not closed"),
  ];
  test("cut at the boundary belongs to the previous visit, Back adds a second answer, open visits do not", () => {
    expect(
      answerClips(clips, windows, { id: "A", label: "What matters?" }).map((c) => c.transcript),
    ).toEqual(["One", "Actually, three"]);
    expect(answerClips(clips, windows, { id: "A", label: "Changed" })).toEqual([]);
    expect(
      answerClips(clips, windows, { id: "B", label: "What matters?" }).map((c) => c.transcript),
    ).toEqual(["Private"]);
  });
  test("omits demographics and whole reactions from prompts without mutating the transcript", () => {
    expect(answerClips(clips, windows).map((c) => c.transcript)).toEqual([
      "Before",
      "One",
      "Two",
      "Actually, three",
      "Not closed",
    ]);
    expect(clips[1]?.transcript).toBe("Good question. One");
    expect(answerClips(clips, [])).toEqual(clips);
  });
  test("only a reply the group saw enters Explore history, at display time", () => {
    const replies = [
      { id: "unseen", date_created: stamp(1) },
      { id: "seen", date_created: stamp(2) },
    ];
    expect(shownReplies(replies, windows)).toEqual([{ id: "seen", date_created: stamp(5) }]);
    expect(shownReplies(replies, [])).toEqual(replies);
  });
});
