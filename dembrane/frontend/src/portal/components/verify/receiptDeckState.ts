import type { ReceiptItemView, ReceiptView } from "@/lib/api";
import type { ReceiptItemNote } from "./receiptItemTypes";

/**
 * The deck's own state: which card is on screen and what the participant did in this
 * visit. The receipt itself (every item, its wording and status) is the server's view in
 * the React Query cache; every event that may change the screen carries it.
 */
export interface DeckState {
	phase: "instructions" | "deck";
	/** Item id on screen, "wait" or "done". Null before "Start checking". */
	current: string | null;
	/**
	 * Portal clock when the current card appeared. Null while the current item waits for
	 * the server's `shown_at` stamp: until then the waiting card shows (the display rule).
	 */
	shownAt: number | null;
	/** speechMs() at that moment. */
	speechAtShow: number | null;
	/** Decided or passed in this visit. */
	seen: string[];
	/** Out of the deck, a voice rewrite running. */
	rewriting: string[];
	/** Come back to the deck: rewrites that landed, decisions that failed. First in first out. */
	returned: string[];
	notes: Record<string, ReceiptItemNote>;
	/** Plan ids whose generate call of this visit answered or failed. */
	settled: string[];
	/** Plan ids whose generate call failed. Also settled. */
	failed: string[];
	/** Skipped in this visit. Each is also in `seen`. */
	skipped: string[];
	/** What Undo walks back, oldest first. This visit only. */
	acted: Acted[];
}

export interface Acted {
	id: string;
	kind: "approved" | "dropped" | "skipped";
}

/** The moment an event happens: the view, the portal clock and speechMs(). */
interface Moment {
	view: ReceiptView;
	at: number;
	speech: number | null;
}

export type DeckEvent =
	| { type: "settled"; ids: string[] }
	| { type: "failed"; id: string }
	| { type: "retry"; id: string }
	| ({ type: "start" } & Moment)
	/** The view changed, or a block settled: fills the waiting card, notes a stamp. */
	| ({ type: "sync" } & Moment)
	/** Looks right, Keep, Leave out, Save: the card leaves at once. */
	| ({
			type: "decided";
			id: string;
			kind: "approved" | "dropped";
	  } & Moment)
	/** Skip: the card leaves, nothing is sent, it stays pending. */
	| ({ type: "skipped"; id: string } & Moment)
	/** Undo: the last card acted on in this visit comes back. */
	| ({ type: "undo" } & Moment)
	/** The write failed: the card comes back. */
	| ({ type: "restore"; id: string } & Moment)
	| ({ type: "reviseStarted"; id: string } & Moment)
	/**
	 * The card was covered (the Revise explainer) and is in view again: its time on screen,
	 * which the tap guard and a rewrite's window read, starts now.
	 */
	| ({ type: "reshown" } & Moment)
	| ({ type: "reviseLanded"; id: string; note: ReceiptItemNote } & Moment);

export const MIN_REVISE_MS = 2500;
export const MIN_SPEECH_MS = 600;

export const initialDeck: DeckState = {
	acted: [],
	current: null,
	failed: [],
	notes: {},
	phase: "instructions",
	returned: [],
	rewriting: [],
	seen: [],
	settled: [],
	shownAt: null,
	skipped: [],
	speechAtShow: null,
};

/**
 * The plan entry an item belongs to. A summary's id is its plan id: "summary", or
 * "summary:<topic_key>" on a receipt created before v2.
 */
export const planIdOf = (item: ReceiptItemView): string => {
	switch (item.block) {
		case "title":
			return "title";
		case "summary":
			return item.id;
		case "demographics":
			return "demographics";
		case "popcorn":
			return "popcorns";
	}
};

const without = (list: string[], id: string) => list.filter((x) => x !== id);
const withId = (list: string[], id: string) =>
	list.includes(id) ? list : [...list, id];

const itemOf = (view: ReceiptView, id: string | null) =>
	id ? view.items.find((i) => i.id === id) : undefined;

/**
 * Rewriting in this visit, or still marked on the server (a reload mid-rewrite). A rewrite
 * that landed in this visit has a note; a `revising_at` the cache still holds for it is old.
 */
export const rewritingIds = (state: DeckState, view: ReceiptView): string[] => [
	...state.rewriting,
	...view.items
		.filter(
			(i) =>
				i.revising_at !== null &&
				!state.rewriting.includes(i.id) &&
				!(i.id in state.notes),
		)
		.map((i) => i.id),
];

const unsettled = (state: DeckState, view: ReceiptView) =>
	view.plan.some((p) => !state.settled.includes(p.id));

