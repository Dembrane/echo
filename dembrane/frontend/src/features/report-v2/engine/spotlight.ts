import type { CardBoxes } from "../layout/compute";
import type { EngineView, NodeType, SpotlightPlacement, Tier } from "../types";
import { DETAIL_K } from "./camera";

/** Map zoom at which a card's phrase text is comfortably readable without enlargement. */
export const SPOTLIGHT_READABLE_K = 1.0;

/** Maximum enlargement multiplier for spotlit cards when zoomed far out. */
export const SPOTLIGHT_MAX_SCALE = 2.6;

/** Scale quantisation step so placements and bitmap keys stay stable across minor zoom changes. */
export const SPOTLIGHT_SCALE_STEP = 0.1;

/** Maximum size of `focusIds` that automatically joins the spotlit set alongside `spotlightIds`. */
export const SPOTLIGHT_MAX_FOCUS = 6;

const CARD_GAP = 12;
const ANCHOR_PAD = 8;
const SPRING_PASSES = 24;
const MAX_PASSES = 80;

export interface SpotlightNodeInput {
	x: number;
	y: number;
	type: NodeType;
	shown?: boolean;
	alpha?: number;
}

/**
 * Collects the spotlit node ids for a view: every id in `spotlightIds`, plus `focusIds`
 * when that set has 6 or fewer ids. Deduplicated and deterministic.
 */
