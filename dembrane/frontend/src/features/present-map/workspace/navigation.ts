import type {
	PilotPoint,
	PilotSnapshot,
	StakeholderData,
} from "@/features/report-v2/contract/present-map.gen";
import type { PresentationMode } from "../presentation/PresentationBar";
import type { Cell } from "../stakeholders/model";
import {
	initialPilotView,
	type PilotView,
	visiblePointIds,
} from "../viewer/model";

export type Panel = "ask" | "story" | "details" | "results" | "library" | null;
export type PeopleLayout = "grid" | "network" | "popcorn" | "slides";
export type WorkshopContent =
	| PilotView["entity"]
	| "stakeholders"
	| "arguments";
export type ArgumentPlace = {
	mode: PresentationMode;
	id: string | null;
	query: string;
	subset?: string[];
};
export type Focus = {
	/** Ids only. A change to the underlying results is always re-evaluated. */
	conversations?: string[];
	points?: string[];
};
export interface Place {
	view: PilotView;
	argument?: ArgumentPlace | null;
	mapLayout?: Exclude<PilotView["layout"], "popcorn">;
	peopleLayout?: "grid" | "network";
	lastPoint?: string | null;
	people: PeopleLayout | null;
	pair: string | null;
	person?: string | null;
	focus: Focus | null;
	/** Keep the wider keyboard available when the host returns to the stage. */
	beforeCrop?: { entity: PilotView["entity"]; focus: Focus | null } | null;
	facet: "all" | "verified" | "unverified" | "room" | "live";
	kind: string | null;
}
export function formatOf({ argument, people, view }: Place): PresentationMode {
	if (argument) return argument.mode;
	if (people)
		return people === "slides" || people === "popcorn" ? people : "map";
	return view.playback
		? "slides"
		: view.layout === "popcorn"
			? "popcorn"
			: "map";
}

/** Changing the way we present a selection must not introduce a new layout
 * when the host returns to the map. A slide can also open from Popcorn. */
export function changeFormat(
	place: Place,
	mode: PresentationMode,
	selectedId?: string | null,
): Partial<Place> {
	const { people, view, argument } = place;
	if (argument)
		return { argument: { ...argument, id: selectedId ?? argument.id, mode } };
	if (people)
		return { people: mode === "map" ? (place.peopleLayout ?? "grid") : mode };
	const mapLayout =
		view.layout === "popcorn"
			? (place.mapLayout ?? "connections")
			: view.layout;
	return {
		mapLayout,
		view: {
			...view,
			layout:
				mode === "map"
					? mapLayout
					: mode === "popcorn"
						? "popcorn"
						: view.layout,
			playback: mode === "slides",
			selectedId: selectedId ?? view.selectedId,
		},
	};
}
export interface Trail {
	here: Place;
	back: Place[];
	forward: Place[];
}
export type Navigation =
	| { type: "visit"; patch: Partial<Place>; replace?: boolean }
	| { type: "back" | "forward" | "home" };

export const start: Place = {
	facet: "all",
	focus: null,
	kind: null,
	pair: null,
	people: null,
	view: { ...initialPilotView, layout: "connections" },
};
export function arrival(search: string): { trail: Trail; panel: Panel } {
	const params = new URLSearchParams(search);
	const open = params.get("view");
	const panel = params.get("panel");
	const here: Place = { ...start };
	if (open === "stakeholders") here.people = "grid";
	if (open === "conversations")
		here.view = { ...here.view, entity: "conversations" };
	if (open === "popcorn") here.view = { ...here.view, layout: "popcorn" };
	if (open === "arguments")
		here.argument = { id: null, mode: "map", query: "" };
	if (
		open === "local" ||
		open === "timeline" ||
		open === "columns" ||
		open === "frames"
	)
		here.view = { ...here.view, layout: open };
	if (panel === "views" || params.has("views") || params.has("story"))
		return { panel: "story", trail: { back: [], forward: [], here } };
	return {
		panel:
			panel === "ask" ||
			panel === "story" ||
			panel === "library" ||
			panel === "results"
				? panel
				: null,
		trail: { back: [], forward: [], here },
	};
}
/** A cropped set follows the host into Map, Slides or a story. On returning
 * to the same keyboard, let the original handles and hidden ids filter the
 * source once. Applying a time window again to its own subset would shrink it. */
export function carryStageSelection(
	place: Place,
	patch: Partial<Place>,
	entity: PilotView["entity"],
	crop: string[] | null,
): Partial<Place> {
	if (patch.focus !== undefined) return { ...patch, beforeCrop: null };
	const next = { ...place, ...patch };
	const onStage =
		!place.people && !place.argument && place.view.layout === "popcorn";
	const toStage =
		!next.people && !next.argument && next.view.layout === "popcorn";
	if (onStage && !toStage && crop) {
		return {
			...patch,
			beforeCrop: { entity, focus: place.focus },
			focus: {
				...place.focus,
				...(entity === "points" ? { points: crop } : { conversations: crop }),
			},
		};
	}
	if (!onStage && toStage && place.beforeCrop?.entity === next.view.entity) {
		return { ...patch, beforeCrop: null, focus: place.beforeCrop.focus };
	}
	return patch;
}

