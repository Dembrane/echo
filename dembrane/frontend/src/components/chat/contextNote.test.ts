import { describe, expect, it } from "vitest";
import { contextNoteOf } from "./contextNote";

describe("contextNoteOf", () => {
	it("reads the counts the API stores", () => {
		expect(
			contextNoteOf("context_fit:summarized=2,omitted=0,earlier=116"),
		).toEqual({ earlier: 116, omitted: 0, summarized: 2 });
	});

	it("is null for any other notice, and for a note that says nothing", () => {
		expect(contextNoteOf("searched")).toBeNull();
		expect(
			contextNoteOf("You added 2 conversations as context to the chat."),
		).toBeNull();
		expect(
			contextNoteOf("context_fit:summarized=0,omitted=0,earlier=0"),
		).toBeNull();
		expect(contextNoteOf(null)).toBeNull();
	});

	it("ignores fields it does not know and values that are not counts", () => {
		expect(contextNoteOf("context_fit:summarized=x,earlier=3,later=9")).toEqual(
			{
				earlier: 3,
				omitted: 0,
				summarized: 0,
			},
		);
	});
});
