// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	RECEIPT_KINDS,
	type ReportV2Artifact,
	THEME_COLOR_TOKENS,
} from "../../contract/contract.gen";
import { tinyArtifact } from "../../contract/tiny.gen";
import { CARD_BOXES } from "../../layout/compute";
import { buildIndex } from "../../model/index";
import type { ColorBy, EngineLabels, EngineView } from "../../types";
import { MARKER_TEXT_MIN_PX } from "../camera";
import { KindSpriteCache } from "../sprites";
import { type CanvasTokens, mixColor } from "../tokens";
import {
	buildConversationTints,
	CARD_ICON_MIN_PX,
	CARD_TITLE_MIN_PX,
	CardBitmapCache,
	cardBitmapKey,
	cardContent,
	createNodeBuckets,
	type DrawnCard,
	drawNodes,
	type RenderNode,
	wrapTextCached,
} from "./nodes";

const stubLabels: EngineLabels = {
	counts: (p, c) => `${p} Popcorns · ${c} conversations`,
	group: (key) => (key === "_small" ? "Smaller groups" : "Not placed"),
	kind: (k) => k,
	notVerified: "Not verified",
	theme: (id) => id,
	timeBin: (key) => key,
	untitledConversation: (code) => `Conversation ${code}`,
};

const stubTokens: CanvasTokens = {
	action: "rgb(41, 87, 223)",
	actionTint: "rgb(233, 241, 255)",
	background: "rgb(246, 244, 241)",
	controlRule: "rgb(220, 218, 215)",
	fontFamily: "sans-serif",
	muted: "rgb(95, 100, 111)",
	quiet: "rgb(230, 227, 223)",
	surface: "rgb(255, 255, 255)",
	tags: {
		amber: "rgb(250, 232, 195)",
		blue: "rgb(214, 228, 255)",
		coral: "rgb(250, 214, 214)",
		cyan: "rgb(206, 240, 245)",
		green: "rgb(212, 240, 220)",
		lime: "rgb(232, 245, 200)",
		mauve: "rgb(235, 220, 248)",
		neutral: "rgb(235, 233, 230)",
	},
	text: "rgb(45, 45, 44)",
};

function createRecordingContext() {
	const fills: Array<{ alpha: number; style: string; w: number; h: number }> =
		[];
	const strokes: Array<{ style: string; lineWidth: number }> = [];
	const ctx = {
		arc: vi.fn(),
		beginPath: vi.fn(),
		clip: vi.fn(),
		drawImage: vi.fn(),
		fill: vi.fn(),
		fillRect(
			this: { globalAlpha: number; fillStyle: string },
			_x: number,
			_y: number,
			w: number,
			h: number,
		) {
			fills.push({ alpha: this.globalAlpha, h, style: this.fillStyle, w });
		},
		fillStyle: "",
		fillText: vi.fn(),
		font: "",
		globalAlpha: 1,
		lineTo: vi.fn(),
		lineWidth: 1,
		measureText: (t: string) => ({ width: t.length * 7 }),
		moveTo: vi.fn(),
		rect: vi.fn(),
		restore: vi.fn(),
		save: vi.fn(),
		setLineDash: vi.fn(),
		stroke: vi.fn(),
		strokeRect(this: { strokeStyle: string; lineWidth: number }) {
			strokes.push({ lineWidth: this.lineWidth, style: this.strokeStyle });
		},
		strokeStyle: "",
		textAlign: "left",
		textBaseline: "top",
	};
	return {
		ctx: ctx as unknown as CanvasRenderingContext2D,
		fills,
		strokes,
	};
}

function makeView(overrides: Partial<EngineView> = {}): EngineView {
	return {
		arrangeIds: null,
		belowHorizon: "dim",
		colorBy: "theme",
		entityMode: "popcorns",
		focusIds: null,
		highlightEdges: [],
		highlightIds: new Set(),
		matchIds: null,
		selectedId: null,
		spotlightIds: [],
		viewId: "mst",
		...overrides,
	};
}

