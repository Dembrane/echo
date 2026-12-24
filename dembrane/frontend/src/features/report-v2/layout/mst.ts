import {
	type CardBox,
	resolveOverlaps,
	settleLayout,
} from "@/components/map/cards/layout";
import { planarGuard } from "@/components/map/cards/planar";
import { mstFromOrderedEdges } from "@/components/map/graph/mst";
import type { Edge } from "@/components/map/types";
import type { EntityMode, MapIndex, MapPoint } from "../types";
import type { CardBoxes } from "./compute";
import { forestLayout } from "./forest";

const MIXED_COLLISION_PASSES = 48;
const MIXED_SCALE_ROUNDS = 24;
const MIXED_SLACK = 1e-4;

export interface SizedBoxNode {
	id: string;
	x: number;
	y: number;
	w: number;
	h: number;
	gap: number;
}

/** Whether two cards of possibly different sizes intersect (including their gap). */
export function boxesOverlap(
	a: { x: number; y: number },
	boxA: CardBox,
	b: { x: number; y: number },
	boxB: CardBox,
): boolean {
	const gap = Math.max(boxA.gap, boxB.gap);
	return (
		Math.abs(a.x - b.x) < (boxA.w + boxB.w) / 2 + gap &&
		Math.abs(a.y - b.y) < (boxA.h + boxB.h) / 2 + gap
	);
}

