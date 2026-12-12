import type { CardBox } from "@/components/map/cards/layout";
import {
	TRIANGLE_POSITIONS,
	type TriangleMeasure,
	type TrianglePosition,
} from "../contract/contract.gen";
import type {
	ConversationNode,
	EntityMode,
	Guide,
	MapPoint,
	PopcornNode,
	ReportIndex,
} from "../types";
import { bucketColumns, HORIZON_GAP, placeBelowHorizonBucket } from "./axis";
import { sortConversations, sortPopcornsByKindThenImportance } from "./columns";
import type { CardBoxes } from "./compute";
import { boxesOverlap } from "./mst";

// ponytail: seven positions, not continuous weights. A finer lattice when hosts ask for it.

const SQRT3 = Math.sqrt(3);
const CORNER_INSET = 0.12;
const GROWTH_FACTOR = 1.15;
const MAX_GROWTH_STEPS = 12;
const SLACK = 1e-3;

interface ClusterSpec {
	pos: TrianglePosition;
	popIds: string[];
	convIds: string[];
	w: number;
	h: number;
	gap: number;
}

function measureBoxGrid(count: number, box: CardBox): { w: number; h: number } {
	if (count === 0) return { h: 0, w: 0 };
	const cols = bucketColumns(count);
	const rows = Math.ceil(count / cols);
	return {
		h: rows * box.h + Math.max(0, rows - 1) * (box.gap + SLACK),
		w: cols * box.w + Math.max(0, cols - 1) * (box.gap + SLACK),
	};
}

function measureCluster(
	popIds: readonly string[],
	convIds: readonly string[],
	mode: EntityMode,
	boxes: CardBoxes,
): { w: number; h: number; gap: number } {
	if (mode === "popcorns") {
		const g = measureBoxGrid(popIds.length, boxes.popcorn);
		return { gap: boxes.popcorn.gap, h: g.h, w: g.w };
	}
	if (mode === "conversations") {
		const g = measureBoxGrid(convIds.length, boxes.conversation);
		return { gap: boxes.conversation.gap, h: g.h, w: g.w };
	}
	const convGrid = measureBoxGrid(convIds.length, boxes.conversation);
	const popGrid = measureBoxGrid(popIds.length, boxes.popcorn);
	const gap = Math.max(boxes.conversation.gap, boxes.popcorn.gap);
	const betweenGap = convIds.length > 0 && popIds.length > 0 ? gap : 0;
	return {
		gap,
		h: convGrid.h + betweenGap + popGrid.h,
		w: Math.max(convGrid.w, popGrid.w),
	};
}

function triangleVertices(
	side: number,
): [
	{ x: number; y: number },
	{ x: number; y: number },
	{ x: number; y: number },
] {
	const height = (side * SQRT3) / 2;
	return [
		{ x: 0, y: -(2 / 3) * height },
		{ x: -side / 2, y: (1 / 3) * height },
		{ x: side / 2, y: (1 / 3) * height },
	];
}

function anchorsForVertices(
	vertices: readonly [
		{ x: number; y: number },
		{ x: number; y: number },
		{ x: number; y: number },
	],
): Record<TrianglePosition, { x: number; y: number }> {
	const [a, b, c] = vertices;
	const keep = 1 - CORNER_INSET;
	return {
		a: { x: a.x * keep, y: a.y * keep },
		ab: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
		abc: { x: 0, y: 0 },
		ac: { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 },
		b: { x: b.x * keep, y: b.y * keep },
		bc: { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 },
		c: { x: c.x * keep, y: c.y * keep },
	};
}

function clustersOverlap(
	clusters: readonly ClusterSpec[],
	anchors: Record<TrianglePosition, { x: number; y: number }>,
): boolean {
	for (let i = 0; i < clusters.length; i++) {
		const ci = clusters[i];
		const pi = anchors[ci.pos];
		const boxI: CardBox = { gap: ci.gap, h: ci.h, w: ci.w };
		for (let j = i + 1; j < clusters.length; j++) {
			const cj = clusters[j];
			const pj = anchors[cj.pos];
			const boxJ: CardBox = { gap: cj.gap, h: cj.h, w: cj.w };
			if (boxesOverlap(pi, boxI, pj, boxJ)) {
				return true;
			}
		}
	}
	return false;
}

