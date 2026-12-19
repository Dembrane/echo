import { describe, expect, it } from "vitest";
import type { ReceiptItemView, ReceiptPlanEntry, ReceiptView } from "@/lib/api";
import {
	allFailed,
	canUndo,
	type DeckEvent,
	type DeckState,
	initialDeck,
	nextCard,
	planIdOf,
	railOf,
	deckReducer as reduce,
	reviseAllowed,
	screenOf,
	skippedCount,
	toStamp,
} from "./receiptDeckState";

const STAMP = "2026-12-03T10:00:00.000Z";

const base = {
	decided_at: null,
	last_source: "ai_fast" as const,
	previous: null,
	rev: 1,
	revising_at: null,
	shown_at: null,
	status: "pending" as const,
};

const title = (over: Partial<ReceiptItemView> = {}) =>
	({
		...base,
		block: "title",
		id: "title",
		text: "A title",
		...over,
	}) as ReceiptItemView;
const summary = (over: Partial<ReceiptItemView> = {}) =>
	({
		...base,
		block: "summary",
		id: "summary",
		label: "Summary",
		text: "Text",
		topic_key: "",
		...over,
	}) as ReceiptItemView;
const who = (over: Partial<ReceiptItemView> = {}) =>
	({
		...base,
		block: "demographics",
		id: "demographics",
		rows: [{ key: "age", label: "Age", value: "40" }],
		...over,
	}) as ReceiptItemView;
const popcorn = (n: number, over: Partial<ReceiptItemView> = {}) =>
	({
		...base,
		block: "popcorn",
		id: `p${n}`,
		importance_rank: n,
		kind: "need",
		phrase: `Moment ${n}`,
		quote: null,
		...over,
	}) as ReceiptItemView;

const PLAN: ReceiptPlanEntry[] = [
	{ block: "title", id: "title" },
	{ block: "summary", id: "summary" },
	{ block: "demographics", id: "demographics" },
	{ block: "popcorns", id: "popcorns" },
];
const ALL = PLAN.map((p) => p.id);

const view = (items: ReceiptItemView[], over: Partial<ReceiptView> = {}) =>
	({
		artifact_id: "a1",
		blocks: ALL,
		conversation_id: "c1",
		finish_unlocked: false,
		items,
		landscape_status: null,
		markdown: "",
		plan: PLAN,
		seq: 1,
		share_token: "share-token",
		title_max: 60,
		upgrade: { due: false, state: null },
		...over,
	}) as ReceiptView;

/** Every item stamped: the server has confirmed each card. */
const stamped = (items: ReceiptItemView[]) =>
	items.map((i) => ({ ...i, shown_at: STAMP }) as ReceiptItemView);

const ITEMS = stamped([title(), summary(), who(), popcorn(1), popcorn(2)]);
const V = view(ITEMS);

const at = (v: ReceiptView, t = 0, speech: number | null = null) => ({
	at: t,
	speech,
	view: v,
});

const run = (state: DeckState, ...events: DeckEvent[]) =>
	events.reduce(reduce, state);

const settledAll = reduce(initialDeck, { ids: ALL, type: "settled" });
const started = (v: ReceiptView = V, t = 0, speech: number | null = null) =>
	reduce(settledAll, { type: "start", ...at(v, t, speech) });

/** Decides cards one after another and lists what showed. */
const walk = (state: DeckState, v: ReceiptView) => {
	const shown: (string | null)[] = [state.current];
	let s = state;
	while (s.current && s.current !== "done" && s.current !== "wait") {
		s = reduce(s, {
			id: s.current,
			kind: "approved",
			type: "decided",
			...at(v),
		});
		shown.push(s.current);
	}
	return shown;
};

