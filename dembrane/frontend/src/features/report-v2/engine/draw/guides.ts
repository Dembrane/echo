import type { CardBox } from "@/components/map/cards/layout";
import { GROUP_NONE } from "../../contract/contract.gen";
import {
	GROUP_PAD,
	GROUP_TITLE_MAP_SIZE,
	GROUP_TITLE_MAX_LINES,
} from "../../layout/columns";
import type { EngineLabels, Guide, MapIndex, ReceiptKind } from "../../types";
import {
	AXIS_GAP_PX,
	AXIS_LABEL_PX,
	AXIS_MAX_LINES,
	type AxisLabel,
	axisLabelPlace,
	type Camera,
	POLE_LABEL_PX,
	poleLabelRect,
	type Size,
	TIME_GAP_PX,
	TIME_LABEL_PX,
} from "../camera";
import type { CanvasTokens } from "../tokens";

const CULL_PAD = 40;

const MIN_READABLE_PX = 6;
const FLOOR_K = 0.5;
const SCREEN_FLOOR_PX = 14;
const MAX_TITLE_PX = 36;
/** The smallest an axis title shrinks to before it takes more lines. */
const AXIS_MIN_PX = 11;
/** The one text weight of the design grammar. */
const WEIGHT = 320;

function resolveGuideTitle(
	g: {
		themeId?: string;
		kind?: ReceiptKind;
		timeKey?: string;
		groupKey?: string;
		label?: string | null;
	},
	labels: EngineLabels,
): string {
	if (g.themeId) return labels.theme(g.themeId);
	if (g.kind) return labels.kind(g.kind);
	if (g.timeKey) return labels.timeBin(g.timeKey);
	if (g.groupKey === "_none" || g.groupKey === "_small") {
		return labels.group(g.groupKey);
	}
	if (g.label) return g.label;
	return g.groupKey ?? "";
}

function fontSpec(weight: number, sizePx: number, family: string): string {
	return `${weight} ${sizePx}px ${family}`;
}

const MEASURE_CACHE_MAX = 500;
const widthCache = new Map<string, number>();
const truncateCache = new Map<string, string>();
const wrapCache = new Map<string, string[]>();

/** measureText width memoised per font and text, so repeated frames measure nothing. */
export function measureWidth(
	ctx: CanvasRenderingContext2D,
	text: string,
): number {
	const key = `${ctx.font}|${text}`;
	let width = widthCache.get(key);
	if (width === undefined) {
		if (widthCache.size >= MEASURE_CACHE_MAX) widthCache.clear();
		width = ctx.measureText(text).width;
		widthCache.set(key, width);
	}
	return width;
}

function truncateLine(
	ctx: CanvasRenderingContext2D,
	text: string,
	maxW: number,
): string {
	if (maxW <= 0) return "";
	if (measureWidth(ctx, text) <= maxW) return text;
	const key = `${ctx.font}|${Math.floor(maxW)}|${text}`;
	const hit = truncateCache.get(key);
	if (hit !== undefined) return hit;
	const ellipsis = "...";
	let lo = 0;
	let hi = text.length;
	while (lo < hi) {
		const mid = Math.ceil((lo + hi) / 2);
		if (measureWidth(ctx, text.slice(0, mid) + ellipsis) <= Math.floor(maxW)) {
			lo = mid;
		} else {
			hi = mid - 1;
		}
	}
	const out = lo > 0 ? text.slice(0, lo).trimEnd() + ellipsis : ellipsis;
	if (truncateCache.size >= MEASURE_CACHE_MAX) truncateCache.clear();
	truncateCache.set(key, out);
	return out;
}

/**
 * Wraps text by words to fit within `maxW` screen pixels up to `maxLines` lines, memoised
 * per font and width. Only ellipsises when the text genuinely overflows `maxLines`.
 */