/**
 * Rule 2 of the next card: the first pending item not seen, not rewriting and not waiting
 * to return, once every plan entry up to and including its own block has settled. An
 * unseen card from an earlier visit therefore waits for its refresh.
 */
export const firstFresh = (
	state: DeckState,
	view: ReceiptView,
	skip: string[] = [],
): ReceiptItemView | undefined => {
	const out = new Set([
		...state.seen,
		...rewritingIds(state, view),
		...state.returned,
		...skip,
	]);
	return view.items.find((item) => {
		if (item.status !== "pending" || out.has(item.id)) return false;
		const at = view.plan.findIndex((p) => p.id === planIdOf(item));
		const upTo = at === -1 ? view.plan : view.plan.slice(0, at + 1);
		return upTo.every((p) => state.settled.includes(p.id));
	});
};

/** The card to show next: a returned card, a fresh one, the waiting card or the done card. */
export const nextCard = (state: DeckState, view: ReceiptView): string => {
	const back = state.returned.find((id) => itemOf(view, id));
	if (back) return back;
	const fresh = firstFresh(state, view);
	if (fresh) return fresh.id;
	if (unsettled(state, view) || rewritingIds(state, view).length > 0)
		return "wait";
	return "done";
};

const show = (
	state: DeckState,
	id: string,
	{ view, at, speech }: Moment,
): DeckState => ({
	...state,
	current: id,
	returned: without(state.returned, id),
	shownAt: itemOf(view, id)?.shown_at ? at : null,
	speechAtShow: speech,
});

const advance = (state: DeckState, moment: Moment): DeckState =>
	show(state, nextCard(state, moment.view), moment);

const isCard = (current: string | null) =>
	current !== null && current !== "wait" && current !== "done";

export const deckReducer = (state: DeckState, event: DeckEvent): DeckState => {
	switch (event.type) {
		case "settled":
			return {
				...state,
				settled: [...new Set([...state.settled, ...event.ids])],
			};

		case "failed":
			return {
				...state,
				failed: withId(state.failed, event.id),
				settled: withId(state.settled, event.id),
			};

		case "retry":
			return {
				...state,
				failed: without(state.failed, event.id),
				settled: without(state.settled, event.id),
			};

		// Allowed as soon as there is a view: with no card ready it shows the waiting card.
		case "start":
			return state.phase === "instructions"
				? advance({ ...state, phase: "deck" }, event)
				: state;

		case "sync": {
			if (state.phase !== "deck") return state;
			const item = itemOf(event.view, state.current);
			// A card stays on screen; the waiting and done cards give way.
			if (!isCard(state.current) || !item) {
				const next = nextCard(state, event.view);
				return next === state.current ? state : show(state, next, event);
			}
			if (state.shownAt === null && item.shown_at)
				return { ...state, shownAt: event.at, speechAtShow: event.speech };
			return state;
		}

		case "decided": {
			const next = {
				...state,
				acted: [...state.acted, { id: event.id, kind: event.kind }],
				seen: withId(state.seen, event.id),
			};
			return state.current === event.id ? advance(next, event) : next;
		}

		case "skipped": {
			const next = {
				...state,
				acted: [...state.acted, { id: event.id, kind: "skipped" as const }],
				seen: withId(state.seen, event.id),
				skipped: withId(state.skipped, event.id),
			};
			return state.current === event.id ? advance(next, event) : next;
		}

		case "undo": {
			const target = undoTarget(state, event.view);
			if (!target) return state;
			// The entries after it named cards that cannot come back: they go too.
			const next = {
				...state,
				acted: state.acted.slice(0, state.acted.lastIndexOf(target)),
				returned: without(state.returned, target.id),
				seen: without(state.seen, target.id),
				skipped: without(state.skipped, target.id),
			};
			return show(next, target.id, event);
		}

		case "restore": {
			const next = {
				...state,
				acted: state.acted.filter((a) => a.id !== event.id),
				// Already back on screen (an Undo came first): it need not return again.
				returned:
					state.current === event.id
						? state.returned
						: withId(state.returned, event.id),
				seen: without(state.seen, event.id),
			};
			return isCard(state.current) ? next : advance(next, event);
		}

		case "reviseStarted": {
			const next = {
				...state,
				rewriting: withId(state.rewriting, event.id),
			};
			return state.current === event.id ? advance(next, event) : next;
		}

		case "reshown":
			return isCard(state.current) && state.shownAt !== null
				? { ...state, shownAt: event.at, speechAtShow: event.speech }
				: state;

		case "reviseLanded": {
			const next = {
				...state,
				notes: { ...state.notes, [event.id]: event.note },
				returned: withId(state.returned, event.id),
				rewriting: without(state.rewriting, event.id),
			};
			// Only the waiting card gives way; a card being read stays.
			return state.phase === "deck" && !isCard(state.current)
				? advance(next, event)
				: next;
		}
	}
};

