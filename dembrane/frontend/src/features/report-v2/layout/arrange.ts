import type { LaidOut, LaidOutNode } from "../types";
import { boxOf, type CardBoxes } from "./compute";

/** Room between two groups of cards, map units: wider than the gap inside a group. */
const BLOCK_GAP = 72;

interface Block {
	head: LaidOutNode | null;
	cards: LaidOutNode[];
	cols: number;
	w: number;
	h: number;
}

/**
 * "Arrange matches": the shown nodes in `ids` leave their layout for compact groups, sized to
 * the stage's aspect ratio so the camera can fit them large. The project cards come first in a
 * row; then each conversation's card with its Popcorns in a small grid under it. A Popcorn
 * whose conversation card is not among `ids` sits with the others of its conversation, without
 * a card on top. Groups follow the order their first member has in `ids`, left to right and
 * then down. Every other node is hidden; guides and edges are dropped.
 */
export function arrangeMatches(
	laidOut: LaidOut,
	ids: ReadonlySet<string>,
	boxes: CardBoxes,
	aspect: number,
	conversationOf: (popcornId: string) => string | undefined = () => undefined,
): LaidOut {
	const picked = new Map<string, LaidOutNode>();
	for (const id of ids) {
		const n = laidOut.nodes.get(id);
		if (n?.shown) picked.set(id, n);
	}
	if (picked.size === 0) return laidOut;

	// Group key per node: "projects", a conversation id, or "" for a Popcorn of no conversation.
	const groups = new Map<
		string,
		{ head: LaidOutNode | null; cards: LaidOutNode[] }
	>();
	const groupFor = (key: string) => {
		let g = groups.get(key);
		if (!g) {
			g = { cards: [], head: null };
			groups.set(key, g);
		}
		return g;
	};
	groupFor("projects");
	for (const n of picked.values()) {
		if (n.type === "project") groupFor("projects").cards.push(n);
		else if (n.type === "conversation") groupFor(n.id).head = n;
		else groupFor(conversationOf(n.id) ?? "").cards.push(n);
	}

	const pop = boxes.popcorn;
	const conv = boxes.conversation;
	const blocks: Block[] = [];
	for (const [key, g] of groups) {
		if (!g.head && g.cards.length === 0) continue;
		const box = key === "projects" ? conv : pop;
		const n = g.cards.length;
		// About square, a little wider than tall, so groups pack into rows.
		const cols =
			key === "projects"
				? n
				: Math.max(1, Math.min(n, Math.ceil(Math.sqrt(n * 1.4))));
		const rows = Math.ceil(n / Math.max(1, cols));
		const gridW = cols * box.w + Math.max(0, cols - 1) * box.gap;
		const gridH = rows * box.h + Math.max(0, rows - 1) * box.gap;
		const headH = g.head ? conv.h + (n > 0 ? conv.gap : 0) : 0;
		blocks.push({
			cards: g.cards,
			cols,
			h: headH + gridH,
			head: g.head,
			w: Math.max(gridW, g.head ? conv.w : 0),
		});
	}

	// Shelf packing: of the row widths that change how the groups wrap, the one whose result
	// the stage's aspect ratio fits largest.
	const safeAspect = aspect > 0 && Number.isFinite(aspect) ? aspect : 1.5;
	const pack = (maxW: number) => {
		const shelves: { blocks: Block[]; w: number; h: number }[] = [];
		for (const b of blocks) {
			const shelf = shelves[shelves.length - 1];
			if (shelf && shelf.w + BLOCK_GAP + b.w <= maxW + 1e-6) {
				shelf.blocks.push(b);
				shelf.w += BLOCK_GAP + b.w;
				shelf.h = Math.max(shelf.h, b.h);
			} else {
				shelves.push({ blocks: [b], h: b.h, w: b.w });
			}
		}
		const w = Math.max(...shelves.map((s) => s.w));
		const h =
			shelves.reduce((sum, s) => sum + s.h, 0) +
			Math.max(0, shelves.length - 1) * BLOCK_GAP;
		return { h, scale: Math.min(safeAspect / w, 1 / h), shelves, w };
	};
	let best = pack(Number.POSITIVE_INFINITY);
	for (let i = 0; i < blocks.length; i++) {
		let rowW = -BLOCK_GAP;
		for (let j = i; j < blocks.length; j++) {
			rowW += BLOCK_GAP + blocks[j].w;
			const tried = pack(rowW);
			if (tried.scale > best.scale + 1e-12) best = tried;
		}
	}
	const { shelves, w: totalW, h: totalH } = best;

	const nodes = new Map<string, LaidOutNode>();
	for (const [id, n] of laidOut.nodes) nodes.set(id, { ...n, shown: false });
	const place = (n: LaidOutNode, x: number, y: number) =>
		nodes.set(n.id, { ...n, below: false, shown: true, x, y });

	let top = -totalH / 2;
	for (const shelf of shelves) {
		let left = -totalW / 2;
		for (const b of shelf.blocks) {
			let y = top;
			if (b.head) {
				place(b.head, left + conv.w / 2, y + conv.h / 2);
				y += conv.h + conv.gap;
			}
			b.cards.forEach((n, i) => {
				const box = boxOf(boxes, n.type);
				place(
					n,
					left + (i % b.cols) * (box.w + box.gap) + box.w / 2,
					y + Math.floor(i / b.cols) * (box.h + box.gap) + box.h / 2,
				);
			});
			left += b.w + BLOCK_GAP;
		}
		top += shelf.h + BLOCK_GAP;
	}

	return {
		bounds: {
			maxX: totalW / 2,
			maxY: totalH / 2,
			minX: -totalW / 2,
			minY: -totalH / 2,
		},
		guides: [],
		nodes,
		showEdges: false,
	};
}
