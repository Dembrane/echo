import type { CardBox } from "@/components/map/cards/layout";
import {
	GROUP_NONE,
	GROUP_SMALL,
	RECEIPT_KINDS,
	type ReceiptKind,
} from "../contract/contract.gen";
import type {
	ConversationNode,
	EntityMode,
	Group,
	Guide,
	MapIndex,
	MapPoint,
	PopcornNode,
} from "../types";
import type { CardBoxes } from "./compute";

const KIND_ORDER = new Map<ReceiptKind, number>(
	RECEIPT_KINDS.map((kind, idx) => [kind, idx]),
);

const CHAR_WIDTH_RATIO = 0.6;
/**
 * The shape (width over height) the grid layouts aim for, so a grid roughly fills a landscape
 * map. Layouts are computed once, without the stage, so this is fixed.
 */
export const GRID_TARGET_ASPECT = 1.4;

/**
 * Of `candidates`, the one whose layout a stage of this aspect fits largest; the first
 * of equals wins, so the choice is deterministic.
 */
export function bestFit<T>(
	candidates: Iterable<T>,
	size: (candidate: T) => { w: number; h: number },
	aspect = GRID_TARGET_ASPECT,
): T {
	let best: T | undefined;
	let bestScale = -1;
	for (const c of candidates) {
		const { w, h } = size(c);
		const scale = Math.min(aspect / Math.max(1, w), 1 / Math.max(1, h));
		if (scale > bestScale + 1e-12) {
			bestScale = scale;
			best = c;
		}
	}
	return best as T;
}

/** 1..n, for the cards-across a bin may try. */
export function upTo(n: number): number[] {
	return Array.from({ length: Math.max(1, n) }, (_, i) => i + 1);
}

/**
 * One group box for every view (theme and kind columns, conversation frames, timeline
 * columns, matrix cells, tension buckets): cards and title sit GROUP_PAD in from the box
 * edge, and boxes stand GROUP_GAP apart. Map units.
 */
export const GROUP_PAD = 24;
export const GROUP_GAP = 48;
/** Group title type size and line height, map units. */
export const GROUP_TITLE_MAP_SIZE = 34;
const GROUP_TITLE_LINE_H = 42;
/** Title lines a header makes room for; a longer title shrinks to fit, never "...". */
export const GROUP_TITLE_MAX_LINES = 4;
/** Room inside a group box for at least two Popcorns side by side, so its title fits. */
const MIN_GROUP_CONTENT_W = 376;

/**
 * Pure map-unit word-wrap line count estimator (no canvas access).
 * Uses a conservative glyph width ratio so estimated headerH is always generous.
 */
export function estimateWrappedLines(
	text: string,
	usableWidth: number,
	fontSize: number,
	maxLines = 3,
): number {
	const trimmed = text.trim();
	if (!trimmed) return 1;
	const charsPerLine = Math.max(
		6,
		Math.floor(usableWidth / (fontSize * CHAR_WIDTH_RATIO)),
	);
	const words = trimmed.split(/\s+/);
	let lines = 1;
	let lineLen = 0;

	for (const word of words) {
		if (lineLen === 0) {
			lineLen = word.length;
		} else if (lineLen + 1 + word.length <= charsPerLine) {
			lineLen += 1 + word.length;
		} else {
			lines++;
			if (lines >= maxLines) return maxLines;
			lineLen = word.length;
		}
	}
	return Math.min(maxLines, Math.max(1, lines));
}

/**
 * Map-unit headerH of a group box, from its top to its first card row: GROUP_PAD, the
 * wrapped title, GROUP_PAD to the header rule, GROUP_PAD to the cards.
 */
export function estimateColumnHeaderH(title: string, colWidth: number): number {
	const usableW = Math.max(120, colWidth - GROUP_PAD * 2);
	const lines = estimateWrappedLines(
		title,
		usableW,
		GROUP_TITLE_MAP_SIZE,
		GROUP_TITLE_MAX_LINES,
	);
	return GROUP_PAD * 3 + lines * GROUP_TITLE_LINE_H;
}

