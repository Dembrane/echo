import { type CardBox, resolveOverlaps } from "@/components/map/cards/layout";
import type { EntityMode, Guide, MapPoint, ReportIndex } from "../types";
import { GROUP_GAP, GROUP_PAD } from "./columns";
import type { CardBoxes } from "./compute";
import { boxesOverlap } from "./mst";

const AXIS_CLEARANCE_1D = 36;
const AXIS_CLEARANCE_2D = 24;
/** Map room below the 1D axis line before the Conversation band (both mode) or horizon. */
const BELOW_AXIS_1D = 32;
export const HORIZON_GAP = 88;
const HORIZON_BELOW_PAD = 48;
/** A bucket is a group box: same inset and spacing as every other group. */
export const BUCKET_PAD = GROUP_PAD;
export const BUCKET_GAP = GROUP_GAP;
const SLACK = 1e-3;

/** Columns inside a tension histogram bucket: 2 wide for 2..6 cards, 3 wide for 7+. */
export function bucketColumns(count: number): number {
	if (count <= 1) return 1;
	if (count <= 6) return 2;
	return 3;
}

function quantiseTensionScore(score: number): number {
	const clamped = Math.max(-1, Math.min(1, score));
	return Math.round(clamped * 2) / 2 || 0;
}

function sortedIds(
	index: ReportIndex,
	type: "popcorn" | "conversation",
): string[] {
	return type === "popcorn"
		? [...index.popcorns.keys()].sort((a, b) => a.localeCompare(b))
		: [...index.conversations.keys()].sort((a, b) => a.localeCompare(b));
}

export function placeBelowHorizonBucket(
	ids: readonly string[],
	horizonY: number,
	spanWidth: number,
	box: CardBox,
	positions: Map<string, MapPoint>,
): Guide | null {
	if (ids.length === 0) return null;
	const stepX = box.w + box.gap + SLACK;
	const stepY = box.h + box.gap + SLACK;
	const maxCols = Math.max(
		2,
		Math.floor((spanWidth - BUCKET_PAD * 2 + box.gap) / stepX),
	);
	const cols = Math.min(ids.length, maxCols);
	const rows = Math.ceil(ids.length / cols);

	const contentW = box.w + Math.max(0, cols - 1) * stepX;
	const contentH = box.h + Math.max(0, rows - 1) * stepY;
	const bucketW = contentW + BUCKET_PAD * 2;
	const bucketH = contentH + BUCKET_PAD * 2;
	const bucketX = -bucketW / 2;
	const bucketY = horizonY + HORIZON_BELOW_PAD;

	const startX = bucketX + BUCKET_PAD + box.w / 2;
	const startY = bucketY + BUCKET_PAD + box.h / 2;

	for (let i = 0; i < ids.length; i++) {
		const row = Math.floor(i / cols);
		const col = i % cols;
		positions.set(ids[i], {
			below: true,
			x: startX + col * stepX,
			y: startY + row * stepY,
		});
	}

	return {
		h: bucketH,
		type: "bucket",
		w: bucketW,
		x: bucketX,
		y: bucketY,
	};
}

interface HistogramBucket {
	score: number;
	ids: string[];
	cols: number;
	rows: number;
	w: number;
	h: number;
	cx: number;
}

/**
 * Resolves horizontal overlap between ordered 1D histogram buckets while keeping them
 * close to their proportional score positions.
 */
function separateBuckets1D(buckets: HistogramBucket[]): void {
	if (buckets.length <= 1) return;
	for (let pass = 0; pass < 32; pass++) {
		let moved = false;
		for (let i = 0; i < buckets.length - 1; i++) {
			const left = buckets[i];
			const right = buckets[i + 1];
			const minDist = (left.w + right.w) / 2 + BUCKET_GAP;
			const dist = right.cx - left.cx;
			if (dist < minDist) {
				const push = (minDist - dist + SLACK) / 2;
				left.cx -= push;
				right.cx += push;
				moved = true;
			}
		}
		if (!moved) break;
	}
}

/**
 * Packs 1D tension histogram clusters above y = 0 for a single entity list (Popcorns or
 * Conversations). Returns axis bounds, bucket guides, off-axis ids, and halfSpan.
 */
