import {
	CHAPTER_MAX,
	type Chapter,
} from "@/features/report-v2/contract/contract.gen";
import type {
	MapStoryStep,
	PilotSnapshot,
} from "@/features/report-v2/contract/present-map.gen";
import { SCREEN_ITEM_MAX } from "@/features/report-v2/model/screen";
import {
	initialPilotView,
	MAP_LAYOUTS,
	type PilotView,
	visibleSnapshot,
} from "./viewer/model";

/**
 * A view sequence is a list of report map chapters with an exact revision for
 * every point. The saved source set replaces the search
 * string, which can contain names or private notes, on both screens.
 */
export interface SavedView {
	chapter: Chapter;
	revisions: string[];
	playback: boolean;
}

/** A click inspects a marker. Only filters and “Show only these” narrow a
 * saved map. Slides deliberately keep the item that the host put on screen. */
export function captureView(
	snapshot: PilotSnapshot,
	view: PilotView,
	id: string,
) {
	return captureStep(
		snapshot,
		view.playback ? view : { ...view, selectedId: null },
		id,
	);
}

export function captureStep(
	snapshot: PilotSnapshot,
	view: PilotView,
	id: string,
): SavedView | null {
	const visible = visibleSnapshot(snapshot, view);
	// A slide opened from Popcorn keeps its playable neighbours. Direct
	// projection of a single item must never include neighbouring points.
	const single =
		view.layout === "popcorn" && view.playback ? null : view.selectedId;
	const points = visible.points.filter(
		(p) =>
			!single ||
			(view.entity === "points" ? p.id : p.conversationId) === single,
	);
	if (!points.length) return null;
	// A saved chapter currently refers to point revisions. Do not silently
	// omit a conversation that only has an approved title or summary.
	if (view.entity === "conversations" && !single) {
		const represented = new Set(points.map((p) => p.conversationId));
		if (visible.conversations.some((c) => !represented.has(c.id))) return null;
	}
	return fromStoryStep(
		{
			body: null,
			entity: view.entity,
			ids: points.map((p) => p.id),
			layout: view.layout,
			playback: view.playback,
			revisions: points.map((p) => p.revision),
			selectedId: view.selectedId,
			stepId: id,
			title: null,
		},
		snapshot,
	);
}

export function fromStoryStep(
	input: MapStoryStep,
	snapshot: PilotSnapshot,
): SavedView {
	const { stepId: id, body, title, ...view } = input;
	const included = new Set(input.ids);
	const conversationIds = [
		...new Set(
			snapshot.points
				.filter((p) => included.has(p.id))
				.map((p) => p.conversationId),
		),
	];
	const focusIds = view.selectedId ? [view.selectedId] : [];
	return {
		chapter: {
			author: "host",
			body,
			facts: {},
			id,
			sourceConversationIds: conversationIds,
			sourcePopcornIds: input.ids,
			stage: {
				belowHorizon: "hide",
				camera:
					view.playback && view.selectedId
						? { id: view.selectedId, type: "closeup" }
						: { type: "fit_all" },
				colorBy: view.entity === "points" ? "kind" : "none",
				entityMode: view.entity === "points" ? "popcorns" : "conversations",
				filter: {},
				focusIds,
				highlightEdges: [],
				highlightThemeId: null,
				spotlightIds: [],
			},
			template:
				view.layout === "timeline"
					? "timeline"
					: view.entity === "points"
						? "kinds"
						: "conversations",
			title,
			viewId: view.layout,
		},
		playback: view.playback,
		revisions: input.revisions,
	};
}

export function toStoryStep(step: SavedView): MapStoryStep {
	return {
		...stepReferences(step),
		body: step.chapter.body,
		title: step.chapter.title,
	};
}

export interface ResolvedStep {
	view: PilotView;
	snapshot: PilotSnapshot;
	roomEligible: boolean;
}

/** No writing or private filters are needed to reconstruct a saved view. */
export function stepReferences({ chapter, revisions, playback }: SavedView) {
	return {
		entity:
			chapter.stage.entityMode === "conversations" ? "conversations" : "points",
		ids: chapter.sourcePopcornIds,
		layout:
			MAP_LAYOUTS.find((layout) => layout === chapter.viewId) ?? "columns",
		playback,
		revisions,
		selectedId: chapter.stage.focusIds.at(0) ?? null,
		stepId: chapter.id,
	} as const;
}

