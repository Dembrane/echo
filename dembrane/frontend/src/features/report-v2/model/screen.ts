import type {
	AnyArtifact,
	EntityMode,
	MapIndex,
	NodeType,
	PopcornNode,
} from "../types";
import type { FilterMatchResult } from "./filters";

type Neighbor = PopcornNode["mstNeighbors"][number];

/**
 * The most cards the map draws at once. A report holds up to 3,000 Popcorns; the map shows the
 * finest layer that stays within this after the filters.
 */
export const SCREEN_ITEM_MAX = 1000;

/** Cards of each type after the filters. */
export type LayerCounts = Readonly<Record<NodeType, number>>;

/** The types of card the reader can switch on, finest first. */
export const LAYERS: readonly NodeType[] = [
	"popcorn",
	"conversation",
	"project",
];

/**
 * The types each building block lays out. Stored reports, chapters and links name a mode;
 * the reader's switches are a set of types.
 */
export const MODE_LAYERS: Readonly<Record<EntityMode, readonly NodeType[]>> = {
	both: ["popcorn", "conversation"],
	conversations: ["conversation"],
	popcorns: ["popcorn"],
	projects: ["popcorn", "conversation", "project"],
};

const MODE_ORDER: readonly EntityMode[] = [
	"popcorns",
	"conversations",
	"both",
	"projects",
];

/** Cards of each type after the filters (all of them when no filter is on). */
export function layerCounts(
	index: MapIndex,
	match: FilterMatchResult | null,
): LayerCounts {
	if (!match) {
		return {
			conversation: index.conversations.size,
			popcorn: index.artifact?.graph?.nodes.length ?? index.popcorns.size,
			project: index.projects.size,
		};
	}
	let project = 0;
	for (const id of index.projects.keys()) if (match.all.has(id)) project++;
	return {
		conversation: match.conversations.size,
		popcorn: match.popcorns.size,
		project,
	};
}

export const cardCount = (
	layers: readonly NodeType[],
	counts: LayerCounts,
): number => layers.reduce((n, type) => n + counts[type], 0);

export const modeFits = (mode: EntityMode, counts: LayerCounts): boolean =>
	cardCount(MODE_LAYERS[mode], counts) <= SCREEN_ITEM_MAX;

/** The smallest offered building block that lays out every one of `layers`, or null. */
export function modeFor(
	offered: readonly EntityMode[],
	layers: readonly NodeType[],
): EntityMode | null {
	return (
		MODE_ORDER.find(
			(mode) =>
				offered.includes(mode) &&
				layers.every((type) => MODE_LAYERS[mode].includes(type)),
		) ?? null
	);
}

/** The types a view can show. */
export const offeredLayers = (offered: readonly EntityMode[]): NodeType[] =>
	LAYERS.filter((type) => offered.some((m) => MODE_LAYERS[m].includes(type)));

/**
 * The types the map shows: the ones the reader switched on that the view offers, dropping the
 * finest while their cards add up to more than SCREEN_ITEM_MAX; when one type alone is too many,
 * the finest offered type that fits on its own; null when none does.
 */
export function shownLayers(
	offered: readonly EntityMode[],
	wanted: readonly NodeType[],
	counts: LayerCounts,
): NodeType[] | null {
	const available = offeredLayers(offered);
	let layers = available.filter((type) => wanted.includes(type));
	if (layers.length === 0) layers = available.slice(0, 1);
	while (
		layers.length > 1 &&
		(cardCount(layers, counts) > SCREEN_ITEM_MAX || !modeFor(offered, layers))
	) {
		layers = layers.slice(1);
	}
	if (
		layers.length > 0 &&
		cardCount(layers, counts) <= SCREEN_ITEM_MAX &&
		modeFor(offered, layers)
	) {
		return layers;
	}
	const single = available.find((type) => counts[type] <= SCREEN_ITEM_MAX);
	return single ? [single] : null;
}

/**
 * The offered types that are off and would take the map over SCREEN_ITEM_MAX: "alone" when the
 * type alone has too many cards, "together" when it does with the types already on.
 */
export function overLimitLayers(
	offered: readonly EntityMode[],
	shown: readonly NodeType[] | null,
	counts: LayerCounts,
): Map<NodeType, "alone" | "together"> {
	const over = new Map<NodeType, "alone" | "together">();
	for (const type of offeredLayers(offered)) {
		if (shown?.includes(type)) continue;
		if (counts[type] > SCREEN_ITEM_MAX) over.set(type, "alone");
		else if (cardCount([...(shown ?? []), type], counts) > SCREEN_ITEM_MAX)
			over.set(type, "together");
	}
	return over;
}

/**
 * The reader's switches after pressing `type`: off when on (never the last one), else on; a set
 * no building block of the view lays out becomes `type` alone.
 */
