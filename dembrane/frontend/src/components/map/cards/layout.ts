import {
	createMstRepulsionForce,
	MST_FORCE_DEFAULTS,
	mstLinkDistance,
	mstViewportForces,
} from "@/components/map/graph/forces";
import { calculateInitialPositions } from "@/components/map/graph/layout";
import { findGraphCenter, mstHopDistances } from "@/components/map/graph/mst";
import type { Edge } from "@/components/map/types";
import { type PlanarGuard, planarGuard } from "./planar";

/** A card's box in map units. Zoom changes what is drawn inside it, never its size. */
export interface CardBox {
	w: number;
	h: number;
	/** The least room between two cards. */
	gap: number;
}

export const CARD_BOX: CardBox = { gap: 24, h: 132, w: 176 };

export type Point = { x: number; y: number };

const TICKS = 160;
const ALPHA_DECAY = 0.042;
const VELOCITY_KEEP = 0.6;
const COLLISION_PASSES = 40;
const SCALE_ROUNDS = 20;
/** Collisions resolve a hair past the gap, so float error never reads as an overlap. */
const SLACK = 1e-6;

type XY = { x: number; y: number };
type SimNode = XY & { id: string; vx: number; vy: number };

/** The side of the square the forces are tuned to for n cards. */
export const layoutSide = (n: number, box: CardBox = CARD_BOX) =>
	Math.sqrt(n * (box.w + box.gap) * (box.h + box.gap) * 2.2);

/** Whether two cards' boxes, grown by the gap, intersect. */
export const overlaps = (a: Point, b: Point, box: CardBox = CARD_BOX) =>
	Math.abs(a.x - b.x) < box.w + box.gap &&
	Math.abs(a.y - b.y) < box.h + box.gap;

/** One pass of box collision: each overlapping pair moves apart along its smaller overlap. */
function collide(nodes: XY[], box: CardBox, guard?: PlanarGuard): boolean {
	const spanX = box.w + box.gap;
	const spanY = box.h + box.gap;
	let moved = false;
	for (let i = 0; i < nodes.length; i++) {
		const a = nodes[i];
		for (let j = i + 1; j < nodes.length; j++) {
			const b = nodes[j];
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const ox = spanX - Math.abs(dx);
			const oy = spanY - Math.abs(dy);
			if (ox <= 0 || oy <= 0) continue;
			// The smaller overlap relative to the box, so a crowd spreads round, not in a column.
			let px = 0;
			let py = 0;
			if (ox / spanX < oy / spanY) px = ((ox + SLACK) / 2) * (dx < 0 ? -1 : 1);
			else py = ((oy + SLACK) / 2) * (dy < 0 ? -1 : 1);
			if (guard) {
				// A held pair counts as unmoved, so the passes end and the scale step separates it.
				const ma = guard.move(i, a.x - px, a.y - py);
				const mb = guard.move(j, b.x + px, b.y + py);
				moved ||= ma || mb;
				continue;
			}
			moved = true;
			a.x -= px;
			a.y -= py;
			b.x += px;
			b.y += py;
		}
	}
	return moved;
}

/**
 * The scale about the origin that leaves no pair overlapping: for each overlapping pair,
 * the least factor that clears it on one axis; the largest of those clears them all.
 */
function separatingScale(nodes: XY[], box: CardBox): number {
	const spanX = box.w + box.gap;
	const spanY = box.h + box.gap;
	let scale = 1;
	for (let i = 0; i < nodes.length; i++) {
		for (let j = i + 1; j < nodes.length; j++) {
			const dx = Math.abs(nodes[j].x - nodes[i].x);
			const dy = Math.abs(nodes[j].y - nodes[i].y);
			if (dx >= spanX || dy >= spanY) continue;
			const need = Math.min(
				dx > 0 ? spanX / dx : Number.POSITIVE_INFINITY,
				dy > 0 ? spanY / dy : Number.POSITIVE_INFINITY,
			);
			scale = Math.max(scale, need);
		}
	}
	return scale * (1 + SLACK);
}

