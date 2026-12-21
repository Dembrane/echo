// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { tinyArtifact } from "../contract/tiny.gen";
import { CARD_BOXES, computeLayouts } from "../layout/compute";
import { buildIndex } from "../model/index";
import type { EngineLabels, EngineView } from "../types";
import {
	DETAIL_K,
	easeCinematic,
	effectiveBounds,
	MORPH_NODE_MS,
	MORPH_STAGGER_MAX_MS,
	MORPH_TOTAL_MS,
	PHRASE_K,
	resolveChapterCamera,
	tierOf,
} from "./camera";
import { createEdgeBuckets, drawEdges, type EdgePoint } from "./draw/edges";
import {
	createNodeBuckets,
	type DrawnCard,
	drawNodes,
	type RenderNode,
} from "./draw/nodes";
import {
	FRAME_MS,
	INERTIA_DECAY,
	INERTIA_STOP,
	stepInertia,
	wheelZoomFactor,
} from "./gestures";
import {
	CanvasMapEngine,
	computeStaggers,
	createMapEngine,
	hitTestDrawn,
	sampleMorphNode,
} from "./MapEngine";
import { spotlightPlacements } from "./spotlight";
import { KindSpriteCache } from "./sprites";
import { readTokens } from "./tokens";

const stubLabels: EngineLabels = {
	counts: (p, c) => `${p} Popcorns · ${c} conversations`,
	group: (key) => (key === "_small" ? "Smaller groups" : "Not placed"),
	kind: (k) => k,
	notVerified: "Not verified",
	theme: (id) => id,
	timeBin: (key) => key,
	untitledConversation: (code) => `Conversation ${code}`,
};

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

function makeStubCtx(): CanvasRenderingContext2D {
	return {
		beginPath: vi.fn(),
		clip: vi.fn(),
		drawImage: vi.fn(),
		fillRect: vi.fn(),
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
		scale: vi.fn(),
		setLineDash: vi.fn(),
		setTransform: vi.fn(),
		stroke: vi.fn(),
		strokeRect: vi.fn(),
		strokeStyle: "",
		textAlign: "left",
		textBaseline: "top",
		translate: vi.fn(),
	} as unknown as CanvasRenderingContext2D;
}

describe("morph motion", () => {
	it("evaluates exact positions and alpha at t = 0, t = 0.5, and t = 1", () => {
		const from = { alpha: 1, x: 0, y: 100 };
		const to = { alpha: 0, x: 200, y: -100 };
		const stagger = 90;

		const at0 = sampleMorphNode(from, to, 0, stagger);
		expect(at0).toEqual(from);

		const atHalf = sampleMorphNode(
			from,
			to,
			stagger + MORPH_NODE_MS * 0.5,
			stagger,
		);
		const expectedEase = easeCinematic(0.5);
		expect(atHalf.x).toBeCloseTo(200 * expectedEase, 5);
		expect(atHalf.y).toBeCloseTo(100 - 200 * expectedEase, 5);
		expect(atHalf.alpha).toBeCloseTo(1 - expectedEase, 5);
		expect(atHalf.x).toBeGreaterThan(0);
		expect(atHalf.x).toBeLessThan(200);

		const at1 = sampleMorphNode(from, to, MORPH_TOTAL_MS, stagger);
		expect(at1).toEqual(to);
	});

	it("orders diagonal stagger delays by 0.72x + 0.28y in 0..180 ms", () => {
		const staggers = computeStaggers([
			{ id: "tl", x: -100, y: -100 },
			{ id: "mid", x: 0, y: 0 },
			{ id: "br", x: 100, y: 100 },
		]);
		expect(staggers.get("tl")).toBeCloseTo(0, 5);
		expect(staggers.get("mid")).toBeCloseTo(MORPH_STAGGER_MAX_MS * 0.5, 5);
		expect(staggers.get("br")).toBeCloseTo(MORPH_STAGGER_MAX_MS, 5);
	});
});