function packTension1DClusters(
	ids: readonly string[],
	scores: Readonly<Record<string, { x: number } | null>>,
	box: CardBox,
	positions: Map<string, MapPoint>,
): {
	axisLeft: number;
	axisRight: number;
	bucketGuides: Guide[];
	halfSpan: number;
	offAxis: string[];
} {
	const grouped = new Map<number, Array<{ id: string; rawScore: number }>>();
	const offAxis: string[] = [];

	for (const id of ids) {
		const entry = scores[id];
		if (entry && Number.isFinite(entry.x)) {
			const key = quantiseTensionScore(entry.x);
			const list = grouped.get(key);
			const item = { id, rawScore: Math.max(-1, Math.min(1, entry.x)) };
			if (list) list.push(item);
			else grouped.set(key, [item]);
		} else {
			offAxis.push(id);
		}
	}

	const stepX = box.w + box.gap + SLACK;
	const stepY = box.h + box.gap + SLACK;
	const sortedScores = [...grouped.keys()].sort((a, b) => a - b);
	const buckets: HistogramBucket[] = sortedScores.map((score) => {
		const items = (grouped.get(score) ?? []).sort(
			(a, b) => a.rawScore - b.rawScore || a.id.localeCompare(b.id),
		);
		const cols = bucketColumns(items.length);
		const rows = Math.ceil(items.length / cols);
		const w = box.w + Math.max(0, cols - 1) * stepX + BUCKET_PAD * 2;
		const h = box.h + Math.max(0, rows - 1) * stepY + BUCKET_PAD * 2;
		return {
			cols,
			cx: 0,
			h,
			ids: items.map((it) => it.id),
			rows,
			score,
			w,
		};
	});

	const totalBucketW =
		buckets.reduce((sum, b) => sum + b.w, 0) +
		Math.max(0, buckets.length - 1) * BUCKET_GAP;
	const halfSpan = Math.max(520, totalBucketW * 0.45);

	for (const b of buckets) {
		b.cx = b.score * halfSpan;
	}
	separateBuckets1D(buckets);

	const bucketGuides: Guide[] = [];
	let minLeft = -520;
	let maxRight = 520;

	if (buckets.length > 0) {
		minLeft = Number.POSITIVE_INFINITY;
		maxRight = Number.NEGATIVE_INFINITY;
	}

	for (const b of buckets) {
		const left = b.cx - b.w / 2;
		const top = -AXIS_CLEARANCE_1D - b.h;
		minLeft = Math.min(minLeft, left);
		maxRight = Math.max(maxRight, left + b.w);

		bucketGuides.push({
			h: b.h,
			type: "bucket",
			w: b.w,
			x: left,
			y: top,
		});

		const startX = left + BUCKET_PAD + box.w / 2;
		const startY = top + BUCKET_PAD + box.h / 2;
		for (let i = 0; i < b.ids.length; i++) {
			const col = i % b.cols;
			const row = Math.floor(i / b.cols);
			positions.set(b.ids[i], {
				below: false,
				x: startX + col * stepX,
				y: startY + row * stepY,
			});
		}
	}

	const axisLeft = minLeft - 24;
	const axisRight = maxRight + 24;
	return { axisLeft, axisRight, bucketGuides, halfSpan, offAxis };
}

/**
 * 1D tension layout:
 * - Cards sharing a score bin wrap into 2 to 3 columns inside framed `bucket` guides
 *   rising above the y = 0 axis line.
 * - Pole labels sit beside the axis line's ends, never under a card.
 * - Null-score cards sit below the dashed horizon inside a centred `bucket` guide.
 * - In Both mode, Popcorns stay in their histogram buckets and Conversations sit in a
 *   clean band below the axis/poles aligned to their Popcorns' horizontal centroid.
 */