export function wrapLines(
	ctx: CanvasRenderingContext2D,
	text: string,
	maxW: number,
	maxLines = 3,
): string[] {
	const trimmed = text.trim();
	if (!trimmed || maxW <= 0 || maxLines <= 0) return [];

	const bucketW = Math.floor(maxW);
	const key = `${ctx.font}|${bucketW}|${maxLines}|${trimmed}`;
	const cached = wrapCache.get(key);
	if (cached !== undefined) return cached;

	if (measureWidth(ctx, trimmed) <= maxW) {
		const single = [trimmed];
		if (wrapCache.size >= MEASURE_CACHE_MAX) wrapCache.clear();
		wrapCache.set(key, single);
		return single;
	}

	const words = trimmed.split(/\s+/);
	const lines: string[] = [];
	let current = "";
	let idx = 0;

	while (idx < words.length) {
		const word = words[idx];
		if (!current) {
			if (measureWidth(ctx, word) <= maxW) {
				current = word;
				idx++;
			} else {
				// A single word wider than the column must be truncated on its own line.
				lines.push(truncateLine(ctx, word, maxW));
				idx++;
				if (lines.length === maxLines) break;
			}
			continue;
		}

		const candidate = `${current} ${word}`;
		if (measureWidth(ctx, candidate) <= maxW) {
			current = candidate;
			idx++;
		} else if (lines.length + 1 < maxLines) {
			lines.push(current);
			current = "";
		} else {
			// Last allowed line: fit as much of the remainder as possible with ellipsis.
			const rest = `${current} ${words.slice(idx).join(" ")}`;
			lines.push(truncateLine(ctx, rest, maxW));
			current = "";
			break;
		}
	}

	if (current && lines.length < maxLines) {
		lines.push(current);
	}

	if (wrapCache.size >= MEASURE_CACHE_MAX) wrapCache.clear();
	wrapCache.set(key, lines);
	return lines;
}

/**
 * Scales a map-unit header font size to screen pixels (quantised to 0.5px for cache hits).
 * Enforces the 14px screen floor only once zoomed in enough (`k >= FLOOR_K`), so at fit
 * zoom titles stay proportional to their guide width and wrap without ellipsis.
 */
export function scaleHeaderFont(
	mapSize: number,
	k: number,
	maxPx = MAX_TITLE_PX,
): number {
	const raw = mapSize * k;
	const quantised = Math.round(raw * 2) / 2;
	if (k >= FLOOR_K) {
		return Math.min(maxPx, Math.max(SCREEN_FLOOR_PX, quantised));
	}
	return Math.min(maxPx, quantised);
}

interface BoxRect {
	x: number;
	y: number;
	w: number;
	h: number;
	headerH: number;
}

/**
 * The one group box of every view: a 1px rule around the box (unless `outline` is false,
 * as for a matrix header), an optional theme tint bar along the top, and a header of the
 * title only, GROUP_PAD in from the edge like the cards, over a 1px rule GROUP_PAD above
 * the first card row. A title that does not fit shrinks; it is never cut off with "...".
 */
function drawGroupBox(
	ctx: CanvasRenderingContext2D,
	g: BoxRect,
	title: string,
	barColor: string | null,
	outline: boolean,
	cam: Camera,
	stage: Size,
	tokens: CanvasTokens,
	axis: AxisLabel | null = null,
): void {
	const sx = g.x * cam.k + cam.x;
	const sy = g.y * cam.k + cam.y;
	const sw = g.w * cam.k;
	const sh = g.h * cam.k;
	if (
		sx + sw < -CULL_PAD ||
		sx > stage.w + CULL_PAD ||
		sy + sh < -CULL_PAD ||
		sy > stage.h + CULL_PAD
	) {
		return;
	}

	ctx.strokeStyle = tokens.controlRule;
	ctx.lineWidth = 1;
	if (outline) {
		ctx.strokeRect(
			Math.round(sx) + 0.5,
			Math.round(sy) + 0.5,
			Math.max(1, Math.round(sw)),
			Math.max(1, Math.round(sh)),
		);
	}

	// A row title outside the grid carries its colour as a square beside it, not a bar.
	const rowOutside = axis?.place === "rowHeader";
	const barH = barColor ? Math.max(2, Math.min(6, Math.round(8 * cam.k))) : 0;
	if (barColor && !rowOutside) {
		ctx.fillStyle = barColor;
		ctx.fillRect(sx, sy, sw, barH);
	}

	const headerH = g.headerH - GROUP_PAD;
	if (headerH <= 0 || !title) return;

	if (axis) {
		drawAxisLabel(ctx, title, axis, rowOutside ? barColor : null, tokens);
		return;
	}

	const pad = GROUP_PAD * cam.k;
	const ruleY = Math.round(sy + headerH * cam.k) + 0.5;
	ctx.beginPath();
	ctx.moveTo(sx, ruleY);
	ctx.lineTo(sx + sw, ruleY);
	ctx.stroke();

	const maxTextW = sw - pad * 2;
	const textTop = sy + Math.max(barH + 2, pad);
	const availH = ruleY - textTop - Math.max(2, pad * 0.5);
	let titlePx = scaleHeaderFont(GROUP_TITLE_MAP_SIZE, cam.k, MAX_TITLE_PX);
	if (maxTextW < 24 || availH <= 0 || titlePx < MIN_READABLE_PX) return;

	ctx.textAlign = "left";
	ctx.textBaseline = "top";
	ctx.font = fontSpec(WEIGHT, titlePx, tokens.fontFamily);
	let lines = wrapLines(ctx, title, maxTextW, GROUP_TITLE_MAX_LINES);
	const neededH = lines.length * titlePx * 1.24;
	if (neededH > availH) {
		titlePx = Math.max(
			MIN_READABLE_PX,
			Math.floor(titlePx * (availH / neededH) * 2) / 2,
		);
		ctx.font = fontSpec(WEIGHT, titlePx, tokens.fontFamily);
		lines = wrapLines(ctx, title, maxTextW, GROUP_TITLE_MAX_LINES);
	}

	ctx.fillStyle = tokens.text;
	let y = textTop;
	for (const line of lines) {
		if (y + titlePx > ruleY) break;
		ctx.fillText(line, sx + pad, y);
		y += titlePx * 1.24;
	}
}

