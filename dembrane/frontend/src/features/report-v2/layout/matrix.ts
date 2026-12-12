import type { CardBox } from "@/components/map/cards/layout";
import type {
	ConversationNode,
	EntityMode,
	Group,
	Guide,
	MapPoint,
	PopcornNode,
	ReportIndex,
} from "../types";
import { BUCKET_GAP, BUCKET_PAD, bucketColumns } from "./axis";
import {
	bestFit,
	estimateColumnHeaderH,
	estimateGroupTitle,
	sortConversations,
	sortPopcornsByKindThenImportance,
	upTo,
} from "./columns";
import type { CardBoxes } from "./compute";

const ROW_HEADER_W = 320;
const MIN_COL_W = 320;
const SLACK = 1e-3;
/** The widest a cell's grid may become, in cards. */
const MAX_CAP = 12;

interface CellContent {
	popIds: string[];
	convIds: string[];
	w: number;
	h: number;
}

/** Cards across a cell of `count`: at least the bucket's own, up to `cap` when it is wider. */
function gridCols(count: number, cap: number): number {
	return Math.min(count, Math.max(bucketColumns(count), cap));
}

function measureBoxGrid(
	count: number,
	box: CardBox,
	cap: number,
): { w: number; h: number } {
	if (count === 0) return { h: 0, w: 0 };
	const cols = gridCols(count, cap);
	const rows = Math.ceil(count / cols);
	return {
		h: rows * box.h + Math.max(0, rows - 1) * (box.gap + SLACK),
		w: cols * box.w + Math.max(0, cols - 1) * (box.gap + SLACK),
	};
}

function measureCell(
	popIds: readonly string[],
	convIds: readonly string[],
	mode: EntityMode,
	boxes: CardBoxes,
	cap: number,
): { w: number; h: number } {
	if (mode === "popcorns") {
		if (popIds.length === 0) return { h: 0, w: 0 };
		const grid = measureBoxGrid(popIds.length, boxes.popcorn, cap);
		return { h: grid.h + BUCKET_PAD * 2, w: grid.w + BUCKET_PAD * 2 };
	}
	if (mode === "conversations") {
		if (convIds.length === 0) return { h: 0, w: 0 };
		const grid = measureBoxGrid(convIds.length, boxes.conversation, cap);
		return { h: grid.h + BUCKET_PAD * 2, w: grid.w + BUCKET_PAD * 2 };
	}

	if (popIds.length === 0 && convIds.length === 0) {
		return { h: 0, w: 0 };
	}
	const convGrid = measureBoxGrid(convIds.length, boxes.conversation, cap);
	const popGrid = measureBoxGrid(popIds.length, boxes.popcorn, cap);
	const betweenGap =
		convIds.length > 0 && popIds.length > 0
			? Math.max(boxes.conversation.gap, boxes.popcorn.gap)
			: 0;
	return {
		h: convGrid.h + betweenGap + popGrid.h + BUCKET_PAD * 2,
		w: Math.max(convGrid.w, popGrid.w) + BUCKET_PAD * 2,
	};
}

function placeBoxGrid(
	ids: readonly string[],
	box: CardBox,
	centerX: number,
	topY: number,
	positions: Map<string, MapPoint>,
	cap: number,
): number {
	if (ids.length === 0) return topY;
	const cols = gridCols(ids.length, cap);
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
			x: startX + col * stepX,
			y: startY + row * stepY,
		});
	}

	return topY + rows * box.h + Math.max(0, rows - 1) * (box.gap + SLACK);
}

function groupCounts(
	index: ReportIndex,
	popIds: readonly string[],
	convIds: readonly string[],
): { popcorns: number; conversations: number } {
	const distinctConvs = new Set<string>(convIds);
	for (const pid of popIds) {
		const pop = index.popcorns.get(pid);
		if (pop) distinctConvs.add(pop.conversationId);
	}
	return { conversations: distinctConvs.size, popcorns: popIds.length };
}