/** A timeline column has no header inside its box: the date sits above it, in screen space. */
function headerHFor(spec: { title: string; meta: ColumnMeta }, w: number) {
	return spec.meta.timeKey ? GROUP_PAD : estimateColumnHeaderH(spec.title, w);
}

/** Pure text estimate for a group's display title, used only to size headers in map units. */
export function estimateGroupTitle(index: MapIndex, group: Group): string {
	if (group.label) return group.label;
	if (group.themeId) {
		return index.themes.get(group.themeId)?.title ?? group.themeId;
	}
	if (group.kind) return group.kind;
	if (group.timeKey) return group.timeKey;
	if (group.key === GROUP_SMALL) return "Smaller groups";
	if (group.key === GROUP_NONE) return "Not placed";
	return group.key;
}

export function sortPopcornsByKindThenImportance(
	a: PopcornNode,
	b: PopcornNode,
): number {
	const ka = KIND_ORDER.get(a.kind) ?? 99;
	const kb = KIND_ORDER.get(b.kind) ?? 99;
	if (ka !== kb) return ka - kb;
	const ra = a.importanceRank ?? Number.POSITIVE_INFINITY;
	const rb = b.importanceRank ?? Number.POSITIVE_INFINITY;
	if (ra !== rb) return ra - rb;
	return a.code.localeCompare(b.code);
}

function sortPopcornsByImportance(a: PopcornNode, b: PopcornNode): number {
	const ra = a.importanceRank ?? Number.POSITIVE_INFINITY;
	const rb = b.importanceRank ?? Number.POSITIVE_INFINITY;
	if (ra !== rb) return ra - rb;
	return a.code.localeCompare(b.code);
}

export function sortConversations(
	a: ConversationNode,
	b: ConversationNode,
): number {
	return a.createdAt.localeCompare(b.createdAt) || a.code.localeCompare(b.code);
}

interface ColumnMeta {
	themeId?: string;
	kind?: ReceiptKind;
	timeKey?: string;
	label?: string | null;
	groupKey?: string;
}

function groupGuideMeta(group: Group): ColumnMeta {
	return {
		...(group.themeId !== undefined ? { themeId: group.themeId } : {}),
		...(group.kind !== undefined ? { kind: group.kind } : {}),
		...(group.timeKey !== undefined ? { timeKey: group.timeKey } : {}),
		...(group.label !== null ? { label: group.label } : {}),
		...(!group.themeId && !group.kind && !group.timeKey
			? { groupKey: group.key }
			: {}),
	};
}

interface ColumnSpec {
	ids: string[];
	title: string;
	meta: ColumnMeta;
	counts: { popcorns: number; conversations: number };
}

/** Cards across one group: at least two once there are two, so the title has room. */
function groupWide(
	count: number,
	wide: number,
	maxColsPerGroup?: number,
): number {
	if (maxColsPerGroup !== undefined) return Math.min(wide, maxColsPerGroup);
	return count >= 2 ? Math.max(2, wide) : wide;
}

/** Group box width around `contentW` of cards: the minimum content width unless one card per group is asked for. */
function groupBoxW(contentW: number, maxColsPerGroup?: number): number {
	const inner =
		maxColsPerGroup === 1 ? contentW : Math.max(contentW, MIN_GROUP_CONTENT_W);
	return inner + GROUP_PAD * 2;
}

