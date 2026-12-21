import type { EngineLabels, MapIndex } from "../../types";
import { type Camera, MARKER_TEXT_MIN_PX, type Size } from "../camera";
import type { CanvasTokens } from "../tokens";
import { type DrawnCard, type TextWrapCache, wrapTextCached } from "./nodes";

export interface Caption {
	id: string;
	x: number;
	y: number;
	w: number;
	h: number;
}
const inside = (r: Caption, x: number, y: number, gap: number) =>
	x >= r.x - gap &&
	x <= r.x + r.w + gap &&
	y >= r.y - gap &&
	y <= r.y + r.h + gap;
const overlap = (r: Caption, b: Caption, gap: number) =>
	r.x < b.x + b.w + gap &&
	r.x + r.w + gap > b.x &&
	r.y < b.y + b.h + gap &&
	r.y + r.h + gap > b.y;
export function captionAt(labels: readonly Caption[], x: number, y: number) {
	return labels.find((r) => inside(r, x, y, 0))?.id ?? null;
}

/** At overview scale, use the spaces between branches for a few excerpts.
 * Captions are part of their card's tap target. Never cover a different marker
 * or imply a cluster name: the wording belongs to just the adjacent item. */
export function drawCaptions(
	ctx: CanvasRenderingContext2D,
	drawn: readonly DrawnCard[],
	cam: Camera,
	stage: Size,
	index: MapIndex,
	labels: EngineLabels,
	tokens: CanvasTokens,
	cache: TextWrapCache,
	hover: string | null,
	overview: boolean,
): Caption[] {
	const small = stage.w < 550;
	const font = small ? 13 : 15;
	const leading = font + 4;
	const maxWidth = small ? 144 : 200;
	const limit = Math.max(
		2,
		Math.min(9, Math.floor((stage.w * stage.h) / 85000)),
	);
	const placed: Caption[] = [];
	const candidates = drawn
		.filter(
			(n) => n.w * cam.k < (n.type === "popcorn" ? MARKER_TEXT_MIN_PX : 148),
		)
		.map((n) => ({
			h: n.h * cam.k,
			id: n.id,
			type: n.type,
			w: n.w * cam.k,
			x: n.x * cam.k + cam.x,
			y: n.y * cam.k + cam.y,
		}));
	if (!candidates.length || (!overview && !hover)) return placed;
	const margin = 12;
	const shown = candidates.filter(
		(n) =>
			n.x >= margin &&
			n.x <= stage.w - margin &&
			n.y >= margin &&
			n.y <= stage.h - margin,
	);
	const parents = new Set<string>();
	const dist = (x: number, y: number) =>
		Math.hypot((x - stage.w / 2) / stage.w, (y - stage.h / 2) / stage.h);
	// Start at outer branches, then fill open space near the centre.
	shown.sort((a, b) => dist(b.x, b.y) - dist(a.x, a.y));
	ctx.save();
	ctx.font = `320 ${font}px ${tokens.fontFamily}`;
	ctx.textBaseline = "top";
	ctx.textAlign = "left";
	const paint = (n: (typeof shown)[number], forced = false) => {
		const point = index.popcorns.get(n.id);
		const conversation = index.conversations.get(n.id);
		const text =
			point?.phrase ||
			conversation?.title ||
			(conversation && labels.untitledConversation(conversation.code));
		if (!text) return;
		const parent = point?.conversationId ?? n.id;
		if (!forced && parents.has(parent)) return;
		const lines = wrapTextCached(
			ctx,
			text,
			maxWidth,
			forced ? 6 : 3,
			n.id,
			"caption",
			font,
			cache,
		);
		if (!lines.length) return;
		const w =
			Math.ceil(
				Math.min(
					maxWidth,
					Math.max(...lines.map((line) => ctx.measureText(line).width)),
				),
			) + 12;
		const h = lines.length * leading + 8;
		const gapX =
			8 + (n.type === "popcorn" ? Math.min(n.h * 0.43, 18) : n.w / 2);
		const gapY =
			8 + (n.type === "popcorn" ? Math.min(n.h * 0.43, 18) : n.h / 2);
		const left = n.x - gapX - w;
		const right = n.x + gapX;
		const top = n.y - gapY - h;
		const bottom = n.y + gapY;
		const side = n.x < stage.w / 2;
		const upper = n.y < stage.h / 2;
		const centreX = Math.max(
			margin,
			Math.min(stage.w - w - margin, n.x - w / 2),
		);
		const centreY = Math.max(
			margin,
			Math.min(stage.h - h - margin, n.y - h / 2),
		);
		const slots = [
			[side ? left : right, centreY],
			[centreX, upper ? top : bottom],
			[side ? right : left, centreY],
			[centreX, upper ? bottom : top],
		]
			.map(([x, y]) => ({ h, id: n.id, w, x: Math.round(x), y: Math.round(y) }))
			.filter(
				(c) =>
					c.x >= margin &&
					c.y >= margin &&
					c.x + w <= stage.w - margin &&
					c.y + h <= stage.h - margin,
			);
		const fits = (c: Caption) =>
			!placed.some((b) => overlap(c, b, 18)) &&
			!candidates.some(
				(m) =>
					m.id !== n.id &&
					inside(c, m.x, m.y, Math.max(9, Math.min(22, m.h / 2 + 5))),
			);
		const slot = slots.find(fits) ?? (forced ? slots[0] : undefined);
		if (!slot) return;
		parents.add(parent);
		placed.push(slot);
		ctx.fillStyle = forced ? tokens.surface : tokens.background;
		ctx.fillRect(slot.x, slot.y, w, h);
		if (forced) {
			ctx.fillStyle = tokens.controlRule;
			ctx.fillRect(slot.x, slot.y, w, 1);
			ctx.fillRect(slot.x, slot.y + h, w, 1);
		}
		ctx.fillStyle = forced ? tokens.action : tokens.text;
		lines.forEach((line, i) => {
			ctx.fillText(line, slot.x + 6, slot.y + 4 + i * leading, w - 12);
		});
	};
	if (overview)
		for (const n of shown) {
			if (placed.length >= limit) break;
			paint(n);
		}
	const active = hover ? shown.find((n) => n.id === hover) : null;
	if (active && !placed.some((l) => l.id === hover)) paint(active, true);
	ctx.restore();
	return placed;
}
