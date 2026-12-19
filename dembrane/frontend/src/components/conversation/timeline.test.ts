import { describe, expect, it } from "vitest";
import type { FlowEvent, Outcome, Version } from "./flow";
import { type ItemEvent, isSpokenFeedback, timelineEntries } from "./timeline";

const at = (s: number) =>
	new Date(Date.UTC(2026, 11, 1, 10, 0, s)).toISOString();
const draft = (id: string, rev = 1): ItemEvent => ({
	at: at(0),
	item_id: id,
	rev,
	type: "version",
});
const version = (source: Version["source"], rev = 1): Version => ({
	at: at(0),
	rev,
	snapshot: { text: "One weekend without cars" },
	source,
});
const item = (id: string, versions: Version[]): Outcome => ({
	block: "title",
	id,
	label: null,
	status: "approved",
	versions,
});
const items = new Map([
	["a", item("a", [version("ai_fast"), version("voice_revise", 2)])],
	["b", item("b", [version("ai_pro"), version("manual_edit", 2)])],
]);
const shown: ItemEvent = { at: at(1), item_id: "a", rev: 1, type: "shown" };
const approved: ItemEvent = {
	...shown,
	at: at(4),
	status: "approved",
	type: "decision",
};
describe("timeline entries", () => {
	it("keeps background drafts out of the exchange while preserving their original order and timestamps", () => {
		const drafts = [draft("a"), draft("b")];
		expect(timelineEntries([...drafts, shown, approved], items)).toEqual([
			{ drafts, type: "drafts" },
			{ first: shown, response: approved, type: "review" },
		]);
	});
	it("keeps a second visit, a skip, an edit and a reopening distinct", () => {
		const skipped = { ...shown, at: at(2), type: "skipped" } as const;
		const revisit = { ...shown, at: at(3) };
		const reopened = { ...approved, at: at(5), status: "pending" } as const;
		const edit = { ...draft("b", 2), at: at(6) };
		const sameInstant = { ...approved, at: edit.at, item_id: "b", rev: 2 };
		expect(
			timelineEntries(
				[
					draft("a"),
					shown,
					skipped,
					revisit,
					approved,
					reopened,
					edit,
					sameInstant,
				],
				items,
			),
		).toEqual([
			{ first: draft("a"), response: skipped, shown, type: "review" },
			{ first: revisit, response: approved, type: "review" },
			{ first: reopened, type: "review" },
			{ first: edit, response: sameInstant, type: "review" },
		]);
	});
	it("does not join actions across items, revisions or an intervening question", () => {
		const question: FlowEvent = {
			at: at(2),
			rating: null,
			source: "ai",
			text: null,
			type: "explore",
		};
		const other = { ...approved, item_id: "b" };
		const revision = { ...approved, rev: 2 };
		const rows = timelineEntries(
			[shown, other, shown, revision, shown, question, approved],
			items,
		);
		expect(rows).toHaveLength(7);
		expect(rows[5]).toBe(question);
		expect(rows[6]).toEqual({ first: approved, type: "review" });
	});
	it("never collapses a participant edit or a voice revision into generated drafts", () => {
		const revisions = [
			draft("b"),
			draft("a", 2),
			draft("b", 2),
			draft("unknown"),
		];
		expect(timelineEntries(revisions, items)).toEqual(
			revisions.map((first) => ({ first, type: "review" })),
		);
	});
	it("only identifies the same spoken passage when revision, time and text match", () => {
		const speech = {
			approximate: true,
			text: "Just the weekend.",
			until: at(3),
		};
		const event = { ...shown, discussion: speech };
		const feedback = {
			about_rev: 1,
			from: at(2),
			text: speech.text,
			until: at(3),
		};
		expect(isSpokenFeedback(event, feedback)).toBe(true);
		expect(isSpokenFeedback(event, { ...feedback, about_rev: 2 })).toBe(false);
		expect(isSpokenFeedback(event, { ...feedback, text: "No." })).toBe(false);
		expect(
			isSpokenFeedback(event, { ...feedback, from: at(3), until: at(8) }),
		).toBe(false);
		expect(
			isSpokenFeedback(event, { ...feedback, from: at(0), until: at(1) }),
		).toBe(false);
	});
});