function packSingleRowColumns(
	specs: ColumnSpec[],
	box: CardBox,
	maxColsPerGroup?: number,
	maxRowsPerColumn?: number,
): { positions: Map<string, MapPoint>; guides: Guide[] } {
	const positions = new Map<string, MapPoint>();
	const guides: Guide[] = [];
	if (specs.length === 0) return { guides, positions };

	const stepX = box.w + box.gap;
	const stepY = box.h + box.gap;

	// The cards-across every bin may use, alike for all, is the one whose row fills the map's
	// shape best: wide bins and few rows rather than tall thin columns.
	const measureAt = (cap: number) => {
		const widths = specs.map((spec) => {
			const wide = maxRowsPerColumn
				? Math.max(1, Math.ceil(spec.ids.length / maxRowsPerColumn))
				: groupWide(
						spec.ids.length,
						Math.max(1, Math.min(cap, spec.ids.length)),
						maxColsPerGroup,
					);
			const contentW = wide * box.w + (wide - 1) * box.gap;
			return {
				spec,
				w: maxRowsPerColumn
					? contentW + GROUP_PAD * 2
					: groupBoxW(contentW, maxColsPerGroup),
				wide,
			};
		});
		const sharedHeaderH = widths.reduce(
			(max, item) => Math.max(max, headerHFor(item.spec, item.w)),
			0,
		);
		const metrics = widths.map((item) => {
			const rows = Math.max(1, Math.ceil(item.spec.ids.length / item.wide));
			const h =
				sharedHeaderH +
				rows * box.h +
				Math.max(0, rows - 1) * box.gap +
				GROUP_PAD;
			return { ...item, h, rows };
		});
		const totalW =
			metrics.reduce((sum, m) => sum + m.w, 0) +
			Math.max(0, metrics.length - 1) * GROUP_GAP;
		const maxH = metrics.reduce((max, m) => Math.max(max, m.h), 0);
		return { maxH, metrics, sharedHeaderH, totalW };
	};
	const largest = maxRowsPerColumn
		? 1
		: Math.max(...specs.map((spec) => spec.ids.length));
	const { maxH, metrics, sharedHeaderH, totalW } = measureAt(
		bestFit(upTo(largest), (cap) => {
			const m = measureAt(cap);
			return { h: m.maxH, w: m.totalW };
		}),
	);

	let cursorX = -totalW / 2;
	const topY = -maxH / 2;

	for (const m of metrics) {
		const { spec, wide, w } = m;
		const startX = cursorX + GROUP_PAD + box.w / 2;
		const startY = topY + sharedHeaderH + box.h / 2;

		for (let i = 0; i < spec.ids.length; i++) {
			const col = i % wide;
			const row = Math.floor(i / wide);
			positions.set(spec.ids[i], {
				x: startX + col * stepX,
				y: startY + row * stepY,
			});
		}

		guides.push({
			counts: spec.counts,
			h: maxH,
			headerH: sharedHeaderH,
			...spec.meta,
			type: "column",
			w,
			x: cursorX,
			y: topY,
		});

		cursorX += w + GROUP_GAP;
	}

	return { guides, positions };
}

interface BothColumnGroup {
	leadConvId: string | null;
	popIds: string[];
}

interface BothColumnSpec {
	title: string;
	meta: ColumnMeta;
	counts: { popcorns: number; conversations: number };
	groups: BothColumnGroup[];
	totalPopcorns: number;
}

function groupHeightBoth(
	group: BothColumnGroup,
	popCols: number,
	boxes: CardBoxes,
	groupGap: number,
): number {
	let h = 0;
	if (group.leadConvId) {
		h += boxes.conversation.h;
		if (group.popIds.length > 0) h += groupGap;
	}
	if (group.popIds.length > 0) {
		const rows = Math.ceil(group.popIds.length / popCols);
		h += rows * boxes.popcorn.h + Math.max(0, rows - 1) * boxes.popcorn.gap;
	}
	return h;
}