function placeClusterGrid(
	ids: readonly string[],
	box: CardBox,
	centerX: number,
	topY: number,
	positions: Map<string, MapPoint>,
): number {
	if (ids.length === 0) return topY;
	const cols = bucketColumns(ids.length);
	const rows = Math.ceil(ids.length / cols);
	const stepX = box.w + box.gap + SLACK;
	const stepY = box.h + box.gap + SLACK;
	const gridW = cols * box.w + Math.max(0, cols - 1) * (box.gap + SLACK);
	const startX = centerX - gridW / 2 + box.w / 2;
	const startY = topY + box.h / 2;

	for (let i = 0; i < ids.length; i++) {
		const col = i % cols;
		const row = Math.floor(i / cols);
		positions.set(ids[i], {
			below: false,
			x: startX + col * stepX,
			y: startY + row * stepY,
		});
	}

	return topY + rows * box.h + Math.max(0, rows - 1) * (box.gap + SLACK);
}

/**
 * Triangle layout (builder spec 5.4):
 * - Equilateral triangle centred on (0, 0), pole a top, b bottom left, c bottom right.
 * - Seven anchor points (corners inset 12% toward centre, edge midpoints, centre).
 * - Grows side length by 15% up to 12 times while any two non-empty clusters overlap.
 * - Null positions sit below a dashed horizon guide with `below: true`.
 */