/** Never silently replace, drop or add sources when resuming a chapter. */
export function resolveReferences(
	references: ReturnType<typeof stepReferences>,
	snapshot: PilotSnapshot,
): ResolvedStep | null {
	const { ids, revisions, entity, selectedId, layout, playback } = references;
	if (
		!ids.length ||
		ids.length !== revisions.length ||
		new Set(ids).size !== ids.length
	)
		return null;
	const byId = new Map(snapshot.points.map((p) => [p.id, p]));
	const points = [];
	for (const [index, id] of ids.entries()) {
		const item = byId.get(id);
		if (!item || item.revision !== revisions[index]) return null;
		points.push(item);
	}
	const sources = new Set(points.map((p) => p.conversationId));
	const conversations = snapshot.conversations.filter((c) => sources.has(c.id));
	if (conversations.length !== sources.size) return null;
	if (
		selectedId &&
		!(entity === "points" ? points : conversations).some(
			(p) => p.id === selectedId,
		)
	)
		return null;
	return {
		roomEligible: points.every((p) => p.roomEligible),
		snapshot: {
			...snapshot,
			conversations,
			points,
			truncated:
				!selectedId &&
				(snapshot.truncated || snapshot.points.length > SCREEN_ITEM_MAX),
		},
		view: { ...initialPilotView, entity, layout, playback, selectedId },
	};
}

export function resolveStep(
	step: SavedView,
	snapshot: PilotSnapshot,
): ResolvedStep | null {
	const result = resolveReferences(stepReferences(step), snapshot);
	if (!result) return null;
	const sources = new Set(result.snapshot.conversations.map((c) => c.id));
	return step.chapter.sourceConversationIds.length === sources.size &&
		step.chapter.sourceConversationIds.every((id) => sources.has(id))
		? result
		: null;
}

export type Order = { steps: SavedView[]; activeId: string | null };
export type SavedViewSequence = Order & { undo: Order[] };
export const initialStory: SavedViewSequence = {
	activeId: null,
	steps: [],
	undo: [],
};
export type Change =
	| { type: "add"; step: SavedView }
	| { type: "append"; steps: SavedView[] }
	| { type: "edit"; id: string; title: string | null; body: string | null }
	| { type: "load"; order: Order }
	| { type: "remove"; id: string }
	| { type: "move"; id: string; delta: -1 | 1 }
	| { type: "select"; id: string }
	| { type: "undo" };

export function storyReducer(
	state: SavedViewSequence,
	change: Change,
): SavedViewSequence {
	const { steps, activeId, undo } = state;
	if (change.type === "load") return { ...change.order, undo: [] };
	const record = (next: Order) => ({
		...next,
		undo: [...undo.slice(-19), { activeId, steps }],
	});
	if (change.type === "undo") {
		const last = undo.at(-1);
		return last ? { ...last, undo: undo.slice(0, -1) } : state;
	}
	if (change.type === "append") {
		const next = [...steps, ...change.steps];
		if (
			!change.steps.length ||
			next.length > CHAPTER_MAX ||
			new Set(next.map((s) => s.chapter.id)).size !== next.length
		)
			return state;
		return record({ activeId: change.steps[0].chapter.id, steps: next });
	}
	if (change.type === "add")
		return steps.length >= CHAPTER_MAX ||
			steps.some((s) => s.chapter.id === change.step.chapter.id)
			? state
			: record({
					activeId: change.step.chapter.id,
					steps: [...steps, change.step],
				});
	const index = steps.findIndex((s) => s.chapter.id === change.id);
	if (index < 0) return state;
	if (change.type === "select") return { ...state, activeId: change.id };
	if (change.type === "edit") {
		const current = steps[index];
		if (
			current.chapter.title === change.title &&
			current.chapter.body === change.body
		)
			return state;
		const next = steps.slice();
		next[index] = {
			...current,
			chapter: { ...current.chapter, body: change.body, title: change.title },
		};
		return record({ activeId, steps: next });
	}
	const next = steps.slice();
	const [picked] = next.splice(index, 1);
	if (!picked) return state;
	if (change.type === "move") {
		const to = index + change.delta;
		if (to < 0 || to > next.length) return state;
		next.splice(to, 0, picked);
		return record({ activeId, steps: next });
	}
	return record({
		activeId:
			activeId === change.id
				? ((next[index] ?? next[index - 1])?.chapter.id ?? null)
				: activeId,
		steps: next,
	});
}
