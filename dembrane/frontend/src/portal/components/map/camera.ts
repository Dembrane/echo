import { CARD_BOX, type CardBox, type Point } from "./layout";

/** screen = map × k + (x, y), in CSS pixels relative to the stage. */
export type Camera = { k: number; x: number; y: number };
export type Size = { w: number; h: number };

/** How much a card shows: an icon chip, the phrase card, or the card with quote and date. */
export type Tier = "icon" | "phrase" | "detail";

export const PHRASE_K = 0.75;
export const DETAIL_K = 1.5;
export const MAX_K = 2.4;
const HYSTERESIS = 0.05;
/**
 * The least zoom the walkthrough lands on: clear of the phrase level's threshold and its
 * margin (0.80), so a camera coming from the icon level shows cards, not chips.
 */
export const FOCUS_MIN_K = 0.86;
/** The level a tap on a card zooms to. */
export const TAP_K = 1.6;

/** The level for a zoom, holding the previous one within 0.05 of a threshold. */
export function tierOf(k: number, previous?: Tier): Tier {
	const plain: Tier =
		k < PHRASE_K ? "icon" : k < DETAIL_K ? "phrase" : "detail";
	if (!previous || previous === plain) return plain;
	const order: Tier[] = ["icon", "phrase", "detail"];
	const up = order.indexOf(plain) > order.indexOf(previous);
	// Crossing upward must pass the threshold by the margin, and downward likewise.
	const threshold = up
		? previous === "icon"
			? PHRASE_K
			: DETAIL_K
		: previous === "detail"
			? DETAIL_K
			: PHRASE_K;
	if (Math.abs(k - threshold) < HYSTERESIS) return previous;
	return plain;
}

type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

/** The extent of the cards whose centres are given. */
export function boundsOf(
	points: Iterable<Point>,
	box: CardBox = CARD_BOX,
): Bounds | null {
	let b: Bounds | null = null;
	for (const p of points) {
		if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
		const minX = p.x - box.w / 2;
		const maxX = p.x + box.w / 2;
		const minY = p.y - box.h / 2;
		const maxY = p.y + box.h / 2;
		b = b
			? {
					maxX: Math.max(b.maxX, maxX),
					maxY: Math.max(b.maxY, maxY),
					minX: Math.min(b.minX, minX),
					minY: Math.min(b.minY, minY),
				}
			: { maxX, maxY, minX, minY };
	}
	return b;
}

const finitePositive = (v: number, fallback: number) =>
	Number.isFinite(v) && v > 0 ? v : fallback;

/** The camera that puts these bounds in the middle of the stage at zoom k. */
const centreOn = (b: Bounds, k: number, stage: Size): Camera => ({
	k,
	x: stage.w / 2 - ((b.minX + b.maxX) / 2) * k,
	y: stage.h / 2 - ((b.minY + b.maxY) / 2) * k,
});

/** The zoom at which these bounds fill the stage, less the padding, capped at MAX_K. */
const fitK = (b: Bounds, stage: Size, padding: number) =>
	Math.min(
		MAX_K,
		finitePositive(
			Math.min(
				(stage.w - 2 * padding) / (b.maxX - b.minX),
				(stage.h - 2 * padding) / (b.maxY - b.minY),
			),
			0.01,
		),
	);

/** Every card inside the stage, with padding on each side. */
export function fitTransform(
	points: Iterable<Point>,
	stage: Size,
	padding = 24,
	box: CardBox = CARD_BOX,
): Camera {
	const b = boundsOf(points, box);
	if (!b) return { k: 1, x: stage.w / 2, y: stage.h / 2 };
	return centreOn(b, fitK(b, stage, padding), stage);
}

/** The zoom range for a map: out to a little past the whole map, in to MAX_K. */
export const zoomRange = (fit: number) => ({
	max: MAX_K,
	min: Math.min(fit * 0.8, 0.4),
});

/**
 * One card and its tree neighbours, centred, at a zoom between FOCUS_MIN_K and 1. When the neighbours do not fit at that zoom, the camera shifts so the focus card
 * itself stays inside the stage.
 */
export function focusTransform(
	focus: Point,
	neighbours: Iterable<Point>,
	stage: Size,
	padding = 16,
	box: CardBox = CARD_BOX,
): Camera {
	const b = boundsOf([focus, ...neighbours], box) as Bounds;
	const k = Math.min(1, Math.max(FOCUS_MIN_K, fitK(b, stage, padding)));
	const cam = centreOn(b, k, stage);
	const left = (focus.x - box.w / 2) * k + cam.x;
	const right = (focus.x + box.w / 2) * k + cam.x;
	const top = (focus.y - box.h / 2) * k + cam.y;
	const bottom = (focus.y + box.h / 2) * k + cam.y;
	if (left < padding) cam.x += padding - left;
	else if (right > stage.w - padding) cam.x -= right - (stage.w - padding);
	if (top < padding) cam.y += padding - top;
	else if (bottom > stage.h - padding) cam.y -= bottom - (stage.h - padding);
	return cam;
}

/** The camera after zooming by a factor around a stage point, with k kept in range. */
export function zoomAround(
	cam: Camera,
	factor: number,
	px: number,
	py: number,
	min: number,
	max: number,
): Camera {
	const k = Math.min(max, Math.max(min, cam.k * factor));
	const f = k / cam.k;
	return { k, x: px - (px - cam.x) * f, y: py - (py - cam.y) * f };
}

/** The camera that centres a map point at zoom k. */
export const centreAt = (p: Point, k: number, stage: Size): Camera => ({
	k,
	x: stage.w / 2 - p.x * k,
	y: stage.h / 2 - p.y * k,
});

export const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/**
 * The camera t of the way (0 to 1) from one to another: k in log space, the map point at
 * the stage's centre in a straight line, so a zoom and a pan read as one move.
 */
export function interpolate(
	from: Camera,
	to: Camera,
	t: number,
	stage: Size,
): Camera {
	const k = Math.exp(
		Math.log(from.k) + (Math.log(to.k) - Math.log(from.k)) * t,
	);
	const cx = stage.w / 2;
	const cy = stage.h / 2;
	const fromX = (cx - from.x) / from.k;
	const fromY = (cy - from.y) / from.k;
	const toX = (cx - to.x) / to.k;
	const toY = (cy - to.y) / to.k;
	return centreAt(
		{ x: fromX + (toX - fromX) * t, y: fromY + (toY - fromY) * t },
		k,
		stage,
	);
}