function packColumnsBothRow(
	specs: BothColumnSpec[],
	boxes: CardBoxes,
	maxColsPerGroup?: number,
): { positions: Map<string, MapPoint>; guides: Guide[] } {
	const positions = new Map<string, MapPoint>();
	const guides: Guide[] = [];
	if (specs.length === 0) return { guides, positions };

	const popBox = boxes.popcorn;
	const convBox = boxes.conversation;
	const groupGap = Math.max(popBox.gap, convBox.gap);
	const betweenGroupsGap = groupGap + 12;
	const popStepX = popBox.w + popBox.gap;
	const popStepY = popBox.h + popBox.gap;
	const popCols = maxColsPerGroup === 1 ? 1 : 2;
	const laneW = Math.max(
		popCols * popBox.w + (popCols - 1) * popBox.gap,
		convBox.w,
	);
	// Lanes per column, capped alike: the cap whose row fills the map's shape best.
	const measureAt = (cap: number) => {
		const prelim = specs.map((spec) => {
			const lanes =
				maxColsPerGroup === 1
					? 1
					: Math.max(1, Math.min(cap, spec.groups.length));
			const innerW = lanes * laneW + Math.max(0, lanes - 1) * groupGap;
			return { lanes, spec, w: groupBoxW(innerW, maxColsPerGroup) };
		});

		const sharedHeaderH = prelim.reduce(
			(max, item) => Math.max(max, headerHFor(item.spec, item.w)),
			0,
		);

		// Assign each group to the currently shortest lane inside its column.
		const metrics = prelim.map((item) => {
			const laneHeights = Array<number>(item.lanes).fill(0);
			const laneGroups: BothColumnGroup[][] = Array.from(
				{ length: item.lanes },
				() => [],
			);
			for (const group of item.spec.groups) {
				let bestLane = 0;
				for (let l = 1; l < item.lanes; l++) {
					if (laneHeights[l] < laneHeights[bestLane]) bestLane = l;
				}
				const gh = groupHeightBoth(group, popCols, boxes, groupGap);
				if (laneGroups[bestLane].length > 0) {
					laneHeights[bestLane] += betweenGroupsGap;
				}
				laneGroups[bestLane].push(group);
				laneHeights[bestLane] += gh;
			}
			const bodyH = Math.max(popBox.h, ...laneHeights);
			const h = sharedHeaderH + bodyH + GROUP_PAD;
			return { ...item, h, laneGroups };
		});

		const totalW =
			metrics.reduce((sum, m) => sum + m.w, 0) +
			Math.max(0, metrics.length - 1) * GROUP_GAP;
		const maxH = metrics.reduce((max, m) => Math.max(max, m.h), 0);
		return { maxH, metrics, sharedHeaderH, totalW };
	};
	const { maxH, metrics, sharedHeaderH, totalW } = measureAt(
		bestFit(
			upTo(Math.max(...specs.map((spec) => spec.groups.length))),
			(cap) => {
				const m = measureAt(cap);
				return { h: m.maxH, w: m.totalW };
			},
		),
	);

	let cursorX = -totalW / 2;
	const topY = -maxH / 2;

	for (const m of metrics) {
		const { spec, w, laneGroups } = m;
		const innerLeft = cursorX + GROUP_PAD;

		for (let l = 0; l < laneGroups.length; l++) {
			const laneLeft = innerLeft + l * (laneW + groupGap);
			let cursorY = topY + sharedHeaderH;
			const groups = laneGroups[l];

			for (let g = 0; g < groups.length; g++) {
				const group = groups[g];
				if (g > 0) cursorY += betweenGroupsGap;

				if (group.leadConvId) {
					positions.set(group.leadConvId, {
						x: laneLeft + convBox.w / 2,
						y: cursorY + convBox.h / 2,
					});
					cursorY += convBox.h;
					if (group.popIds.length > 0) cursorY += groupGap;
				}

				if (group.popIds.length > 0) {
					const startX = laneLeft + popBox.w / 2;
					const startY = cursorY + popBox.h / 2;
					for (let i = 0; i < group.popIds.length; i++) {
						const col = i % popCols;
						const row = Math.floor(i / popCols);
						positions.set(group.popIds[i], {
							x: startX + col * popStepX,
							y: startY + row * popStepY,
						});
					}
					const rows = Math.ceil(group.popIds.length / popCols);
					cursorY += rows * popBox.h + Math.max(0, rows - 1) * popBox.gap;
				}
			}
		}

		guides.push({
			counts: spec.counts,
			h: maxH,
			headerH: sharedHeaderH,
			...spec.meta,
			type: "column",
			w,
			x: cursorX,
			y: topY,
		});

		cursorX += w + GROUP_GAP;
	}

	return { guides, positions };
}

interface WrapCellMetric {
	w: number;
	headerH: number;
	bodyH: number;
}

