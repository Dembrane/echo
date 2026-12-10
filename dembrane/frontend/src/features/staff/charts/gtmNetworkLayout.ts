import {
	createMstRepulsionForce,
	MST_FORCE_DEFAULTS,
	mstLinkDistance,
	mstViewportForces,
	treeForceParams,
	treeSpreadFor,
} from "@/components/map/graph/forces";
import { calculateInitialPositions } from "@/components/map/graph/layout";
import { mstHopDistances } from "@/components/map/graph/mst";
import { d3, type SimulationNodeDatum } from "@/components/map/renderers/d3";
import type { Edge } from "@/components/map/types";

export type LayoutNode = {
	key: string;
	group: number;
	links: number;
	/** The card's side in map units; CARD.side when left out. */
	size?: number;
};
/** A link; a heavier one (more emails, meetings, shared people) is drawn shorter. */
export type LayoutEdge = { a: string; b: string; weight?: number };
export type Point = { x: number; y: number };

/** A square card's side in map units at the least momentum, the most it grows, and the least room between two cards. */
export const CARD = { gap: 12, maxScale: 1.8, side: 72 };

/** A card's side: the base for no momentum, up to CARD.maxScale times it for the busiest organisation. */
export const cardSide = (momentum: number, maxMomentum: number) =>
	maxMomentum > 0
		? CARD.side *
			(1 + (CARD.maxScale - 1) * Math.sqrt(Math.max(0, momentum) / maxMomentum))
		: CARD.side;

/** Space per card while the forces run, in map units. */
const SPACING = 70;
const GROUP_GAP = 36;
const TICKS = 260;
const COLLISION_PASSES = 60;

type SimNode = SimulationNodeDatum & { id: string; size: number };
type SimLink = {
	source: string;
	target: string;
	tree: boolean;
	weight: number;
};

const sizeOf = (n: { size?: number }) => n.size ?? CARD.side;

/**
 * The map's layout, the same energy model as the conversation map: springs along a spanning
 * tree, repulsion that grows with tree distance, charge, centring and collision. Heavier links
 * are shorter and pull harder. Each connected group is laid out on its own and the groups are
 * packed in rows, largest first. Points are card centres. Deterministic for the same input.
 */