/** Nudges nodes that sit on exactly the same point apart, so every centre is distinct. */
function separateCoincident(nodes: XY[]) {
	const seen = new Set<string>();
	nodes.forEach((node, index) => {
		let key = `${node.x},${node.y}`;
		for (let tries = 0; seen.has(key) && tries < 1000; tries++) {
			node.x += (index + 1) * 1e-3;
			key = `${node.x},${node.y}`;
		}
		seen.add(key);
	});
}

const anyOverlap = (nodes: XY[], box: CardBox) => {
	for (let i = 0; i < nodes.length; i++)
		for (let j = i + 1; j < nodes.length; j++)
			if (overlaps(nodes[i], nodes[j], box)) return true;
	return false;
};

/**
 * The guarantee, in place: settle boxes alone, spread out a little when they will not
 * settle, and as a last step scale by exactly what separates every remaining pair.
 */
export function resolveOverlaps(
	nodes: XY[],
	box: CardBox = CARD_BOX,
	guard?: PlanarGuard,
) {
	separateCoincident(nodes);
	guard?.sync();
	for (let round = 0; round < SCALE_ROUNDS; round++) {
		for (let pass = 0; pass < COLLISION_PASSES; pass++)
			if (!collide(nodes, box, guard)) break;
		if (!anyOverlap(nodes, box)) return;
		for (const node of nodes) {
			node.x *= 1.1;
			node.y *= 1.1;
		}
		guard?.sync();
	}
	if (!anyOverlap(nodes, box)) return;
	separateCoincident(nodes);
	guard?.sync();
	const scale = separatingScale(nodes, box);
	for (const node of nodes) {
		node.x *= scale;
		node.y *= scale;
	}
	guard?.sync();
}

/**
 * Positions of card centres in map units, with no two cards (grown by the gap) touching.
 * Starts from the radial tree of the dashboard's map, runs a short energy settle (links
 * by cosine distance, charge, hop-weighted tree repulsion), then resolves boxes until no
 * pair overlaps. Synchronous and deterministic.
 *
 * With `flat`, the tree stays flat: the radial start has no crossing lines, and every move after
 * it goes through a planar guard, so no two lines cross and no card comes to sit on a line it
 * does not end (`flat` names the card size and the room kept round it).
 */