// ── Selectors ────────────────────────────────────────────────────────────────

export type DeckScreen =
	| { kind: "instructions" }
	| { kind: "card"; item: ReceiptItemView; note: ReceiptItemNote | null }
	| { kind: "wait" }
	| { kind: "done" };

/** What is on screen. A card renders only once the server has stamped it. */
export const screenOf = (state: DeckState, view: ReceiptView): DeckScreen => {
	if (state.phase === "instructions") return { kind: "instructions" };
	if (state.current === "done") return { kind: "done" };
	const item = itemOf(view, state.current);
	if (item?.shown_at && state.shownAt !== null)
		return { item, kind: "card", note: state.notes[item.id] ?? null };
	return { kind: "wait" };
};

/**
 * What Undo walks back: the last card acted on that is in the view and not being
 * rewritten. A card sent to Revise is never on the list.
 */
export const undoTarget = (
	state: DeckState,
	view: ReceiptView,
): Acted | undefined => {
	const rewriting = rewritingIds(state, view);
	return [...state.acted]
		.reverse()
		.find((a) => !!itemOf(view, a.id) && !rewriting.includes(a.id));
};

export const canUndo = (state: DeckState, view: ReceiptView): boolean =>
	undoTarget(state, view) !== undefined;

/** Skipped in this visit and still pending: the done card counts them. */
export const skippedCount = (state: DeckState, view: ReceiptView): number =>
	state.skipped.filter((id) => itemOf(view, id)?.status === "pending").length;

/**
 * The cards to stamp: the current card and the one after it, those without `shown_at`.
 * Before "Start checking", the first card. Stamping one ahead keeps the wait invisible.
 */
export const toStamp = (state: DeckState, view: ReceiptView): string[] => {
	const current =
		state.phase === "instructions"
			? firstFresh(state, view)
			: itemOf(view, state.current);
	const ahead =
		state.phase === "deck"
			? firstFresh(state, view, current ? [current.id] : [])
			: undefined;
	return [current, ahead]
		.filter((i): i is ReceiptItemView => !!i && i.shown_at === null)
		.map((i) => i.id);
};

/**
 * The tap guard of Revise: the card has been up at least 2.5 s and the room said
 * something (600 ms of speech since it appeared; skipped without a meter).
 */
export const reviseAllowed = (
	state: DeckState,
	now: number,
	speech: number | null,
): boolean => {
	if (state.shownAt === null || now - state.shownAt < MIN_REVISE_MS)
		return false;
	if (speech === null || state.speechAtShow === null) return true;
	return speech - state.speechAtShow >= MIN_SPEECH_MS;
};

export type PipState =
	| "current"
	| "approved"
	| "dropped"
	| "rewriting"
	| "skipped"
	| "pending";

export interface Rail {
	pips: { id: string; state: PipState }[];
	/** Approved and left out. */
	checked: number;
	total: number;
	/** The item the status line names: first rewriting, else first returned. */
	status: { kind: "rewriting" | "returned"; item: ReceiptItemView } | null;
}

export const railOf = (state: DeckState, view: ReceiptView): Rail => {
	const rewriting = rewritingIds(state, view);
	const pips = view.items.map((item) => ({
		id: item.id,
		state: (rewriting.includes(item.id)
			? "rewriting"
			: item.id === state.current
				? "current"
				: item.status === "pending" && state.skipped.includes(item.id)
					? "skipped"
					: item.status) as PipState,
	}));
	const rewritingItem = rewriting.map((id) => itemOf(view, id)).find((i) => i);
	const returnedItem = state.returned
		.map((id) => itemOf(view, id))
		.find((i) => i);
	return {
		checked: view.items.filter((i) => i.status !== "pending").length,
		pips,
		status: rewritingItem
			? { item: rewritingItem, kind: "rewriting" }
			: returnedItem && state.notes[returnedItem.id] === "updated"
				? { item: returnedItem, kind: "returned" }
				: null,
		total: view.items.length,
	};
};

/** Every plan entry failed: the deck has nothing to show. */
export const allFailed = (state: DeckState, view: ReceiptView): boolean =>
	view.plan.length > 0 &&
	view.items.length === 0 &&
	view.plan.every((p) => state.failed.includes(p.id));
