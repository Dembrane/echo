import { describe, expect, it } from "vitest";
import { parseTalkCards, serializeTalkCards } from "./talkCards";

describe("talkCards", () => {
	it("returns empty list for blank descriptions", () => {
		expect(parseTalkCards("")).toEqual([]);
		expect(parseTalkCards("   \n  ")).toEqual([]);
		expect(parseTalkCards(null)).toEqual([]);
	});

	it("splits explicit --- dividers into custom cards", () => {
		const md = [
			"What matters most right now?",
			"---",
			"Think about the last six months with your team.",
			"---",
			"What would you change first?",
		].join("\n\n");
		expect(parseTalkCards(md)).toEqual([
			{ body: "What matters most right now?", id: "host-1", isQuestion: true },
			{
				body: "Think about the last six months with your team.",
				id: "host-2",
				isQuestion: false,
			},
			{ body: "What would you change first?", id: "host-3", isQuestion: true },
		]);
	});

	it("extracts legacy numbered starter questions when no --- divider exists", () => {
		const legacy = [
			"Share your honest experience.",
			"1. What is hard to hear today?",
			"2. What gets lost in workshops?",
		].join("\n\n");
		expect(parseTalkCards(legacy)).toEqual([
			{
				body: "Share your honest experience.",
				id: "host-1",
				isQuestion: false,
			},
			{ body: "What is hard to hear today?", id: "host-2", isQuestion: true },
			{ body: "What gets lost in workshops?", id: "host-3", isQuestion: true },
		]);
	});

	it("keeps plain legacy prose as one non-question card", () => {
		expect(parseTalkCards("Share a story about your neighbourhood.")).toEqual([
			{
				body: "Share a story about your neighbourhood.",
				id: "host-1",
				isQuestion: false,
			},
		]);
	});

	it("round-trips cards through serializeTalkCards", () => {
		const serialized = serializeTalkCards([
			"  First question?  ",
			"",
			"Second prompt for the room.",
		]);
		expect(serialized).toBe(
			"First question?\n\n---\n\nSecond prompt for the room.",
		);
		expect(parseTalkCards(serialized)).toHaveLength(2);
	});

	it("keeps a single card's lines together after a round trip", () => {
		const one = "Think of a place you love.\nWhat makes it special?";
		expect(serializeTalkCards([one])).toBe(`${one}\n\n---`);
		expect(parseTalkCards(serializeTalkCards([one]))).toEqual([
			{ body: one, id: "host-1", isQuestion: true },
		]);
	});

	it("is stable through parse, serialize and parse again", () => {
		for (const description of [
			"Intro for the table.\n\n1. First question here?\n\nSome closing words.",
			"Only prose here.",
			"A?\n\n---\n\nSecond card, a prompt.",
		]) {
			const once = parseTalkCards(description);
			const again = parseTalkCards(serializeTalkCards(once.map((c) => c.body)));
			expect(again).toEqual(once);
		}
	});
});

it("keeps repeated questions and all imported text past the add-card limit on first edit", () => {
	const rows = Array.from({ length: 16 }, (_, i) =>
		i % 2 ? "What else?" : `What about ${i}?`,
	);
	const imported = parseTalkCards(
		rows.map((line, i) => `${i + 1}. ${line}`).join("\n"),
	);
	expect(imported.map((c) => c.body)).toEqual(rows);
	expect(parseTalkCards(serializeTalkCards(rows))).toEqual(imported);
});
