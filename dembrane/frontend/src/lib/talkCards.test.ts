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
			{ body: "What is hard to hear today?", id: "host-1", isQuestion: true },
			{ body: "What gets lost in workshops?", id: "host-2", isQuestion: true },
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
});
