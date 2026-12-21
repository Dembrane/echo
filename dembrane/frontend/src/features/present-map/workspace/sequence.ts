import { t } from "@lingui/core/macro";
import type {
	PilotPoint,
	PilotSnapshot,
} from "@/features/report-v2/contract/present-map.gen";
import { captureView, type SavedView } from "../story";
import {
	initialPilotView,
	type PilotView,
	visibleSnapshot,
} from "../viewer/model";

/** No model call for a starting sequence. Keep every matching point, in
 * source order, including a lone objection. An inspected dot is not a filter. */
export function suggestSequence(snapshot: PilotSnapshot, view: PilotView) {
	const visible = visibleSnapshot(snapshot, view);
	const { points } = visible;
	if (!points.length) return [];
	const steps: SavedView[] = [];
	const add = (
		subset: PilotPoint[],
		layout: PilotView["layout"],
		title: string,
		entity: PilotView["entity"] = "points",
	) => {
		if (!subset.length) return;
		const homes = new Set(subset.map((p) => p.conversationId));
		const source = {
			...visible,
			conversations: visible.conversations.filter((c) => homes.has(c.id)),
			points: subset,
		};
		const captured = captureView(
			source,
			{ ...initialPilotView, entity, layout },
			crypto.randomUUID(),
		);
		if (captured)
			steps.push({ ...captured, chapter: { ...captured.chapter, title } });
	};
	add(points, view.layout, t`What did people bring up?`, view.entity);
	const group = (
		kinds: string[],
		title: string,
		layout: PilotView["layout"],
	) => {
		const subset = points.filter((p) => p.kind && kinds.includes(p.kind));
		if (subset.length === points.length) return;
		add(subset, layout, title);
	};
	group(["need"], t`What do people need?`, "frames");
	group(["objection"], t`What gives people pause?`, "connections");
	group(["idea", "todo"], t`What could we try?`, "columns");
	group(["question"], t`What is still open?`, "popcorn");
	// When there is only one kind, change the perspective rather than
	// singling out a contribution as representative.
	if (steps.length === 1 && points.length > 1) {
		const days = new Set(
			visible.conversations.flatMap((c) =>
				c.recordedAt ? [c.recordedAt.slice(0, 10)] : [],
			),
		);
		if (days.size > 1 && view.layout !== "timeline")
			add(points, "timeline", t`What came up over time?`);
		else if (
			view.layout !== "frames" &&
			new Set(points.map((p) => p.conversationId)).size > 1
		)
			add(points, "frames", t`A closer look`);
	}
	return steps;
}
