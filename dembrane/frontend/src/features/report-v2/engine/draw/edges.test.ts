import { describe, expect, it } from "vitest";
import type { LinkKind } from "../../contract/present-map.gen";
import { tinyArtifact } from "../../contract/tiny.gen";
import { buildIndex } from "../../model/index";
import type { EngineView } from "../../types";
import type { CanvasTokens } from "../tokens";
import { createEdgeBuckets, drawEdges, type EdgePoint, pairKey } from "./edges";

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

function makeStrokeRecordingCtx() {
	const strokes: Array<{
		style: string;
		lineWidth: number;
		alpha: number;
		dash: number[];
	}> = [];
	let currentDash: number[] = [];

	const ctx = {
		beginPath: () => {},
		globalAlpha: 1,
		lineTo: () => {},
		lineWidth: 1,
		moveTo: () => {},
		restore: () => {},
		save: () => {},
		scale: () => {},
		setLineDash: (d: number[]) => {
			currentDash = [...d];
		},
		stroke: () => {
			strokes.push({
				alpha: ctx.globalAlpha,
				dash: [...currentDash],
				lineWidth: ctx.lineWidth,
				style: ctx.strokeStyle,
			});
		},
		strokeStyle: "",
		translate: () => {},
	};

	return {
		ctx: ctx as unknown as CanvasRenderingContext2D,
		strokes,
	};
}

describe("drawEdges spotlit highlightEdges", () => {
	it("fills spotlit with only valid pairs in any view and draws tree pairs solid and non-tree pairs dashed", () => {
		const index = buildIndex(tinyArtifact);
		const treeEdge = index.popcornEdges[0];
		expect(treeEdge).toBeDefined();

		// Find a pair of Popcorns that is NOT a tree edge.
		const treeKeys = new Set(
			index.popcornEdges.map((e) =>
				e.a < e.b ? `${e.a}\0${e.b}` : `${e.b}\0${e.a}`,
			),
		);
		const popIds = [...index.popcorns.keys()];
		let nonTreePair: [string, string] | null = null;
		for (let i = 0; i < popIds.length && !nonTreePair; i++) {
			for (let j = i + 1; j < popIds.length; j++) {
				const a = popIds[i];
				const b = popIds[j];
				const key = a < b ? `${a}\0${b}` : `${b}\0${a}`;
				if (!treeKeys.has(key)) {
					nonTreePair = [a, b];
					break;
				}
			}
		}
		expect(nonTreePair).not.toBeNull();
		if (!nonTreePair) return;

		const positions = new Map<string, EdgePoint>();
		let x = -200;
		for (const id of popIds) {
			positions.set(id, { alpha: 1, x, y: 0 });
			x += 60;
		}
		// Mark one extra node hidden (alpha = 0) so an edge to it is invalid.
		positions.set("hidden-node", { alpha: 0, x: 0, y: 0 });

		const view: EngineView = {
			arrangeIds: null,
			belowHorizon: "dim",
			colorBy: "theme",
			entityMode: "popcorns",
			focusIds: null,
			highlightEdges: [
				{ a: treeEdge.a, b: treeEdge.b, label: "Tree link" },
				{ a: nonTreePair[0], b: nonTreePair[1], label: "Echo link" },
				{ a: popIds[0], b: "hidden-node", label: "Hidden" },
				{ a: popIds[0], b: "missing-node", label: "Missing" },
			],
			highlightIds: new Set(),
			matchIds: null,
			selectedId: null,
			spotlightIds: [],
			viewId: "themes",
		};

		const buckets = createEdgeBuckets();
		const { ctx, strokes } = makeStrokeRecordingCtx();
		const cam = { k: 0.5, x: 400, y: 300 };

		// edgesAlpha = 0 (non-tree view like themes): spotlit edges still draw!
		drawEdges(
			ctx,
			index.popcornEdges,
			positions,
			view,
			null,
			index,
			cam,
			{ h: 600, w: 800 },
			TOKENS,
			0,
			buckets,
		);

		expect(buckets.spotlit.length).toBe(2);
		expect(buckets.spotlit[0].tree).toBe(true);
		expect(buckets.spotlit[1].tree).toBe(false);

		expect(strokes.length).toBe(2);
		// Solid tree pair: tokens.action, 2 / k map width (2 px on screen), empty dash.
		expect(strokes[0].style).toBe(TOKENS.action);
		expect(strokes[0].lineWidth).toBeCloseTo(2 / cam.k, 5);
		expect(strokes[0].alpha).toBe(1);
		expect(strokes[0].dash).toEqual([]);

		// Dashed non-tree pair: [6 / k, 4 / k].
		expect(strokes[1].style).toBe(TOKENS.action);
		expect(strokes[1].lineWidth).toBeCloseTo(2 / cam.k, 5);
		expect(strokes[1].alpha).toBe(1);
		expect(strokes[1].dash).toEqual([6 / cam.k, 4 / cam.k]);
	});
});