describe("moving map cards", () => {
	const index = buildIndex(tinyArtifact);
	const point = [...index.popcorns.values()][0];
	const conversation = [...index.conversations.values()][0];
	const sprite = document.createElement("canvas");
	const draw = (node: RenderNode, k: number) => {
		const { ctx, fills } = createRecordingContext();
		const sprites = new KindSpriteCache();
		const kind = vi.spyOn(sprites, "get").mockReturnValue(sprite);
		const named = vi.spyOn(sprites, "getNamed").mockReturnValue(sprite);
		drawNodes(
			ctx,
			[node],
			{ ...makeView({ colorBy: "kind" }), markerFloor: 10 },
			null,
			index,
			stubLabels,
			{ k, x: 200, y: 200 },
			{ h: 400, w: 400 },
			"phrase",
			CARD_BOXES,
			stubTokens,
			sprites,
			new Map(),
			createNodeBuckets(),
			[],
		);
		const text = vi
			.mocked(ctx.fillText)
			.mock.calls.map(([phrase]) => phrase)
			.join(" ");
		return { ctx, fills, kind, named, text };
	};
	const node: RenderNode = {
		alpha: 1,
		below: false,
		id: point.id,
		type: "popcorn",
		x: 0,
		y: 0,
	};
	it("turns the kind icon into the same phrase and colour as a full point", () => {
		const dot = draw(node, 0.12);
		expect(dot.kind).toHaveBeenCalledWith(point.kind);
		expect(dot.ctx.drawImage).toHaveBeenCalled();
		expect(dot.text).toBe("");
		const compact = draw(node, 0.55);
		expect(compact.text).not.toBe("");
		expect(compact.fills[0].style).toBe(dot.ctx.fillStyle);
		expect(compact.ctx.arc).not.toHaveBeenCalled();
	});
	it("uses a chat icon until the title fits on a conversation note", () => {
		const conv = {
			...node,
			id: conversation.id,
			type: "conversation" as const,
		};
		const dot = draw(conv, 0.4);
		expect(dot.named).toHaveBeenCalledWith("conversation");
		expect(dot.text).toBe("");
		expect(draw(conv, 1).text).toContain(conversation.code);
	});
	it("renders private claims on their own terms without borrowing a participant's attribution", () => {
		const claim: RenderNode = {
			...node,
			note: {
				icon: "claim",
				id: node.id,
				label: "Claim",
				phrase: "The last bus leaves at ten.",
				tint: "mauve",
			},
		};
		expect(draw(claim, 0.2).named).toHaveBeenCalledWith("claim");
		const full = draw(claim, 1);
		expect(full.text).toContain("The last bus leaves at ten.");
		expect(full.text).toContain("Claim");
		expect(full.text).not.toContain(point.code);
		expect(full.fills[0].style).toBe(stubTokens.tags.mauve);
	});
});

describe("conversation summaries", () => {
	it("keeps list items on separate lines and signals a clipped summary", () => {
		const { ctx } = createRecordingContext();
		const wrap = (lines: number) =>
			wrapTextCached(
				ctx,
				"- More seats.\r\n\n- A shelter.",
				400,
				lines,
				"c1",
				"summary",
				14,
				new Map(),
			);
		expect(wrap(3)).toEqual(["- More seats.", "- A shelter."]);
		expect(wrap(2)).toEqual(["- More seats.", "- A shelter."]);
		expect(wrap(1)).toEqual(["- More seats..."]);
	});
});