function headerMeta(group: Group) {
	return {
		label: group.label,
		...(group.themeId !== undefined ? { themeId: group.themeId } : {}),
		...(group.kind !== undefined ? { kind: group.kind } : {}),
		...(group.timeKey !== undefined ? { timeKey: group.timeKey } : {}),
		...(!group.themeId && !group.kind && !group.timeKey
			? { groupKey: group.key }
			: {}),
	};
}

/**
 * 2D matrix layout (builder spec 5.3):
 * - Columns come from `xGroups`, rows from `yGroups`.
 * - Cells pack cards `bucketColumns(n)` wide with `BUCKET_PAD` (16) padding and
 *   `BUCKET_GAP` (48) between cells and headers.
 * - Header guides sit above the first row and to the left of the first column,
 *   measured with `estimateColumnHeaderH`, never overlapping a card.
 * - An empty cell draws nothing.
 * - Conversations sit in the cell that most of their Popcorns are in.
 */
export function computeMatrix(
	index: ReportIndex,
	xGroups: readonly Group[],
	yGroups: readonly Group[],
	mode: EntityMode,
	boxes: CardBoxes,
): { positions: Map<string, MapPoint>; guides: Guide[] } {
	const positions = new Map<string, MapPoint>();
	const guides: Guide[] = [];

	const numCols = xGroups.length;
	const numRows = yGroups.length;
	if (numCols === 0 || numRows === 0) return { guides, positions };

	// Map each Popcorn to its first matching X column and Y row.
	const popCol = new Map<string, number>();
	for (let c = 0; c < numCols; c++) {
		for (const pid of xGroups[c].popcornIds) {
			if (!popCol.has(pid) && index.popcorns.has(pid)) {
				popCol.set(pid, c);
			}
		}
	}

	const popRow = new Map<string, number>();
	for (let r = 0; r < numRows; r++) {
		for (const pid of yGroups[r].popcornIds) {
			if (!popRow.has(pid) && index.popcorns.has(pid)) {
				popRow.set(pid, r);
			}
		}
	}

	// Fallback maps for Conversations with no mapped Popcorns.
	const convColFallback = new Map<string, number>();
	for (let c = 0; c < numCols; c++) {
		for (const cid of xGroups[c].conversationIds) {
			if (!convColFallback.has(cid) && index.conversations.has(cid)) {
				convColFallback.set(cid, c);
			}
		}
	}
	const convRowFallback = new Map<string, number>();
	for (let r = 0; r < numRows; r++) {
		for (const cid of yGroups[r].conversationIds) {
			if (!convRowFallback.has(cid) && index.conversations.has(cid)) {
				convRowFallback.set(cid, r);
			}
		}
	}

	const cellPops: string[][][] = Array.from({ length: numRows }, () =>
		Array.from({ length: numCols }, () => []),
	);
	const cellConvs: string[][][] = Array.from({ length: numRows }, () =>
		Array.from({ length: numCols }, () => []),
	);

	// Track per-group placed nodes for accurate header counts.
	const xPopIds: string[][] = Array.from({ length: numCols }, () => []);
	const xConvIds: string[][] = Array.from({ length: numCols }, () => []);
	const yPopIds: string[][] = Array.from({ length: numRows }, () => []);
	const yConvIds: string[][] = Array.from({ length: numRows }, () => []);

	for (const pop of index.artifact.popcorns) {
		const c = popCol.get(pop.id);
		const r = popRow.get(pop.id);
		if (c === undefined || r === undefined) continue;
		cellPops[r][c].push(pop.id);
		xPopIds[c].push(pop.id);
		yPopIds[r].push(pop.id);
	}

	// Each Conversation sits in the cell that most of its Popcorns are in.
	for (const conv of index.artifact.conversations) {
		const counts = new Map<string, { r: number; c: number; n: number }>();
		const memberIds = index.conversationMembers.get(conv.id) ?? [];
		for (const pid of memberIds) {
			const c = popCol.get(pid);
			const r = popRow.get(pid);
			if (c === undefined || r === undefined) continue;
			const key = `${r}:${c}`;
			const cur = counts.get(key);
			if (cur) cur.n++;
			else counts.set(key, { c, n: 1, r });
		}

		let bestR = convRowFallback.get(conv.id) ?? 0;
		let bestC = convColFallback.get(conv.id) ?? 0;
		let bestN = 0;
		for (const entry of counts.values()) {
			if (
				entry.n > bestN ||
				(entry.n === bestN &&
					(entry.r < bestR || (entry.r === bestR && entry.c < bestC)))
			) {
				bestN = entry.n;
				bestR = entry.r;
				bestC = entry.c;
			}
		}

		cellConvs[bestR][bestC].push(conv.id);
		xConvIds[bestC].push(conv.id);
		yConvIds[bestR].push(conv.id);
	}

	// Sort cards deterministically inside every cell and measure cell footprints.
	const sortedCells = Array.from({ length: numRows }, (_, r) =>
		Array.from({ length: numCols }, (_, c) => {
			const pops = cellPops[r][c]
				.map((id) => index.popcorns.get(id))
				.filter((p): p is PopcornNode => p !== undefined)
				.sort(sortPopcornsByKindThenImportance)
				.map((p) => p.id);
			const convs = cellConvs[r][c]
				.map((id) => index.conversations.get(id))
				.filter((conv): conv is ConversationNode => conv !== undefined)
				.sort(sortConversations)
				.map((conv) => conv.id);
			return { convIds: convs, popIds: pops };
		}),
	);

	// Each cell's cards-across, capped alike, is the one whose grid fills the map's shape best.
	const measureAt = (cap: number) => {
		const cells: CellContent[][] = sortedCells.map((row) =>
			row.map((cell) => ({
				...cell,
				...measureCell(cell.popIds, cell.convIds, mode, boxes, cap),
			})),
		);
		const minCellW = Math.max(
			MIN_COL_W,
			boxes.popcorn.w + BUCKET_PAD * 2,
			mode !== "popcorns" ? boxes.conversation.w + BUCKET_PAD * 2 : 0,
		);
		const minCellH = Math.max(
			boxes.popcorn.h + BUCKET_PAD * 2,
			mode !== "popcorns" ? boxes.conversation.h + BUCKET_PAD * 2 : 0,
		);

		const colWidths = Array.from({ length: numCols }, (_, c) => {
			let maxW = minCellW;
			for (let r = 0; r < numRows; r++) {
				maxW = Math.max(maxW, cells[r][c].w);
			}
			return maxW;
		});

		const rowHeaderHs = yGroups.map((g) =>
			estimateColumnHeaderH(estimateGroupTitle(index, g), ROW_HEADER_W),
		);

		const rowHeights = Array.from({ length: numRows }, (_, r) => {
			let maxH = Math.max(minCellH, rowHeaderHs[r]);
			for (let c = 0; c < numCols; c++) {
				maxH = Math.max(maxH, cells[r][c].h);
			}
			return maxH;
		});

		const colHeaderH = xGroups.reduce(
			(max, g, c) =>
				Math.max(
					max,
					estimateColumnHeaderH(estimateGroupTitle(index, g), colWidths[c]),
				),
			0,
		);

		const totalGridW =
			colWidths.reduce((sum, w) => sum + w, 0) +
			Math.max(0, numCols - 1) * BUCKET_GAP;
		const totalGridH =
			rowHeights.reduce((sum, h) => sum + h, 0) +
			Math.max(0, numRows - 1) * BUCKET_GAP;

		const totalW = ROW_HEADER_W + BUCKET_GAP + totalGridW;
		const totalH = colHeaderH + BUCKET_GAP + totalGridH;

		return {
			cells,
			colHeaderH,
			colWidths,
			rowHeaderHs,
			rowHeights,
			totalH,
			totalW,
		};
	};
	const largest = Math.max(
		1,
		...sortedCells.flat().map((c) => c.popIds.length + c.convIds.length),
	);
	const cap = bestFit(upTo(Math.min(largest, MAX_CAP)), (c) => {
		const { totalW, totalH } = measureAt(c);
		return { h: totalH, w: totalW };
	});
	const {
		cells,
		colHeaderH,
		colWidths,
		rowHeaderHs,
		rowHeights,
		totalH,
		totalW,
	} = measureAt(cap);

	const leftX = -totalW / 2;
	const topY = -totalH / 2;
	const firstColX = leftX + ROW_HEADER_W + BUCKET_GAP;
	const firstRowY = topY + colHeaderH + BUCKET_GAP;

	const colXs: number[] = [];
	let cx = firstColX;
	for (let c = 0; c < numCols; c++) {
		colXs.push(cx);
		cx += colWidths[c] + BUCKET_GAP;
	}

	const rowYs: number[] = [];
	let ry = firstRowY;
	for (let r = 0; r < numRows; r++) {
		rowYs.push(ry);
		ry += rowHeights[r] + BUCKET_GAP;
	}

	// Column headers (axis: "x") above the first row.
	for (let c = 0; c < numCols; c++) {
		guides.push({
			axis: "x",
			counts: groupCounts(index, xPopIds[c], xConvIds[c]),
			h: colHeaderH,
			...headerMeta(xGroups[c]),
			type: "header",
			w: colWidths[c],
			x: colXs[c],
			y: topY,
		});
	}

	// Row headers (axis: "y") to the left of the first column.
	for (let r = 0; r < numRows; r++) {
		guides.push({
			axis: "y",
			counts: groupCounts(index, yPopIds[r], yConvIds[r]),
			h: rowHeaderHs[r],
			...headerMeta(yGroups[r]),
			type: "header",
			w: ROW_HEADER_W,
			x: leftX,
			y: rowYs[r],
		});
	}

	// Cells: draw cell guides only for non-empty cells and place cards centred inside padding.
	for (let r = 0; r < numRows; r++) {
		for (let c = 0; c < numCols; c++) {
			const cell = cells[r][c];
			const shownCount =
				mode === "popcorns"
					? cell.popIds.length
					: mode === "conversations"
						? cell.convIds.length
						: cell.popIds.length + cell.convIds.length;
			if (shownCount === 0) continue;

			const cellX = colXs[c];
			const cellY = rowYs[r];
			const cellW = colWidths[c];
			const cellH = rowHeights[r];

			guides.push({
				count: shownCount,
				h: cellH,
				type: "cell",
				w: cellW,
				x: cellX,
				y: cellY,
			});

			const centerX = cellX + cellW / 2;
			const innerH = cell.h - BUCKET_PAD * 2;
			const startY =
				cellY + BUCKET_PAD + Math.max(0, (cellH - BUCKET_PAD * 2 - innerH) / 2);

			if (mode === "popcorns") {
				placeBoxGrid(
					cell.popIds,
					boxes.popcorn,
					centerX,
					startY,
					positions,
					cap,
				);
			} else if (mode === "conversations") {
				placeBoxGrid(
					cell.convIds,
					boxes.conversation,
					centerX,
					startY,
					positions,
					cap,
				);
			} else {
				let nextY = placeBoxGrid(
					cell.convIds,
					boxes.conversation,
					centerX,
					startY,
					positions,
					cap,
				);
				if (cell.convIds.length > 0 && cell.popIds.length > 0) {
					nextY += Math.max(boxes.conversation.gap, boxes.popcorn.gap);
				}
				placeBoxGrid(
					cell.popIds,
					boxes.popcorn,
					centerX,
					nextY,
					positions,
					cap,
				);
			}
		}
	}

	return { guides, positions };
}