describe("the kinds of a link", () => {
	const index = buildIndex(tinyArtifact);
	const edge = index.popcornEdges[0];
	const stage = { h: 600, w: 1200 };
	/** The strokes for one link between two cards `apart` pixels from centre to centre. */
	const strokes = (
		kind: LinkKind | undefined,
		{ apart = 800, k = 1, x = 0, selected = false } = {},
	) => {
		const buckets = createEdgeBuckets();
		drawEdges(
			makeStrokeRecordingCtx().ctx,
			[edge],
			new Map([
				[edge.a, { alpha: 1, x: 0, y: 0 }],
				[edge.b, { alpha: 1, x: apart / k, y: 0 }],
			]),
			{
				arrangeIds: null,
				belowHorizon: "dim",
				colorBy: "kind",
				entityMode: "popcorns",
				focusIds: null,
				highlightEdges: [],
				highlightIds: new Set(),
				linkKinds: kind && new Map([[pairKey(edge.b, edge.a), kind]]),
				matchIds: null,
				selectedId: selected ? edge.a : null,
				spotlightIds: [],
				viewId: "connections",
			},
			null,
			index,
			{ k, x, y: 300 },
			stage,
			TOKENS,
			1,
			buckets,
		);
		const list = selected ? buckets.selected : buckets.normal;
		// Back to pixels from the first card.
		return list.map(([a, b]) =>
			[a.x, a.y, b.x, b.y].map((v) => Math.round(v * k)),
		);
	};
	const plain = [[0, 0, 800, 0]];

	it("draws an unread link and a strong tie as the same plain line", () => {
		expect(strokes(undefined)).toEqual(plain);
		expect(strokes("strong")).toEqual(plain);
	});

	it("draws two rails for a duplicate, one short dash for a long shot and two ticks for opposites", () => {
		expect(strokes("duplicate")).toEqual([
			[0, -2, 800, -2],
			[0, 2, 800, 2],
		]);
		expect(strokes("long_shot")).toEqual([
			[0, 0, 390, 0],
			[396, 0, 404, 0],
			[410, 0, 800, 0],
		]);
		expect(strokes("negation")).toEqual([
			[0, 0, 397, 0],
			[397, -8, 397, 8],
			[403, -8, 403, 8],
			[403, 0, 800, 0],
		]);
	});

	it("keeps a mark the same size at every zoom, and when an end is selected", () => {
		expect(strokes("negation", { k: 0.4 })).toEqual(strokes("negation"));
		expect(strokes("negation", { selected: true })).toEqual(
			strokes("negation"),
		);
	});

	it("centres the mark on the part of the line that is on screen", () => {
		// The first card is 400 pixels off the left edge; its own box ends before that.
		const [, tick] = strokes("negation", { x: -400 });
		const middle = tick[0] + 3 - 400;
		expect(middle).toBeGreaterThan(0);
		expect(middle).toBeLessThan(400);
		expect(middle).not.toBe(0);
	});

	it("leaves the line plain when the cards leave no room for a mark", () => {
		expect(strokes("negation", { apart: 200 })).toEqual([[0, 0, 200, 0]]);
		expect(strokes("long_shot", { apart: 200 })).toEqual([[0, 0, 200, 0]]);
	});
});
