import { CARD_BOX, type CardBox } from "@/components/map/cards/layout";
import { viewModes } from "../model/index";
import { layerCounts, modeFits } from "../model/screen";
import type {
	Bounds,
	EntityMode,
	Guide,
	LaidOut,
	LaidOutNode,
	Layouts,
	MapIndex,
	MapPoint,
	NodeType,
	ViewSpec,
} from "../types";
import { computeConversationFrames } from "./frames";
import { computeGrid } from "./grid";
import { computeMstPositions } from "./mst";
import { computeTriangle } from "./triangle";

export interface CardBoxes {
	popcorn: CardBox;
	conversation: CardBox;
}

/** A project card is the size of a conversation card. */
export function boxOf(boxes: CardBoxes, type: NodeType): CardBox {
	return type === "popcorn" ? boxes.popcorn : boxes.conversation;
}

export const CARD_BOXES: CardBoxes = {
	conversation: { gap: 32, h: 176, w: 264 },
	popcorn: CARD_BOX,
};

function storedOverride(view: ViewSpec, nodeId: string): MapPoint | undefined {
	return view.coords?.[nodeId];
}

function expandBounds(
	current: Bounds | null,
	minX: number,
	minY: number,
	maxX: number,
	maxY: number,
): Bounds {
	if (!current) return { maxX, maxY, minX, minY };
	return {
		maxX: Math.max(current.maxX, maxX),
		maxY: Math.max(current.maxY, maxY),
		minX: Math.min(current.minX, minX),
		minY: Math.min(current.minY, minY),
	};
}

function computeBounds(
	nodes: ReadonlyMap<string, LaidOutNode>,
	guides: readonly Guide[],
	boxes: CardBoxes,
): Bounds {
	let b: Bounds | null = null;
	for (const node of nodes.values()) {
		if (!node.shown) continue;
		const box = node.type === "popcorn" ? boxes.popcorn : boxes.conversation;
		b = expandBounds(
			b,
			node.x - box.w / 2,
			node.y - box.h / 2,
			node.x + box.w / 2,
			node.y + box.h / 2,
		);
	}
	for (const g of guides) {
		switch (g.type) {
			case "column":
			case "frame":
			case "bucket":
			case "header":
			case "cell":
				b = expandBounds(b, g.x, g.y, g.x + g.w, g.y + g.h);
				break;
			case "triangle":
				for (const v of g.vertices) {
					b = expandBounds(b, v.x, v.y, v.x, v.y);
				}
				break;
			case "axis":
			case "horizon":
				b = expandBounds(
					b,
					Math.min(g.x1, g.x2),
					Math.min(g.y1, g.y2) - 16,
					Math.max(g.x1, g.x2),
					Math.max(g.y1, g.y2) + 16,
				);
				break;
			case "pole":
				// Pole text keeps its pixel size; the camera fit makes room for it (fitLayout).
				b = expandBounds(b, g.x, g.y, g.x, g.y);
				break;
		}
	}
	return b ?? { maxX: 100, maxY: 100, minX: -100, minY: -100 };
}

function centroidOf(points: MapPoint[]): MapPoint {
	if (points.length === 0) return { x: 0, y: 0 };
	let sx = 0;
	let sy = 0;
	let belowCount = 0;
	for (const p of points) {
		sx += p.x;
		sy += p.y;
		if (p.below) belowCount++;
	}
	return {
		below: belowCount > points.length / 2,
		x: sx / points.length,
		y: sy / points.length,
	};
}