describe("CardBitmapCache", () => {
	afterEach(() => vi.restoreAllMocks());

	it("reuses a bitmap near its zoom, redraws past the tolerance, and evicts the oldest over budget", () => {
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
			setTransform: () => {},
		} as unknown as CanvasRenderingContext2D);
		const paint = vi.fn();
		const cache = new CardBitmapCache(2500);

		const a = cache.build("a|phrase|lit|theme|1.0", 1, 40, 30, paint);
		expect(a).not.toBeNull();
		expect(paint).toHaveBeenCalledTimes(1);
		expect(cache.get("a|phrase|lit|theme|1.0", 1.005)).toBe(a);
		expect(cache.get("a|phrase|lit|theme|1.0", 1.05)).toBeNull();

		cache.build("b|phrase|lit|theme|1.0", 1, 40, 30, paint);
		expect(cache.get("b|phrase|lit|theme|1.0", 1)).not.toBeNull();
		cache.get("a|phrase|lit|theme|1.0", 1);
		cache.build("c|phrase|lit|theme|1.0", 1, 40, 30, paint);
		expect(cache.get("b|phrase|lit|theme|1.0", 1)).toBeNull();
		expect(cache.get("a|phrase|lit|theme|1.0", 1)).not.toBeNull();
	});

	it("draws nothing without a 2D context, so callers fall back to direct drawing", () => {
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
		const paint = vi.fn();
		expect(
			new CardBitmapCache().build("a|icon|lit|theme|1.0", 1, 10, 10, paint),
		).toBeNull();
		expect(paint).not.toHaveBeenCalled();
	});
});

describe("cardBitmapKey and buildConversationTints", () => {
	it("distinguishes tier, dimmed state, colour mode, and scale bucket", () => {
		expect(cardBitmapKey("p1", "phrase", "lit", "theme", 1)).toBe(
			"p1|phrase|lit|theme|1.0",
		);
		expect(cardBitmapKey("p1", "phrase", "dim", "theme", 1)).toBe(
			"p1|phrase|dim|theme|1.0",
		);
		expect(cardBitmapKey("p1", "phrase", "lit", "category:m2", 1.8)).toBe(
			"p1|phrase|lit|category:m2|1.8",
		);
	});

	it("builds a tint per conversation using the theme tag tokens", () => {
		const index = buildIndex(tinyArtifact);
		const tints = buildConversationTints(index, stubTokens);
		expect(tints.size).toBe(index.conversations.size);
		for (const tint of tints.values()) {
			expect(tint.length).toBeGreaterThan(0);
		}
	});
});

