import {
	type Camera,
	centreAt,
	DETAIL_K,
	fitTransform,
	focusTransform,
	interpolate,
	MAX_K,
	PHRASE_K,
	type Size,
	TAP_K,
	type Tier,
	tierOf,
	zoomAround,
	zoomRange,
} from "@/components/map/cards/camera";
import { GROUP_TITLE_MAP_SIZE } from "../layout/columns";
import type { CardBoxes } from "../layout/compute";
import type {
	Bounds,
	DisplayCamera,
	EngineView,
	Guide,
	LaidOut,
	MapIndex,
} from "../types";

export {
	centreAt,
	DETAIL_K,
	fitTransform,
	focusTransform,
	interpolate,
	MAX_K,
	PHRASE_K,
	TAP_K,
	tierOf,
	zoomAround,
	zoomRange,
	type Camera,
	type Size,
	type Tier,
};

/** Marker maps use the card face for the phrase as soon as four short
 * lines fit. The normal report cards also have a heading and need more room. */
export const MARKER_TEXT_MIN_PX = 88;

/** Motion timing constants (architecture 7.3 & DDW capabilities). */
export const MORPH_TOTAL_MS = 1180;
export const MORPH_STAGGER_MAX_MS = 180;
export const MORPH_NODE_MS = 1000;
export const CAMERA_LAYOUT_MS = 1150;
export const CAMERA_FOCUS_MS = 820;
export const CAMERA_ZOOM_STEP_MS = 200;

/**
 * Creates a unit-interval cubic-bezier easing function using 6 Newton-Raphson iterations
 * with a 14-step binary search fallback.
 */
export function createCubicBezier(
	x1: number,
	y1: number,
	x2: number,
	y2: number,
): (t: number) => number {
	const cx = 3 * x1;
	const bx = 3 * (x2 - x1) - cx;
	const ax = 1 - cx - bx;

	const cy = 3 * y1;
	const by = 3 * (y2 - y1) - cy;
	const ay = 1 - cy - by;

	const sampleX = (u: number) => ((ax * u + bx) * u + cx) * u;
	const sampleY = (u: number) => ((ay * u + by) * u + cy) * u;
	const sampleDx = (u: number) => (3 * ax * u + 2 * bx) * u + cx;

	return (t: number): number => {
		if (t <= 0) return 0;
		if (t >= 1) return 1;

		let u = t;
		for (let i = 0; i < 6; i++) {
			const x = sampleX(u) - t;
			if (Math.abs(x) < 1e-6) return sampleY(u);
			const dx = sampleDx(u);
			if (Math.abs(dx) < 1e-6) break;
			u -= x / dx;
		}

		let lo = 0;
		let hi = 1;
		u = t;
		for (let i = 0; i < 14; i++) {
			const x = sampleX(u);
			if (Math.abs(x - t) < 1e-6) break;
			if (t > x) lo = u;
			else hi = u;
			u = (lo + hi) * 0.5;
		}
		return sampleY(u);
	};
}

/** Cinematic easing curve used for node morphs and camera flights: cubic-bezier(0.28, 0.04, 0.16, 1). */
export const easeCinematic = createCubicBezier(0.28, 0.04, 0.16, 1);

export function prefersReducedMotion(): boolean {
	return (
		typeof window !== "undefined" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia("(prefers-reduced-motion: reduce)").matches
	);
}

/** Axis pole labels: constant screen size, set this far from their anchor. */
export const POLE_LABEL_PX = 14;
export const POLE_GAP_PX = 10;
/** Timeline dates: constant screen size, drawn this far above their column. */
export const TIME_LABEL_PX = 18;
export const TIME_GAP_PX = 8;
/**
 * Axis titles (column and row headers of the grids): drawn in their header at map scale, and
 * once that would be smaller than AXIS_LABEL_PX, at this constant screen size outside the grid,
 * column titles above their column, row titles left of their row, at most this wide.
 */