export function toggleLayer(
	offered: readonly EntityMode[],
	current: readonly NodeType[],
	type: NodeType,
): NodeType[] {
	if (current.includes(type)) {
		return current.length > 1
			? current.filter((t) => t !== type)
			: [...current];
	}
	const next = LAYERS.filter((t) => t === type || current.includes(t));
	return modeFor(offered, next) ? next : [type];
}

/**
 * The Popcorns the map lays out. A report with more than SCREEN_ITEM_MAX Popcorns lays out only
 * the filter's matches while Popcorns are shown, and none while they are not; null means all.
 */
export function mapPopcornIds(
	index: MapIndex,
	match: FilterMatchResult | null,
	shown: readonly NodeType[] | null,
): ReadonlySet<string> | null {
	if (index.popcorns.size <= SCREEN_ITEM_MAX) return null;
	if (match && shown?.includes("popcorn")) return match.popcorns;
	return NONE;
}
const NONE: ReadonlySet<string> = new Set();

/**
 * Where an id is on a map that holds fewer Popcorns than the report: a Popcorn the map does not
 * hold stands for its conversation, so a close-up, a chapter's focus or a selection still lands.
 */
export function onMap(full: MapIndex, map: MapIndex): (id: string) => string {
	if (full === map) return (id) => id;
	return (id) =>
		map.typeOf.has(id) ? id : (full.popcorns.get(id)?.conversationId ?? id);
}

/** Build just the chosen group's tree. An older report or a group whose membership
 * changed keeps its normal map. Never infer distances through absent cards. */
export function isolatedTree(
	artifact: AnyArtifact,
	id?: string,
): AnyArtifact | null {
	const tree = id && artifact.subsetTrees?.[id];
	const view = artifact.views.find((v) => v.id === "mst" && v.type === "tree");
	if (!tree || !view || tree.edges.length >= SCREEN_ITEM_MAX) return null;
	const neighbors = new Map<string, Neighbor[]>([[tree.rootId, []]]);
	const link = (a: string, b: string, distance: number) => {
		const list = neighbors.get(a) ?? [];
		list.push({ distance, id: b });
		neighbors.set(a, list);
	};
	for (const [a, b, d] of tree.edges) {
		link(a, b, d);
		link(b, a, d);
	}
	const popcorns = artifact.popcorns
		.filter((p) => neighbors.has(p.id))
		.map((p) => ({ ...p, mstNeighbors: neighbors.get(p.id) ?? [] }));
	if (popcorns.length !== tree.edges.length + 1) return null;
	return {
		...artifact,
		meta: { ...artifact.meta, rootId: tree.rootId },
		popcorns,
		views: [{ ...view, coords: undefined, entityModes: ["popcorns"] }],
	} as AnyArtifact;
}

/**
 * The artifact with only the `keep` Popcorns. Each kept Popcorn's tree neighbours become its
 * nearest kept neighbours along the full tree, so the kept Popcorns still form one tree; the
 * distance of a joined path is its length, at most 1.
 */
export function keepPopcorns(
	artifact: AnyArtifact,
	keep: ReadonlySet<string>,
): AnyArtifact {
	if (keep.size === 0) return { ...artifact, popcorns: [] } as AnyArtifact;
	const byId = new Map(artifact.popcorns.map((p) => [p.id, p]));
	const edges = new Map<string, Neighbor[]>();
	const add = (from: string, to: Neighbor) => {
		const list = edges.get(from);
		if (list) list.push(to);
		else edges.set(from, [to]);
	};
	const link = (a: string, b: string, distance: number) => {
		const d = Math.min(1, Math.round(distance * 10_000) / 10_000);
		add(a, { distance: d, id: b });
		add(b, { distance: d, id: a });
	};

	// Walk the tree from a kept Popcorn (the root when kept); each node remembers its nearest
	// kept ancestor and the path length to it.
	const seen = new Set<string>();
	const starts = [artifact.meta.rootId, ...[...keep].sort()].filter((id) =>
		keep.has(id),
	);
	for (const start of starts) {
		if (seen.has(start) || !byId.has(start)) continue;
		seen.add(start);
		const queue: { id: string; kept: string | null; length: number }[] = [
			{ id: start, kept: null, length: 0 },
		];
		for (let i = 0; i < queue.length; i++) {
			const { id, kept, length } = queue[i] as (typeof queue)[number];
			let anchor = kept;
			let toAnchor = length;
			if (keep.has(id)) {
				if (kept) link(id, kept, length);
				anchor = id;
				toAnchor = 0;
			}
			for (const edge of byId.get(id)?.mstNeighbors ?? []) {
				if (seen.has(edge.id) || !byId.has(edge.id)) continue;
				seen.add(edge.id);
				queue.push({
					id: edge.id,
					kept: anchor,
					length: toAnchor + edge.distance,
				});
			}
		}
	}

	const popcorns: PopcornNode[] = artifact.popcorns
		.filter((p) => keep.has(p.id))
		.map((p) => ({ ...p, mstNeighbors: edges.get(p.id) ?? [] }));
	return { ...artifact, popcorns } as AnyArtifact;
}
