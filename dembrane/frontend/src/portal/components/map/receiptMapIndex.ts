import { buildIndex } from "@/features/report-v2/model/index";
import type {
	MapSource,
	PopcornNode,
	ViewSpec,
} from "@/features/report-v2/types";
import type { PopcornMapView } from "./types";

/**
 * The receipt is already a public projection. Feed only its geometry and approved
 * phrases into the report map. Keep quotes on the receipt device, out of the
 * layout worker, and use day membership directly without a conversation graph.
 */
export function receiptMapIndex(view: PopcornMapView) {
	const neighbors = new Map<string, PopcornNode["mstNeighbors"]>();
	const timeMembers = new Map<string, string[]>();
	const popcorns = view.nodes.map(({ id, kind, phrase, date }): PopcornNode => {
		const mstNeighbors: PopcornNode["mstNeighbors"] = [];
		neighbors.set(id, mstNeighbors);
		if (date) {
			const list = timeMembers.get(date) ?? [];
			list.push(id);
			timeMembers.set(date, list);
		}
		return {
			code: "",
			conversationId: "",
			demographics: [],
			echoes: [],
			id,
			importanceRank: null,
			kind,
			mstNeighbors,
			phrase,
			quote: null,
			rev: 1,
			tags: [],
			themeId: null,
			verified: true,
		};
	});
	for (const { source, target, distance } of view.edges) {
		neighbors.get(source)?.push({ distance, id: target });
		neighbors.get(target)?.push({ distance, id: source });
	}
	const bins = [...timeMembers.keys()]
		.sort()
		.map((key) => ({ conversationIds: [], key }));
	const base = {
		entityModes: ["popcorns"],
		origin: "base",
		title: null,
	} satisfies Pick<ViewSpec, "origin" | "title" | "entityModes">;
	const views: ViewSpec[] = [
		{ ...base, id: "mst", type: "tree" },
		{
			...base,
			id: "timeline",
			type: "grid",
			x: { bin: "day", bins, kind: "time" },
		},
		{ ...base, id: "kinds", type: "grid", x: { by: "kind", kind: "group" } },
	];
	return buildIndex({
		conversations: [],
		maxRowsPerColumn: 24,
		measures: [],
		popcorns,
		themes: [],
		timeMembers,
		views,
	} satisfies MapSource);
}

export const searchKey = (text: string, locale: string) =>
	text
		.toLocaleLowerCase(locale)
		.normalize("NFD")
		.replace(/\p{M}+/gu, "")
		.trim();