export function computeTriangle(
	index: ReportIndex,
	measure: TriangleMeasure,
	mode: EntityMode,
	boxes: CardBoxes,
): { positions: Map<string, MapPoint>; guides: Guide[] } {
	const positions = new Map<string, MapPoint>();
	const guides: Guide[] = [];

	const validPos = new Set<string>(TRIANGLE_POSITIONS);
	const byPos = new Map<
		TrianglePosition,
		{ pops: PopcornNode[]; convs: ConversationNode[] }
	>();
	for (const pos of TRIANGLE_POSITIONS) {
		byPos.set(pos, { convs: [], pops: [] });
	}

	const offPopIds: string[] = [];
	const offConvIds: string[] = [];

	if (mode === "popcorns" || mode === "both") {
		const sortedPops = [...index.artifact.popcorns].sort(
			sortPopcornsByKindThenImportance,
		);
		for (const pop of sortedPops) {
			const pos = measure.positions[pop.id];
			if (pos && validPos.has(pos)) {
				byPos.get(pos)?.pops.push(pop);
			} else {
				offPopIds.push(pop.id);
			}
		}
	}

	if (mode === "conversations" || mode === "both") {
		const sortedConvs = [...index.artifact.conversations].sort(
			sortConversations,
		);
		for (const conv of sortedConvs) {
			const pos = measure.positions[conv.id];
			if (pos && validPos.has(pos)) {
				byPos.get(pos)?.convs.push(conv);
			} else {
				offConvIds.push(conv.id);
			}
		}
	}

	const clusters: ClusterSpec[] = [];
	let placedCount = 0;
	for (const pos of TRIANGLE_POSITIONS) {
		const bucket = byPos.get(pos);
		if (!bucket) continue;
		const popIds = bucket.pops.map((p) => p.id);
		const convIds = bucket.convs.map((c) => c.id);
		const count = popIds.length + convIds.length;
		if (count === 0) continue;
		placedCount += count;
		const measured = measureCluster(popIds, convIds, mode, boxes);
		clusters.push({
			convIds,
			gap: measured.gap,
			h: measured.h,
			popIds,
			pos,
			w: measured.w,
		});
	}

	let side = Math.max(1400, Math.sqrt(placedCount) * 420);
	let vertices = triangleVertices(side);
	let anchors = anchorsForVertices(vertices);

	for (let step = 0; step < MAX_GROWTH_STEPS; step++) {
		if (!clustersOverlap(clusters, anchors)) break;
		side *= GROWTH_FACTOR;
		vertices = triangleVertices(side);
		anchors = anchorsForVertices(vertices);
	}

	let minPlacedX = vertices[1].x;
	let maxPlacedX = vertices[2].x;
	let maxPlacedY = vertices[1].y;
	const placedRects: Array<{ l: number; r: number; t: number; b: number }> = [];

	for (const cluster of clusters) {
		const anchor = anchors[cluster.pos];
		const topY = anchor.y - cluster.h / 2;

		if (mode === "popcorns") {
			placeClusterGrid(
				cluster.popIds,
				boxes.popcorn,
				anchor.x,
				topY,
				positions,
			);
		} else if (mode === "conversations") {
			placeClusterGrid(
				cluster.convIds,
				boxes.conversation,
				anchor.x,
				topY,
				positions,
			);
		} else {
			let nextY = placeClusterGrid(
				cluster.convIds,
				boxes.conversation,
				anchor.x,
				topY,
				positions,
			);
			if (cluster.convIds.length > 0 && cluster.popIds.length > 0) {
				nextY += Math.max(boxes.conversation.gap, boxes.popcorn.gap);
			}
			placeClusterGrid(
				cluster.popIds,
				boxes.popcorn,
				anchor.x,
				nextY,
				positions,
			);
		}

		placedRects.push({
			b: anchor.y + cluster.h / 2,
			l: anchor.x - cluster.w / 2,
			r: anchor.x + cluster.w / 2,
			t: topY,
		});
		minPlacedX = Math.min(minPlacedX, anchor.x - cluster.w / 2);
		maxPlacedX = Math.max(maxPlacedX, anchor.x + cluster.w / 2);
		maxPlacedY = Math.max(maxPlacedY, anchor.y + cluster.h / 2);
	}

	const [va, vb, vc] = vertices;
	// Each pole label is centred on its corner, past every cluster in that column: above
	// the top corner, below the bottom ones. The draw adds a constant pixel gap.
	const clearY = (x: number, above: boolean, cornerY: number): number => {
		let y = cornerY;
		for (const r of placedRects) {
			if (x < r.l || x > r.r) continue;
			y = above ? Math.min(y, r.t) : Math.max(y, r.b);
		}
		return y;
	};
	const bottomPoleY = Math.max(
		clearY(vb.x, false, vb.y),
		clearY(vc.x, false, vc.y),
	);
	guides.push(
		{
			type: "triangle",
			vertices: [va, vb, vc],
		},
		{
			align: "center",
			label: measure.poles[0],
			type: "pole",
			x: va.x,
			y: clearY(va.x, true, va.y),
		},
		{
			align: "center",
			label: measure.poles[1],
			type: "pole",
			x: vb.x,
			y: bottomPoleY,
		},
		{
			align: "center",
			label: measure.poles[2],
			type: "pole",
			x: vc.x,
			y: bottomPoleY,
		},
	);

	const offIds =
		mode === "popcorns"
			? offPopIds
			: mode === "conversations"
				? offConvIds
				: [...offConvIds, ...offPopIds];

	if (offIds.length > 0) {
		// The bottom poles' labels hang below bottomPoleY a fixed number of px; leave a share
		// of the triangle's height so they clear the horizon at fit zoom too.
		const below = Math.max(maxPlacedY, bottomPoleY);
		const horizonY =
			below +
			Math.max(HORIZON_GAP * 2, (below - clearY(va.x, true, va.y)) * 0.25);
		const horizonLeft = Math.min(minPlacedX, vb.x);
		const horizonRight = Math.max(maxPlacedX, vc.x);
		guides.push({
			label: measure.horizon,
			type: "horizon",
			x1: horizonLeft,
			x2: horizonRight,
			y1: horizonY,
			y2: horizonY,
		});

		const offBox: CardBox =
			mode === "popcorns"
				? boxes.popcorn
				: mode === "conversations"
					? boxes.conversation
					: offConvIds.length > 0 && offPopIds.length > 0
						? {
								gap: Math.max(boxes.popcorn.gap, boxes.conversation.gap),
								h: Math.max(boxes.popcorn.h, boxes.conversation.h),
								w: Math.max(boxes.popcorn.w, boxes.conversation.w),
							}
						: offConvIds.length > 0
							? boxes.conversation
							: boxes.popcorn;

		const bucket = placeBelowHorizonBucket(
			offIds,
			horizonY,
			horizonRight - horizonLeft,
			offBox,
			positions,
		);
		if (bucket) guides.push(bucket);
	}

	return { guides, positions };
}
