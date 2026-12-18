import { describe, expect, it } from "vitest";
import type { HighlightEdge } from "../../types";
import type { CanvasTokens } from "../tokens";
import {
	drawEdgeLabels,
	type PlacedEdgeLabel,
	truncateEdgeLabel,
} from "./edgeLabels";
import type { EdgePoint } from "./edges";

const TOKENS: CanvasTokens = {
	action: "rgb(41, 87, 223)",
	actionTint: "rgb(233, 241, 255)",
	background: "rgb(246, 244, 241)",
	controlRule: "rgb(220, 218, 215)",
	fontFamily: "sans-serif",
	muted: "rgb(95, 100, 111)",
	quiet: "rgb(230, 227, 223)",
	surface: "rgb(255, 255, 255)",
	tags: {
		amber: "amber",
		blue: "blue",
		coral: "coral",
		cyan: "cyan",
		green: "green",
		lime: "lime",
		mauve: "mauve",
		neutral: "neutral",
	},
	text: "rgb(45, 45, 44)",
};

function makeStubCtx() {
	const fills: Array<{
		style: string;
		x: number;
		y: number;
		w: number;
		h: number;
	}> = [];
	const texts: Array<{ text: string; style: string; x: number; y: number }> =
		[];
	const ctx = {
		beginPath: () => {},
		fillRect: (x: number, y: number, w: number, h: number) => {
			fills.push({ h, style: ctx.fillStyle, w, x, y });
		},
		fillStyle: "",
		fillText: (text: string, x: number, y: number) => {
			texts.push({ style: ctx.fillStyle, text, x, y });
		},
		font: "",
		lineTo: () => {},
		lineWidth: 1,
		measureText: (t: string) => ({ width: t.length * 8 }),
		moveTo: () => {},
		restore: () => {},
		save: () => {},
		stroke: () => {},
		strokeStyle: "",
		textAlign: "left" as CanvasTextAlign,
		textBaseline: "top" as CanvasTextBaseline,
	};
	return {
		ctx: ctx as unknown as CanvasRenderingContext2D,
		fills,
		texts,
	};
}

function overlaps(a: PlacedEdgeLabel, b: PlacedEdgeLabel): boolean {
	return (
		a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
	);
}

describe("truncateEdgeLabel", () => {
	it("cuts at a word boundary to at most 32 characters", () => {
		expect(truncateEdgeLabel("Short echo")).toBe("Short echo");
		const long = "Two late-shift riders ask for the same bus";
		const cut = truncateEdgeLabel(long);
		expect(cut.length).toBeLessThanOrEqual(32);
		expect(cut).toBe("Two late-shift riders ask for");
	});
});

describe("drawEdgeLabels", () => {
	const positions = new Map<string, EdgePoint>([
		["a", { alpha: 1, x: -50, y: 0 }],
		["b", { alpha: 1, x: 50, y: 0 }],
	]);

	it("does not draw at the icon zoom tier", () => {
		const stub = makeStubCtx();
		const edges: HighlightEdge[] = [{ a: "a", b: "b", label: "Same topic" }];
		const placed = drawEdgeLabels(
			stub.ctx,
			edges,
			positions,
			{ k: 0.4, x: 400, y: 300 },
			{ h: 600, w: 800 },
			"icon",
			TOKENS,
		);
		expect(placed).toEqual([]);
		expect(stub.texts).toEqual([]);
	});

	it("moves overlapping labels down by their own height at most 4 times, skipping the 6th", () => {
		const stub = makeStubCtx();
		// Six identical midpoints: 1st at 0 moves, 2nd..5th at 1..4 moves, 6th skipped.
		const edges: HighlightEdge[] = Array.from({ length: 6 }, (_, i) => ({
			a: "a",
			b: "b",
			label: `Echo ${i + 1}`,
		}));

		const placed = drawEdgeLabels(
			stub.ctx,
			edges,
			positions,
			{ k: 1, x: 400, y: 300 },
			{ h: 600, w: 800 },
			"phrase",
			TOKENS,
		);

		expect(placed.length).toBe(5);
		expect(stub.fills.every((f) => f.style === TOKENS.surface)).toBe(true);
		expect(stub.texts.every((t) => t.style === TOKENS.text)).toBe(true);

		for (let i = 0; i < placed.length; i++) {
			for (let j = i + 1; j < placed.length; j++) {
				expect(overlaps(placed[i], placed[j])).toBe(false);
			}
			if (i > 0) {
				expect(placed[i].y - placed[i - 1].y).toBe(placed[i].h);
			}
		}
	});
});