export function settleLayout(
	nodes: ReadonlyArray<{ id: string }>,
	edges: ReadonlyArray<Edge>,
	box: CardBox = CARD_BOX,
	flat?: { card: { w: number; h: number }; pad: number },
): Map<string, Point> {
	const out = new Map<string, Point>();
	const n = nodes.length;
	if (n === 0) return out;
	if (n === 1) {
		out.set(nodes[0].id, { x: 0, y: 0 });
		return out;
	}

	const ids = new Set(nodes.map((node) => node.id));
	const tree = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
	const side = layoutSide(n, box);
	const view = mstViewportForces(side, side, n);
	const start = calculateInitialPositions(
		nodes,
		tree,
		side,
		side,
		findGraphCenter(nodes, tree),
	);
	const sim: SimNode[] = nodes.map((node, index) => {
		// A node the tree does not reach starts on a ring around the centre.
		const at = start.get(node.id) ?? {
			x: side / 2 + Math.cos(index) * side * 0.5,
			y: side / 2 + Math.sin(index) * side * 0.5,
		};
		return { id: node.id, vx: 0, vy: 0, x: at.x, y: at.y };
	});
	separateCoincident(sim);
	const byId = new Map(sim.map((node) => [node.id, node]));
	const indexOf = new Map(sim.map((node, i) => [node.id, i]));
	const guard = flat
		? planarGuard(
				sim,
				tree.map(
					(e) =>
						[indexOf.get(e.source), indexOf.get(e.target)] as [number, number],
				),
				flat.card,
				flat.pad,
			)
		: undefined;
	const degree = new Map<string, number>();
	for (const e of tree) {
		degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
		degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
	}
	// As d3's link force: a link's pull is divided by the smaller degree, and the node with
	// fewer links moves more. Without it a hub's many pulls add up and the settle explodes.
	const links = tree.map((e) => {
		const da = degree.get(e.source) ?? 1;
		const db = degree.get(e.target) ?? 1;
		return {
			a: byId.get(e.source) as SimNode,
			b: byId.get(e.target) as SimNode,
			biasA: db / (da + db),
			length: Math.max(
				mstLinkDistance(e.distance, MST_FORCE_DEFAULTS.link, view.k),
				box.h + box.gap,
			),
			strength: 1 / Math.min(da, db),
		};
	});
	const repulsion = createMstRepulsionForce<SimNode>(
		mstHopDistances(nodes, tree),
	).setMaxDistance(view.mstRepulsionMaxDistance);
	repulsion.initialize(sim);

	const chargeMax = view.chargeDistanceMax;
	const chargeCap = view.k / 4;
	let alpha = 1;
	for (let tick = 0; tick < TICKS; tick++) {
		alpha += (0 - alpha) * ALPHA_DECAY;

		for (const { a, b, biasA, length, strength } of links) {
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const dist = Math.hypot(dx, dy) || 1e-6;
			const f = ((dist - length) / dist) * alpha * 0.5 * strength;
			a.vx += dx * f * biasA;
			a.vy += dy * f * biasA;
			b.vx -= dx * f * (1 - biasA);
			b.vy -= dy * f * (1 - biasA);
		}

		for (let i = 0; i < n; i++) {
			const a = sim[i];
			for (let j = i + 1; j < n; j++) {
				const b = sim[j];
				const dx = b.x - a.x;
				const dy = b.y - a.y;
				// Reject distant pairs on either axis before computing their norm.
				if (Math.abs(dx) > chargeMax || Math.abs(dy) > chargeMax) continue;
				const dist = Math.hypot(dx, dy);
				if (dist === 0 || dist > chargeMax) continue;
				const push = Math.min(
					((alpha * view.k * view.k) / (dist * dist)) * 0.05,
					chargeCap,
				);
				const fx = (dx / dist) * push * 0.5;
				const fy = (dy / dist) * push * 0.5;
				a.vx -= fx;
				a.vy -= fy;
				b.vx += fx;
				b.vy += fy;
			}
		}

		repulsion(alpha);

		let mx = 0;
		let my = 0;
		for (const node of sim) {
			mx += node.x;
			my += node.y;
		}
		mx /= n;
		my /= n;
		for (const node of sim) {
			node.x -= mx;
			node.y -= my;
			node.vx *= VELOCITY_KEEP;
			node.vy *= VELOCITY_KEEP;
			if (!guard) {
				node.x += node.vx;
				node.y += node.vy;
			}
		}
		// Flat: each card takes its step, or half of it, only where the guard allows.
		guard?.sync();
		if (guard)
			sim.forEach((node, i) => {
				if (guard.move(i, node.x + node.vx, node.y + node.vy)) return;
				if (guard.move(i, node.x + node.vx / 2, node.y + node.vy / 2)) return;
				node.vx = 0;
				node.vy = 0;
			});

		collide(sim, box, guard);
	}

	// A settle that ran away still ends in a valid layout: such a node restarts on the ring.
	sim.forEach((node, index) => {
		if (Number.isFinite(node.x) && Number.isFinite(node.y)) return;
		node.x = Math.cos(index) * side * 0.5;
		node.y = Math.sin(index) * side * 0.5;
	});
	resolveOverlaps(sim, box, guard);

	for (const node of sim) out.set(node.id, { x: node.x, y: node.y });
	return out;
}