/** Width and height of `cells` wrapped `gridCols` to a row. */
function wrapGridSize(
	cells: readonly WrapCellMetric[],
	gridCols: number,
): { w: number; h: number } {
	const gridRows = Math.ceil(cells.length / gridCols);
	let maxRowW = 0;
	let totalH = 0;
	for (let r = 0; r < gridRows; r++) {
		let rowW = 0;
		let rowHeaderH = 0;
		let rowBodyH = 0;
		let inRow = 0;
		for (let c = 0; c < gridCols; c++) {
			const cell = cells[r * gridCols + c];
			if (!cell) break;
			rowW += cell.w;
			rowHeaderH = Math.max(rowHeaderH, cell.headerH);
			rowBodyH = Math.max(rowBodyH, cell.bodyH);
			inRow++;
		}
		rowW += Math.max(0, inRow - 1) * GROUP_GAP;
		maxRowW = Math.max(maxRowW, rowW);
		totalH += rowHeaderH + rowBodyH;
	}
	totalH += Math.max(0, gridRows - 1) * GROUP_GAP;
	return { h: totalH, w: maxRowW };
}

/**
 * Picks the number of grid columns (1..cells.length) that a GRID_TARGET_ASPECT stage fits
 * largest, so wrapped groups fill the viewport instead of stretching into a thin strip.
 */
function pickWrapGridCols(cells: readonly WrapCellMetric[]): number {
	if (cells.length <= 2) return Math.max(1, cells.length);
	return bestFit(upTo(cells.length), (cols) => wrapGridSize(cells, cols));
}

function packWrappedColumns(
	specs: ColumnSpec[],
	box: CardBox,
): { positions: Map<string, MapPoint>; guides: Guide[] } {
	const positions = new Map<string, MapPoint>();
	const guides: Guide[] = [];
	if (specs.length === 0) return { guides, positions };

	const stepX = box.w + box.gap;
	const stepY = box.h + box.gap;

	interface SingleWrapCell extends WrapCellMetric {
		spec: ColumnSpec;
		wide: number;
		contentW: number;
	}

	// Cards across each group, capped alike: the cap whose wrapped grid fills the map best.
	const cellsAt = (cap: number): SingleWrapCell[] =>
		specs.map((spec) => {
			const wide = groupWide(
				spec.ids.length,
				Math.max(1, Math.min(cap, spec.ids.length)),
			);
			const rows = Math.max(1, Math.ceil(spec.ids.length / wide));
			const contentW = wide * box.w + (wide - 1) * box.gap;
			const w = groupBoxW(contentW);
			const headerH = headerHFor(spec, w);
			const bodyH = rows * box.h + Math.max(0, rows - 1) * box.gap + GROUP_PAD;
			return { bodyH, contentW, headerH, spec, w, wide };
		});
	const cells = cellsAt(
		bestFit(upTo(Math.max(...specs.map((spec) => spec.ids.length))), (cap) => {
			const c = cellsAt(cap);
			return wrapGridSize(c, pickWrapGridCols(c));
		}),
	);
	const gridCols = pickWrapGridCols(cells);
	const gridRows = Math.ceil(cells.length / gridCols);

	const rowLayouts: Array<{
		cells: SingleWrapCell[];
		headerH: number;
		h: number;
		w: number;
	}> = [];

	for (let r = 0; r < gridRows; r++) {
		const rowCells: SingleWrapCell[] = [];
		let headerH = 0;
		let bodyH = 0;
		let w = 0;
		for (let c = 0; c < gridCols; c++) {
			const cell = cells[r * gridCols + c];
			if (!cell) break;
			rowCells.push(cell);
			headerH = Math.max(headerH, cell.headerH);
			bodyH = Math.max(bodyH, cell.bodyH);
			w += cell.w;
		}
		w += Math.max(0, rowCells.length - 1) * GROUP_GAP;
		rowLayouts.push({ cells: rowCells, h: headerH + bodyH, headerH, w });
	}

	const maxRowW = rowLayouts.reduce((max, row) => Math.max(max, row.w), 0);
	const totalH =
		rowLayouts.reduce((sum, row) => sum + row.h, 0) +
		Math.max(0, rowLayouts.length - 1) * GROUP_GAP;

	let cursorY = -totalH / 2;
	const gridLeft = -maxRowW / 2;

	for (const row of rowLayouts) {
		let cursorX = gridLeft;
		for (const cell of row.cells) {
			const startX = cursorX + GROUP_PAD + box.w / 2;
			const startY = cursorY + row.headerH + box.h / 2;

			for (let i = 0; i < cell.spec.ids.length; i++) {
				const col = i % cell.wide;
				const cardRow = Math.floor(i / cell.wide);
				positions.set(cell.spec.ids[i], {
					x: startX + col * stepX,
					y: startY + cardRow * stepY,
				});
			}

			guides.push({
				counts: cell.spec.counts,
				h: row.h,
				headerH: row.headerH,
				...cell.spec.meta,
				type: "column",
				w: cell.w,
				x: cursorX,
				y: cursorY,
			});

			cursorX += cell.w + GROUP_GAP;
		}
		cursorY += row.h + GROUP_GAP;
	}

	return { guides, positions };
}

