import type { EngineView, MapLink, NoteGraph } from "../../types";
import type { Camera, Size } from "../camera";
import type { CanvasTokens } from "../tokens";
import type { Caption } from "./captions";
import type { EdgePoint } from "./edges";
import { type DrawnCard, markerRadius, showsDot } from "./nodes";

type Positions = ReadonlyMap<string, EdgePoint>;

/** Lower priority than the drawn cards. Measure the distance to the finite
 * segment in world coordinates, with a constant screen-space tolerance. */
export function linkAt(
	links: readonly MapLink[],
	points: Positions,
	x: number,
	y: number,
	k: number,
) {
	let closest: string | null = null;
	let distance = 9 / k;
	for (const link of links) {
		const a = points.get(link.a);
		const b = points.get(link.b);
		if (!a || !b || !a.alpha || !b.alpha) continue;
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const length2 = dx * dx + dy * dy;
		if (!length2) continue;
		const t = Math.max(
			0,
			Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / length2),
		);
		const d = Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
		if (d < distance) {
			closest = link.id;
			distance = d;
		}
	}
	return closest;
}

const touches = (link: MapLink, id: string | null) =>
	id === link.id || id === link.a || id === link.b;

/** The layout's spanning tree only positions the cards. The visible edges
 * are the actual relationships, including those that complete a cycle. */
export function drawLinks(
	ctx: CanvasRenderingContext2D,
	links: readonly MapLink[],
	points: Positions,
	cam: Camera,
	tokens: CanvasTokens,
	active: string | null,
	alpha: number,
) {
	ctx.save();
	for (const link of links) {
		const a = points.get(link.a);
		const b = points.get(link.b);
		if (!a || !b) continue;
		const lit = touches(link, active);
		ctx.globalAlpha =
			Math.min(a.alpha, b.alpha) * alpha * (!active || lit ? 1 : 0.26);
		ctx.strokeStyle = link.color ?? tokens.muted;
		ctx.lineWidth = lit ? 3.5 : 2;
		ctx.setLineDash(link.dashed ? [5, 4] : []);
		ctx.beginPath();
		ctx.moveTo(a.x * cam.k + cam.x, a.y * cam.k + cam.y);
		ctx.lineTo(b.x * cam.k + cam.x, b.y * cam.k + cam.y);
		ctx.stroke();
	}
	ctx.restore();
}

function overlaps(a: Caption, b: Caption) {
	return (
		a.x < b.x + b.w + 3 &&
		a.x + a.w + 3 > b.x &&
		a.y < b.y + b.h + 3 &&
		a.y + a.h + 3 > b.y
	);
}

/** Names take priority at dot scale. Fit keywords into the remaining
 * spaces along their edges. Captions are also touch targets. */
export function drawGraphLabels(
	ctx: CanvasRenderingContext2D,
	graph: NoteGraph,
	points: Positions,
	drawn: readonly DrawnCard[],
	cam: Camera,
	stage: Size,
	tokens: CanvasTokens,
	active: string | null,
) {
	const placed: Caption[] = [];
	const occupied: Caption[] = drawn.map((card) => {
		const dot = showsDot(card.type, card.w * cam.k);
		const w = dot ? markerRadius(card, cam.k) * 2 : card.w * cam.k;
		const h = dot ? w : card.h * cam.k;
		return {
			h,
			id: card.id,
			w,
			x: card.x * cam.k + cam.x - w / 2,
			y: card.y * cam.k + cam.y - h / 2,
		};
	});
	ctx.save();
	ctx.font = `400 13px ${tokens.fontFamily}`;
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	const put = (
		id: string,
		text: string,
		x: number,
		y: number,
		color?: string,
	) => {
		const w = Math.ceil(ctx.measureText(text).width) + 14;
		const h = 24;
		const box = {
			h,
			id,
			w,
			x: Math.round(Math.max(4, Math.min(stage.w - w - 4, x - w / 2))),
			y: Math.round(y - h / 2),
		};
		if (
			Math.abs(box.x + w / 2 - x) > w / 2 ||
			box.y < 3 ||
			box.y + h > stage.h - 3 ||
			box.w > stage.w - 8 ||
			occupied.some((r) => overlaps(r, box))
		)
			return false;
		occupied.push(box);
		placed.push(box);
		ctx.fillStyle = tokens.background;
		ctx.fillRect(box.x, box.y, w, h);
		if (color) {
			ctx.fillStyle = color;
			ctx.fillRect(box.x, box.y + h - 2, w, 2);
		}
		ctx.fillStyle = tokens.text;
		ctx.fillText(text, box.x + w / 2, box.y + h / 2);
		return true;
	};
	if (drawn.length && showsDot("popcorn", drawn[0].w * cam.k)) {
		const names = new Map(graph.nodes.map((n) => [n.id, n.phrase]));
		for (const dot of occupied
			.slice()
			.sort((a, b) => Number(b.id === active) - Number(a.id === active))) {
			const name = names.get(dot.id);
			if (!name) continue;
			const x = dot.x + dot.w / 2;
			if (!put(dot.id, name, x, dot.y + dot.h + 16))
				put(dot.id, name, x, dot.y - 16);
		}
	}
	const ordered = active
		? graph.links
				.slice()
				.sort((a, b) => Number(touches(b, active)) - Number(touches(a, active)))
		: graph.links;
	for (const link of ordered) {
		const a = points.get(link.a);
		const b = points.get(link.b);
		if (!a || !b || !a.alpha || !b.alpha) continue;
		for (const t of [0.5, 0.38, 0.62, 0.25, 0.75]) {
			const x = (a.x + (b.x - a.x) * t) * cam.k + cam.x;
			const y = (a.y + (b.y - a.y) * t) * cam.k + cam.y;
			if (x < 0 || x > stage.w || y < 0 || y > stage.h) continue;
			const color = link.color ?? tokens.muted;
			if (put(link.id, link.keyword, x, y, color)) break;
			// A nearly vertical line can graze a third card. Anchor one end
			// of the underline to the line if a centred label cannot fit.
			if (Math.abs(b.x - a.x) < Math.abs(b.y - a.y) * 0.45) {
				const offset = ctx.measureText(link.keyword).width / 2 + 5;
				if (
					put(link.id, link.keyword, x - offset, y, color) ||
					put(link.id, link.keyword, x + offset, y, color)
				)
					break;
			}
		}
	}
	ctx.restore();
	return placed;
}

export function activeLink(view: EngineView, hover: string | null) {
	return hover ?? view.selectedLink ?? view.selectedId;
}
