import {
	createMstRepulsionForce,
	MST_FORCE_DEFAULTS,
	mstLinkDistance,
	mstViewportForces,
} from "@/components/map/graph/forces";
import { calculateInitialPositions } from "@/components/map/graph/layout";
import { mstHopDistances } from "@/components/map/graph/mst";
import { d3, type SimulationNodeDatum } from "@/components/map/renderers/d3";
import type { Edge } from "@/components/map/types";

export type LayoutNode = {
	key: string;
	group: number;
	links: number;
	/** Width of the node's label in map units; counted so packed groups do not overlap labels. */
	labelWidth?: number;
};
export type LayoutEdge = { a: string; b: string };
export type Point = { x: number; y: number };

/** Space per node, in map units; node radii are drawn on the same scale. */
const SPACING = 52;
const GROUP_GAP = 60;
const TICKS = 260;

export const nodeRadius = (links: number) => 4 + Math.sqrt(links) * 2.4;

type SimNode = SimulationNodeDatum & { id: string; r: number };
type SimLink = { source: string; target: string; tree: boolean };

/**
 * The map's layout, the same energy model as the conversation map: springs along a spanning
 * tree, repulsion that grows with tree distance, charge, centring and collision. Each connected
 * group is laid out on its own and the groups are packed in rows, largest first. Deterministic
 * for the same input.
 */
export function layoutNetwork(
	nodes: readonly LayoutNode[],
	edges: readonly LayoutEdge[],
	/** Width over height of the view the map is shown in; groups are packed to that shape. */
	aspect = 1,
): Map<string, Point> {
	const byGroup = new Map<number, LayoutNode[]>();
	for (const n of [...nodes].sort((x, y) => x.key.localeCompare(y.key))) {
		const g = byGroup.get(n.group);
		if (g) g.push(n);
		else byGroup.set(n.group, [n]);
	}
	const adjacency = new Map<string, string[]>();
	for (const e of edges) {
		adjacency.set(e.a, [...(adjacency.get(e.a) ?? []), e.b]);
		adjacency.set(e.b, [...(adjacency.get(e.b) ?? []), e.a]);
	}

	const laidOut = [...byGroup.values()]
		.sort((x, y) => y.length - x.length || x[0].key.localeCompare(y[0].key))
		.map((members) => layoutGroup(members, edges, adjacency));

	// Shelf packing: rows of groups, about as wide as the whole map is tall.
	const area = laidOut.reduce(
		(s, g) => s + (g.w + GROUP_GAP) * (g.h + GROUP_GAP),
		0,
	);
	const rowWidth = Math.max(Math.sqrt(area * aspect) * 1.1, laidOut[0]?.w ?? 0);
	const out = new Map<string, Point>();
	let x = 0;
	let y = 0;
	let rowHeight = 0;
	for (const g of laidOut) {
		if (x > 0 && x + g.w > rowWidth) {
			x = 0;
			y += rowHeight + GROUP_GAP;
			rowHeight = 0;
		}
		for (const [key, p] of g.points) out.set(key, { x: p.x + x, y: p.y + y });
		x += g.w + GROUP_GAP;
		rowHeight = Math.max(rowHeight, g.h);
	}
	return out;
}

function layoutGroup(
	members: LayoutNode[],
	edges: readonly LayoutEdge[],
	adjacency: Map<string, string[]>,
) {
	const ids = new Set(members.map((m) => m.key));
	if (members.length === 1) {
		const r = nodeRadius(members[0].links);
		return {
			h: 2 * r,
			points: new Map([[members[0].key, { x: r, y: r }]]),
			w: 2 * r + (members[0].labelWidth ?? 0),
		};
	}
	// Spanning tree by breadth-first search from the best-connected node.
	const root = [...members].sort(
		(x, y) => y.links - x.links || x.key.localeCompare(y.key),
	)[0];
	const tree: Edge[] = [];
	const seen = new Set([root.key]);
	const queue = [root.key];
	while (queue.length > 0) {
		const at = queue.shift() as string;
		for (const nb of [...(adjacency.get(at) ?? [])].sort()) {
			if (!ids.has(nb) || seen.has(nb)) continue;
			seen.add(nb);
			queue.push(nb);
			tree.push({ distance: 0.5, source: at, target: nb });
		}
	}
	const treeKey = new Set(
		tree.map((e) => [e.source, e.target].sort().join("|")),
	);
	const side = Math.sqrt(members.length) * SPACING * 2;
	const start = calculateInitialPositions(
		members.map((m) => ({ id: m.key })),
		tree,
		side,
		side,
		root.key,
	);
	const viewport = mstViewportForces(side, side, members.length);
	const simNodes: SimNode[] = members.map((m) => ({
		id: m.key,
		r: nodeRadius(m.links),
		x: start.get(m.key)?.x ?? side / 2,
		y: start.get(m.key)?.y ?? side / 2,
	}));
	const links: SimLink[] = edges
		.filter((e) => ids.has(e.a) && ids.has(e.b))
		.map((e) => ({
			source: e.a,
			target: e.b,
			tree: treeKey.has([e.a, e.b].sort().join("|")),
		}));
	const linkLength = mstLinkDistance(0.5, MST_FORCE_DEFAULTS.link, viewport.k);
	d3.forceSimulation<SimNode>(simNodes)
		.force(
			"link",
			d3
				.forceLink<SimNode, SimLink>(links)
				.id((d) => d.id)
				.distance(linkLength)
				.strength((l) => (l.tree ? 1 : 0.15)),
		)
		.force(
			"charge",
			d3
				.forceManyBody<SimNode>()
				.strength(-viewport.k / 2)
				.distanceMax(viewport.chargeDistanceMax),
		)
		.force(
			"center",
			d3.forceCenter<SimNode>(viewport.centerX, viewport.centerY).strength(1),
		)
		.force(
			"collision",
			d3.forceCollide<SimNode>().radius((d) => d.r + 3),
		)
		.force(
			"mstRepulsion",
			createMstRepulsionForce<SimNode>(
				mstHopDistances(
					members.map((m) => ({ id: m.key })),
					tree,
				),
				MST_FORCE_DEFAULTS.mstRepulsionCoeff * viewport.k,
			).setMaxDistance(viewport.mstRepulsionMaxDistance),
		)
		.stop()
		.tick(TICKS);

	let minX = Number.POSITIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	const labelOf = new Map(members.map((m) => [m.key, m.labelWidth ?? 0]));
	for (const n of simNodes) {
		minX = Math.min(minX, (n.x ?? 0) - n.r);
		minY = Math.min(minY, (n.y ?? 0) - n.r);
		maxX = Math.max(maxX, (n.x ?? 0) + n.r + (labelOf.get(n.id) ?? 0));
		maxY = Math.max(maxY, (n.y ?? 0) + n.r);
	}
	return {
		h: maxY - minY,
		points: new Map(
			simNodes.map((n) => [
				n.id,
				{ x: (n.x ?? 0) - minX, y: (n.y ?? 0) - minY },
			]),
		),
		w: maxX - minX,
	};
}