describe("drawNodes opaque dimmed cards, colorBy, belowHorizon, and prominent edge ends", () => {
	it("draws dimmed card rectangles opaque with pre-blended fill and gives matches no outline", () => {
		const index = buildIndex(tinyArtifact);
		const pops = [...index.popcorns.values()];
		const matchedPop = pops[0];
		const dimmedPop = pops[1];

		const renderNodes: RenderNode[] = [
			{
				alpha: 1,
				below: false,
				id: matchedPop.id,
				type: "popcorn",
				x: 0,
				y: 0,
			},
			{
				alpha: 1,
				below: false,
				id: dimmedPop.id,
				type: "popcorn",
				x: 240,
				y: 0,
			},
		];

		const { ctx, fills, strokes } = createRecordingContext();
		const drawn: DrawnCard[] = [];
		drawNodes(
			ctx,
			renderNodes,
			makeView({ matchIds: new Set([matchedPop.id]) }),
			null,
			index,
			stubLabels,
			{ k: 1, x: 400, y: 300 },
			{ h: 600, w: 800 },
			"phrase",
			CARD_BOXES,
			stubTokens,
			new KindSpriteCache(),
			new Map(),
			createNodeBuckets(),
			drawn,
			null,
		);

		const dimmedTheme = index.themes.get(dimmedPop.themeId ?? "");
		expect(dimmedTheme).toBeDefined();
		if (!dimmedTheme) return;
		const expectedDimFill = mixColor(
			stubTokens.tags[dimmedTheme.colorToken],
			stubTokens.background,
			0.16,
		);
		expect(fills[0].alpha).toBe(1);
		expect(fills[0].style).toBe(expectedDimFill);
		expect(strokes).toEqual([]);
	});

	it("picks the right fill token for colorBy kind, category:<id> (including unassigned neutral), and none", () => {
		const clone: ReportV2Artifact = structuredClone(tinyArtifact);
		clone.measures.push({
			assignments: {
				"tiny-conv-01": "b1",
				"tiny-conv-02": null,
				"tiny-conv-03": null,
				"tiny-pop-101": "b2",
				"tiny-pop-102": null,
				"tiny-pop-103": "b1",
				"tiny-pop-201": "b3",
				"tiny-pop-202": null,
				"tiny-pop-203": null,
				"tiny-pop-301": null,
				"tiny-pop-302": null,
			},
			buckets: [
				{ description: "A", id: "b1", label: "First" },
				{ description: "B", id: "b2", label: "Second" },
				{ description: "C", id: "b3", label: "Third" },
			],
			id: "m2",
			title: "Topic",
			type: "categories",
		});
		const index = buildIndex(clone);
		const assignedPop = clone.popcorns[0]; // tiny-pop-101 -> b2 (index 1)
		const unassignedPop = clone.popcorns[1]; // tiny-pop-102 -> null

		const drawWithColorBy = (id: string, colorBy: ColorBy) => {
			const { ctx, fills } = createRecordingContext();
			const drawn: DrawnCard[] = [];
			drawNodes(
				ctx,
				[{ alpha: 1, below: false, id, type: "popcorn", x: 0, y: 0 }],
				makeView({ colorBy }),
				null,
				index,
				stubLabels,
				{ k: 1, x: 400, y: 300 },
				{ h: 600, w: 800 },
				"phrase",
				CARD_BOXES,
				stubTokens,
				new KindSpriteCache(),
				new Map(),
				createNodeBuckets(),
				drawn,
				null,
			);
			return fills[0]?.style;
		};

		const expectedKindToken =
			THEME_COLOR_TOKENS[RECEIPT_KINDS.indexOf(assignedPop.kind) % 7];
		expect(drawWithColorBy(assignedPop.id, "kind")).toBe(
			stubTokens.tags[expectedKindToken],
		);
		expect(drawWithColorBy(assignedPop.id, "category:m2")).toBe(
			stubTokens.tags[THEME_COLOR_TOKENS[1]],
		);
		expect(drawWithColorBy(unassignedPop.id, "category:m2")).toBe(
			stubTokens.tags.neutral,
		);
		expect(drawWithColorBy(assignedPop.id, "none")).toBe(stubTokens.surface);
	});

	it("skips below-horizon nodes when belowHorizon is hide and keeps highlightEdges ends undimmed", () => {
		const index = buildIndex(tinyArtifact);
		const pops = [...index.popcorns.values()];
		const renderNodes: RenderNode[] = [
			{
				alpha: 1,
				below: false,
				id: pops[0].id,
				type: "popcorn",
				x: -200,
				y: 0,
			},
			{ alpha: 1, below: false, id: pops[1].id, type: "popcorn", x: 0, y: 0 },
			{ alpha: 1, below: true, id: pops[2].id, type: "popcorn", x: 200, y: 0 },
		];

		const { ctx } = createRecordingContext();
		const drawn: DrawnCard[] = [];
		const buckets = createNodeBuckets();
		drawNodes(
			ctx,
			renderNodes,
			makeView({
				belowHorizon: "hide",
				focusIds: new Set([pops[0].id]),
				highlightEdges: [{ a: pops[0].id, b: pops[1].id, label: "Link" }],
			}),
			null,
			index,
			stubLabels,
			{ k: 1, x: 400, y: 300 },
			{ h: 600, w: 800 },
			"phrase",
			CARD_BOXES,
			stubTokens,
			new KindSpriteCache(),
			new Map(),
			buckets,
			drawn,
			null,
		);

		// Below-horizon node is excluded from drawn cards (so it is not drawn and cannot be hit).
		expect(drawn.map((d) => d.id)).not.toContain(pops[2].id);
		// Both pops[0] and pops[1] (the edge end) sit in normal, NOT dimmed.
		expect(buckets.dimmed).toEqual([]);
		expect(buckets.normal.map((n) => n.id)).toEqual([pops[0].id, pops[1].id]);
	});
});