export const AXIS_LABEL_PX = 14;
export const AXIS_GAP_PX = 6;
export const AXIS_ROW_MAX_PX = 180;
export const AXIS_MAX_LINES = 3;
/** Whether axis titles are drawn at screen size outside the grid at zoom k. */
export const axisLabelsOutside = (k: number): boolean =>
	GROUP_TITLE_MAP_SIZE * k < AXIS_LABEL_PX;
/** Average glyph width in em, to estimate a label's width where no canvas measures it. */
const CHAR_W_EM = 0.56;

export interface ScreenRect {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

/**
 * Where a pole label sits, in screen px, for its anchor at (sx, sy): "start" to the right
 * of the anchor and "end" to the left, centred on it; "center" above the anchor when it
 * lies above the map origin (y < 0), below it otherwise. Every layout with poles is built
 * around the origin, so the sign says which edge the anchor marks.
 */
export function poleLabelRect(
	g: Extract<Guide, { type: "pole" }>,
	sx: number,
	sy: number,
	textW: number,
): ScreenRect {
	const half = POLE_LABEL_PX * 0.5;
	if (g.align === "start") {
		const left = sx + POLE_GAP_PX;
		return { bottom: sy + half, left, right: left + textW, top: sy - half };
	}
	if (g.align === "end") {
		const right = sx - POLE_GAP_PX;
		return { bottom: sy + half, left: right - textW, right, top: sy - half };
	}
	const left = sx - textW / 2;
	if (g.y < 0) {
		const bottom = sy - POLE_GAP_PX;
		return { bottom, left, right: left + textW, top: bottom - POLE_LABEL_PX };
	}
	const top = sy + POLE_GAP_PX;
	return { bottom: top + POLE_LABEL_PX, left, right: left + textW, top };
}

/**
 * Screen rects of the labels that keep their pixel size: poles, timeline dates and, when
 * zoomed out, axis titles (up to three lines above a column, or left of a row or stacked column).
 */
function screenLabelRects(guides: readonly Guide[], cam: Camera): ScreenRect[] {
	const rects: ScreenRect[] = [];
	for (const g of guides) {
		const axis = axisLabelPlace(g, guides, cam);
		if (axis) {
			rects.push(axis.rect);
			continue;
		}
		if (g.type === "pole") {
			const textW = g.label.length * POLE_LABEL_PX * CHAR_W_EM;
			rects.push(
				poleLabelRect(g, g.x * cam.k + cam.x, g.y * cam.k + cam.y, textW),
			);
		} else if (g.type === "column" && g.timeKey) {
			const sx = g.x * cam.k + cam.x;
			const bottom = g.y * cam.k + cam.y - TIME_GAP_PX;
			rects.push({
				bottom,
				left: sx,
				right: sx,
				top: bottom - TIME_LABEL_PX * 1.25,
			});
		}
	}
	return rects;
}

const AXIS_LINE_PX = AXIS_LABEL_PX * 1.24;

/**
 * Where an axis title sits when drawn outside the grid, and the screen rect it may fill:
 * "above" a column, "beside" it on the left when another box sits right above it (columns
 * stacked one under another), "inHeader" growing up from the bottom of a matrix's column
 * header, "rowHeader" left of a matrix row.
 */
export interface AxisLabel {
	place: "above" | "beside" | "inHeader" | "rowHeader" | "vertical";
	rect: ScreenRect;
}

const screenBox = (
	g: { x: number; y: number; w: number; h: number },
	cam: Camera,
): ScreenRect => ({
	bottom: (g.y + g.h) * cam.k + cam.y,
	left: g.x * cam.k + cam.x,
	right: (g.x + g.w) * cam.k + cam.x,
	top: g.y * cam.k + cam.y,
});

const overlap = (a: ScreenRect, b: ScreenRect) =>
	a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The axis title of a column or header guide when zoomed out (axisLabelsOutside), or null:
 * when zoomed in, or for a column with boxes both above it and to its left, the title stays in
 * its header at map scale.
 */
export function axisLabelPlace(
	g: Guide,
	guides: readonly Guide[],
	cam: Camera,
): AxisLabel | null {
	// A single row needs no collision scan. Reserve the same space here
	// as the renderer uses, so fitting the whole Map also fits its labels.
	if (g.type === "column" && g.axisIndex !== undefined && !g.timeKey) {
		const b = screenBox(g, cam);
		const width = b.right - b.left;
		if (width >= 112) return { place: "above", rect: aboveRect(b) };
		// Leave at least one line between successive dates on a dense timeline.
		const stride = Math.max(1, Math.ceil(AXIS_LINE_PX / Math.max(1, width)));
		if (g.axisIndex % stride !== 0) return null;
		const centre = (b.left + b.right) / 2;
		const bottom = b.top - AXIS_GAP_PX;
		return {
			place: "vertical",
			rect: {
				bottom,
				left: centre - AXIS_LABEL_PX / 2,
				right: centre + AXIS_LABEL_PX / 2,
				top: bottom - 112,
			},
		};
	}
	if (!axisLabelsOutside(cam.k)) return null;
	if (g.type === "header") {
		const b = screenBox(g, cam);
		if (g.axis === "y") {
			const right = b.right - AXIS_GAP_PX;
			return {
				place: "rowHeader",
				rect: {
					bottom: b.top + AXIS_MAX_LINES * AXIS_LINE_PX,
					left: right - AXIS_ROW_MAX_PX - AXIS_LABEL_PX,
					right,
					top: b.top,
				},
			};
		}
		const bottom = b.bottom - AXIS_GAP_PX;
		return {
			place: "inHeader",
			rect: {
				bottom,
				left: b.left,
				right: b.right,
				top: bottom - AXIS_MAX_LINES * AXIS_LINE_PX,
			},
		};
	}
	if (g.type !== "column" || g.timeKey) return null;
	const boxes: ScreenRect[] = [];
	for (const o of guides)
		if (
			o !== g &&
			(o.type === "column" ||
				o.type === "header" ||
				o.type === "cell" ||
				o.type === "bucket" ||
				o.type === "frame")
		)
			boxes.push(screenBox(o, cam));
	const b = screenBox(g, cam);
	const above = aboveRect(b);
	const beside: ScreenRect = {
		bottom: b.top + AXIS_MAX_LINES * AXIS_LINE_PX,
		left: b.left - AXIS_GAP_PX - AXIS_ROW_MAX_PX,
		right: b.left - AXIS_GAP_PX,
		top: b.top,
	};
	const free = (r: ScreenRect) => !boxes.some((o) => overlap(o, r));
	// Columns stacked one under another all take their titles beside, the top one too.
	const stacked = guides.some(
		(o) =>
			o.type === "column" &&
			!o.timeKey &&
			guides.some(
				(p) =>
					p !== o &&
					p.type === "column" &&
					overlap(screenBox(p, cam), aboveRect(screenBox(o, cam))),
			),
	);
	if (!stacked && free(above)) return { place: "above", rect: above };
	if (free(beside)) return { place: "beside", rect: beside };
	if (free(above)) return { place: "above", rect: above };
	return null;
}

/** The lines above a box that hold its title. */
const aboveRect = (b: ScreenRect): ScreenRect => ({
	bottom: b.top - 1,
	left: b.left,
	right: b.right,
	top: b.top - AXIS_GAP_PX - AXIS_MAX_LINES * AXIS_LINE_PX,
});

/**
 * Fits a layout inside the stage with room for its screen-space labels (pole labels,
 * timeline dates), which keep their pixel size at every zoom. Every "fit the map" camera
 * goes through here, so Fit map, a chapter's fit and the zoom range agree.
 */
export function fitLayout(
	laidOut: LaidOut,
	boxes: CardBoxes,
	hideBelow: boolean,
	stage: Size,
	padding = 36,
): Camera {
	const bounds = effectiveBounds(laidOut, boxes, hideBelow);
	let cam = fitBounds(bounds, stage, padding);
	const bw = Math.max(1, bounds.maxX - bounds.minX);
	const bh = Math.max(1, bounds.maxY - bounds.minY);
	// How far the labels hang past each side of the bounds depends only a little on the
	// zoom, so a few passes settle it.
	for (let pass = 0; pass < 10; pass++) {
		const rects = screenLabelRects(laidOut.guides, cam);
		if (rects.length === 0) break;
		const left = bounds.minX * cam.k + cam.x;
		const right = bounds.maxX * cam.k + cam.x;
		const top = bounds.minY * cam.k + cam.y;
		const bottom = bounds.maxY * cam.k + cam.y;
		let oL = 0;
		let oR = 0;
		let oT = 0;
		let oB = 0;
		for (const r of rects) {
			oL = Math.max(oL, left - r.left);
			oR = Math.max(oR, r.right - right);
			oT = Math.max(oT, top - r.top);
			oB = Math.max(oB, r.bottom - bottom);
		}
		const availW = Math.max(1, stage.w - padding * 2 - oL - oR);
		const availH = Math.max(1, stage.h - padding * 2 - oT - oB);
		const k = Math.min(MAX_K, availW / bw, availH / bh);
		const settled = Math.abs(k - cam.k) < 1e-5;
		cam = {
			k,
			x: padding + oL + (availW - bw * k) / 2 - bounds.minX * k,
			y: padding + oT + (availH - bh * k) / 2 - bounds.minY * k,
		};
		if (settled) break;
	}
	return cam;
}

/** Fits an arbitrary map bounds rectangle inside the stage with padding, capped at MAX_K. */
export function fitBounds(bounds: Bounds, stage: Size, padding = 36): Camera {
	const w = Math.max(1, stage.w);
	const h = Math.max(1, stage.h);
	const bw = Math.max(1, bounds.maxX - bounds.minX);
	const bh = Math.max(1, bounds.maxY - bounds.minY);
	const availW = Math.max(1, w - padding * 2);
	const availH = Math.max(1, h - padding * 2);
	const rawK = Math.min(availW / bw, availH / bh);
	const k = Math.min(MAX_K, Number.isFinite(rawK) && rawK > 0 ? rawK : 0.5);
	const cx = (bounds.minX + bounds.maxX) / 2;
	const cy = (bounds.minY + bounds.maxY) / 2;
	return {
		k,
		x: w / 2 - cx * k,
		y: h / 2 - cy * k,
	};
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

/**
 * Returns the camera-fit bounds of a layout, leaving out below-horizon nodes and their
 * horizon/below-horizon bucket guides when `hideBelow` is true (builder spec 5.6).
 */
export function effectiveBounds(
	laidOut: LaidOut,
	boxes: CardBoxes,
	hideBelow: boolean,
): Bounds {
	if (!hideBelow) return laidOut.bounds;

	let horizonY: number | null = null;
	for (const g of laidOut.guides) {
		if (g.type === "horizon") {
			horizonY = Math.min(g.y1, g.y2);
			break;
		}
	}

	let b: Bounds | null = null;
	for (const node of laidOut.nodes.values()) {
		if (!node.shown || node.below) continue;
		const box = node.type === "popcorn" ? boxes.popcorn : boxes.conversation;
		b = expandBounds(
			b,
			node.x - box.w / 2,
			node.y - box.h / 2,
			node.x + box.w / 2,
			node.y + box.h / 2,
		);
	}

	for (const g of laidOut.guides) {
		if (g.type === "horizon") continue;
		if (g.type === "bucket" && horizonY !== null && g.y >= horizonY) {
			continue;
		}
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
				b = expandBounds(
					b,
					Math.min(g.x1, g.x2),
					Math.min(g.y1, g.y2) - 16,
					Math.max(g.x1, g.x2),
					Math.max(g.y1, g.y2) + 16,
				);
				break;
			case "pole":
				// Pole text is screen-space: only its anchor is in map units (see fitLayout).
				b = expandBounds(b, g.x, g.y, g.x, g.y);
				break;
		}
	}

	return b ?? laidOut.bounds;
}

/** Computes the camera transform for a semantic chapter camera directive. */
export function resolveChapterCamera(
	target: DisplayCamera,
	view: EngineView,
	laidOut: LaidOut,
	index: MapIndex,
	stage: Size,
	boxes: CardBoxes,
): Camera {
	const hideBelow = view.belowHorizon === "hide";
	const fitAll = () => fitLayout(laidOut, boxes, hideBelow, stage, 36);

	if (target.type === "manual") {
		const fit = fitAll();
		const anchor = target.anchor ? laidOut.nodes.get(target.anchor) : undefined;
		if (target.anchor && (!anchor || (hideBelow && anchor.below))) return fit;
		const range = zoomRange(fit.k);
		const k = Math.max(range.min, Math.min(range.max, target.zoom * fit.k));
		return centreAt(
			{
				x: (anchor?.x ?? 0) + target.x,
				y: (anchor?.y ?? 0) + target.y,
			},
			k,
			stage,
		);
	}

	if (target.type === "fit_all") {
		return fitAll();
	}

	if (target.type === "closeup") {
		const node = laidOut.nodes.get(target.id);
		if (!node || (hideBelow && node.below)) {
			return fitAll();
		}
		const box = node.type === "popcorn" ? boxes.popcorn : boxes.conversation;
		// In marker mode the point details are already open in a sheet. Keep
		// the selected dot and its neighbours in the area above the sheet.
		if (view.markers && view.selectedId === target.id) {
			const k = Math.min(
				(MARKER_TEXT_MIN_PX - 4) / box.w,
				stage.w / (box.w * 3),
			);
			return centreAt(node, k, { h: stage.h * 0.68, w: stage.w });
		}
		const fitOneK = Math.min(
			(stage.w * 0.52) / box.w,
			(stage.h * 0.52) / box.h,
		);
		const k = Math.min(
			MAX_K,
			Math.max(TAP_K, Number.isFinite(fitOneK) ? fitOneK : TAP_K),
		);
		return centreAt({ x: node.x, y: node.y }, k, stage);
	}

	// fit_focus: union of focusIds, highlightIds, spotlightIds, and ends of highlightEdges.
	const ids = new Set<string>();
	if (view.focusIds) {
		for (const id of view.focusIds) ids.add(id);
	}
	for (const id of view.highlightIds) ids.add(id);
	for (const id of view.spotlightIds) ids.add(id);
	for (const edge of view.highlightEdges) {
		ids.add(edge.a);
		ids.add(edge.b);
	}

	const focusNodes: Array<{ x: number; y: number; w: number; h: number }> = [];
	for (const id of ids) {
		const n = laidOut.nodes.get(id);
		if (!n || (hideBelow && n.below)) continue;
		if (!n.shown && n.type === "conversation") {
			const members = index.conversationMembers.get(id) ?? [];
			for (const pid of members) {
				const pn = laidOut.nodes.get(pid);
				if (pn?.shown && !(hideBelow && pn.below)) {
					focusNodes.push({
						h: boxes.popcorn.h,
						w: boxes.popcorn.w,
						x: pn.x,
						y: pn.y,
					});
				}
			}
			continue;
		}
		const box = n.type === "popcorn" ? boxes.popcorn : boxes.conversation;
		focusNodes.push({ h: box.h, w: box.w, x: n.x, y: n.y });
	}

	if (focusNodes.length === 0) {
		return fitAll();
	}

	if (focusNodes.length === 1) {
		const only = focusNodes[0];
		return focusTransform({ x: only.x, y: only.y }, [], stage, 48, {
			gap: 24,
			h: only.h,
			w: only.w,
		});
	}

	let minX = Number.POSITIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const n of focusNodes) {
		minX = Math.min(minX, n.x - n.w / 2);
		maxX = Math.max(maxX, n.x + n.w / 2);
		minY = Math.min(minY, n.y - n.h / 2);
		maxY = Math.max(maxY, n.y + n.h / 2);
	}

	const cam = fitBounds({ maxX, maxY, minX, minY }, stage, 56);
	const clampedK = Math.min(cam.k, 1.35);
	if (clampedK === cam.k) return cam;
	const cx = (minX + maxX) / 2;
	const cy = (minY + maxY) / 2;
	return centreAt({ x: cx, y: cy }, clampedK, stage);
}