function separateCoincidentMixed(nodes: SizedBoxNode[]): void {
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

function collideMixed(nodes: SizedBoxNode[]): boolean {
	let moved = false;
	for (let i = 0; i < nodes.length; i++) {
		const a = nodes[i];
		for (let j = i + 1; j < nodes.length; j++) {
			const b = nodes[j];
			const gap = Math.max(a.gap, b.gap);
			const spanX = (a.w + b.w) / 2 + gap;
			const spanY = (a.h + b.h) / 2 + gap;
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			const ox = spanX - Math.abs(dx);
			const oy = spanY - Math.abs(dy);
			if (ox <= 0 || oy <= 0) continue;
			moved = true;
			if (ox / spanX < oy / spanY) {
				const push = (ox + MIXED_SLACK) / 2;
				const sign = dx < 0 ? -1 : 1;
				a.x -= sign * push;
				b.x += sign * push;
			} else {
				const push = (oy + MIXED_SLACK) / 2;
				const sign = dy < 0 ? -1 : 1;
				a.y -= sign * push;
				b.y += sign * push;
			}
		}
	}
	return moved;
}

function anyMixedOverlap(nodes: SizedBoxNode[]): boolean {
	for (let i = 0; i < nodes.length; i++) {
		const a = nodes[i];
		for (let j = i + 1; j < nodes.length; j++) {
			const b = nodes[j];
			const gap = Math.max(a.gap, b.gap);
			if (
				Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap &&
				Math.abs(a.y - b.y) < (a.h + b.h) / 2 + gap
			) {
				return true;
			}
		}
	}
	return false;
}

function separatingScaleMixed(nodes: SizedBoxNode[]): number {
	let scale = 1;
	for (let i = 0; i < nodes.length; i++) {
		const a = nodes[i];
		for (let j = i + 1; j < nodes.length; j++) {
			const b = nodes[j];
			const gap = Math.max(a.gap, b.gap);
			const spanX = (a.w + b.w) / 2 + gap;
			const spanY = (a.h + b.h) / 2 + gap;
			const dx = Math.abs(b.x - a.x);
			const dy = Math.abs(b.y - a.y);
			if (dx >= spanX || dy >= spanY) continue;
			const need = Math.min(
				dx > 0 ? spanX / dx : Number.POSITIVE_INFINITY,
				dy > 0 ? spanY / dy : Number.POSITIVE_INFINITY,
			);
			scale = Math.max(scale, need);
		}
	}
	return scale * (1 + MIXED_SLACK);
}

/**
 * Deterministic overlap resolution in place for nodes with mixed card sizes.
 * Runs box collision passes, gently expands if crowded, and finishes with an exact
 * separating scale if any pair still touches.
 */
export function resolveMixedOverlaps(nodes: SizedBoxNode[]): void {
	if (nodes.length <= 1) return;
	separateCoincidentMixed(nodes);

	for (let round = 0; round < MIXED_SCALE_ROUNDS; round++) {
		for (let pass = 0; pass < MIXED_COLLISION_PASSES; pass++) {
			if (!collideMixed(nodes)) break;
		}
		if (!anyMixedOverlap(nodes)) return;
		for (const node of nodes) {
			node.x *= 1.1;
			node.y *= 1.1;
		}
	}

	if (!anyMixedOverlap(nodes)) return;
	separateCoincidentMixed(nodes);
	const scale = separatingScaleMixed(nodes);
	for (const node of nodes) {
		node.x *= scale;
		node.y *= scale;
	}
}

/** Room kept between a spoke and a card it passes, map units. */
const SPOKE_CLEARANCE = 12;
/** Room between two conversations' groups after they are pulled apart, map units. */
const CLUSTER_GAP = 96;

/** Whether the segment from (ax, ay) to (bx, by) passes through the rectangle. */
function segmentHitsRect(
	ax: number,
	ay: number,
	bx: number,
	by: number,
	minX: number,
	minY: number,
	maxX: number,
	maxY: number,
): boolean {
	let t0 = 0;
	let t1 = 1;
	const dx = bx - ax;
	const dy = by - ay;
	const p = [-dx, dx, -dy, dy];
	const q = [ax - minX, maxX - ax, ay - minY, maxY - ay];
	for (let i = 0; i < 4; i++) {
		if (p[i] === 0) {
			if (q[i] < 0) return false;
			continue;
		}
		const r = q[i] / p[i];
		if (p[i] < 0) {
			if (r > t1) return false;
			if (r > t0) t0 = r;
		} else {
			if (r < t0) return false;
			if (r < t1) t1 = r;
		}
	}
	return t1 > t0;
}

/**
 * Places a conversation's Popcorns around its card so that no line from the card to one of
 * them crosses another: an inner ring of about half of them, and an outer ring on the angles
 * between the inner cards. The line toward `toward` (the conversation's project) is left
 * open on both rings. The radii grow until no cards touch and every line clears.
 */
function placeRingAroundConversation(
	cx: number,
	cy: number,
	popIds: readonly string[],
	boxes: CardBoxes,
	toward: { x: number; y: number } | null,
): Array<{ id: string; x: number; y: number }> {
	const n = popIds.length;
	if (n === 0) return [];
	const pop = boxes.popcorn;
	const conv = boxes.conversation;
	const gap = Math.max(pop.gap, conv.gap);
	// One inner slot more than the outer ring needs, so the free angle stays open.
	const inner = n <= 6 ? n : Math.ceil((n + 1) / 2);
	const outer = n - inner;
	const step = (Math.PI * 2) / inner;
	// Wider than tall, like the cards.
	const squash = (conv.h + pop.h) / (conv.w + pop.w);
	const phase = toward
		? Math.atan2((toward.y - cy) / squash, toward.x - cx)
		: -Math.PI / 2;

	const ring = (r: number, angles: number[]) =>
		angles.map((a) => ({
			x: cx + Math.cos(a) * r,
			y: cy + Math.sin(a) * r * squash,
		}));
	const innerAngles = Array.from(
		{ length: inner },
		(_, i) => phase + (i + 0.5) * step,
	);
	const outerAngles = Array.from(
		{ length: outer },
		(_, j) => phase + (j + 1) * step,
	);
	const fits = (
		pts: { x: number; y: number }[],
		others: { x: number; y: number }[],
	) =>
		pts.every(
			(p, i) =>
				!boxesOverlap(p, pop, { x: cx, y: cy }, conv) &&
				pts.every((q, j) => j <= i || !boxesOverlap(p, pop, q, pop)) &&
				others.every((q) => !boxesOverlap(p, pop, q, pop)),
		);
	const clears = (
		ends: { x: number; y: number }[],
		cards: { x: number; y: number }[],
	) =>
		ends.every((e) =>
			cards.every(
				(c) =>
					c === e ||
					!segmentHitsRect(
						cx,
						cy,
						e.x,
						e.y,
						c.x - pop.w / 2 - SPOKE_CLEARANCE,
						c.y - pop.h / 2 - SPOKE_CLEARANCE,
						c.x + pop.w / 2 + SPOKE_CLEARANCE,
						c.y + pop.h / 2 + SPOKE_CLEARANCE,
					),
			),
		);

	let r0 = (conv.w + pop.w) / 2 + gap;
	for (let tries = 0; tries < 80; tries++, r0 *= 1.05) {
		const inPts = ring(r0, innerAngles);
		if (!fits(inPts, [])) continue;
		let r1 = r0 + pop.w * 0.6 + gap;
		let outPts = ring(r1, outerAngles);
		for (let k = 0; k < 40 && !fits(outPts, inPts); k++) {
			r1 *= 1.05;
			outPts = ring(r1, outerAngles);
		}
		const far = Math.max(r0, r1) + pop.w;
		const free = toward ? ring(far, [phase]) : [];
		if (!clears([...outPts, ...free], [...inPts, ...outPts])) continue;
		return [...inPts, ...outPts].map((p, i) => ({ id: popIds[i], ...p }));
	}
	// ponytail: a conversation too large to clear in 80 steps keeps its last rings; the
	// overlap pass below still separates its cards.
	const inPts = ring(r0, innerAngles);
	const outPts = ring(r0 + pop.w + gap, outerAngles);
	return [...inPts, ...outPts].map((p, i) => ({ id: popIds[i], ...p }));
}

function sizedCard(
	id: string,
	at: { x: number; y: number },
	box: CardBox,
): SizedBoxNode {
	return { gap: box.gap, h: box.h, id, w: box.w, x: at.x, y: at.y };
}

/** The box around a group of cards, with the room kept between groups. */
function hullOf(members: readonly SizedBoxNode[], id: string): SizedBoxNode {
	const minX = Math.min(...members.map((m) => m.x - m.w / 2));
	const maxX = Math.max(...members.map((m) => m.x + m.w / 2));
	const minY = Math.min(...members.map((m) => m.y - m.h / 2));
	const maxY = Math.max(...members.map((m) => m.y + m.h / 2));
	return {
		gap: CLUSTER_GAP,
		h: maxY - minY,
		id,
		w: maxX - minX,
		x: (minX + maxX) / 2,
		y: (minY + maxY) / 2,
	};
}

/** The tree settles with this many times the cards' gap between them: room for its lines. */
const TREE_ROOM = 2;
/** Rounds of moving cards off lines they do not belong to. */
const CLEAR_ROUNDS = 16;
/** Directions tried for a card held on a line. */
const SWING_STEPS = 24;

const roomy = (box: CardBox): CardBox => ({ ...box, gap: box.gap * TREE_ROOM });

/**
 * Moves each card that a tree line runs under, but does not end at, off that line, sideways by
 * just enough, then separates any cards that now touch. Every move goes through the planar
 * guard, so the tree stays flat and no other card lands on a line.
 */
function clearEdges(
	positions: Map<string, MapPoint>,
	edges: readonly Edge[],
	box: CardBox,
): Map<string, MapPoint> {
	const ids = [...positions.keys()];
	const nodes = ids.map((id) => ({ ...(positions.get(id) as MapPoint) }));
	const at = new Map(ids.map((id, i) => [id, i]));
	const lines = edges
		.map((e) => [at.get(e.source), at.get(e.target)] as const)
		.filter(
			(l): l is readonly [number, number] =>
				l[0] !== undefined && l[1] !== undefined,
		);
	const guard = planarGuard(nodes, lines, box, SPOKE_CLEARANCE);
	const neighbours: number[][] = nodes.map(() => []);
	for (const [a, b] of lines) {
		neighbours[a].push(b);
		neighbours[b].push(a);
	}
	const pad = SPOKE_CLEARANCE;
	for (let round = 0; round < CLEAR_ROUNDS; round++) {
		const hits = guard.hits();
		if (hits.length === 0) break;
		for (const [line, k] of hits) {
			const a = nodes[lines[line][0]];
			const b = nodes[lines[line][1]];
			const card = nodes[k];
			const lx = b.x - a.x;
			const ly = b.y - a.y;
			const len = Math.hypot(lx, ly) || 1;
			// The normal on the card's side of the line (a fixed side when it sits on it).
			let nx = -ly / len;
			let ny = lx / len;
			let side = (card.x - a.x) * nx + (card.y - a.y) * ny;
			if (side < 0) {
				nx = -nx;
				ny = -ny;
				side = -side;
			}
			const reach =
				Math.abs(nx) * (box.w / 2 + pad) + Math.abs(ny) * (box.h / 2 + pad);
			const push = reach - side + 1;
			// The card off to its own side, further, or across; else the line's ends away from
			// it. The first move the guard allows that leaves fewer cards on lines.
			const over = -(reach + side + 1);
			const tries: Array<[number, number]> = [
				push,
				push * 2,
				push + reach,
				over,
				over - reach,
			].map((d) => [k, d]);
			for (const end of lines[line]) tries.push([end, -push], [end, -push * 2]);
			let moved = false;
			for (const [i, d] of tries)
				if (guard.move(i, nodes[i].x + nx * d, nodes[i].y + ny * d, true)) {
					moved = true;
					break;
				}
			if (moved) continue;
			// Held: the card, then either end of the line, steps out in any direction; an end card
			// may also swing round its one neighbour.
			const step = Math.max(box.w, box.h) / 2;
			const around: Array<[number, number, number]> = [];
			for (const i of [k, ...lines[line]])
				for (const far of [1, 2, 3, 5, 8])
					for (let turn = 0; turn < SWING_STEPS; turn++) {
						const angle = (Math.PI * 2 * turn) / SWING_STEPS;
						around.push([
							i,
							nodes[i].x + Math.cos(angle) * step * far,
							nodes[i].y + Math.sin(angle) * step * far,
						]);
					}
			if (neighbours[k].length === 1) {
				const hub = nodes[neighbours[k][0]];
				const r = Math.hypot(card.x - hub.x, card.y - hub.y);
				for (const far of [1, 1.5, 2, 3])
					for (let turn = 1; turn < SWING_STEPS; turn++) {
						const angle =
							Math.atan2(card.y - hub.y, card.x - hub.x) +
							(Math.PI * 2 * turn) / SWING_STEPS;
						around.push([
							k,
							hub.x + Math.cos(angle) * r * far,
							hub.y + Math.sin(angle) * r * far,
						]);
					}
			}
			around.some(([i, x, y]) => guard.move(i, x, y, true));
		}
		resolveOverlaps(nodes, box, guard);
	}
	return new Map(ids.map((id, i) => [id, { x: nodes[i].x, y: nodes[i].y }]));
}

/**
 * A tree laid out flat: no two lines cross, no card sits on a line it does not end, and no two
 * cards touch. The settle keeps similar cards near (links by distance), from a flat start.
 */
export function flatTree(
	nodes: ReadonlyArray<{ id: string }>,
	edges: readonly Edge[],
	box: CardBox,
): Map<string, MapPoint> {
	if (nodes.length > 1 && edges.length < nodes.length - 1)
		return forestLayout(nodes, edges, box, flatTree);
	return clearEdges(
		settleLayout(nodes, edges, roomy(box), { card: box, pad: SPOKE_CLEARANCE }),
		edges,
		box,
	);
}

/**
 * Computes deterministic MST coordinates for the active building block via settleLayout.
 * In "both" mode, Conversations settle along the Conversation tree with room for their
 * clusters, each Conversation's Popcorns ring around it, and mixed-size collision
 * resolution removes any remaining overlap.
 *
 * ponytail: O(n^2) settleLayout (160 passes over all pairs). It runs in a Web Worker
 * (layouts.worker.ts) and never on more than SCREEN_ITEM_MAX = 1,000 cards (model/screen.ts):
 * the flat settle takes about 1.5 seconds for 534 Popcorns, 3.7 for 750 and 6 for 1,000 (twice
 * the plain settle). A grid index for the charge in settleLayout is the upgrade if that drags.
 */
export function computeMstPositions(
	index: MapIndex,
	mode: EntityMode,
	boxes: CardBoxes,
): Map<string, MapPoint> {
	if (mode === "popcorns") {
		const graph = index.artifact?.graph;
		if (graph) {
			// A relation graph may contain cycles and isolated groups. Only use
			// the forest for placement. Draw all the recorded links, including
			// those outside the tree, and never invent a link to join islands.
			const nodes = graph.nodes
				.map(({ id }) => ({ id }))
				.sort((a, b) => a.id.localeCompare(b.id));
			const edges = graph.links
				.map(({ a, b, distance }) => ({ distance, source: a, target: b }))
				.sort(
					(a, b) =>
						a.distance - b.distance ||
						a.source.localeCompare(b.source) ||
						a.target.localeCompare(b.target),
				);
			// Leave space for the relationship words, and clear the remaining
			// links before packing the components. A triangle must not look
			// like a chain just because its third edge ran under a card.
			const box = { ...boxes.popcorn, gap: Math.max(boxes.popcorn.gap, 60) };
			return forestLayout(
				nodes,
				mstFromOrderedEdges(nodes, edges),
				box,
				(members, tree) => {
					const positions = flatTree(members, tree, box);
					const links = edges.filter(
						({ source, target }) =>
							positions.has(source) && positions.has(target),
					);
					return links.length === tree.length
						? positions
						: clearEdges(positions, links, box);
				},
				graph.aspect,
			);
		}
		const nodes = [...index.popcorns.values()]
			.sort((a, b) => a.id.localeCompare(b.id))
			.map((p) => ({ id: p.id }));
		const edges: Edge[] = index.popcornEdges.map((e) => ({
			distance: e.distance,
			source: e.a,
			target: e.b,
		}));
		return flatTree(nodes, edges, boxes.popcorn);
	}

	if (mode === "conversations") {
		const nodes = [...index.conversations.values()]
			.sort((a, b) => a.id.localeCompare(b.id))
			.map((c) => ({ id: c.id }));
		const edges: Edge[] = index.conversationEdges.map((e) => ({
			distance: e.distance,
			source: e.a,
			target: e.b,
		}));
		return flatTree(nodes, edges, boxes.conversation);
	}

	// Both mode: conversations settle along their tree, each with its Popcorns on rings around
	// it as one rigid group, and the groups are pulled apart whole, so a line from a Popcorn to
	// its conversation never runs under another group. Projects mode (decision B) puts each
	// project's groups on a wheel around the project card, in the order the settle gave them,
	// and pulls the wheels apart whole.
	const convList = [...index.conversations.values()].sort((a, b) =>
		a.id.localeCompare(b.id),
	);
	const projectIds =
		mode === "projects" ? [...index.projects.keys()].sort() : [];
	const convEdges: Edge[] = [
		...index.conversationEdges,
		...(mode === "projects" ? index.projectEdges : []),
	].map((e) => ({
		distance: e.distance,
		source: e.a,
		target: e.b,
	}));
	const gap = Math.max(boxes.conversation.gap, boxes.popcorn.gap);
	const clusterBox: CardBox = {
		gap: gap * 1.5,
		h: boxes.conversation.h + boxes.popcorn.h * 1.8 + gap * 2,
		w: boxes.conversation.w + boxes.popcorn.w * 1.8 + gap * 2,
	};
	const settled = settleLayout(
		[
			...convList.map((c) => ({ id: c.id })),
			...projectIds.map((id) => ({ id })),
		],
		convEdges,
		clusterBox,
	);
	const at = (id: string) => settled.get(id) ?? { x: 0, y: 0 };

	const placedPopcorns = new Set<string>();
	const conversationGroup = (
		convId: string,
		pos: { x: number; y: number },
		toward: { x: number; y: number } | null,
	): SizedBoxNode[] => {
		const memberIds = (index.conversationMembers.get(convId) ?? []).filter(
			(pid) => index.popcorns.has(pid),
		);
		const group = [sizedCard(convId, pos, boxes.conversation)];
		for (const pt of placeRingAroundConversation(
			pos.x,
			pos.y,
			memberIds,
			boxes,
			toward,
		)) {
			placedPopcorns.add(pt.id);
			group.push(sizedCard(pt.id, pt, boxes.popcorn));
		}
		return group;
	};

	const groups: SizedBoxNode[][] = [];
	const inWheel = new Set<string>();
	for (const projectId of projectIds) {
		const members = convList.filter((c) => c.projectId === projectId);
		for (const c of members) inWheel.add(c.id);
		groups.push(
			wheel(
				projectId,
				at(projectId),
				members.map((c) => c.id),
			),
		);
	}
	for (const conv of convList) {
		if (!inWheel.has(conv.id)) {
			groups.push(conversationGroup(conv.id, at(conv.id), null));
		}
	}
	// Defensive fallback for any Popcorn whose parent Conversation is absent.
	for (const orphan of [...index.popcorns.values()]
		.filter((p) => !placedPopcorns.has(p.id))
		.sort((a, b) => a.id.localeCompare(b.id))) {
		groups.push([sizedCard(orphan.id, { x: 0, y: 0 }, boxes.popcorn)]);
	}

	/**
	 * A project card with its conversations' groups on one ring around it, in the angular order
	 * the settle gave them; each group's slot on the ring is as wide as the group, and each ring
	 * of Popcorns leaves the line to the project open.
	 */
	function wheel(
		projectId: string,
		centre: { x: number; y: number },
		convIds: string[],
	): SizedBoxNode[] {
		const project = sizedCard(projectId, centre, boxes.conversation);
		if (convIds.length === 0) return [project];
		const ordered = convIds
			.map((id) => ({
				angle: Math.atan2(at(id).y - centre.y, at(id).x - centre.x),
				id,
			}))
			.sort((a, b) => a.angle - b.angle || a.id.localeCompare(b.id));
		// Sizes first, with each group's open line pointing back along its spoke.
		const sizes = ordered.map(({ angle, id }) => {
			const g = conversationGroup(
				id,
				{ x: 0, y: 0 },
				{ x: -Math.cos(angle), y: -Math.sin(angle) },
			);
			const h = hullOf(g, "");
			return Math.hypot(h.w, h.h);
		});
		const circumference = sizes.reduce((sum, d) => sum + d + CLUSTER_GAP, 0);
		const radius = Math.max(
			circumference / (Math.PI * 2),
			Math.max(...sizes) / 2 + boxes.conversation.w + CLUSTER_GAP,
		);
		const out = [project];
		let angle = ordered[0].angle - sizes[0] / 2 / radius;
		ordered.forEach(({ id }, i) => {
			const slot = (sizes[i] + CLUSTER_GAP) / radius;
			const mid = angle + sizes[i] / 2 / radius;
			const pos = {
				x: centre.x + Math.cos(mid) * radius,
				y: centre.y + Math.sin(mid) * radius,
			};
			out.push(...conversationGroup(id, pos, centre));
			angle += slot;
		});
		return out;
	}

	const hulls = groups.map((members, i) => hullOf(members, String(i)));
	const before = hulls.map((h) => ({ x: h.x, y: h.y }));
	resolveMixedOverlaps(hulls);
	const sized: SizedBoxNode[] = [];
	groups.forEach((members, i) => {
		const dx = hulls[i].x - before[i].x;
		const dy = hulls[i].y - before[i].y;
		for (const m of members) sized.push({ ...m, x: m.x + dx, y: m.y + dy });
	});
	resolveMixedOverlaps(sized);

	const out = new Map<string, MapPoint>();
	for (const node of sized) {
		out.set(node.id, { x: node.x, y: node.y });
	}
	return out;
}