/**
 * An axis title at AXIS_LABEL_PX on screen, outside the grid, in the rect axisLabelPlace gave
 * it: on the lines above a column, wrapped to its width, or right-aligned left of a row or a
 * stacked column, level with its top; a row title after a square of the row's colour.
 */
function drawAxisLabel(
	ctx: CanvasRenderingContext2D,
	title: string,
	{ place, rect }: AxisLabel,
	color: string | null,
	tokens: CanvasTokens,
): void {
	if (place === "vertical") {
		ctx.save();
		ctx.translate((rect.left + rect.right) / 2, rect.bottom);
		ctx.rotate(-Math.PI / 2);
		ctx.font = fontSpec(WEIGHT, AXIS_LABEL_PX, tokens.fontFamily);
		ctx.fillStyle = tokens.text;
		ctx.textAlign = "left";
		ctx.textBaseline = "middle";
		ctx.fillText(title, 0, 0, rect.bottom - rect.top);
		ctx.restore();
		return;
	}
	const side = AXIS_LABEL_PX * 0.6;
	const leftAligned = place === "above" || place === "inHeader";
	const right = rect.right - (color && !leftAligned ? side + AXIS_GAP_PX : 0);
	const width = leftAligned
		? Math.max(40, rect.right - rect.left - 4)
		: right - rect.left;
	// Shrink to AXIS_MIN_PX to fit the lines; a title that still does not fit takes more lines
	// rather than being cut off.
	let px = AXIS_LABEL_PX;
	let lines: string[] = [];
	for (; px >= AXIS_MIN_PX; px--) {
		ctx.font = fontSpec(WEIGHT, px, tokens.fontFamily);
		lines = wrapLines(ctx, title, width, 99);
		if (lines.length <= AXIS_MAX_LINES) break;
	}
	px = Math.max(px, AXIS_MIN_PX);
	const lineH = px * 1.24;
	if (color && !leftAligned) {
		ctx.fillStyle = color;
		ctx.fillRect(rect.right - side, rect.top + (lineH - side) / 2, side, side);
	}
	ctx.fillStyle = tokens.text;
	if (!leftAligned) {
		ctx.textAlign = "right";
		ctx.textBaseline = "top";
		lines.forEach((line, i) => {
			ctx.fillText(line, right, rect.top + i * lineH);
		});
	} else {
		ctx.textAlign = "left";
		ctx.textBaseline = "bottom";
		const bottom =
			place === "above" ? rect.bottom + 1 - AXIS_GAP_PX : rect.bottom;
		lines.forEach((line, i) => {
			ctx.fillText(
				line,
				rect.left + 2,
				bottom - (lines.length - 1 - i) * lineH,
			);
		});
	}
	ctx.textAlign = "left";
	ctx.textBaseline = "top";
}

/**
 * Draws layout guides (column headers/dividers, conversation frames, tension buckets,
 * axes, poles, horizon) in screen space so hairlines remain 1px and labels stay sharp
 * inside their reserved map-unit bounds at every zoom level.
 */