describe("hit testing", () => {
	it("walks drawn order backwards and picks the top card when cards overlap", () => {
		const drawn: DrawnCard[] = [
			{ h: 132, id: "bottom", type: "popcorn", w: 176, x: 0, y: 0 },
			{ h: 132, id: "middle", type: "popcorn", w: 176, x: 20, y: 10 },
			{ h: 132, id: "top", type: "popcorn", w: 176, x: 40, y: 20 },
		];

		expect(hitTestDrawn(drawn, 30, 15)).toBe("top");
		expect(hitTestDrawn(drawn, -55, 0)).toBe("middle");
		expect(hitTestDrawn(drawn, -80, -40)).toBe("bottom");
		expect(hitTestDrawn(drawn, 400, 400)).toBeNull();
	});

	it("returns a spotlit card at its enlarged drawn rectangle", () => {
		const idx = buildIndex(tinyArtifact);
		const pops = [...idx.popcorns.values()];
		const spotlit = pops[0];
		const neighbour = pops[1];

		const renderNodes = new Map<string, RenderNode>([
			[
				spotlit.id,
				{ alpha: 1, below: false, id: spotlit.id, type: "popcorn", x: 0, y: 0 },
			],
			[
				neighbour.id,
				{
					alpha: 1,
					below: false,
					id: neighbour.id,
					type: "popcorn",
					x: 150,
					y: 0,
				},
			],
		]);

		const scale = 2.0;
		const placements = spotlightPlacements(
			renderNodes,
			[spotlit.id],
			CARD_BOXES,
			scale,
		);
		const p = placements.get(spotlit.id);
		expect(p).toBeDefined();
		if (!p) return;

		const view = makeView({
			focusIds: new Set([spotlit.id]),
			spotlightIds: [spotlit.id],
		});

		const drawn: DrawnCard[] = [];
		drawNodes(
			makeStubCtx(),
			renderNodes.values(),
			view,
			null,
			idx,
			stubLabels,
			{ k: 0.5, x: 400, y: 300 },
			{ h: 600, w: 800 },
			"icon",
			CARD_BOXES,
			readTokens(null),
			new KindSpriteCache(),
			new Map(),
			createNodeBuckets(),
			drawn,
			null,
			placements,
		);

		const probeX = p.x + CARD_BOXES.popcorn.w * 0.75;
		const probeY = p.y;
		expect(hitTestDrawn(drawn, probeX, probeY)).toBe(spotlit.id);
	});
});