export function computeTension1D(
	index: ReportIndex,
	axis: { left: string; right: string; horizon: string },
	scores: Readonly<Record<string, { x: number } | null>>,
	mode: EntityMode,
	boxes: CardBoxes,
): { positions: Map<string, MapPoint>; guides: Guide[] } {
	const positions = new Map<string, MapPoint>();
	const primaryBox =
		mode === "conversations" ? boxes.conversation : boxes.popcorn;
	const primaryIds = sortedIds(
		index,
		mode === "conversations" ? "conversation" : "popcorn",
	);

	const packed = packTension1DClusters(
		primaryIds,
		scores,
		primaryBox,
		positions,
	);
	let axisLeft = packed.axisLeft;
	let axisRight = packed.axisRight;
	let horizonBaseY = BELOW_AXIS_1D + 24;

	if (mode === "both") {
		// Place each Conversation below the pole line at its Popcorns' horizontal centroid,
		// stacking into rows only when two Conversations would overlap horizontally.
		const convBox = boxes.conversation;
		const convStepX = convBox.w + convBox.gap + SLACK;
		const convStepY = convBox.h + convBox.gap + SLACK;
		const convTop = BELOW_AXIS_1D + 48;

		const convTargets = sortedIds(index, "conversation").map((cid) => {
			const memberIds = index.conversationMembers.get(cid) ?? [];
			const onAxisXs: number[] = [];
			for (const pid of memberIds) {
				const pt = positions.get(pid);
				if (pt && !pt.below) onAxisXs.push(pt.x);
			}
			let targetX: number;
			if (onAxisXs.length > 0) {
				targetX = onAxisXs.reduce((s, x) => s + x, 0) / onAxisXs.length;
			} else {
				const entry = scores[cid];
				targetX =
					entry && Number.isFinite(entry.x)
						? Math.max(-1, Math.min(1, entry.x)) * packed.halfSpan
						: 0;
			}
			return { cid, targetX };
		});

		convTargets.sort(
			(a, b) => a.targetX - b.targetX || a.cid.localeCompare(b.cid),
		);

		const rowXs: number[][] = [];
		let maxConvBottom = convTop;

		for (const item of convTargets) {
			let placedRow = -1;
			for (let r = 0; r < rowXs.length; r++) {
				const blocked = rowXs[r].some(
					(px) => Math.abs(px - item.targetX) < convStepX,
				);
				if (!blocked) {
					placedRow = r;
					rowXs[r].push(item.targetX);
					break;
				}
			}
			if (placedRow === -1) {
				placedRow = rowXs.length;
				rowXs.push([item.targetX]);
			}

			const y = convTop + convBox.h / 2 + placedRow * convStepY;
			positions.set(item.cid, { below: false, x: item.targetX, y });
			maxConvBottom = Math.max(maxConvBottom, y + convBox.h / 2);
			axisLeft = Math.min(axisLeft, item.targetX - convBox.w / 2 - 24);
			axisRight = Math.max(axisRight, item.targetX + convBox.w / 2 + 24);
		}

		if (convTargets.length > 0) {
			horizonBaseY = maxConvBottom;
		}
	}

	const guides: Guide[] = [
		...packed.bucketGuides,
		{ type: "axis", x1: axisLeft, x2: axisRight, y1: 0, y2: 0 },
		// Poles sit beside the line's ends; the draw sets them a constant pixel gap away.
		{ align: "end", label: axis.left, type: "pole", x: axisLeft, y: 0 },
		{ align: "start", label: axis.right, type: "pole", x: axisRight, y: 0 },
	];

	if (packed.offAxis.length > 0) {
		const horizonY = horizonBaseY + HORIZON_GAP;
		guides.push({
			label: axis.horizon,
			type: "horizon",
			x1: axisLeft,
			x2: axisRight,
			y1: horizonY,
			y2: horizonY,
		});
		const belowBucket = placeBelowHorizonBucket(
			packed.offAxis,
			horizonY,
			axisRight - axisLeft,
			primaryBox,
			positions,
		);
		if (belowBucket) guides.push(belowBucket);
	}

	return { guides, positions };
}

/**
 * Resolves 2D positions per quadrant and shifts each quadrant outward from x = 0 and y = 0
 * so no card overlaps another and neither axis line crosses a card.
 */