export function drawGuides(
	ctx: CanvasRenderingContext2D,
	guides: readonly Guide[],
	cam: Camera,
	stage: Size,
	index: MapIndex,
	labels: EngineLabels,
	tokens: CanvasTokens,
	alpha = 1,
	hideBelow = false,
	markerBox?: CardBox,
): void {
	if (guides.length === 0 || alpha <= 0.01) return;

	let horizonY: number | null = null;
	if (hideBelow) {
		for (const g of guides) {
			if (g.type === "horizon") {
				horizonY = Math.min(g.y1, g.y2);
				break;
			}
		}
	}

	ctx.save();
	ctx.globalAlpha = alpha;
	ctx.textBaseline = "top";
	const columns: Extract<Guide, { type: "column" }>[] = [];

	for (const g of guides) {
		if (hideBelow) {
			if (g.type === "horizon") continue;
			if (g.type === "bucket" && horizonY !== null && g.y >= horizonY) {
				continue;
			}
		}
		switch (g.type) {
			case "column": {
				if (markerBox) {
					columns.push(g);
					break;
				}
				const theme = g.themeId ? index.themes.get(g.themeId) : undefined;
				drawGroupBox(
					ctx,
					g,
					g.timeKey ? "" : resolveGuideTitle(g, labels),
					theme ? tokens.tags[theme.colorToken] : null,
					true,
					cam,
					stage,
					tokens,
					axisLabelPlace(g, guides, cam),
				);
				if (g.timeKey) columns.push(g);
				break;
			}

			case "header": {
				const theme = g.themeId ? index.themes.get(g.themeId) : undefined;
				drawGroupBox(
					ctx,
					{ ...g, headerH: g.h },
					resolveGuideTitle(g, labels),
					theme ? tokens.tags[theme.colorToken] : null,
					false,
					cam,
					stage,
					tokens,
					axisLabelPlace(g, guides, cam),
				);
				break;
			}

			case "cell":
			case "bucket":
				drawGroupBox(
					ctx,
					{ ...g, headerH: 0 },
					"",
					null,
					true,
					cam,
					stage,
					tokens,
				);
				break;

			case "triangle": {
				const [va, vb, vc] = g.vertices;
				const xs = [
					va.x * cam.k + cam.x,
					vb.x * cam.k + cam.x,
					vc.x * cam.k + cam.x,
				];
				const ys = [
					va.y * cam.k + cam.y,
					vb.y * cam.k + cam.y,
					vc.y * cam.k + cam.y,
				];
				if (
					Math.max(...xs) < -CULL_PAD ||
					Math.min(...xs) > stage.w + CULL_PAD ||
					Math.max(...ys) < -CULL_PAD ||
					Math.min(...ys) > stage.h + CULL_PAD
				) {
					break;
				}
				const invK = 1 / Math.max(0.05, cam.k);
				ctx.save();
				ctx.translate(cam.x, cam.y);
				ctx.scale(cam.k, cam.k);
				ctx.strokeStyle = tokens.controlRule;
				ctx.lineWidth = invK;
				if (typeof ctx.setLineDash === "function") {
					ctx.setLineDash([12 * invK, 9 * invK]);
				}
				ctx.beginPath();
				ctx.moveTo(va.x, va.y);
				ctx.lineTo(vb.x, vb.y);
				ctx.lineTo(vc.x, vc.y);
				ctx.closePath();
				ctx.stroke();
				if (typeof ctx.setLineDash === "function") {
					ctx.setLineDash([]);
				}
				ctx.restore();
				break;
			}

			case "frame": {
				const conv = index.conversations.get(g.conversationId);
				const title = conv
					? `${conv.code} · ${conv.title || labels.untitledConversation(conv.code)}`
					: "";
				drawGroupBox(ctx, g, title, null, true, cam, stage, tokens);
				break;
			}

			case "axis": {
				const x1 = g.x1 * cam.k + cam.x;
				const y1 = g.y1 * cam.k + cam.y;
				const x2 = g.x2 * cam.k + cam.x;
				const y2 = g.y2 * cam.k + cam.y;
				if (
					Math.max(x1, x2) < -CULL_PAD ||
					Math.min(x1, x2) > stage.w + CULL_PAD ||
					Math.max(y1, y2) < -CULL_PAD ||
					Math.min(y1, y2) > stage.h + CULL_PAD
				) {
					break;
				}
				ctx.strokeStyle = tokens.controlRule;
				ctx.lineWidth = 1;
				ctx.beginPath();
				ctx.moveTo(
					Math.abs(x1 - x2) < 0.5 ? Math.round(x1) + 0.5 : x1,
					Math.abs(y1 - y2) < 0.5 ? Math.round(y1) + 0.5 : y1,
				);
				ctx.lineTo(
					Math.abs(x1 - x2) < 0.5 ? Math.round(x2) + 0.5 : x2,
					Math.abs(y1 - y2) < 0.5 ? Math.round(y2) + 0.5 : y2,
				);
				ctx.stroke();
				break;
			}

			case "horizon": {
				const x1 = g.x1 * cam.k + cam.x;
				const y1 = g.y1 * cam.k + cam.y;
				const x2 = g.x2 * cam.k + cam.x;
				const y2 = g.y2 * cam.k + cam.y;
				if (
					Math.max(x1, x2) < -CULL_PAD ||
					Math.min(x1, x2) > stage.w + CULL_PAD ||
					Math.max(y1, y2) < -CULL_PAD ||
					Math.min(y1, y2) > stage.h + CULL_PAD
				) {
					break;
				}
				ctx.save();
				ctx.strokeStyle = tokens.controlRule;
				ctx.lineWidth = 1;
				ctx.setLineDash([6, 5]);
				ctx.beginPath();
				ctx.moveTo(x1, Math.round(y1) + 0.5);
				ctx.lineTo(x2, Math.round(y2) + 0.5);
				ctx.stroke();
				ctx.setLineDash([]);

				const midX = (x1 + x2) * 0.5;
				const midY = (y1 + y2) * 0.5;
				ctx.font = fontSpec(WEIGHT, 14, tokens.fontFamily);
				// The themes view's horizon is named in the reader's language.
				const text =
					g.label === GROUP_NONE ? labels.group(GROUP_NONE) : g.label;
				const textW = measureWidth(ctx, text);
				ctx.fillStyle = tokens.background;
				ctx.fillRect(midX - textW * 0.5 - 8, midY - 10, textW + 16, 20);
				ctx.fillStyle = tokens.muted;
				ctx.textAlign = "center";
				ctx.textBaseline = "middle";
				ctx.fillText(text, midX, midY);
				ctx.restore();
				break;
			}

			case "pole": {
				const sx = g.x * cam.k + cam.x;
				const sy = g.y * cam.k + cam.y;
				ctx.font = fontSpec(WEIGHT, POLE_LABEL_PX, tokens.fontFamily);
				const r = poleLabelRect(g, sx, sy, measureWidth(ctx, g.label));
				if (
					r.right < 0 ||
					r.left > stage.w ||
					r.bottom < 0 ||
					r.top > stage.h
				) {
					break;
				}
				ctx.fillStyle = tokens.muted;
				ctx.textAlign = "left";
				ctx.textBaseline = "middle";
				ctx.fillText(g.label, r.left, (r.top + r.bottom) / 2);
				ctx.textBaseline = "top";
				break;
			}
		}
	}

	if (markerBox)
		drawMarkerColumns(ctx, columns, cam, stage, labels, tokens, markerBox);
	else drawTimeLabels(ctx, columns, cam, stage, labels, tokens);

	ctx.restore();
}