describe("belowHorizon hide and highlightEdges camera fits", () => {
	it("excludes below-horizon nodes from effectiveBounds, fit_all, hit test, and positions()", () => {
		const idx = buildIndex(tinyArtifact);
		const layouts = computeLayouts(idx, CARD_BOXES);
		const laid = layouts.get("tension_1d")?.popcorns;
		expect(laid).toBeDefined();
		if (!laid) return;

		// tiny-pop-203 is below the horizon in tinyArtifact's tension_1d view.
		const belowNode = laid.nodes.get("tiny-pop-203");
		expect(belowNode?.below).toBe(true);

		const fullBounds = effectiveBounds(laid, CARD_BOXES, false);
		const hiddenBounds = effectiveBounds(laid, CARD_BOXES, true);
		expect(hiddenBounds.maxY).toBeLessThan(fullBounds.maxY);

		const stage = { h: 600, w: 900 };
		const camDim = resolveChapterCamera(
			{ type: "fit_all" },
			makeView({ belowHorizon: "dim", viewId: "tension_1d" }),
			laid,
			idx,
			stage,
			CARD_BOXES,
		);
		const camHide = resolveChapterCamera(
			{ type: "fit_all" },
			makeView({ belowHorizon: "hide", viewId: "tension_1d" }),
			laid,
			idx,
			stage,
			CARD_BOXES,
		);
		expect(camHide.k).toBeGreaterThanOrEqual(camDim.k);
		expect(camHide.y).not.toBeCloseTo(camDim.y, 1);

		// Verify engine.positions() omits below-horizon nodes when belowHorizon is "hide".
		const engine = createMapEngine();
		const canvas = document.createElement("canvas");
		const iconHost = document.createElement("div");
		engine.mount(canvas, iconHost);
		engine.setData(idx, layouts, stubLabels);
		engine.setView(makeView({ belowHorizon: "hide", viewId: "tension_1d" }), {
			animate: false,
			camera: { type: "fit_all" },
		});
		expect(engine.positions().has("tiny-pop-203")).toBe(false);
		expect(engine.positions().size).toBe(idx.popcorns.size - 1);

		// Verify drawNodes with belowHorizon: "hide" excludes tiny-pop-203 from hitTestDrawn.
		const drawn: DrawnCard[] = [];
		const renderNodes: RenderNode[] = [...laid.nodes.values()]
			.filter((n) => n.shown)
			.map((n) => ({
				alpha: 1,
				below: Boolean(n.below),
				id: n.id,
				type: n.type,
				x: n.x,
				y: n.y,
			}));
		drawNodes(
			makeStubCtx(),
			renderNodes,
			makeView({ belowHorizon: "hide", viewId: "tension_1d" }),
			null,
			idx,
			stubLabels,
			camDim,
			stage,
			"phrase",
			CARD_BOXES,
			readTokens(null),
			new KindSpriteCache(),
			new Map(),
			createNodeBuckets(),
			drawn,
			null,
		);
		if (belowNode) {
			expect(hitTestDrawn(drawn, belowNode.x, belowNode.y)).toBeNull();
		}

		engine.destroy();
	});

	it("includes highlightEdges ends in fit_focus camera framing", () => {
		const idx = buildIndex(tinyArtifact);
		const layouts = computeLayouts(idx, CARD_BOXES);
		const laid = layouts.get("mst")?.popcorns;
		expect(laid).toBeDefined();
		if (!laid) return;

		const pops = [...idx.popcorns.keys()];
		const stage = { h: 600, w: 900 };
		const camOne = resolveChapterCamera(
			{ type: "fit_focus" },
			makeView({ focusIds: new Set([pops[0]]) }),
			laid,
			idx,
			stage,
			CARD_BOXES,
		);
		const camWithEdge = resolveChapterCamera(
			{ type: "fit_focus" },
			makeView({
				focusIds: new Set([pops[0]]),
				highlightEdges: [{ a: pops[0], b: pops[pops.length - 1], label: null }],
			}),
			laid,
			idx,
			stage,
			CARD_BOXES,
		);
		// Adding a second distant node via highlightEdges changes the fit_focus camera.
		expect(
			camWithEdge.x !== camOne.x ||
				camWithEdge.y !== camOne.y ||
				camWithEdge.k !== camOne.k,
		).toBe(true);
	});
});

describe("tierOf hysteresis", () => {
	it("reuses card camera tierOf with 0.05 hysteresis around phrase and detail thresholds", () => {
		expect(tierOf(0.5)).toBe("icon");
		expect(tierOf(1.0)).toBe("phrase");
		expect(tierOf(1.8)).toBe("detail");

		expect(tierOf(PHRASE_K + 0.03, "icon")).toBe("icon");
		expect(tierOf(PHRASE_K + 0.06, "icon")).toBe("phrase");
		expect(tierOf(PHRASE_K - 0.03, "phrase")).toBe("phrase");
		expect(tierOf(PHRASE_K - 0.06, "phrase")).toBe("icon");

		expect(tierOf(DETAIL_K + 0.03, "phrase")).toBe("phrase");
		expect(tierOf(DETAIL_K + 0.06, "phrase")).toBe("detail");
		expect(tierOf(DETAIL_K - 0.03, "detail")).toBe("detail");
		expect(tierOf(DETAIL_K - 0.06, "detail")).toBe("phrase");
	});
});