function placeQuadrants2D(
	items: Array<{ id: string; sx: number; sy: number }>,
	spanX: number,
	spanY: number,
	box: CardBox,
): Array<{ id: string; x: number; y: number }> {
	type QNode = { id: string; x: number; y: number };
	const quadrants: [QNode[], QNode[], QNode[], QNode[]] = [[], [], [], []];

	for (const item of items) {
		// Positive y score goes up (negative canvas y).
		const node: QNode = {
			id: item.id,
			x: item.sx * spanX,
			y: -item.sy * spanY,
		};
		const qi = (item.sx < 0 ? 1 : 0) + (item.sy < 0 ? 2 : 0);
		quadrants[qi].push(node);
	}

	const minAbsX = box.w / 2 + AXIS_CLEARANCE_2D;
	const minAbsY = box.h / 2 + AXIS_CLEARANCE_2D;
	const placed: QNode[] = [];

	for (let qi = 0; qi < 4; qi++) {
		const q = quadrants[qi];
		if (q.length === 0) continue;
		resolveOverlaps(q, box);

		const isLeft = (qi & 1) === 1;
		const isBottom = (qi & 2) === 2;

		if (isLeft) {
			const maxX = q.reduce(
				(m, n) => Math.max(m, n.x),
				Number.NEGATIVE_INFINITY,
			);
			if (maxX > -minAbsX) {
				const shift = maxX + minAbsX;
				for (const n of q) n.x -= shift;
			}
		} else {
			const minX = q.reduce(
				(m, n) => Math.min(m, n.x),
				Number.POSITIVE_INFINITY,
			);
			if (minX < minAbsX) {
				const shift = minAbsX - minX;
				for (const n of q) n.x += shift;
			}
		}

		if (isBottom) {
			const minY = q.reduce(
				(m, n) => Math.min(m, n.y),
				Number.POSITIVE_INFINITY,
			);
			if (minY < minAbsY) {
				const shift = minAbsY - minY;
				for (const n of q) n.y += shift;
			}
		} else {
			const maxY = q.reduce(
				(m, n) => Math.max(m, n.y),
				Number.NEGATIVE_INFINITY,
			);
			if (maxY > -minAbsY) {
				const shift = maxY + minAbsY;
				for (const n of q) n.y -= shift;
			}
		}

		for (const n of q) placed.push(n);
	}

	return placed;
}

/**
 * Deterministic radial spiral search for the nearest point to `(targetX, targetY)` that
 * clears every occupied card box and both 2D axis lines (x = 0 and y = 0).
 */
function findNearestFreeSpot2D(
	targetX: number,
	targetY: number,
	convBox: CardBox,
	occupied: ReadonlyArray<{ x: number; y: number; box: CardBox }>,
): { x: number; y: number } {
	const minAbsX = convBox.w / 2 + AXIS_CLEARANCE_2D;
	const minAbsY = convBox.h / 2 + AXIS_CLEARANCE_2D;

	const isFree = (x: number, y: number): boolean => {
		if (Math.abs(x) < minAbsX || Math.abs(y) < minAbsY) return false;
		const cand = { x, y };
		for (const occ of occupied) {
			if (boxesOverlap(cand, convBox, occ, occ.box)) return false;
		}
		return true;
	};

	const startX =
		Math.abs(targetX) < minAbsX ? (targetX < 0 ? -1 : 1) * minAbsX : targetX;
	const startY =
		Math.abs(targetY) < minAbsY ? (targetY < 0 ? -1 : 1) * minAbsY : targetY;

	if (isFree(startX, startY)) return { x: startX, y: startY };

	const step = 28;
	const angleSteps = 16;
	for (let ring = 1; ring <= 80; ring++) {
		const radius = ring * step;
		for (let a = 0; a < angleSteps; a++) {
			const angle = (a * Math.PI * 2) / angleSteps;
			const x = startX + Math.cos(angle) * radius;
			const y = startY + Math.sin(angle) * radius;
			if (isFree(x, y)) return { x, y };
		}
	}

	// Guaranteed non-overlapping fallback far outside current extents.
	let maxRight = minAbsX;
	for (const occ of occupied) {
		maxRight = Math.max(
			maxRight,
			occ.x +
				(occ.box.w + convBox.w) / 2 +
				Math.max(occ.box.gap, convBox.gap) +
				8,
		);
	}
	return { x: maxRight, y: startY };
}

/**
 * 2D tension layout:
 * - On-axis cards resolve per quadrant with clearance from x = 0 and y = 0 so the axis
 *   lines never cross a card and pole labels sit cleanly outside the clusters.
 * - Null-score cards sit below the dashed horizon inside a framed `bucket` guide.
 * - In Both mode, Popcorns stay at their Popcorns-mode positions and each Conversation
 *   sits at the nearest non-overlapping spot to its Popcorns' centroid.
 */