describe("deck order", () => {
	it("shows the title, the summaries, who took part, then the popcorns", () => {
		expect(walk(started(), V)).toEqual([
			"title",
			"summary",
			"demographics",
			"p1",
			"p2",
			"done",
		]);
	});

	it("skips items already decided on the receipt", () => {
		const v = view(
			stamped([
				title({ status: "approved" }),
				summary(),
				who(),
				popcorn(1, { status: "dropped" }),
				popcorn(2),
			]),
		);
		expect(walk(started(v), v)).toEqual([
			"summary",
			"demographics",
			"p2",
			"done",
		]);
	});
});

describe("waiting for blocks", () => {
	it("opens a ready linked answer while an earlier block is still pending", () => {
		const id = "linked-question";
		const v = view([title(), who({ id })], {
			plan: [PLAN[0], { block: "demographics", id }],
		});
		const s = reduce(initialDeck, { ids: [id], type: "settled" });
		expect(nextCard(s, v)).toBe(id);
		expect(nextCard(reduce(initialDeck, { id, type: "failed" }), v)).toBe(
			"wait",
		);
	});
	it("waits on a card until its own refresh has settled", () => {
		const s = reduce(initialDeck, { ids: ["title"], type: "settled" });
		expect(nextCard(s, V)).toBe("title");
		const afterTitle = reduce(s, {
			id: "title",
			kind: "approved",
			type: "decided",
			...at(V),
		});
		// The summary block has not answered in this visit: its card may still be refreshed.
		expect(nextCard(afterTitle, V)).toBe("wait");
	});

	it("starts before any block has settled, on the waiting card", () => {
		const s = reduce(initialDeck, { type: "start", ...at(V) });
		expect(s.phase).toBe("deck");
		expect(screenOf(s, V)).toEqual({ kind: "wait" });
	});

	it("opens on the done card when everything is decided", () => {
		const v = view(
			stamped([
				title({ status: "approved" }),
				popcorn(1, { status: "dropped" }),
			]),
		);
		expect(started(v).current).toBe("done");
	});

	it("fills the waiting card when the block lands", () => {
		const titleOnly = reduce(initialDeck, { ids: ["title"], type: "settled" });
		const s = run(
			titleOnly,
			{ type: "start", ...at(V) },
			{ id: "title", kind: "approved", type: "decided", ...at(V) },
		);
		expect(s.current).toBe("wait");
		const landed = run(
			s,
			{ ids: ["summary"], type: "settled" },
			{ type: "sync", ...at(V, 500) },
		);
		expect(landed.current).toBe("summary");
		expect(landed.shownAt).toBe(500);
	});

	it("keeps the same state object when a sync changes nothing", () => {
		const s = reduce(reduce(initialDeck, { ids: ["title"], type: "settled" }), {
			type: "start",
			...at(V),
		});
		const waiting = reduce(s, {
			id: "title",
			kind: "approved",
			type: "decided",
			...at(V),
		});
		expect(reduce(waiting, { type: "sync", ...at(V) })).toBe(waiting);
	});
});

describe("a failed block", () => {
	it("is skipped, and the deck ends when the rest is done", () => {
		const v = view(stamped([title(), popcorn(1)]));
		const s = run(
			initialDeck,
			{ ids: ["title", "popcorns", "demographics"], type: "settled" },
			{ id: "summary", type: "failed" },
			{ type: "start", ...at(v) },
		);
		expect(walk(s, v)).toEqual(["title", "p1", "done"]);
	});

	it("is unsettled again on Try again", () => {
		const s = run(
			settledAll,
			{ id: "popcorns", type: "failed" },
			{ id: "popcorns", type: "retry" },
		);
		expect(s.failed).toEqual([]);
		expect(s.settled).not.toContain("popcorns");
	});

	it("all failed with nothing written shows the error view", () => {
		const v = view([]);
		const s = PLAN.reduce(
			(acc, p) => reduce(acc, { id: p.id, type: "failed" }),
			initialDeck,
		);
		expect(allFailed(s, v)).toBe(true);
		expect(allFailed(reduce(s, { id: "title", type: "retry" }), v)).toBe(false);
	});
});