export function collectSpotlightIds(
	view: Pick<EngineView, "spotlightIds" | "focusIds">,
): string[] {
	const seen = new Set<string>();
	for (const id of view.spotlightIds) {
		seen.add(id);
	}
	if (
		view.focusIds &&
		view.focusIds.size > 0 &&
		view.focusIds.size <= SPOTLIGHT_MAX_FOCUS
	) {
		for (const id of view.focusIds) {
			seen.add(id);
		}
	}
	return [...seen].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Computes the quantised enlargement scale for spotlit cards at camera zoom `camK`.
 * Returns 1 when cards are already readable (detail tier or zoom near/above readable zoom),
 * otherwise clamps `SPOTLIGHT_READABLE_K / camK` to [1, 2.6] in 0.1 steps.
 */
export function quantiseSpotlightScale(camK: number, tier?: Tier): number {
	if (tier === "detail") return 1;
	if (!Number.isFinite(camK) || camK <= 0) return 1;
	const raw = SPOTLIGHT_READABLE_K / camK;
	if (raw <= 1.05) return 1;
	const clamped = Math.max(1, Math.min(SPOTLIGHT_MAX_SCALE, raw));
	return Math.round(clamped * 10) / 10;
}

/** Content tier used when drawing a card at `scale`: enlarged cards always show text. */
export function spotlightContentTier(
	camK: number,
	baseTier: Tier,
	scale: number,
): Tier {
	if (scale <= 1.001) return baseTier;
	if (baseTier === "detail" || camK * scale >= DETAIL_K) return "detail";
	return "phrase";
}

interface MutablePlacement {
	id: string;
	ax: number;
	ay: number;
	x: number;
	y: number;
	w: number;
	h: number;
}

/**
 * Places enlarged spotlit cards near their own node anchors and iteratively separates
 * them (deterministically) so no enlarged card overlaps another enlarged card or sits
 * on another spotlit card's anchor point.
 */
export function spotlightPlacements(
	nodes: ReadonlyMap<string, SpotlightNodeInput>,
	ids: Iterable<string>,
	boxes: CardBoxes,
	scale: number,
): Map<string, SpotlightPlacement> {
	const result = new Map<string, SpotlightPlacement>();
	const safeScale =
		Number.isFinite(scale) && scale > 1
			? Math.min(SPOTLIGHT_MAX_SCALE, scale)
			: 1;

	const uniqueIds = [...new Set(ids)].sort((a, b) =>
		a < b ? -1 : a > b ? 1 : 0,
	);
	const items: MutablePlacement[] = [];

	for (const id of uniqueIds) {
		const node = nodes.get(id);
		if (!node) continue;
		if (node.shown === false) continue;
		if (node.alpha !== undefined && node.alpha <= 0.01) continue;
		const box = node.type === "popcorn" ? boxes.popcorn : boxes.conversation;
		items.push({
			ax: node.x,
			ay: node.y,
			h: box.h * safeScale,
			id,
			w: box.w * safeScale,
			x: node.x,
			y: node.y,
		});
	}

	if (items.length === 0) return result;

	if (safeScale <= 1.001) {
		for (const item of items) {
			result.set(item.id, { scale: 1, x: item.ax, y: item.ay });
		}
		return result;
	}

	const count = items.length;

	for (let pass = 0; pass < MAX_PASSES; pass++) {
		let moved = false;

		// Gentle spring back toward each card's anchor during early passes so separation
		// stays tight around the cluster without leaving residual overlaps at the end.
		if (pass < SPRING_PASSES) {
			for (let i = 0; i < count; i++) {
				const a = items[i];
				a.x += (a.ax - a.x) * 0.06;
				a.y += (a.ay - a.y) * 0.06;
			}
		}

		// 1. Separate overlapping enlarged cards.
		for (let i = 0; i < count; i++) {
			const a = items[i];
			for (let j = i + 1; j < count; j++) {
				const b = items[j];
				const dx = b.x - a.x;
				const dy = b.y - a.y;
				const minX = (a.w + b.w) * 0.5 + CARD_GAP;
				const minY = (a.h + b.h) * 0.5 + CARD_GAP;
				const ovX = minX - Math.abs(dx);
				const ovY = minY - Math.abs(dy);
				if (ovX <= 0 || ovY <= 0) continue;

				if (ovX <= ovY) {
					const dir =
						dx !== 0
							? Math.sign(dx)
							: b.ax !== a.ax
								? Math.sign(b.ax - a.ax)
								: (i + j) % 2 === 0
									? 1
									: -1;
					const push = ovX * 0.5 + 0.5;
					a.x -= dir * push;
					b.x += dir * push;
				} else {
					const dir =
						dy !== 0
							? Math.sign(dy)
							: b.ay !== a.ay
								? Math.sign(b.ay - a.ay)
								: (i + j) % 2 === 0
									? 1
									: -1;
					const push = ovY * 0.5 + 0.5;
					a.y -= dir * push;
					b.y += dir * push;
				}
				moved = true;
			}
		}

		// 2. Keep every enlarged card off every other spotlit card's anchor point.
		for (let i = 0; i < count; i++) {
			const a = items[i];
			const halfW = a.w * 0.5 + ANCHOR_PAD;
			const halfH = a.h * 0.5 + ANCHOR_PAD;
			for (let j = 0; j < count; j++) {
				if (i === j) continue;
				const other = items[j];
				const dx = a.x - other.ax;
				const dy = a.y - other.ay;
				const ovX = halfW - Math.abs(dx);
				const ovY = halfH - Math.abs(dy);
				if (ovX <= 0 || ovY <= 0) continue;

				if (ovX <= ovY) {
					const dir =
						dx !== 0
							? Math.sign(dx)
							: a.ax !== other.ax
								? Math.sign(a.ax - other.ax)
								: i < j
									? -1
									: 1;
					a.x += dir * (ovX + 0.5);
				} else {
					const dir =
						dy !== 0
							? Math.sign(dy)
							: a.ay !== other.ay
								? Math.sign(a.ay - other.ay)
								: i < j
									? -1
									: 1;
					a.y += dir * (ovY + 0.5);
				}
				moved = true;
			}
		}

		if (!moved && pass >= SPRING_PASSES) break;
	}

	const cleanScale = Math.round(safeScale * 10) / 10;
	for (const item of items) {
		result.set(item.id, { scale: cleanScale, x: item.x, y: item.y });
	}
	return result;
}

/**
 * Moves the cards around the enlarged spotlit cards out of their way, so a grown card
 * never covers a neighbour. Returns the neighbours' new centres (scale 1); cards that
 * need no move are left out. Deterministic; run with `spotlightPlacements`, never per frame.
 */
export function displaceNeighbours(
	nodes: ReadonlyMap<string, SpotlightNodeInput>,
	placements: ReadonlyMap<string, SpotlightPlacement>,
	boxes: CardBoxes,
): Map<string, SpotlightPlacement> {
	const enlarged = [...placements.entries()].filter(([, p]) => p.scale > 1.001);
	const out = new Map<string, SpotlightPlacement>();
	if (enlarged.length === 0) return out;

	for (const [id, node] of nodes) {
		if (placements.has(id) || node.shown === false) continue;
		if (node.alpha !== undefined && node.alpha <= 0.01) continue;
		const box = node.type === "popcorn" ? boxes.popcorn : boxes.conversation;
		let x = node.x;
		let y = node.y;
		// ponytail: neighbours are pushed off the grown cards only, not off each other;
		// a second settle pass over the moved set if pushed neighbours start to stack.
		for (let pass = 0; pass < 4; pass++) {
			let moved = false;
			for (const [pid, p] of enlarged) {
				const grown =
					nodes.get(pid)?.type === "conversation"
						? boxes.conversation
						: boxes.popcorn;
				const bw = grown.w * p.scale;
				const bh = grown.h * p.scale;
				const dx = x - p.x;
				const dy = y - p.y;
				const ovX = (bw + box.w) * 0.5 + CARD_GAP - Math.abs(dx);
				const ovY = (bh + box.h) * 0.5 + CARD_GAP - Math.abs(dy);
				if (ovX <= 0 || ovY <= 0) continue;
				if (ovX <= ovY) x += (dx >= 0 ? 1 : -1) * ovX;
				else y += (dy >= 0 ? 1 : -1) * ovY;
				moved = true;
			}
			if (!moved) break;
		}
		if (x !== node.x || y !== node.y) out.set(id, { scale: 1, x, y });
	}
	return out;
}