export function computeTension2D(
	index: ReportIndex,
	axes: {
		left: string;
		right: string;
		top: string;
		bottom: string;
		horizon: string;
	},
	scores: Readonly<Record<string, { x: number; y: number } | null>>,
	mode: EntityMode,
	boxes: CardBoxes,
): { positions: Map<string, MapPoint>; guides: Guide[] } {
	const positions = new Map<string, MapPoint>();
	const primaryBox =
		mode === "conversations" ? boxes.conversation : boxes.popcorn;
	const primaryIds = sortedIds(
		index,
		mode === "conversations" ? "conversation" : "popcorn",
	);

	const onAxis: Array<{ id: string; sx: number; sy: number }> = [];
	const offAxis: string[] = [];

	for (const id of primaryIds) {
		const entry = scores[id];
		if (entry && Number.isFinite(entry.x) && Number.isFinite(entry.y)) {
			onAxis.push({
				id,
				sx: Math.max(-1, Math.min(1, entry.x)),
				sy: Math.max(-1, Math.min(1, entry.y)),
			});
		} else {
			offAxis.push(id);
		}
	}

	const spanY = Math.max(
		440,
		Math.sqrt(Math.max(1, onAxis.length)) *
			(primaryBox.h + primaryBox.gap) *
			0.78,
	);
	const spanX = spanY * 1.35;

	const placedPrimary = placeQuadrants2D(onAxis, spanX, spanY, primaryBox);
	const occupied: Array<{ x: number; y: number; box: CardBox }> = [];

	let minX = -spanX * 0.6;
	let maxX = spanX * 0.6;
	let minY = -spanY * 0.6;
	let maxY = spanY * 0.6;

	for (const item of placedPrimary) {
		positions.set(item.id, { below: false, x: item.x, y: item.y });
		occupied.push({ box: primaryBox, x: item.x, y: item.y });
		minX = Math.min(minX, item.x - primaryBox.w / 2);
		maxX = Math.max(maxX, item.x + primaryBox.w / 2);
		minY = Math.min(minY, item.y - primaryBox.h / 2);
		maxY = Math.max(maxY, item.y + primaryBox.h / 2);
	}

	if (mode === "both") {
		const convBox = boxes.conversation;
		for (const cid of sortedIds(index, "conversation")) {
			const memberIds = index.conversationMembers.get(cid) ?? [];
			const pts: Array<{ x: number; y: number }> = [];
			for (const pid of memberIds) {
				const pt = positions.get(pid);
				if (pt && !pt.below) pts.push(pt);
			}
			let targetX = 0;
			let targetY = 0;
			if (pts.length > 0) {
				targetX = pts.reduce((s, p) => s + p.x, 0) / pts.length;
				targetY = pts.reduce((s, p) => s + p.y, 0) / pts.length;
			} else {
				const entry = scores[cid];
				if (entry && Number.isFinite(entry.x) && Number.isFinite(entry.y)) {
					targetX = Math.max(-1, Math.min(1, entry.x)) * spanX;
					targetY = -Math.max(-1, Math.min(1, entry.y)) * spanY;
				}
			}

			const spot = findNearestFreeSpot2D(targetX, targetY, convBox, occupied);
			positions.set(cid, { below: false, x: spot.x, y: spot.y });
			occupied.push({ box: convBox, x: spot.x, y: spot.y });
			minX = Math.min(minX, spot.x - convBox.w / 2);
			maxX = Math.max(maxX, spot.x + convBox.w / 2);
			minY = Math.min(minY, spot.y - convBox.h / 2);
			maxY = Math.max(maxY, spot.y + convBox.h / 2);
		}
	}

	const axisLeft = minX - 56;
	const axisRight = maxX + 56;
	const axisTop = minY - 56;
	const axisBottom = maxY + 56;

	const guides: Guide[] = [
		{ type: "axis", x1: axisLeft, x2: axisRight, y1: 0, y2: 0 },
		{ type: "axis", x1: 0, x2: 0, y1: axisTop, y2: axisBottom },
		// Poles at the axis ends; the draw sets them a constant pixel gap away.
		{ align: "end", label: axes.left, type: "pole", x: axisLeft, y: 0 },
		{ align: "start", label: axes.right, type: "pole", x: axisRight, y: 0 },
		{ align: "center", label: axes.top, type: "pole", x: 0, y: axisTop },
		{ align: "center", label: axes.bottom, type: "pole", x: 0, y: axisBottom },
	];

	if (offAxis.length > 0) {
		// The bottom pole's label hangs below axisBottom in screen space, a fixed number of
		// px; leave a share of the plot's height so it clears the horizon at fit zoom too.
		const horizonY =
			axisBottom + Math.max(HORIZON_GAP * 2, (axisBottom - axisTop) * 0.25);
		guides.push({
			label: axes.horizon,
			type: "horizon",
			x1: axisLeft,
			x2: axisRight,
			y1: horizonY,
			y2: horizonY,
		});
		const belowBucket = placeBelowHorizonBucket(
			offAxis,
			horizonY,
			axisRight - axisLeft,
			primaryBox,
			positions,
		);
		if (belowBucket) guides.push(belowBucket);
	}

	return { guides, positions };
}
