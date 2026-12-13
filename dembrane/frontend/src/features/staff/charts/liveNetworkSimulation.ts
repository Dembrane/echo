import {
	d3,
	type Force,
	type Simulation,
	type SimulationNodeDatum,
} from "@/components/map/renderers/d3";
import { CARD, type Point } from "./gtmNetworkLayout";

export type LiveNode = SimulationNodeDatum & {
	key: string;
	size: number;
	/** Where the card rests: the computed layout, or where the viewer dropped it. */
	anchor: Point;
};
type LiveLink = {
	source: string | LiveNode;
	target: string | LiveNode;
	weight: number;
};

/** How hard each card is pulled back to its resting place; the links and collisions work against it. */
const ANCHOR = 0.08;
/** Energy while a card is dragged: enough that its neighbours follow and others make room. */
const DRAG_HEAT = 0.3;

/** Pulls every card towards its anchor. */
function anchorForce(strength: number): Force<LiveNode> {
	let nodes: LiveNode[] = [];
	const force = ((alpha: number) => {
		for (const n of nodes) {
			n.vx = (n.vx ?? 0) + (n.anchor.x - (n.x ?? 0)) * strength * alpha;
			n.vy = (n.vy ?? 0) + (n.anchor.y - (n.y ?? 0)) * strength * alpha;
		}
	}) as Force<LiveNode>;
	force.initialize = (n) => {
		nodes = n;
	};
	return force;
}

/**
 * Pushes overlapping square cards apart along their smaller overlap, one pass per tick.
 * ponytail: all pairs each tick (about 110k checks at 472 cards); add a quadtree if maps grow to thousands.
 */
function squareCollide(): Force<LiveNode> {
	let nodes: LiveNode[] = [];
	const force = (() => {
		for (let i = 0; i < nodes.length; i++) {
			const a = nodes[i];
			for (let j = i + 1; j < nodes.length; j++) {
				const b = nodes[j];
				const span = (a.size + b.size) / 2 + CARD.gap;
				const dx = (b.x ?? 0) - (a.x ?? 0);
				const dy = (b.y ?? 0) - (a.y ?? 0);
				const ox = span - Math.abs(dx);
				const oy = span - Math.abs(dy);
				if (ox <= 0 || oy <= 0) continue;
				// A pinned (dragged) card does not move; the other takes the whole push.
				const shareA = a.fx != null ? 0 : b.fx != null ? 1 : 0.5;
				if (ox < oy) {
					const sign = dx < 0 ? -1 : 1;
					a.x = (a.x ?? 0) - sign * ox * shareA;
					b.x = (b.x ?? 0) + sign * ox * (1 - shareA);
				} else {
					const sign = dy < 0 ? -1 : 1;
					a.y = (a.y ?? 0) - sign * oy * shareA;
					b.y = (b.y ?? 0) + sign * oy * (1 - shareA);
				}
			}
		}
	}) as Force<LiveNode>;
	force.initialize = (n) => {
		nodes = n;
	};
	return force;
}

/**
 * A running simulation over the computed layout. Cards start where they are now (or at the
 * layout) and glide to their anchors; dragging pins a card and heats the simulation so its
 * links pull neighbours along. `onTick` gets every node each frame; the simulation stops by
 * itself once it has settled.
 */
export function createLiveSimulation(opts: {
	nodes: { key: string; size: number; start: Point; anchor: Point }[];
	edges: { a: string; b: string; weight: number }[];
	onTick: (nodes: readonly LiveNode[]) => void;
	/** Start without motion (reduced motion, or nothing moved). */
	still: boolean;
}) {
	const nodes: LiveNode[] = opts.nodes.map((n) => ({
		anchor: n.anchor,
		key: n.key,
		size: n.size,
		x: n.start.x,
		y: n.start.y,
	}));
	const byKey = new Map(nodes.map((n) => [n.key, n]));
	const links: LiveLink[] = opts.edges.map((e) => ({
		source: e.a,
		target: e.b,
		weight: Math.max(1, e.weight),
	}));
	// Each link rests at the length the computed layout gave it, so the map does not drift.
	const restLength = (l: LiveLink) => {
		const s = typeof l.source === "string" ? byKey.get(l.source) : l.source;
		const t = typeof l.target === "string" ? byKey.get(l.target) : l.target;
		if (!s || !t) return CARD.side;
		return Math.max(
			(s.size + t.size) / 2 + CARD.gap,
			Math.hypot(s.anchor.x - t.anchor.x, s.anchor.y - t.anchor.y),
		);
	};
	const sim: Simulation<LiveNode> = d3
		.forceSimulation<LiveNode>(nodes)
		.force(
			"link",
			d3
				.forceLink<LiveNode, LiveLink>(links)
				.id((d) => d.key)
				.distance(restLength)
				.strength((l) => Math.min(0.6, 0.12 * (1 + Math.log(l.weight)))),
		)
		.force("anchor", anchorForce(ANCHOR))
		.force("collide", squareCollide())
		.alpha(opts.still ? 0 : 0.6)
		.alphaDecay(0.03)
		.on("tick", () => opts.onTick(nodes));
	if (opts.still) {
		sim.stop();
		opts.onTick(nodes);
	}

	return {
		/** Leaves the card pinned where it was dropped; its neighbours keep settling around it. */
		drop(key: string) {
			const n = byKey.get(key);
			if (n && n.fx != null && n.fy != null) n.anchor = { x: n.fx, y: n.fy };
			sim.alphaTarget(0);
		},
		/** Pins a card under the pointer and wakes the simulation. */
		grab(key: string) {
			const n = byKey.get(key);
			if (!n) return;
			n.fx = n.x;
			n.fy = n.y;
			sim.alphaTarget(DRAG_HEAT).restart();
		},
		move(key: string, to: Point) {
			const n = byKey.get(key);
			if (!n) return;
			n.fx = to.x;
			n.fy = to.y;
		},
		position: (key: string): Point | undefined => {
			const n = byKey.get(key);
			return n ? { x: n.x ?? 0, y: n.y ?? 0 } : undefined;
		},
		stop: () => sim.stop(),
	};
}

export type LiveSimulation = ReturnType<typeof createLiveSimulation>;