function packWrappedColumnsBoth(
	specs: BothColumnSpec[],
	boxes: CardBoxes,
): { positions: Map<string, MapPoint>; guides: Guide[] } {
	const positions = new Map<string, MapPoint>();
	const guides: Guide[] = [];
	if (specs.length === 0) return { guides, positions };

	const popBox = boxes.popcorn;
	const convBox = boxes.conversation;
	const groupGap = Math.max(popBox.gap, convBox.gap);
	const betweenGroupsGap = groupGap + 12;
	const popStepX = popBox.w + popBox.gap;
	const popStepY = popBox.h + popBox.gap;
	const popCols = 2;
	const laneW = Math.max(
		popCols * popBox.w + (popCols - 1) * popBox.gap,
		convBox.w,
	);

	interface BothWrapCell extends WrapCellMetric {
		spec: BothColumnSpec;
		innerW: number;
		laneGroups: BothColumnGroup[][];
	}

	// Lanes per group, capped alike: the cap whose wrapped grid fills the map best.
	const cellsAt = (cap: number): BothWrapCell[] =>
		specs.map((spec) => {
			const lanes = Math.max(1, Math.min(cap, spec.groups.length));
			const innerW = lanes * laneW + Math.max(0, lanes - 1) * groupGap;
			const w = groupBoxW(innerW);
			const headerH = headerHFor(spec, w);

			const laneHeights = Array<number>(lanes).fill(0);
			const laneGroups: BothColumnGroup[][] = Array.from(
				{ length: lanes },
				() => [],
			);
			for (const group of spec.groups) {
				let bestLane = 0;
				for (let l = 1; l < lanes; l++) {
					if (laneHeights[l] < laneHeights[bestLane]) bestLane = l;
				}
				const gh = groupHeightBoth(group, popCols, boxes, groupGap);
				if (laneGroups[bestLane].length > 0) {
					laneHeights[bestLane] += betweenGroupsGap;
				}
				laneGroups[bestLane].push(group);
				laneHeights[bestLane] += gh;
			}
			const bodyH = Math.max(popBox.h, ...laneHeights) + GROUP_PAD;
			return { bodyH, headerH, innerW, laneGroups, spec, w };
		});
	const cells = cellsAt(
		bestFit(
			upTo(Math.max(...specs.map((spec) => spec.groups.length))),
			(cap) => {
				const c = cellsAt(cap);
				return wrapGridSize(c, pickWrapGridCols(c));
			},
		),
	);
	const gridCols = pickWrapGridCols(cells);
	const gridRows = Math.ceil(cells.length / gridCols);

	const rowLayouts: Array<{
		cells: BothWrapCell[];
		headerH: number;
		h: number;
		w: number;
	}> = [];

	for (let r = 0; r < gridRows; r++) {
		const rowCells: BothWrapCell[] = [];
		let headerH = 0;
		let bodyH = 0;
		let w = 0;
		for (let c = 0; c < gridCols; c++) {
			const cell = cells[r * gridCols + c];
			if (!cell) break;
			rowCells.push(cell);
			headerH = Math.max(headerH, cell.headerH);
			bodyH = Math.max(bodyH, cell.bodyH);
			w += cell.w;
		}
		w += Math.max(0, rowCells.length - 1) * GROUP_GAP;
		rowLayouts.push({ cells: rowCells, h: headerH + bodyH, headerH, w });
	}

	const maxRowW = rowLayouts.reduce((max, row) => Math.max(max, row.w), 0);
	const totalH =
		rowLayouts.reduce((sum, row) => sum + row.h, 0) +
		Math.max(0, rowLayouts.length - 1) * GROUP_GAP;

	let cursorY = -totalH / 2;
	const gridLeft = -maxRowW / 2;

	for (const row of rowLayouts) {
		let cursorX = gridLeft;
		for (const cell of row.cells) {
			const innerLeft = cursorX + GROUP_PAD;

			for (let l = 0; l < cell.laneGroups.length; l++) {
				const laneLeft = innerLeft + l * (laneW + groupGap);
				let y = cursorY + row.headerH;
				const groups = cell.laneGroups[l];

				for (let g = 0; g < groups.length; g++) {
					const group = groups[g];
					if (g > 0) y += betweenGroupsGap;

					if (group.leadConvId) {
						positions.set(group.leadConvId, {
							x: laneLeft + convBox.w / 2,
							y: y + convBox.h / 2,
						});
						y += convBox.h;
						if (group.popIds.length > 0) y += groupGap;
					}

					if (group.popIds.length > 0) {
						const startX = laneLeft + popBox.w / 2;
						const startY = y + popBox.h / 2;
						for (let i = 0; i < group.popIds.length; i++) {
							const col = i % popCols;
							const cardRow = Math.floor(i / popCols);
							positions.set(group.popIds[i], {
								x: startX + col * popStepX,
								y: startY + cardRow * popStepY,
							});
						}
						const rows = Math.ceil(group.popIds.length / popCols);
						y += rows * popBox.h + Math.max(0, rows - 1) * popBox.gap;
					}
				}
			}

			guides.push({
				counts: cell.spec.counts,
				h: row.h,
				headerH: row.headerH,
				...cell.spec.meta,
				type: "column",
				w: cell.w,
				x: cursorX,
				y: cursorY,
			});

			cursorX += cell.w + GROUP_GAP;
		}
		cursorY += row.h + GROUP_GAP;
	}

	return { guides, positions };
}