export function layoutNetwork(
	nodes: readonly LayoutNode[],
	edges: readonly LayoutEdge[],
	/** Width over height of the view the map is shown in; groups are packed to that shape. */
	aspect = 1,
	/** The conversation map's density dial: below 1 clumps organisations together, above 1 spreads them. */
	density = 1,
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
		.map((members) => layoutGroup(members, edges, adjacency, density));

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
	density: number,
) {
	const params = treeForceParams(MST_FORCE_DEFAULTS, density);
	const spread = treeSpreadFor(density);
	const ids = new Set(members.map((m) => m.key));
	if (members.length === 1) {
		const s = sizeOf(members[0]);
		return {
			h: s,
			points: new Map([[members[0].key, { x: s / 2, y: s / 2 }]]),
			w: s,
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
		size: sizeOf(m),
		x: start.get(m.key)?.x ?? side / 2,
		y: start.get(m.key)?.y ?? side / 2,
	}));
	const sizeById = new Map(simNodes.map((n) => [n.id, n.size]));
	const links: SimLink[] = edges
		.filter((e) => ids.has(e.a) && ids.has(e.b))
		.map((e) => ({
			source: e.a,
			target: e.b,
			tree: treeKey.has([e.a, e.b].sort().join("|")),
			weight: Math.max(1, e.weight ?? 1),
		}));
	// Cards cannot get closer than their own size, so the dial scales link length fully
	// (not by its square root, as on the conversation map) to clump cards edge to edge.
	const linkLength =
		mstLinkDistance(0.5, MST_FORCE_DEFAULTS.link, viewport.k) * spread;
	const endOf = (end: string | SimNode) =>
		typeof end === "string" ? end : end.id;
	d3.forceSimulation<SimNode>(simNodes)
		.force(
			"link",
			d3
				.forceLink<SimNode, SimLink>(links)
				.id((d) => d.id)
				// A heavier link is shorter, but never shorter than the two cards side by side.
				.distance((l) => {
					const touching =
						((sizeById.get(endOf(l.source)) ?? CARD.side) +
							(sizeById.get(endOf(l.target)) ?? CARD.side)) /
							2 +
						CARD.gap;
					return Math.max(
						touching,
						(linkLength / (1 + Math.log(l.weight))) *
							(touching / (CARD.side + CARD.gap)),
					);
				})
				.strength((l) =>
					Math.min(1, (l.tree ? 0.7 : 0.15) * (1 + Math.log(l.weight))),
				),
		)
		.force(
			"charge",
			d3
				.forceManyBody<SimNode>()
				.strength((-viewport.k / 2) * spread)
				.distanceMax(viewport.chargeDistanceMax),
		)
		.force(
			"center",
			d3.forceCenter<SimNode>(viewport.centerX, viewport.centerY).strength(1),
		)
		.force(
			"collision",
			d3.forceCollide<SimNode>().radius((d) => (d.size * Math.SQRT2) / 2),
		)
		.force(
			"mstRepulsion",
			createMstRepulsionForce<SimNode>(
				mstHopDistances(
					members.map((m) => ({ id: m.key })),
					tree,
				),
				params.mstRepulsionCoeff * viewport.k,
			).setMaxDistance(viewport.mstRepulsionMaxDistance),
		)
		.stop()
		.tick(TICKS);

	separateCards(simNodes);

	let minX = Number.POSITIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const n of simNodes) {
		minX = Math.min(minX, (n.x ?? 0) - n.size / 2);
		minY = Math.min(minY, (n.y ?? 0) - n.size / 2);
		maxX = Math.max(maxX, (n.x ?? 0) + n.size / 2);
		maxY = Math.max(maxY, (n.y ?? 0) + n.size / 2);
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

/** Whether two square cards of the given sides, grown by the gap, overlap. */
export const cardsOverlap = (
	a: Point,
	b: Point,
	sizeA: number = CARD.side,
	sizeB: number = CARD.side,
) => {
	const span = (sizeA + sizeB) / 2 + CARD.gap;
	return Math.abs(a.x - b.x) < span && Math.abs(a.y - b.y) < span;
};

/**
 * Moves overlapping cards apart along their smaller overlap until none overlap, as the
 * conversation map does; if that does not settle, scales the group by what separates them.
 */
function separateCards(nodes: SimNode[]) {
	for (let pass = 0; pass < COLLISION_PASSES; pass++) {
		let moved = false;
		for (let i = 0; i < nodes.length; i++) {
			for (let j = i + 1; j < nodes.length; j++) {
				const a = nodes[i];
				const b = nodes[j];
				const span = (a.size + b.size) / 2 + CARD.gap;
				const dx = (b.x ?? 0) - (a.x ?? 0);
				const dy = (b.y ?? 0) - (a.y ?? 0);
				const ox = span - Math.abs(dx);
				const oy = span - Math.abs(dy);
				if (ox <= 0 || oy <= 0) continue;
				moved = true;
				const tie = i % 2 ? -1 : 1;
				if (ox < oy) {
					const push = (ox + 1e-6) / 2;
					const sign = dx < 0 ? -1 : dx > 0 ? 1 : tie;
					a.x = (a.x ?? 0) - sign * push;
					b.x = (b.x ?? 0) + sign * push;
				} else {
					const push = (oy + 1e-6) / 2;
					const sign = dy < 0 ? -1 : dy > 0 ? 1 : tie;
					a.y = (a.y ?? 0) - sign * push;
					b.y = (b.y ?? 0) + sign * push;
				}
			}
		}
		if (!moved) return;
	}
	// Last resort: spread the whole group by the factor that clears every pair.
	let scale = 1;
	for (let i = 0; i < nodes.length; i++)
		for (let j = i + 1; j < nodes.length; j++) {
			const span = (nodes[i].size + nodes[j].size) / 2 + CARD.gap;
			const dx = Math.abs((nodes[j].x ?? 0) - (nodes[i].x ?? 0));
			const dy = Math.abs((nodes[j].y ?? 0) - (nodes[i].y ?? 0));
			if (dx >= span || dy >= span) continue;
			const need = Math.min(
				dx > 0 ? span / dx : Number.POSITIVE_INFINITY,
				dy > 0 ? span / dy : Number.POSITIVE_INFINITY,
			);
			if (Number.isFinite(need)) scale = Math.max(scale, need);
		}
	for (const n of nodes) {
		n.x = (n.x ?? 0) * scale * 1.000001;
		n.y = (n.y ?? 0) * scale * 1.000001;
	}
}