describe("the display rule", () => {
	it("shows the waiting card until the server has stamped the current card", () => {
		const v = view([title(), summary()]);
		const s = started(v, 100);
		expect(s.current).toBe("title");
		expect(s.shownAt).toBeNull();
		expect(screenOf(s, v)).toEqual({ kind: "wait" });

		const confirmed = view(stamped([title()]).concat(summary()), {
			seq: 2,
		});
		const shown = reduce(s, { type: "sync", ...at(confirmed, 900, 40) });
		expect(shown.shownAt).toBe(900);
		expect(shown.speechAtShow).toBe(40);
		expect(screenOf(shown, confirmed)).toMatchObject({
			item: { id: "title" },
			kind: "card",
		});
	});
});

describe("stamping one ahead", () => {
	it("asks for the current card and the next one when neither is stamped", () => {
		const v = view([title(), summary(), who()]);
		expect(toStamp(started(v), v)).toEqual(["title", "summary"]);
	});

	it("asks only for what has no stamp", () => {
		const v = view([...stamped([title()]), summary(), who()]);
		expect(toStamp(started(v), v)).toEqual(["summary"]);
		const all = view(stamped([title(), summary()]));
		expect(toStamp(started(all), all)).toEqual([]);
	});

	it("asks for the first card while the deck loads", () => {
		const v = view([title(), summary()]);
		expect(toStamp(settledAll, v)).toEqual(["title"]);
	});

	it("does not ask ahead into a block that has not settled", () => {
		const v = view([title(), summary()]);
		const s = run(
			initialDeck,
			{ ids: ["title"], type: "settled" },
			{ type: "start", ...at(v) },
		);
		expect(toStamp(s, v)).toEqual(["title"]);
	});
});

describe("a voice rewrite", () => {
	it("takes the card out at once and shows the next", () => {
		const s = reduce(started(V), {
			id: "title",
			type: "reviseStarted",
			...at(V, 3000),
		});
		expect(s.current).toBe("summary");
		expect(s.rewriting).toEqual(["title"]);
		expect(railOf(s, V).status).toMatchObject({
			item: { id: "title" },
			kind: "rewriting",
		});
	});

	it("restarts the next card's time once the explainer that covered it goes", () => {
		const s = run(
			started(V),
			{ id: "title", type: "reviseStarted", ...at(V, 3000, 500) },
			{ type: "reshown", ...at(V, 9000, 4000) },
		);
		expect(s.current).toBe("summary");
		expect(s.shownAt).toBe(9000);
		expect(s.speechAtShow).toBe(4000);
		// Speech during the explainer does not count toward the tap guard.
		expect(reviseAllowed(s, 11_000, 4600)).toBe(false);
		expect(reviseAllowed(s, 11_500, 4600)).toBe(true);
	});

	it("leaves the waiting card alone when the explainer goes", () => {
		const waiting = view(stamped([title()]), { plan: PLAN.slice(0, 1) });
		const s = run(started(waiting), {
			id: "title",
			type: "reviseStarted",
			...at(waiting, 3000),
		});
		expect(s.current).toBe("wait");
		expect(reduce(s, { type: "reshown", ...at(waiting, 9000) })).toBe(s);
	});

	it("returns without interrupting the card being read", () => {
		const s = run(
			started(V),
			{ id: "title", type: "reviseStarted", ...at(V, 3000) },
			{ id: "title", note: "updated", type: "reviseLanded", ...at(V, 6000) },
		);
		expect(s.current).toBe("summary");
		expect(s.returned).toEqual(["title"]);
		expect(railOf(s, V).status).toMatchObject({
			item: { id: "title" },
			kind: "returned",
		});
		// It comes up next, with its note.
		const next = reduce(s, {
			id: "summary",
			kind: "approved",
			type: "decided",
			...at(V, 7000),
		});
		expect(next.current).toBe("title");
		expect(screenOf(next, V)).toMatchObject({
			item: { id: "title" },
			kind: "card",
			note: "updated",
		});
	});

	it("replaces the waiting card when it lands", () => {
		const v = view(stamped([title()]));
		const s = run(started(v), {
			id: "title",
			type: "reviseStarted",
			...at(v, 3000),
		});
		expect(s.current).toBe("wait");
		const landed = reduce(s, {
			id: "title",
			note: "no_feedback",
			type: "reviseLanded",
			...at(v, 5000),
		});
		expect(landed.current).toBe("title");
		expect(landed.shownAt).toBe(5000);
		expect(screenOf(landed, v)).toMatchObject({ note: "no_feedback" });
	});

	it("keeps the deck waiting, not done, while a rewrite runs", () => {
		const v = view(stamped([title()]));
		const s = reduce(started(v), {
			id: "title",
			type: "reviseStarted",
			...at(v),
		});
		expect(nextCard(s, v)).toBe("wait");
	});

	it("treats an item still revising on the server as rewriting after a reload", () => {
		const v = view(stamped([title({ revising_at: STAMP }), popcorn(1)]));
		const s = started(v);
		expect(s.current).toBe("p1");
		expect(railOf(s, v).pips[0]).toEqual({ id: "title", state: "rewriting" });
	});

	it("does not count a landed rewrite as running while the cache catches up", () => {
		const v = view(stamped([title({ revising_at: STAMP }), popcorn(1)]));
		const s = run(
			started(view(stamped([title(), popcorn(1)]))),
			{ id: "title", type: "reviseStarted", ...at(v) },
			{ id: "title", note: "error", type: "reviseLanded", ...at(v) },
		);
		expect(railOf(s, v).status).toBeNull();
	});
});