/** A compact column guide for dot maps. Keep headings legible at overview zoom. */
function drawMarkerColumns(
	ctx: CanvasRenderingContext2D,
	columns: readonly Extract<Guide, { type: "column" }>[],
	cam: Camera,
	stage: Size,
	labels: EngineLabels,
	tokens: CanvasTokens,
	box: CardBox,
) {
	if (!columns.length) return;
	const first = columns[0];
	const timeline = columns.some((g) => g.timeKey);
	const top = (first.y + first.headerH) * cam.k + cam.y;
	const bottom = (first.y + first.h) * cam.k + cam.y;
	const center = (g: typeof first) => (g.x + g.w / 2) * cam.k + cam.x;
	const last = columns[columns.length - 1];
	const step = columns
		.slice(1)
		.reduce(
			(min, g, i) => Math.min(min, center(g) - center(columns[i])),
			stage.w,
		);
	const axis = top + (box.h * cam.k) / 2;
	ctx.strokeStyle = tokens.controlRule;
	ctx.lineWidth = 1;
	ctx.beginPath();
	if (timeline && columns.length > 1) {
		ctx.moveTo(first.x * cam.k + cam.x, axis);
		ctx.lineTo((last.x + last.w) * cam.k + cam.x, axis);
	}
	for (const [i, g] of columns.entries()) {
		if (timeline) {
			const lanes = Math.max(
				1,
				Math.round((g.w - 2 * GROUP_PAD + box.gap) / (box.w + box.gap)),
			);
			for (let j = 0; j < lanes; j++) {
				const x =
					(g.x + GROUP_PAD + box.w / 2 + j * (box.w + box.gap)) * cam.k + cam.x;
				const rows = Math.ceil((g.counts.popcorns - j) / lanes);
				ctx.moveTo(x, axis - 4);
				ctx.lineTo(
					x,
					axis + Math.max(4, (rows - 1) * (box.h + box.gap) * cam.k),
				);
			}
		} else if (i > 0) {
			const prev = columns[i - 1];
			const divider = ((prev.x + prev.w + g.x) * cam.k) / 2 + cam.x;
			ctx.moveTo(divider, top - 3);
			ctx.lineTo(divider, bottom);
		}
	}
	ctx.stroke();
	const px = step < 80 ? 13 : 15;
	ctx.font = fontSpec(WEIGHT, px, tokens.fontFamily);
	ctx.fillStyle = tokens.text;
	ctx.textBaseline = "bottom";
	const titles = columns.map((g) => resolveGuideTitle(g, labels));
	const widest = Math.max(...titles.map((t) => measureWidth(ctx, t)));
	const rotate = widest + 8 > step && !timeline && top > widest + 12;
	const every = rotate ? 1 : Math.max(1, Math.ceil((widest + 8) / step));
	const y = Math.max(px + 5, Math.min(top - 8, stage.h - 8));
	for (let i = 0; i < columns.length; i += every) {
		const x = center(columns[i]);
		if (x < 0 || x > stage.w) continue;
		ctx.save();
		if (rotate) {
			ctx.translate(x, y);
			ctx.rotate(-Math.PI / 2);
			ctx.textBaseline = "middle";
			ctx.textAlign = "left";
			ctx.fillText(titles[i], 0, 0);
		} else {
			const half = measureWidth(ctx, titles[i]) / 2 + 4;
			ctx.textAlign = "center";
			ctx.fillText(titles[i], Math.max(half, Math.min(x, stage.w - half)), y);
		}
		ctx.restore();
	}
}