describe("gesture inertia decay and wheel zoom", () => {
	it("decays velocity by 0.9^(dt/16.667) and stops below 0.25 px/frame", () => {
		const oneFrame = stepInertia(10, 0, FRAME_MS);
		expect(oneFrame.active).toBe(true);
		expect(oneFrame.dx).toBeCloseTo(10, 5);
		expect(oneFrame.vx).toBeCloseTo(10 * INERTIA_DECAY, 5);

		const twoFrames = stepInertia(10, 0, FRAME_MS * 2);
		expect(twoFrames.vx).toBeCloseTo(10 * INERTIA_DECAY ** 2, 5);

		let vx = 8;
		let vy = -6;
		let steps = 0;
		while (steps < 200) {
			const next = stepInertia(vx, vy, FRAME_MS);
			steps++;
			if (!next.active) {
				expect(next.vx).toBe(0);
				expect(next.vy).toBe(0);
				break;
			}
			vx = next.vx;
			vy = next.vy;
		}
		expect(steps).toBeGreaterThan(20);
		expect(steps).toBeLessThan(60);

		const tiny = stepInertia(INERTIA_STOP * 0.5, 0, FRAME_MS);
		expect(tiny.active).toBe(false);
		expect(tiny.vx).toBe(0);
	});

	it("scales wheel zoom exponentially with higher sensitivity for ctrlKey pinch", () => {
		expect(wheelZoomFactor(-100, false)).toBeCloseTo(Math.exp(0.22), 6);
		expect(wheelZoomFactor(-100, true)).toBeCloseTo(Math.exp(0.8), 6);
		expect(wheelZoomFactor(100, false)).toBeLessThan(1);
	});
});

describe("Both mode tether edges", () => {
	it("draws Popcorn-to-Conversation tethers instead of tree edges and emphasises hovered nodes", () => {
		const idx = buildIndex(tinyArtifact);
		const positions = new Map<string, EdgePoint>();
		let x = 0;
		for (const conv of idx.conversations.values()) {
			positions.set(conv.id, { alpha: 1, x, y: -80 });
			x += 120;
		}
		x = 0;
		for (const pop of idx.popcorns.values()) {
			positions.set(pop.id, { alpha: 1, x, y: 80 });
			x += 60;
		}

		const firstConv = [...idx.conversations.values()][0];
		const convMemberCount = (idx.conversationMembers.get(firstConv.id) ?? [])
			.length;
		const buckets = createEdgeBuckets();
		const view = makeView({
			colorBy: "conversation",
			entityMode: "both",
		});

		drawEdges(
			makeStubCtx(),
			[],
			positions,
			view,
			firstConv.id,
			idx,
			{ k: 1, x: 400, y: 300 },
			{ h: 800, w: 1200 },
			readTokens(null),
			1,
			buckets,
		);

		expect(buckets.selected.length).toBe(convMemberCount);
		expect(buckets.normal.length).toBe(idx.popcorns.size - convMemberCount);
	});
});