describe("the tap guard", () => {
	const shown = started(V, 1000, 100);

	it("holds Revise back for 2.5 s after the card appeared", () => {
		expect(reviseAllowed(shown, 3400, 2000)).toBe(false);
		expect(reviseAllowed(shown, 3500, 2000)).toBe(true);
	});

	it("needs 600 ms of speech since the card appeared", () => {
		expect(reviseAllowed(shown, 9000, 699)).toBe(false);
		expect(reviseAllowed(shown, 9000, 700)).toBe(true);
	});

	it("skips the speech test without a meter", () => {
		expect(reviseAllowed(shown, 9000, null)).toBe(true);
		expect(reviseAllowed(started(V, 1000, null), 9000, 0)).toBe(true);
	});

	it("holds Revise back while the card is not on screen", () => {
		const v = view([title()]);
		expect(reviseAllowed(started(v, 0), 99_000, null)).toBe(false);
	});
});

describe("a failed decision", () => {
	it("brings the card back next", () => {
		const s = run(
			started(V),
			{ id: "title", kind: "approved", type: "decided", ...at(V) },
			{ id: "title", type: "restore", ...at(V) },
		);
		expect(s.current).toBe("summary");
		expect(
			reduce(s, { id: "summary", kind: "approved", type: "decided", ...at(V) })
				.current,
		).toBe("title");
	});

	it("brings the card back at once on the done card", () => {
		const v = view(stamped([title()]));
		const s = run(
			started(v),
			{ id: "title", kind: "approved", type: "decided", ...at(v) },
			{ id: "title", type: "restore", ...at(v) },
		);
		expect(s.current).toBe("title");
	});
});

describe("the rail", () => {
	it("counts approved and left out items of all items", () => {
		const v = view(
			stamped([
				title({ status: "approved" }),
				summary(),
				popcorn(1, { status: "dropped" }),
				popcorn(2),
			]),
		);
		const rail = railOf(started(v), v);
		expect(rail.checked).toBe(2);
		expect(rail.total).toBe(4);
		expect(rail.pips.map((p) => p.state)).toEqual([
			"approved",
			"current",
			"dropped",
			"pending",
		]);
	});
});