describe("zoom bands", () => {
	it("shows a block, then the icon, then the title, by the card's width on screen", () => {
		expect(cardContent("icon", CARD_ICON_MIN_PX - 1)).toBe("block");
		expect(cardContent("phrase", CARD_ICON_MIN_PX)).toBe("icon");
		expect(cardContent("phrase", CARD_TITLE_MIN_PX - 1)).toBe("icon");
		expect(cardContent("icon", CARD_TITLE_MIN_PX)).toBe("phrase");
		expect(cardContent("detail", CARD_TITLE_MIN_PX)).toBe("detail");
	});

	it("shows a phrase at half zoom when the view opts into compact points", () => {
		expect(MARKER_TEXT_MIN_PX).toBe(CARD_BOXES.popcorn.w / 2);
		expect(cardContent("icon", MARKER_TEXT_MIN_PX, true)).toBe("compact");
		expect(cardContent("icon", MARKER_TEXT_MIN_PX)).toBe("icon");
		expect(cardContent("icon", CARD_TITLE_MIN_PX, true)).toBe("phrase");
	});

	it("draws a long phrase whole at the title band, and never the quote", () => {
		const clone: ReportV2Artifact = structuredClone(tinyArtifact);
		const pop = clone.popcorns[0];
		pop.phrase =
			"A phrase as long as the longest ones in a real report runs to well over a hundred characters in all";
		pop.quote = "QUOTE TEXT";
		const index = buildIndex(clone);
		for (const k of [CARD_TITLE_MIN_PX / CARD_BOXES.popcorn.w, 1.6, 2.4]) {
			const { ctx } = createRecordingContext();
			drawNodes(
				ctx,
				[{ alpha: 1, below: false, id: pop.id, type: "popcorn", x: 0, y: 0 }],
				makeView(),
				null,
				index,
				stubLabels,
				{ k, x: 400, y: 300 },
				{ h: 600, w: 800 },
				k >= 1.5 ? "detail" : "phrase",
				CARD_BOXES,
				stubTokens,
				new KindSpriteCache(),
				new Map(),
				createNodeBuckets(),
				[],
				null,
			);
			const texts = vi
				.mocked(ctx.fillText)
				.mock.calls.map((call) => String(call[0]));
			expect(texts.join(" ")).toContain(pop.phrase);
			expect(texts.some((t) => t.includes("QUOTE"))).toBe(false);
		}
	});
});

describe("a selected Popcorn's links", () => {
	it("draws links faintly, between the lit and the dimmed cards", () => {
		const index = buildIndex(tinyArtifact);
		const [a, b, c] = [...index.popcorns.values()];
		const buckets = createNodeBuckets();
		drawNodes(
			createRecordingContext().ctx,
			[a, b, c].map((p, i) => ({
				alpha: 1,
				below: false,
				id: p.id,
				type: "popcorn" as const,
				x: i * 240 - 240,
				y: 0,
			})),
			makeView({ highlightIds: new Set([a.id]), linkedIds: new Set([b.id]) }),
			null,
			index,
			stubLabels,
			{ k: 1, x: 400, y: 300 },
			{ h: 600, w: 800 },
			"phrase",
			CARD_BOXES,
			stubTokens,
			new KindSpriteCache(),
			new Map(),
			buckets,
			[],
			null,
		);
		expect(buckets.normal.map((n) => n.id)).toEqual([a.id]);
		expect(buckets.faint.map((n) => n.id)).toEqual([b.id]);
		expect(buckets.dimmed.map((n) => n.id)).toEqual([c.id]);
	});
});