describe("CanvasMapEngine in jsdom", () => {
	it("scales the room's labels while keeping the full projection resolution", () => {
		const index = buildIndex(tinyArtifact);
		const layouts = computeLayouts(index);
		const measure = (
			width: number,
			height: number,
			projector: boolean,
			move = false,
		) => {
			const canvas = document.createElement("canvas");
			const bounds = vi
				.spyOn(canvas, "getBoundingClientRect")
				.mockReturnValue(new DOMRect(0, 0, width, height));
			if (move) bounds.mockReturnValueOnce(new DOMRect(0, 0, 390, 350));
			const engine = createMapEngine(undefined, projector);
			let zoom = 0;
			engine.on("camera", ({ k }) => {
				zoom = k;
			});
			engine.mount(canvas, document.createElement("div"));
			engine.setData(index, layouts, stubLabels);
			engine.setView(makeView({ refitOnResize: !projector }), {
				animate: false,
				camera: { type: "fit_all" },
			});
			if (move) engine.resize();
			engine.destroy();
			expect(canvas.width).toBe(width * window.devicePixelRatio);
			expect(canvas.height).toBe(height * window.devicePixelRatio);
			expect(zoom).toBeGreaterThan(0);
			return zoom;
		};
		const laptop = measure(840, 480, false);
		expect(measure(1680, 960, true)).toBeCloseTo(laptop);
		expect(measure(1680, 960, true, true)).toBeCloseTo(laptop);
		expect(measure(840, 480, false, true)).toBeCloseTo(laptop);
		expect(measure(1680, 960, false)).toBeGreaterThan(laptop);
		expect(measure(400, 540, true)).toBeCloseTo(measure(400, 540, false));
	});

	it("follows a manual camera in map space and can return to the whole map", () => {
		const engine = createMapEngine();
		engine.mount(
			document.createElement("canvas"),
			document.createElement("div"),
		);
		const index = buildIndex(tinyArtifact);
		engine.setData(index, computeLayouts(index), stubLabels);
		const view = makeView();
		engine.setView(view, {
			animate: false,
			camera: { type: "manual", x: 530, y: 260, zoom: 1 },
		});
		const position = engine.readingPosition?.();
		expect(position?.moving).toBe(false);
		expect(position?.camera.type).toBe("manual");
		if (position?.camera.type === "manual") {
			expect(position.camera.x).toBeCloseTo(530);
			expect(position.camera.y).toBeCloseTo(260);
			expect(position.camera.zoom).toBeCloseTo(1);
		}
		engine.fitAll(false);
		expect(engine.readingPosition?.()?.camera).toEqual({ type: "fit_all" });
		engine.destroy();
	});

	it("constructs, mounts, transitions views, arranges matches, emits camera events, and destroys without throwing", () => {
		const engine = createMapEngine();
		expect(engine).toBeInstanceOf(CanvasMapEngine);

		const canvas = document.createElement("canvas");
		const iconHost = document.createElement("div");
		document.body.appendChild(canvas);
		document.body.appendChild(iconHost);

		const onCamera = vi.fn();
		const onSelect = vi.fn();
		const unsubCam = engine.on("camera", onCamera);
		const unsubSel = engine.on("select", onSelect);

		expect(() => engine.mount(canvas, iconHost)).not.toThrow();

		const idx = buildIndex(tinyArtifact);
		const layouts = computeLayouts(idx);
		engine.setData(idx, layouts, stubLabels);

		const view = makeView();
		engine.setView(view, { animate: false, camera: { type: "fit_all" } });
		expect(engine.positions().size).toBe(idx.popcorns.size);
		expect(onCamera).toHaveBeenCalled();

		const firstPopId = [...idx.popcorns.keys()][0];
		engine.setExternalHover(firstPopId);
		engine.setExternalHover(null);
		expect(onSelect).not.toHaveBeenCalled();

		const picked = new Set([...idx.popcorns.keys()].slice(0, 3));
		engine.setView({ ...view, arrangeIds: picked }, { animate: false });
		expect(engine.positions().size).toBe(3);

		engine.setView({ ...view, arrangeIds: null }, { animate: false });
		expect(engine.positions().size).toBe(idx.popcorns.size);

		engine.setView(
			{ ...view, entityMode: "conversations" },
			{ animate: false },
		);
		expect(engine.positions().size).toBe(idx.conversations.size);

		expect(() => engine.zoomBy(1.25)).not.toThrow();
		expect(() => engine.fitAll(false)).not.toThrow();
		expect(() => engine.resize()).not.toThrow();
		expect(() => engine.refreshTokens()).not.toThrow();

		unsubCam();
		unsubSel();
		engine.destroy();
		canvas.remove();
		iconHost.remove();
	});

	it("queues one frame at a time while a camera tween runs", () => {
		const queue: FrameRequestCallback[] = [];
		vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
			queue.push(cb);
			return queue.length;
		});
		vi.stubGlobal("cancelAnimationFrame", () => {});
		const runFrame = (ts: number) => {
			for (const cb of queue.splice(0)) cb(ts);
		};

		const engine = createMapEngine();
		const canvas = document.createElement("canvas");
		const iconHost = document.createElement("div");
		engine.mount(canvas, iconHost);
		const idx = buildIndex(tinyArtifact);
		engine.setData(idx, computeLayouts(idx), stubLabels);
		engine.setView(makeView(), {
			animate: false,
			camera: { type: "fit_all" },
		});
		runFrame(performance.now());

		engine.zoomBy(1.3);
		const start = performance.now();
		for (let i = 1; i <= 6; i++) {
			runFrame(start + i * 16);
			expect(queue.length).toBeLessThanOrEqual(1);
		}

		engine.destroy();
		vi.unstubAllGlobals();
	});
});