/**
 * Timeline dates above their columns, at a constant screen size so they stay readable when
 * zoomed out. A date that would run into the previous one is skipped.
 */
function drawTimeLabels(
	ctx: CanvasRenderingContext2D,
	columns: readonly Extract<Guide, { type: "column" }>[],
	cam: Camera,
	stage: Size,
	labels: EngineLabels,
	tokens: CanvasTokens,
): void {
	if (columns.length === 0) return;
	const sorted = [...columns].sort((a, b) => a.x - b.x);
	const texts = sorted.map((g) => resolveGuideTitle(g, labels));

	// Every date gets its column's width: shrink all dates together (not below 12 px) when the
	// widest no longer fits beside the next column, and skip a date only past that.
	ctx.font = fontSpec(WEIGHT, TIME_LABEL_PX, tokens.fontFamily);
	let widest = 0;
	for (const text of texts) widest = Math.max(widest, measureWidth(ctx, text));
	let step = Number.POSITIVE_INFINITY;
	for (let i = 1; i < sorted.length; i++) {
		step = Math.min(step, (sorted[i].x - sorted[i - 1].x) * cam.k);
	}
	const fitPx =
		widest > 0 ? ((step - 8) / widest) * TIME_LABEL_PX : TIME_LABEL_PX;
	const px = Math.max(12, Math.min(TIME_LABEL_PX, Math.floor(fitPx)));

	ctx.font = fontSpec(WEIGHT, px, tokens.fontFamily);
	ctx.fillStyle = tokens.text;
	ctx.textAlign = "left";
	ctx.textBaseline = "bottom";
	let lastRight = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < sorted.length; i++) {
		const g = sorted[i];
		const sx = g.x * cam.k + cam.x;
		const bottom = g.y * cam.k + cam.y - TIME_GAP_PX;
		const w = measureWidth(ctx, texts[i]);
		if (sx < lastRight + 6) continue;
		lastRight = sx + w;
		if (sx + w < 0 || sx > stage.w || bottom < 0 || bottom - px > stage.h) {
			continue;
		}
		ctx.fillText(texts[i], sx, bottom);
	}
	ctx.textBaseline = "top";
}
