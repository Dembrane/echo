import type { FlowEvent, Outcome, Version } from "./flow";

export type ItemEvent = Extract<FlowEvent, { item_id: string }>;
type OtherEvent = Exclude<FlowEvent, ItemEvent>;
type Feedback = NonNullable<Version["feedback"]>;

export type Review = {
	type: "review";
	first: ItemEvent;
	shown?: ItemEvent;
	response?: ItemEvent;
};

export type TimelineEntry =
	| OtherEvent
	| Review
	| { type: "drafts"; drafts: ItemEvent[] };

export function versionOf(item: Outcome | undefined, event: ItemEvent) {
	return item?.versions.find((v) => v.rev === event.rev);
}

// A clip can cover both a visible card and the feedback used for its revision.
// Equal words on a later visit are a separate part of the recording.
export function isSpokenFeedback(event: ItemEvent, feedback?: Feedback) {
	return !!(
		event.discussion &&
		feedback &&
		event.rev === feedback.about_rev &&
		event.discussion.text === feedback.text &&
		Date.parse(event.at) < Date.parse(feedback.until) &&
		Date.parse(feedback.from) < Date.parse(event.discussion.until)
	);
}

function follows(first: ItemEvent, next?: FlowEvent): next is ItemEvent {
	return (
		!!next &&
		"item_id" in next &&
		first.item_id === next.item_id &&
		first.rev === next.rev
	);
}

// Preserve the server's order, including ties. Fold adjacent actions on one
// wording only. A second visit, a different card or a new revision starts a turn.
export function timelineEntries(
	events: FlowEvent[],
	items: Map<string, Outcome>,
) {
	const rows: TimelineEntry[] = [];
	function isDraft(event?: FlowEvent): event is ItemEvent {
		if (event?.type !== "version") return false;
		const source = versionOf(items.get(event.item_id), event)?.source;
		return source === "ai_fast" || source === "ai_pro";
	}
	for (let i = 0; i < events.length; i++) {
		const first = events[i];
		if (!("item_id" in first)) {
			rows.push(first);
			continue;
		}
		// A generation pass may write many drafts before a single one is viewed.
		if (isDraft(first) && isDraft(events[i + 1])) {
			const drafts = [first];
			let next = events[i + 1];
			while (isDraft(next)) {
				drafts.push(next);
				i++;
				next = events[i + 1];
			}
			rows.push({ drafts, type: "drafts" });
			continue;
		}
		const row: Review = { first, type: "review" };
		let next = events[i + 1];
		if (
			first.type === "version" &&
			follows(first, next) &&
			next.type === "shown"
		) {
			row.shown = next;
			i++;
			next = events[i + 1];
		}
		if (
			(first.type === "version" || first.type === "shown") &&
			follows(first, next) &&
			(next.type === "decision" || next.type === "skipped")
		) {
			row.response = next;
			i++;
		}
		rows.push(row);
	}
	return rows;
}
