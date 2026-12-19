import { mstFromOrderedEdges } from "@/components/map/graph/mst";
import { buildIndex } from "@/features/report-v2/model/index";
import type {
	MapSource,
	PopcornNode,
	ViewSpec,
} from "@/features/report-v2/types";
import type { PopcornMapEdge, PopcornMapNode, PopcornMapView } from "./types";

// Only decode when a subset actually needs the distances. The query owns
// the lifetime of the table, which is reused as the participant types.
const tables = new WeakMap<PopcornMapView, DataView>();
function pairTable(view: PopcornMapView) {
	if (!view.pairs) return;
	const cached = tables.get(view);
	if (cached) return cached;
	const packed = atob(view.pairs);
	const bytes = new Uint8Array(packed.length);
	for (let i = 0; i < bytes.length; i++) bytes[i] = packed.charCodeAt(i);
	const words = new DataView(bytes.buffer);
	tables.set(view, words);
	return words;
}

/**
 * The server has ordered the pairs by cosine distance including ties, before
 * rounding. Only yield pairs of actual matches. Never link via hidden points.
 * The packed table stays here on the device, outside the layout worker.
 */
function* matchingEdges(
	view: PopcornMapView,
	nodes: PopcornMapNode[],
): Generator<PopcornMapEdge> {
	const included = new Set(nodes.map((n) => n.id));
	const words = pairTable(view);
	if (words) {
		const visible = view.nodes.map((n) => (included.has(n.id) ? n.id : null));
		for (let i = 0; i + 4 <= words.byteLength; i += 4) {
			// receipt/map.ts packs two 9-bit positions and a 14-bit distance.
			const word = words.getUint32(i, true);
			const source = visible[word & 511];
			const target = visible[(word >>> 9) & 511];
			if (source && target)
				yield { distance: (word >>> 18) / 10_000, source, target };
		}
	}
	// Older servers and examples may provide only the tree. Retain every
	// usable link, then connect any remaining components at maximum distance,
	// just as the full map does for nodes with no embedding.
	for (const edge of view.edges) {
		if (included.has(edge.source) && included.has(edge.target)) yield edge;
	}
	for (let i = 1; i < nodes.length; i++) {
		yield { distance: 1, source: nodes[i - 1].id, target: nodes[i].id };
	}
}

/**
 * The receipt is already a public projection. Feed only its geometry and approved
 * phrases into the report map. Keep quotes on the receipt device, out of the
 * layout worker, and use day membership directly without a conversation graph.
 */
export function receiptMapIndex(view: PopcornMapView, nodes = view.nodes) {
	const edges =
		nodes === view.nodes
			? view.edges
			: mstFromOrderedEdges(nodes, matchingEdges(view, nodes));
	const neighbors = new Map<string, PopcornNode["mstNeighbors"]>();
	const timeMembers = new Map<string, string[]>();
	const popcorns = nodes.map(({ id, kind, phrase, date }): PopcornNode => {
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
	for (const { source, target, distance } of edges) {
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