describe("new cards after the done card", () => {
	it("shows a popcorn the upgrade added", () => {
		const v = view(stamped([title()]));
		const done = run(started(v), {
			id: "title",
			kind: "approved",
			type: "decided",
			...at(v),
		});
		expect(done.current).toBe("done");
		const more = view(stamped([title({ status: "approved" }), popcorn(1)]), {
			seq: 3,
		});
		expect(reduce(done, { type: "sync", ...at(more) }).current).toBe("p1");
	});
});

describe("skip and undo", () => {
	const decide = (id: string, kind: "approved" | "dropped" = "approved") =>
		({ id, kind, type: "decided", ...at(V) }) as DeckEvent;
	const skip = (id: string) => ({ id, type: "skipped", ...at(V) }) as DeckEvent;
	const undo = { type: "undo", ...at(V, 50) } as DeckEvent;

	it("skip advances and marks the pip", () => {
		const s = reduce(started(), skip("title"));
		expect(s.current).toBe("summary");
		expect(railOf(s, V).pips[0]).toEqual({ id: "title", state: "skipped" });
		expect(railOf(s, V).checked).toBe(0);
	});

	it("undo of an approval shows that card again, and the card it displaced comes next", () => {
		const s = run(started(), decide("title"), undo);
		expect(s.current).toBe("title");
		expect(s.shownAt).toBe(50);
		expect(s.acted).toEqual([]);
		expect(reduce(s, decide("title")).current).toBe("summary");
	});

	it("two undos walk back two cards", () => {
		const s = run(started(), decide("title"), skip("summary"));
		const once = reduce(s, undo);
		expect(once.current).toBe("summary");
		expect(once.skipped).toEqual([]);
		const twice = reduce(once, undo);
		expect(twice.current).toBe("title");
		expect(canUndo(twice, V)).toBe(false);
	});

	it("undo with an empty stack does nothing", () => {
		const s = started();
		expect(canUndo(s, V)).toBe(false);
		expect(reduce(s, undo)).toBe(s);
	});

	it("a failed write of the card Undo already brought back keeps it on screen, once", () => {
		const s = run(started(), decide("title"), undo, {
			id: "title",
			type: "restore",
			...at(V),
		});
		expect(s.current).toBe("title");
		expect(s.returned).toEqual([]);
		expect(reduce(s, decide("title")).current).toBe("summary");
	});

	it("a failed write takes the card off the stack", () => {
		const s = run(started(), decide("title"), {
			id: "title",
			type: "restore",
			...at(V),
		});
		expect(s.acted).toEqual([]);
		expect(canUndo(s, V)).toBe(false);
	});

	it("never puts a revised card on the stack; undo reaches the card before it", () => {
		const s = run(started(), decide("title"), {
			id: "summary",
			type: "reviseStarted",
			...at(V, 3000),
		});
		expect(s.acted.map((a) => a.id)).toEqual(["title"]);
		expect(reduce(s, undo).current).toBe("title");
	});

	it("passes over a card being rewritten", () => {
		const s = run(started(), decide("title"), skip("summary"), {
			id: "summary",
			type: "reviseStarted",
			...at(V, 3000),
		});
		expect(reduce(s, undo).current).toBe("title");
	});

	it("counts skipped cards that are still pending", () => {
		const s = run(started(), skip("title"), skip("summary"));
		expect(skippedCount(s, V)).toBe(2);
		const titleApproved = view(
			stamped([title({ status: "approved" }), summary()]),
		);
		expect(skippedCount(s, titleApproved)).toBe(1);
	});
});

describe("planIdOf", () => {
	it("reads a summary's plan id from its own id", () => {
		expect(planIdOf(summary())).toBe("summary");
		expect(
			planIdOf(summary({ id: "summary:agreements", topic_key: "agreements" })),
		).toBe("summary:agreements");
	});
});
