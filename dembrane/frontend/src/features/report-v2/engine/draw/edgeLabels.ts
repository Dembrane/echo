import type { HighlightEdge } from "../../types";
import type { Camera, Size, Tier } from "../camera";
import type { CanvasTokens } from "../tokens";
import type { EdgePoint } from "./edges";

const LABEL_FONT_PX = 14;
const LABEL_PAD = 4;
const LABEL_MAX_CHARS = 32;
const LABEL_MAX_MOVES = 4;
const CULL_PAD = 40;

export interface PlacedEdgeLabel {
	x: number;
	y: number;
	w: number;
	h: number;
	text: string;
}

/** Cuts an edge label to at most `maxChars` characters on a word boundary. */
export function truncateEdgeLabel(
	raw: string,
	maxChars = LABEL_MAX_CHARS,
): string {
	const trimmed = raw.trim().replace(/\s+/g, " ");
	if (!trimmed) return "";
	if (trimmed.length <= maxChars) return trimmed;

	const slice = trimmed.slice(0, maxChars);
	if (/\s/.test(trimmed[maxChars])) {
		return slice.trimEnd();
	}
	const lastSpace = slice.lastIndexOf(" ");
	if (lastSpace > 0) {
		return slice.slice(0, lastSpace).trimEnd();
	}
	return slice;
}

function rectsOverlap(a: PlacedEdgeLabel, b: PlacedEdgeLabel): boolean {
	return (
		a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
	);
}

/**
 * Draws highlighted edge labels in screen space at each edge's midpoint, after the nodes
 * (builder spec 5.5): 14 px `tokens.text` on a `tokens.surface` rectangle with 1 px
 * `tokens.controlRule` rules above and below, 4 px padding, square corners, one line cut
 * at a word to 32 characters. Suppressed at the `icon` zoom tier. Overlapping labels step
 * down by their own height at most 4 times before being skipped.
 */
export function drawEdgeLabels(
	ctx: CanvasRenderingContext2D,
	edges: readonly HighlightEdge[],
	positions: ReadonlyMap<string, EdgePoint>,
	cam: Camera,
	stage: Size,
	tier: Tier,
	tokens: CanvasTokens,
): PlacedEdgeLabel[] {
	if (tier === "icon" || edges.length === 0) return [];

	const placed: PlacedEdgeLabel[] = [];
	const boxH = LABEL_FONT_PX + LABEL_PAD * 2;

	ctx.save();
	ctx.font = `320 ${LABEL_FONT_PX}px ${tokens.fontFamily}`;

	for (const edge of edges) {
		if (!edge.label) continue;
		const text = truncateEdgeLabel(edge.label, LABEL_MAX_CHARS);
		if (!text) continue;

		const pa = positions.get(edge.a);
		const pb = positions.get(edge.b);
		if (!pa || !pb) continue;
		if (pa.alpha <= 0.05 || pb.alpha <= 0.05) continue;

		const midX = (pa.x + pb.x) * 0.5 * cam.k + cam.x;
		const midY = (pa.y + pb.y) * 0.5 * cam.k + cam.y;

		const textW = ctx.measureText(text).width;
		const boxW = Math.ceil(textW) + LABEL_PAD * 2;
		const x = Math.round(midX - boxW * 0.5);
		let y = Math.round(midY - boxH * 0.5);

		if (
			x + boxW < -CULL_PAD ||
			x > stage.w + CULL_PAD ||
			y + boxH < -CULL_PAD ||
			y > stage.h + CULL_PAD
		) {
			continue;
		}

		let fits = false;
		for (let move = 0; move <= LABEL_MAX_MOVES; move++) {
			const candidate: PlacedEdgeLabel = { h: boxH, text, w: boxW, x, y };
			if (!placed.some((existing) => rectsOverlap(existing, candidate))) {
				placed.push(candidate);
				fits = true;
				break;
			}
			y += boxH;
		}
		if (!fits) continue;
	}

	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.lineWidth = 1;

	for (const label of placed) {
		ctx.fillStyle = tokens.surface;
		ctx.fillRect(label.x, label.y, label.w, label.h);

		ctx.strokeStyle = tokens.controlRule;
		const topRuleY = Math.round(label.y) + 0.5;
		const botRuleY = Math.round(label.y + label.h) - 0.5;
		ctx.beginPath();
		ctx.moveTo(label.x, topRuleY);
		ctx.lineTo(label.x + label.w, topRuleY);
		ctx.moveTo(label.x, botRuleY);
		ctx.lineTo(label.x + label.w, botRuleY);
		ctx.stroke();

		ctx.fillStyle = tokens.text;
		ctx.fillText(label.text, label.x + label.w * 0.5, label.y + label.h * 0.5);
	}

	ctx.restore();
	return placed;
}
