import { GROUP_NONE, type GridView } from "../contract/contract.gen";
import { resolveGroups, resolveScore } from "../model/dimensions";
import type { EntityMode, Group, Guide, MapIndex, MapPoint } from "../types";
import {
	computeTension1D,
	computeTension2D,
	HORIZON_GAP,
	placeBelowHorizonBucket,
} from "./axis";
import { computeGroupColumns } from "./columns";
import type { CardBoxes } from "./compute";
import { computeMatrix } from "./matrix";

const MAX_ROW_GROUPS = 7;

/**
 * Dispatches any `grid` view across the 5.3 combinations:
 * - group x none -> computeGroupColumns ("row" up to 7 groups, "wrap" above)
 * - time x none -> computeGroupColumns ("row" in bin order, 1 card wide so each date
 *   sits over a narrow column and the dates stay apart)
 * - score x none -> computeTension1D
 * - score x score -> computeTension2D (below horizon when either score is null)
 * - (group | time) x group -> computeMatrix
 */
export function computeGrid(
	index: MapIndex,
	view: GridView,
	mode: EntityMode,
	boxes: CardBoxes,
): { positions: Map<string, MapPoint>; guides: Guide[] } {
	const { x, y } = view;

	if (!y) {
		if (x.kind === "group" || x.kind === "time") {
			const groups = resolveGroups(index, x);
			if (x.kind === "group" && x.by === "theme")
				return computeThemeColumns(index, groups, mode, boxes);
			const { maxRowsPerColumn, fitColumnTitles } = index.artifact;
			if ((maxRowsPerColumn && mode === "popcorns") || fitColumnTitles) {
				const layout = computeGroupColumns(index, groups, mode, boxes, "row", {
					maxRowsPerColumn,
				});
				if (fitColumnTitles) {
					let column = 0;
					for (const guide of layout.guides)
						if (guide.type === "column") guide.axisIndex = column++;
				}
				return layout;
			}
			if (x.kind === "time") {
				return computeGroupColumns(index, groups, mode, boxes, "row", {
					maxColsPerGroup: 1,
				});
			}
			const style = groups.length <= MAX_ROW_GROUPS ? "row" : "wrap";
			return computeGroupColumns(index, groups, mode, boxes, style);
		}

		// score x none
		const measure = index.measures.get(x.measureId);
		if (!measure || measure.type !== "scale") {
			return { guides: [], positions: new Map() };
		}
		const raw = resolveScore(index, x);
		const adapted: Record<string, { x: number } | null> = {};
		for (const [id, val] of Object.entries(raw)) {
			adapted[id] = val !== null && Number.isFinite(val) ? { x: val } : null;
		}
		return computeTension1D(
			index,
			{
				horizon: measure.horizon,
				left: measure.left,
				right: measure.right,
			},
			adapted,
			mode,
			boxes,
		);
	}

	if (x.kind === "score" && y.kind === "score") {
		const xMeasure = index.measures.get(x.measureId);
		const yMeasure = index.measures.get(y.measureId);
		if (
			!xMeasure ||
			xMeasure.type !== "scale" ||
			!yMeasure ||
			yMeasure.type !== "scale"
		) {
			return { guides: [], positions: new Map() };
		}
		const xScores = resolveScore(index, x);
		const yScores = resolveScore(index, y);
		const combined: Record<string, { x: number; y: number } | null> = {};

		for (const id of index.popcorns.keys()) {
			const sx = xScores[id];
			const sy = yScores[id];
			combined[id] =
				sx !== null &&
				sx !== undefined &&
				sy !== null &&
				sy !== undefined &&
				Number.isFinite(sx) &&
				Number.isFinite(sy)
					? { x: sx, y: sy }
					: null;
		}
		for (const id of index.conversations.keys()) {
			const sx = xScores[id];
			const sy = yScores[id];
			combined[id] =
				sx !== null &&
				sx !== undefined &&
				sy !== null &&
				sy !== undefined &&
				Number.isFinite(sx) &&
				Number.isFinite(sy)
					? { x: sx, y: sy }
					: null;
		}

		return computeTension2D(
			index,
			{
				bottom: yMeasure.left,
				horizon: xMeasure.horizon || yMeasure.horizon,
				left: xMeasure.left,
				right: xMeasure.right,
				top: yMeasure.right,
			},
			combined,
			mode,
			boxes,
		);
	}

	if ((x.kind === "group" || x.kind === "time") && y.kind === "group") {
		const xGroups = resolveGroups(index, x);
		const yGroups = resolveGroups(index, y);
		return computeMatrix(index, xGroups, yGroups, mode, boxes);
	}

	return { guides: [], positions: new Map() };
}

/**
 * Theme columns, with the Popcorns in none of the themes grey below a horizon under them
 * (decision 1A). The horizon guide's label is GROUP_NONE; the draw names it.
 */
function computeThemeColumns(
	index: MapIndex,
	groups: readonly Group[],
	mode: EntityMode,
	boxes: CardBoxes,
): { positions: Map<string, MapPoint>; guides: Guide[] } {
	const none = groups.find((g) => g.key === GROUP_NONE);
	const below = mode === "conversations" ? [] : (none?.popcornIds ?? []);
	const columns = groups
		.map((g) =>
			g.key === GROUP_NONE ? { ...g, popcornIds: [] as string[] } : g,
		)
		.filter((g) => g.popcornIds.length > 0 || g.conversationIds.length > 0);
	const style = columns.length <= MAX_ROW_GROUPS ? "row" : "wrap";
	const laid = computeGroupColumns(index, columns, mode, boxes, style);
	if (below.length === 0) return laid;

	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxY = 0;
	for (const g of laid.guides) {
		if (!("w" in g)) continue;
		minX = Math.min(minX, g.x);
		maxX = Math.max(maxX, g.x + g.w);
		maxY = Math.max(maxY, g.y + g.h);
	}
	for (const p of laid.positions.values()) {
		minX = Math.min(minX, p.x - boxes.popcorn.w / 2);
		maxX = Math.max(maxX, p.x + boxes.popcorn.w / 2);
		maxY = Math.max(maxY, p.y + boxes.popcorn.h / 2);
	}
	if (!Number.isFinite(minX)) {
		minX = -boxes.popcorn.w;
		maxX = boxes.popcorn.w;
	}
	const horizonY = maxY + HORIZON_GAP;
	const positions = new Map(laid.positions);
	const placed = new Map<string, MapPoint>();
	const bucket = placeBelowHorizonBucket(
		below,
		horizonY,
		maxX - minX,
		boxes.popcorn,
		placed,
	);
	// The bucket comes centred on x = 0; centre it under the columns.
	const shift = (minX + maxX) / 2;
	for (const [id, p] of placed) positions.set(id, { ...p, x: p.x + shift });
	const guides: Guide[] = [
		...laid.guides,
		{
			label: GROUP_NONE,
			type: "horizon",
			x1: minX,
			x2: maxX,
			y1: horizonY,
			y2: horizonY,
		},
	];
	if (bucket?.type === "bucket")
		guides.push({ ...bucket, x: bucket.x + shift });
	return { guides, positions };
}