function assembleLaidOut(
	index: MapIndex,
	view: ViewSpec,
	shownMode: EntityMode,
	computed: ReadonlyMap<string, MapPoint>,
	guides: readonly Guide[],
	boxes: CardBoxes,
): LaidOut {
	const nodes = new Map<string, LaidOutNode>();

	if (shownMode === "popcorns") {
		for (const pop of index.artifact.graph?.nodes ?? index.artifact.popcorns) {
			const pt = storedOverride(view, pop.id) ??
				computed.get(pop.id) ?? { x: 0, y: 0 };
			nodes.set(pop.id, {
				below: Boolean(pt.below),
				id: pop.id,
				shown: true,
				type: "popcorn",
				x: pt.x,
				y: pt.y,
			});
		}

		for (const conv of index.artifact.conversations) {
			const override = storedOverride(view, conv.id);
			let pt: MapPoint;
			if (override) {
				pt = override;
			} else {
				const memberPts: MapPoint[] = [];
				for (const pid of conv.popcornIds) {
					const placed = nodes.get(pid);
					if (placed) {
						memberPts.push({
							below: placed.below,
							x: placed.x,
							y: placed.y,
						});
					}
				}
				pt =
					memberPts.length > 0
						? centroidOf(memberPts)
						: (computed.get(conv.id) ?? { x: 0, y: 0 });
			}
			nodes.set(conv.id, {
				below: Boolean(pt.below),
				id: conv.id,
				shown: false,
				type: "conversation",
				x: pt.x,
				y: pt.y,
			});
		}
	} else if (shownMode === "conversations") {
		for (const conv of index.artifact.conversations) {
			const pt = storedOverride(view, conv.id) ??
				computed.get(conv.id) ?? { x: 0, y: 0 };
			nodes.set(conv.id, {
				below: Boolean(pt.below),
				id: conv.id,
				shown: true,
				type: "conversation",
				x: pt.x,
				y: pt.y,
			});
		}

		for (const pop of index.artifact.popcorns) {
			const override = storedOverride(view, pop.id);
			let pt: MapPoint;
			if (override) {
				pt = override;
			} else {
				const parent = nodes.get(pop.conversationId);
				pt = parent
					? { below: parent.below, x: parent.x, y: parent.y }
					: (computed.get(pop.id) ?? { x: 0, y: 0 });
			}
			nodes.set(pop.id, {
				below: Boolean(pt.below),
				id: pop.id,
				shown: false,
				type: "popcorn",
				x: pt.x,
				y: pt.y,
			});
		}
	} else {
		// Both and projects modes: every Popcorn and every Conversation is shown at its own position.
		for (const conv of index.artifact.conversations) {
			const pt = storedOverride(view, conv.id) ??
				computed.get(conv.id) ?? { x: 0, y: 0 };
			nodes.set(conv.id, {
				below: Boolean(pt.below),
				id: conv.id,
				shown: true,
				type: "conversation",
				x: pt.x,
				y: pt.y,
			});
		}

		for (const pop of index.artifact.popcorns) {
			const pt = storedOverride(view, pop.id) ??
				computed.get(pop.id) ?? { x: 0, y: 0 };
			nodes.set(pop.id, {
				below: Boolean(pt.below),
				id: pop.id,
				shown: true,
				type: "popcorn",
				x: pt.x,
				y: pt.y,
			});
		}
	}

	// Decision B: every layout places each project, shown only in projects mode. Without a
	// computed position it sits at the centre of its conversations.
	for (const project of index.projects.values()) {
		let pt = storedOverride(view, project.id) ?? computed.get(project.id);
		if (!pt) {
			const memberPts: MapPoint[] = [];
			for (const cid of index.projectMembers.get(project.id) ?? []) {
				const placed = nodes.get(cid);
				if (placed) memberPts.push({ x: placed.x, y: placed.y });
			}
			pt = centroidOf(memberPts);
		}
		nodes.set(project.id, {
			below: false,
			id: project.id,
			shown: shownMode === "projects",
			type: "project",
			x: pt.x,
			y: pt.y,
		});
	}

	return {
		bounds: computeBounds(nodes, guides, boxes),
		guides,
		nodes,
		showEdges: view.type === "tree",
	};
}

/** `laidOut` with the cards of `types` not shown, and bounds around what is left. */
export function hideTypes(
	laidOut: LaidOut,
	types: readonly NodeType[],
	boxes: CardBoxes,
): LaidOut {
	const nodes = new Map<string, LaidOutNode>();
	for (const [id, node] of laidOut.nodes) {
		nodes.set(
			id,
			node.shown && types.includes(node.type)
				? { ...node, shown: false }
				: node,
		);
	}
	return {
		...laidOut,
		bounds: computeBounds(nodes, laidOut.guides, boxes),
		nodes,
	};
}

function computeOneView(
	index: MapIndex,
	view: ViewSpec,
	mode: EntityMode,
	boxes: CardBoxes,
): LaidOut {
	switch (view.type) {
		case "tree": {
			const positions = computeMstPositions(index, mode, boxes);
			return assembleLaidOut(index, view, mode, positions, [], boxes);
		}
		case "frames": {
			const { positions, guides } = computeConversationFrames(
				index,
				view.order,
				mode,
				boxes,
			);
			return assembleLaidOut(index, view, mode, positions, guides, boxes);
		}
		case "grid": {
			const { positions, guides } = computeGrid(index, view, mode, boxes);
			return assembleLaidOut(index, view, mode, positions, guides, boxes);
		}
		case "triangle": {
			const measure = index.measures.get(view.measureId);
			if (!measure || measure.type !== "triangle") {
				return assembleLaidOut(index, view, mode, new Map(), [], boxes);
			}
			const { positions, guides } = computeTriangle(
				index,
				measure,
				mode,
				boxes,
			);
			return assembleLaidOut(index, view, mode, positions, guides, boxes);
		}
	}
}

/**
 * Computes map-unit coordinates and guides for every view the artifact offers, in each
 * building block declared by `viewModes(view)` that stays within SCREEN_ITEM_MAX cards: a mode
 * over it is never shown, and its pairwise layout would take minutes. Deterministic for a given
 * index and boxes.
 */
export function computeLayouts(
	index: MapIndex,
	boxes: CardBoxes = CARD_BOXES,
): Layouts {
	const result = new Map<
		string,
		Readonly<Partial<Record<EntityMode, LaidOut>>>
	>();
	const counts = layerCounts(index, null);

	for (const view of index.views) {
		const byMode: Partial<Record<EntityMode, LaidOut>> = {};
		for (const mode of viewModes(view)) {
			if (!modeFits(mode, counts)) continue;
			byMode[mode] = computeOneView(index, view, mode, boxes);
		}
		result.set(view.id, byMode);
	}

	return result;
}