export function navigation(state: Trail, action: Navigation): Trail {
	const { here, back, forward } = state;
	if (action.type === "back" || action.type === "forward") {
		const undo = action.type === "back";
		const list = undo ? back : forward;
		const visit = list.at(-1);
		if (!visit) return state;
		return {
			back: undo ? back.slice(0, -1) : [...back, here],
			forward: undo ? [...forward, here] : forward.slice(0, -1),
			here: visit,
		};
	}
	const next = action.type === "visit" ? { ...here, ...action.patch } : start;
	if (action.type === "visit" && action.replace)
		return { ...state, here: next };
	return { back: [...back.slice(-39), here], forward: [], here: next };
}

export function restrict(snapshot: PilotSnapshot, focus: Focus): PilotSnapshot {
	const selected = focus.points ? new Set(focus.points) : null;
	const selectedConversations = focus.conversations
		? new Set(focus.conversations)
		: null;
	const points = snapshot.points.filter(
		(p) =>
			(!selected || selected.has(p.id)) &&
			(!selectedConversations || selectedConversations.has(p.conversationId)),
	);
	const keep = selected
		? new Set(points.map((p) => p.conversationId))
		: selectedConversations;
	const conversations = keep
		? snapshot.conversations.filter((c) => keep.has(c.id))
		: snapshot.conversations;
	return { ...snapshot, conversations, points };
}
export function inScope(
	snapshot: PilotSnapshot,
	here: Pick<Place, "focus" | "kind" | "facet">,
) {
	const { focus, kind, facet } = here;
	const source = focus ? restrict(snapshot, focus) : snapshot;
	if (!kind && facet === "all") return source;
	const match = (p: PilotPoint) => {
		if (kind && p.kind !== kind) return false;
		switch (facet) {
			case "verified":
				return p.verified;
			case "unverified":
				return !p.verified;
			case "room":
				return p.roomEligible;
			case "live":
				return p.origin === "present";
			default:
				return true;
		}
	};
	return restrict(source, {
		points: source.points.filter(match).map((p) => p.id),
	});
}

export { visibleSnapshot as resultSet } from "../viewer/model";

/** A cell cites passages. The bridge to the other views is their conversations,
 * never an assertion that all points in those conversations support the relationship. */
export function sourcesOf(cell: Cell) {
	return [...new Set(cell.quotes.map((q) => q.conversationId))];
}

export function scopedPeople(
	data: StakeholderData,
	snapshot: PilotSnapshot,
	filtered: boolean,
) {
	if (!filtered) return data;
	const ids = new Set(snapshot.conversations.map((c) => c.id));
	const quotes = data.quotes.filter((q) => ids.has(q.conversationId));
	const quoteIds = new Set(quotes.map((q) => q.id));
	const relations = data.relations.flatMap((r) => {
		const selected = r.quoteIds.filter((id) => quoteIds.has(id));
		return selected.length
			? [
					{
						between: r.between,
						id: r.id,
						label: selected.length === r.quoteIds.length ? r.label : "",
						quoteIds: selected,
						...(selected.length === r.quoteIds.length && {
							intensity: r.intensity,
							keyword: r.keyword,
							sentiment: r.sentiment,
						}),
					},
				]
			: [];
	});
	// Never carry an assertion about who spoke for themselves over from a larger population.
	return {
		...data,
		conversationCount: ids.size,
		quotes,
		relations,
		stakeholders: data.stakeholders.map((person) => ({
			id: person.id,
			name: person.name,
			rung: "unknown" as const,
		})),
	};
}
export function matchesScope(place: Place) {
	return Boolean(
		place.focus ||
			place.kind ||
			place.facet !== "all" ||
			place.view.query.trim(),
	);
}

/** Go through the same conversation when changing the building block. */
export function switchEntity(
	snapshot: PilotSnapshot,
	view: PilotView,
	entity: PilotView["entity"],
	lastPoint?: string | null,
): PilotView {
	if (view.entity === entity) return view;
	const visible = new Set(visiblePointIds(snapshot, view));
	const points = snapshot.points.filter((p) => visible.has(p.id));
	const members = points.filter((p) => p.conversationId === view.selectedId);
	const selected =
		entity === "points"
			? (members.find((p) => p.id === lastPoint)?.id ??
				members.find((p) => p.verified)?.id ??
				members[0]?.id)
			: points.find((p) => p.id === view.selectedId)?.conversationId;
	return { ...view, entity, selectedId: selected ?? null };
}