/**
 * Columns for any resolved group or time dimension:
 * - `style === "row"` packs all groups into one horizontal row (as Themes today).
 * - `style === "wrap"` wraps groups into a grid tuned to a 1.4 stage (as Kinds today).
 * Each node appearing in multiple groups (for example a multi-tag conversation) is placed
 * in the first group in `groups` order.
 */
export function computeGroupColumns(
	index: MapIndex,
	groups: readonly Group[],
	mode: EntityMode,
	boxes: CardBoxes,
	style: "row" | "wrap",
	opts?: { maxColsPerGroup?: number; maxRowsPerColumn?: number },
): { positions: Map<string, MapPoint>; guides: Guide[] } {
	if (groups.length === 0) {
		return { guides: [], positions: new Map() };
	}

	// Deduplicate across groups so every node is placed once, in its first group in order.
	const placedPops = new Set<string>();
	const placedConvs = new Set<string>();

	const deduped = groups.map((group) => {
		const popIds: string[] = [];
		for (const id of group.popcornIds) {
			if (!placedPops.has(id) && index.popcorns.has(id)) {
				placedPops.add(id);
				popIds.push(id);
			}
		}
		const convIds: string[] = [];
		for (const id of group.conversationIds) {
			if (!placedConvs.has(id) && index.conversations.has(id)) {
				placedConvs.add(id);
				convIds.push(id);
			}
		}
		const distinctConvs = new Set<string>(convIds);
		for (const pid of popIds) {
			const pop = index.popcorns.get(pid);
			if (pop?.conversationId) distinctConvs.add(pop.conversationId);
		}
		return {
			convIds,
			counts: {
				conversations: distinctConvs.size,
				popcorns: popIds.length,
			},
			group,
			meta: groupGuideMeta(group),
			popIds,
			title: estimateGroupTitle(index, group),
		};
	});

	if (mode === "popcorns") {
		const specs: ColumnSpec[] = deduped.map((entry) => {
			const pops = entry.popIds
				.map((id) => index.popcorns.get(id))
				.filter((p): p is PopcornNode => p !== undefined)
				.sort(
					entry.group.kind
						? sortPopcornsByImportance
						: sortPopcornsByKindThenImportance,
				);
			return {
				counts: entry.counts,
				ids: pops.map((p) => p.id),
				meta: entry.meta,
				title: entry.title,
			};
		});
		return style === "wrap"
			? packWrappedColumns(specs, boxes.popcorn)
			: packSingleRowColumns(
					specs,
					boxes.popcorn,
					opts?.maxColsPerGroup,
					opts?.maxRowsPerColumn,
				);
	}

	if (mode === "conversations") {
		const specs: ColumnSpec[] = deduped.map((entry) => {
			const convs = entry.convIds
				.map((id) => index.conversations.get(id))
				.filter((c): c is ConversationNode => c !== undefined)
				.sort(sortConversations);
			return {
				counts: entry.counts,
				ids: convs.map((c) => c.id),
				meta: entry.meta,
				title: entry.title,
			};
		});

		// Defensive fallback for any conversation not in any group.
		if (specs.length > 0) {
			const remaining = [...index.conversations.values()]
				.filter((c) => !placedConvs.has(c.id))
				.sort(sortConversations);
			if (remaining.length > 0) {
				const last = specs[specs.length - 1];
				for (const c of remaining) last.ids.push(c.id);
			}
		}

		return style === "wrap"
			? packWrappedColumns(specs, boxes.conversation)
			: packSingleRowColumns(
					specs,
					boxes.conversation,
					opts?.maxColsPerGroup,
					opts?.maxRowsPerColumn,
				);
	}

	// Both mode: group each column's Popcorns under their Conversation card when the
	// conversation belongs to that group; orphan Popcorns sit in their own sub-group.
	const specs: BothColumnSpec[] = deduped.map((entry) => {
		const convSet = new Set(entry.convIds);
		const popsByConv = new Map<string, PopcornNode[]>();
		const orphanPops: PopcornNode[] = [];

		for (const pid of entry.popIds) {
			const pop = index.popcorns.get(pid);
			if (!pop) continue;
			if (convSet.has(pop.conversationId)) {
				const list = popsByConv.get(pop.conversationId);
				if (list) list.push(pop);
				else popsByConv.set(pop.conversationId, [pop]);
			} else {
				orphanPops.push(pop);
			}
		}

		const convs = entry.convIds
			.map((id) => index.conversations.get(id))
			.filter((c): c is ConversationNode => c !== undefined)
			.sort(sortConversations);

		const subGroups: BothColumnGroup[] = convs.map((conv) => {
			const list = (popsByConv.get(conv.id) ?? []).sort(
				sortPopcornsByKindThenImportance,
			);
			return {
				leadConvId: conv.id,
				popIds: list.map((p) => p.id),
			};
		});

		if (orphanPops.length > 0) {
			orphanPops.sort(sortPopcornsByKindThenImportance);
			subGroups.push({
				leadConvId: null,
				popIds: orphanPops.map((p) => p.id),
			});
		}

		return {
			counts: entry.counts,
			groups: subGroups,
			meta: entry.meta,
			title: entry.title,
			totalPopcorns: entry.popIds.length,
		};
	});

	if (specs.length > 0) {
		const remaining = [...index.conversations.values()]
			.filter((c) => !placedConvs.has(c.id))
			.sort(sortConversations);
		const last = specs[specs.length - 1];
		for (const conv of remaining) {
			last.groups.push({ leadConvId: conv.id, popIds: [] });
		}
	}

	return style === "wrap"
		? packWrappedColumnsBoth(specs, boxes)
		: packColumnsBothRow(specs, boxes, opts?.maxColsPerGroup);
}
