import { arrangeMatches } from "../layout/arrange";
import { CARD_BOXES, type CardBoxes, hideTypes } from "../layout/compute";
import type {
	DisplayCamera,
	EngineLabels,
	EngineView,
	Guide,
	LaidOut,
	Layouts,
	MapEngine,
	MapIndex,
	NodeType,
	SpotlightPlacement,
} from "../types";
import {
	CAMERA_FOCUS_MS,
	CAMERA_LAYOUT_MS,
	CAMERA_ZOOM_STEP_MS,
	type Camera,
	easeCinematic,
	fitLayout,
	interpolate,
	MARKER_TEXT_MIN_PX,
	MAX_K,
	MORPH_NODE_MS,
	MORPH_STAGGER_MAX_MS,
	MORPH_TOTAL_MS,
	prefersReducedMotion,
	resolveChapterCamera,
	type Size,
	type Tier,
	tierOf,
	zoomAround,
	zoomRange,
} from "./camera";
import { type Caption, captionAt, drawCaptions } from "./draw/captions";
import { drawEdgeLabels } from "./draw/edgeLabels";
import { createEdgeBuckets, drawEdges, type EdgePoint } from "./draw/edges";
import { activeLink, drawGraphLabels, drawLinks, linkAt } from "./draw/graph";
import { drawGuides } from "./draw/guides";
import {
	buildConversationTints,
	CardBitmapCache,
	createNodeBuckets,
	type DrawnCard,
	drawNodes,
	type RenderNode,
	type TextWrapCache,
} from "./draw/nodes";
import { attachGestures, stepInertia } from "./gestures";
import {
	collectSpotlightIds,
	displaceNeighbours,
	quantiseSpotlightScale,
	spotlightPlacements,
} from "./spotlight";
import { KindSpriteCache } from "./sprites";
import { type CanvasTokens, readTokens, watchColorScheme } from "./tokens";

export interface MorphEndpoint {
	x: number;
	y: number;
	alpha: number;
}

/**
 * Computes per-node diagonal stagger delays (0 to 180 ms) ordered by 0.72x + 0.28y
 * of the target coordinates.
 */
export function computeStaggers(
	targets: Iterable<{ id: string; x: number; y: number }>,
): Map<string, number> {
	const entries: Array<{ id: string; diag: number }> = [];
	let minD = Number.POSITIVE_INFINITY;
	let maxD = Number.NEGATIVE_INFINITY;

	for (const t of targets) {
		const diag = 0.72 * t.x + 0.28 * t.y;
		entries.push({ diag, id: t.id });
		if (diag < minD) minD = diag;
		if (diag > maxD) maxD = diag;
	}

	const span = maxD - minD;
	const delays = new Map<string, number>();
	for (const e of entries) {
		const ratio = span > 1e-6 ? (e.diag - minD) / span : 0;
		delays.set(e.id, ratio * MORPH_STAGGER_MAX_MS);
	}
	return delays;
}

/**
 * Evaluates a single node's position and alpha at `elapsedMs` within a layout/mode morph
 * using `cubic-bezier(0.28, 0.04, 0.16, 1)` over 1000 ms after its diagonal stagger.
 */
export function sampleMorphNode(
	from: MorphEndpoint,
	to: MorphEndpoint,
	elapsedMs: number,
	staggerMs: number,
): MorphEndpoint {
	const raw = (elapsedMs - staggerMs) / MORPH_NODE_MS;
	const u = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
	const e = easeCinematic(u);
	return {
		alpha: from.alpha + (to.alpha - from.alpha) * e,
		x: from.x + (to.x - from.x) * e,
		y: from.y + (to.y - from.y) * e,
	};
}

/**
 * Walks the last rendered frame's draw order backwards so the topmost visible card wins.
 */
export function hitTestDrawn(
	drawn: readonly DrawnCard[],
	worldX: number,
	worldY: number,
): string | null {
	for (let i = drawn.length - 1; i >= 0; i--) {
		const card = drawn[i];
		if (
			Math.abs(worldX - card.x) <= card.w * 0.5 &&
			Math.abs(worldY - card.y) <= card.h * 0.5
		) {
			return card.id;
		}
	}
	return null;
}

interface MorphState {
	startTime: number;
	duration: number;
	fromNodes: Map<string, MorphEndpoint>;
	toNodes: Map<string, MorphEndpoint>;
	staggers: Map<string, number>;
	fromEdgesAlpha: number;
	toEdgesAlpha: number;
	fromGuides: readonly Guide[];
	toGuides: readonly Guide[];
}

interface CameraTween {
	startTime: number;
	duration: number;
	from: Camera;
	to: Camera;
}

type EventMap = {
	select: (id: string | null) => void;
	camera: (state: { k: number; tier: Tier }) => void;
};

const EMPTY_IDS: ReadonlySet<string> = new Set();
const DEFAULT_STAGE: Size = { h: 600, w: 800 };
/** How long after the last gesture the map still counts as moving. */
const SETTLE_MS = 160;

function nowMs(): number {
	return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function setsEqual(
	a: ReadonlySet<string> | null,
	b: ReadonlySet<string> | null,
): boolean {
	if (a === b) return true;
	if (!a || !b || a.size !== b.size) return false;
	for (const id of a) {
		if (!b.has(id)) return false;
	}
	return true;
}

interface ArrangedMemo {
	base: LaidOut;
	viewId: EngineView["viewId"];
	entityMode: EngineView["entityMode"];
	arrangeIds: ReadonlySet<string>;
	aspect: number;
	result: LaidOut;
}

export class CanvasMapEngine implements MapEngine {
	private canvas: HTMLCanvasElement | null = null;
	private ctx: CanvasRenderingContext2D | null = null;
	private iconHost: HTMLElement | null = null;
	private boxes: CardBoxes;
	private hiddenMemo: { base: LaidOut; key: string; result: LaidOut } | null =
		null;

	private index: MapIndex | null = null;
	private layouts: Layouts | null = null;
	private labels: EngineLabels | null = null;
	private view: EngineView | null = null;

	private tokens: CanvasTokens = readTokens(null);
	private conversationTints = new Map<string, string>();
	private sprites = new KindSpriteCache();
	private wrapCache: TextWrapCache = new Map();
	private cardBitmaps = new CardBitmapCache();
	private lastGestureAt = Number.NEGATIVE_INFINITY;
	private settleTimer: ReturnType<typeof setTimeout> | null = null;
	private nodeBuckets = createNodeBuckets();
	private edgeBuckets = createEdgeBuckets();
	private drawnCards: DrawnCard[] = [];
	private captions: Caption[] = [];
	private arrangedMemo: ArrangedMemo | null = null;
	private spotlightScaleBucket = 1;
	private spotlightMap = new Map<string, SpotlightPlacement>();

	private renderNodes = new Map<string, RenderNode>();
	private edgePoints = new Map<string, EdgePoint>();
	private activeGuides: readonly Guide[] = [];
	private outgoingGuides: readonly Guide[] = [];
	private guideBlend = 1;
	private edgesAlpha = 1;

	private stage: Size = { ...DEFAULT_STAGE };
	private dpr = 1;
	private cam: Camera = { k: 1, x: 0, y: 0 };
	private camInitialized = false;
	// Follow a phone rotation or a move to a projector until a manual gesture.
	private resizeCamera?: DisplayCamera;
	private currentTier: Tier = "phrase";
	private lastEmittedK = Number.NaN;
	private lastEmittedTier: Tier | null = null;

	private pointerHoveredId: string | null = null;
	private externalHoveredId: string | null = null;
	/** A theme under the pointer in the rail or legend: its cards lit, the rest dimmed. */
	private hoverFocus: ReadonlySet<string> | null = null;
	private morph: MorphState | null = null;
	private camTween: CameraTween | null = null;
	private inertia: { vx: number; vy: number; lastTime: number } | null = null;

	private rafId: number | null = null;
	private dirty = false;
	private fontsReady = false;
	private destroyed = false;

	private resizeObserver: ResizeObserver | null = null;
	private detachGestures: (() => void) | null = null;
	private unwatchScheme: (() => void) | null = null;

	private listeners: {
		select: Set<EventMap["select"]>;
		camera: Set<EventMap["camera"]>;
	} = {
		camera: new Set(),
		select: new Set(),
	};

	constructor(
		boxes: CardBoxes = CARD_BOXES,
		private readonly onMove?: () => void,
		private readonly projector = false,
	) {
		this.boxes = boxes;
	}

	mount(canvas: HTMLCanvasElement, iconHost: HTMLElement): void {
		this.destroyed = false;
		this.canvas = canvas;
		this.iconHost = iconHost;

		try {
			this.ctx = canvas.getContext("2d", { alpha: false });
		} catch {
			this.ctx = null;
		}

		this.tokens = readTokens(canvas);
		this.rebuildConversationTints();
		this.sprites.rebuild(iconHost, this.tokens.text, () =>
			this.contentChanged(),
		);
		this.resize();

		if (typeof ResizeObserver !== "undefined") {
			this.resizeObserver = new ResizeObserver(() => this.resize());
			this.resizeObserver.observe(canvas);
		}

		this.unwatchScheme = watchColorScheme(() => this.refreshTokens());

		if (!this.projector) this.listenForGestures(canvas);

		const fonts = typeof document !== "undefined" ? document.fonts : undefined;
		if (fonts && typeof fonts.ready?.then === "function") {
			fonts.ready.then(() => {
				if (this.destroyed) return;
				this.fontsReady = true;
				this.wrapCache.clear();
				this.cardBitmaps.clear();
				this.scheduleDraw();
			});
		} else {
			this.fontsReady = true;
			this.scheduleDraw();
		}
	}

	private listenForGestures(canvas: HTMLCanvasElement): void {
		this.detachGestures = attachGestures(canvas, {
			onClick: (px, py) => this.handleClick(px, py),
			onEscape: () => this.emitSelect(null),
			onFitAll: () => {
				this.onMove?.();
				this.fitAll(true);
			},
			onGlide: (vx, vy) => {
				if (prefersReducedMotion()) return;
				this.inertia = { lastTime: nowMs(), vx, vy };
				this.scheduleDraw();
			},
			onHover: (px, py) => this.handleHover(px, py),
			onInteractStart: () => {
				this.camTween = null;
				this.inertia = null;
				// Redraw so a frame drawn from bitmaps mid-tween never stays on screen.
				this.scheduleDraw();
			},
			onKeyPan: (dx, dy) => {
				this.onMove?.();
				this.lastGestureAt = nowMs();
				this.camTween = null;
				this.inertia = null;
				this.setCamera({
					k: this.cam.k,
					x: this.cam.x + dx,
					y: this.cam.y + dy,
				});
			},
			onKeyZoom: (factor) => {
				this.onMove?.();
				this.zoomBy(factor);
			},
			onPan: (dx, dy) => {
				this.onMove?.();
				this.lastGestureAt = nowMs();
				this.setCamera({
					k: this.cam.k,
					x: this.cam.x + dx,
					y: this.cam.y + dy,
				});
			},
			onPinch: (factor, midX, midY, shiftX, shiftY) => {
				this.onMove?.();
				this.lastGestureAt = nowMs();
				const range = this.currentZoomRange();
				const next = zoomAround(
					this.cam,
					factor,
					midX,
					midY,
					range.min,
					range.max,
				);
				this.setCamera({
					k: next.k,
					x: next.x + shiftX,
					y: next.y + shiftY,
				});
			},
			onWheelZoom: (factor, px, py) => {
				this.onMove?.();
				this.lastGestureAt = nowMs();
				const range = this.currentZoomRange();
				const next = zoomAround(this.cam, factor, px, py, range.min, range.max);
				this.setCamera(next);
			},
		});
	}

	destroy(): void {
		this.destroyed = true;
		if (this.settleTimer !== null) {
			clearTimeout(this.settleTimer);
			this.settleTimer = null;
		}
		if (this.rafId !== null && typeof cancelAnimationFrame === "function") {
			cancelAnimationFrame(this.rafId);
			this.rafId = null;
		}
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.detachGestures?.();
		this.detachGestures = null;
		this.unwatchScheme?.();
		this.unwatchScheme = null;
		this.sprites.clear();
		this.wrapCache.clear();
		this.cardBitmaps.clear();
		this.drawnCards.length = 0;
		this.captions = [];
		this.spotlightMap.clear();
		this.arrangedMemo = null;
		this.pointerHoveredId = null;
		this.externalHoveredId = null;
		this.hoverFocus = null;
		this.canvas = null;
		this.ctx = null;
		this.iconHost = null;
	}

	setData(index: MapIndex, layouts: Layouts, labels: EngineLabels): void {
		// A search can replace the points during a transition. Never finish
		// a morph into a layout belonging to the previous set of points.
		if (index !== this.index) this.morph = null;
		this.index = index;
		this.layouts = layouts;
		this.labels = labels;
		this.wrapCache.clear();
		this.cardBitmaps.clear();
		this.arrangedMemo = null;
		this.renderNodes.clear();
		this.rebuildConversationTints();

		for (const note of index.artifact.graph?.nodes ?? []) {
			this.renderNodes.set(note.id, {
				alpha: 1,
				below: false,
				id: note.id,
				note,
				type: "popcorn",
				x: 0,
				y: 0,
			});
		}
		for (const pop of index.popcorns.values()) {
			this.renderNodes.set(pop.id, {
				alpha: 1,
				below: false,
				id: pop.id,
				type: "popcorn",
				x: 0,
				y: 0,
			});
		}
		for (const conv of index.conversations.values()) {
			this.renderNodes.set(conv.id, {
				alpha: 0,
				below: false,
				id: conv.id,
				type: "conversation",
				x: 0,
				y: 0,
			});
		}
		for (const id of index.projects.keys()) {
			this.renderNodes.set(id, {
				alpha: 0,
				below: false,
				id,
				type: "project",
				x: 0,
				y: 0,
			});
		}

		if (this.view) {
			this.applyLayoutSnapshot(this.currentLaidOut());
			this.recomputeSpotlights();
		}
		this.scheduleDraw();
	}

	setView(
		view: EngineView,
		opts?: { animate?: boolean; camera?: DisplayCamera },
	): void {
		const prevView = this.view;
		this.view = view;
		this.resizeCamera =
			view.markers || view.refitOnResize || this.projector
				? opts?.camera
				: undefined;

		const laidOut = this.currentLaidOut();
		if (!laidOut || !this.index) {
			this.spotlightMap.clear();
			this.scheduleDraw();
			return;
		}

		const arrangeChanged =
			prevView !== null && !setsEqual(prevView.arrangeIds, view.arrangeIds);

		const layoutChanged =
			prevView !== null &&
			(prevView.viewId !== view.viewId ||
				prevView.entityMode !== view.entityMode ||
				(prevView.hiddenTypes ?? []).join() !==
					(view.hiddenTypes ?? []).join() ||
				arrangeChanged);

		const animate = (opts?.animate ?? true) && !prefersReducedMotion();

		if (prevView === null || !animate || !layoutChanged) {
			if (prevView === null || layoutChanged) {
				this.morph = null;
				this.applyLayoutSnapshot(laidOut);
			}
		} else {
			this.startMorph(laidOut);
		}

		const fitTarget = () =>
			fitLayout(laidOut, this.boxes, view.belowHorizon === "hide", this.stage);

		// Resolve camera directive if provided, or fit on first mount / layout change.
		if (opts?.camera) {
			const target = resolveChapterCamera(
				opts.camera,
				view,
				laidOut,
				this.index,
				this.stage,
				this.boxes,
			);
			if (!this.camInitialized || !animate) {
				this.camTween = null;
				this.setCamera(target);
				this.camInitialized = true;
			} else {
				const duration =
					layoutChanged || opts.camera.type === "fit_all"
						? CAMERA_LAYOUT_MS
						: CAMERA_FOCUS_MS;
				this.startCameraTween(target, duration);
			}
		} else if (!this.camInitialized) {
			this.setCamera(fitTarget());
			this.camInitialized = true;
		} else if (layoutChanged) {
			const fit = fitTarget();
			if (animate) {
				this.startCameraTween(fit, CAMERA_LAYOUT_MS);
			} else {
				this.camTween = null;
				this.setCamera(fit);
			}
		}

		this.recomputeSpotlights();
		this.scheduleDraw();
	}

	readingPosition() {
		const layout = this.currentLaidOut();
		if (!layout || !this.view || !this.camInitialized) return null;
		const hide = this.view.belowHorizon === "hide";
		const fit = fitLayout(layout, this.boxes, hide, this.stage);
		const { k, x, y } = this.cam;
		const moving = !!(this.inertia || this.camTween);
		if (
			Math.abs(k - fit.k) < 1e-6 &&
			Math.abs(x - fit.x) < 1 &&
			Math.abs(y - fit.y) < 1
		)
			return { camera: { type: "fit_all" as const }, moving };
		const cx = (this.stage.w / 2 - x) / k;
		const cy = (this.stage.h / 2 - y) / k;
		// With arranged matches, the number of columns depends on the window.
		// Express the centre relative to a visible card so the same card follows.
		let anchor: { id: string; x: number; y: number } | undefined;
		if (this.view.arrangeIds) {
			let best = Number.POSITIVE_INFINITY;
			for (const id of this.view.arrangeIds) {
				const n = layout.nodes.get(id);
				if (!n || (hide && n.below) || !/^[a-zA-Z0-9_-]{12}$/.test(id))
					continue;
				const distance = (n.x - cx) ** 2 + (n.y - cy) ** 2;
				if (distance < best) {
					best = distance;
					anchor = { id, x: n.x, y: n.y };
				}
			}
		}
		return {
			camera: {
				type: "manual" as const,
				x: cx - (anchor?.x ?? 0),
				y: cy - (anchor?.y ?? 0),
				zoom: k / fit.k,
				...(anchor ? { anchor: anchor.id } : {}),
			},
			moving,
		};
	}

	fitAll(animate = true): void {
		const laidOut = this.currentLaidOut();
		if (!laidOut) return;
		const target = fitLayout(
			laidOut,
			this.boxes,
			this.view?.belowHorizon === "hide",
			this.stage,
		);
		this.inertia = null;
		if (animate && !prefersReducedMotion()) {
			this.startCameraTween(target, CAMERA_FOCUS_MS);
		} else {
			this.camTween = null;
			this.setCamera(target);
		}
		this.scheduleDraw();
	}

	zoomBy(factor: number): void {
		const range = this.currentZoomRange();
		const target = zoomAround(
			this.cam,
			factor,
			this.stage.w * 0.5,
			this.stage.h * 0.5,
			range.min,
			range.max,
		);
		this.inertia = null;
		if (prefersReducedMotion()) {
			this.camTween = null;
			this.setCamera(target);
		} else {
			this.startCameraTween(target, CAMERA_ZOOM_STEP_MS);
		}
		this.scheduleDraw();
	}

	resize(): void {
		if (!this.canvas) return;
		const rect = this.canvas.getBoundingClientRect();
		const width = Math.max(
			1,
			Math.round(rect.width || this.canvas.clientWidth || DEFAULT_STAGE.w),
		);
		const height = Math.max(
			1,
			Math.round(rect.height || this.canvas.clientHeight || DEFAULT_STAGE.h),
		);
		// A room screen is read from further away. Fit in larger logical
		// pixels while drawing into the same full-resolution backing store.
		const scale = this.projector
			? Math.max(1, Math.min(width / 840, height / 480))
			: 1;
		const w = width / scale;
		const h = height / scale;
		const rawDpr =
			typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
		const dpr = Math.min(rawDpr, 2) * scale;

		const sizeChanged = w !== this.stage.w || h !== this.stage.h;
		this.stage = { h, w };
		if (dpr !== this.dpr) this.cardBitmaps.clear();
		this.dpr = dpr;
		this.cardBitmaps.scale = dpr;

		const backingW = Math.max(1, Math.round(w * dpr));
		const backingH = Math.max(1, Math.round(h * dpr));
		if (this.canvas.width !== backingW) this.canvas.width = backingW;
		if (this.canvas.height !== backingH) this.canvas.height = backingH;

		if (this.view?.arrangeIds && !this.morph) {
			const prevMemo = this.arrangedMemo?.result ?? null;
			const nextLaidOut = this.currentLaidOut();
			if (nextLaidOut && nextLaidOut !== prevMemo) {
				this.applyLayoutSnapshot(nextLaidOut);
				this.recomputeSpotlights();
			}
		}

		if (sizeChanged && this.view && this.resizeCamera) {
			this.setView(this.view, { animate: false, camera: this.resizeCamera });
		}
		this.scheduleDraw();
	}

	refreshTokens(): void {
		this.tokens = readTokens(this.canvas);
		this.rebuildConversationTints();
		this.wrapCache.clear();
		this.cardBitmaps.clear();
		this.sprites.rebuild(this.iconHost, this.tokens.text, () =>
			this.contentChanged(),
		);
		this.scheduleDraw();
	}

	setExternalHover(id: string | null): void {
		const members = id ? this.index?.themeMembers.get(id) : undefined;
		if (members) {
			this.externalHoveredId = null;
			this.hoverFocus = new Set([
				...members.popcorns,
				...members.conversations,
			]);
		} else {
			if (id === this.externalHoveredId && this.hoverFocus === null) return;
			this.externalHoveredId = id;
			this.hoverFocus = null;
		}
		this.scheduleDraw();
	}

	on(event: "select", cb: (id: string | null) => void): () => void;
	on(
		event: "camera",
		cb: (state: { k: number; tier: Tier }) => void,
	): () => void;
	on(
		event: "select" | "camera",
		cb:
			| ((id: string | null) => void)
			| ((state: { k: number; tier: Tier }) => void),
	): () => void {
		if (event === "select") {
			const fn = cb as EventMap["select"];
			this.listeners.select.add(fn);
			return () => {
				this.listeners.select.delete(fn);
			};
		}
		const fn = cb as EventMap["camera"];
		this.listeners.camera.add(fn);
		return () => {
			this.listeners.camera.delete(fn);
		};
	}

	positions(): ReadonlyMap<string, { x: number; y: number }> {
		const hideBelow = this.view?.belowHorizon === "hide";
		const out = new Map<string, { x: number; y: number }>();
		for (const [id, node] of this.renderNodes) {
			if (hideBelow && node.below) continue;
			if (node.alpha > 0.01) {
				out.set(id, { x: node.x, y: node.y });
			}
		}
		return out;
	}

	/** Exposed for tests that inspect hit-testing against the last drawn frame. */
	hitTestAtScreen(px: number, py: number): string | null {
		const caption = captionAt(this.captions, px, py);
		if (caption) return caption;
		const wx = (px - this.cam.x) / this.cam.k;
		const wy = (py - this.cam.y) / this.cam.k;
		const links = this.index?.artifact?.graph?.links;
		const edge = () =>
			links ? linkAt(links, this.edgePoints, wx, wy, this.cam.k) : null;
		if (
			this.view?.markers &&
			this.cam.k * this.boxes.popcorn.w < MARKER_TEXT_MIN_PX
		) {
			// Use the nearest visible dot within a 44px touch target.
			let distance = 22 / this.cam.k;
			let nearest: string | null = null;
			for (const card of this.drawnCards) {
				const d = Math.hypot(wx - card.x, wy - card.y);
				if (d <= distance) {
					nearest = card.id;
					distance = d;
				}
			}
			return nearest ?? edge();
		}
		return hitTestDrawn(this.drawnCards, wx, wy) ?? edge();
	}

	private currentLaidOut(): LaidOut | null {
		if (!this.layouts || !this.view) return null;
		const byMode = this.layouts.get(this.view.viewId);
		if (!byMode) return null;
		let base =
			byMode[this.view.entityMode] ??
			byMode.popcorns ??
			byMode.conversations ??
			byMode.both ??
			null;
		if (!base) return null;
		const hidden = this.view.hiddenTypes ?? [];
		if (hidden.length > 0) {
			const key = hidden.join();
			if (this.hiddenMemo?.base !== base || this.hiddenMemo.key !== key) {
				this.hiddenMemo = {
					base,
					key,
					result: hideTypes(base, hidden, this.boxes),
				};
			}
			base = this.hiddenMemo.result;
		}
		const arrangeIds = this.view.arrangeIds;
		if (!arrangeIds) return base;

		const aspect =
			Math.round((this.stage.w / Math.max(1, this.stage.h)) * 20) / 20;
		if (
			this.arrangedMemo &&
			this.arrangedMemo.base === base &&
			this.arrangedMemo.viewId === this.view.viewId &&
			this.arrangedMemo.entityMode === this.view.entityMode &&
			this.arrangedMemo.arrangeIds === arrangeIds &&
			this.arrangedMemo.aspect === aspect
		) {
			return this.arrangedMemo.result;
		}
		const index = this.index;
		const result = arrangeMatches(
			base,
			arrangeIds,
			this.boxes,
			aspect,
			(id) => index?.popcorns.get(id)?.conversationId,
		);
		this.arrangedMemo = {
			arrangeIds,
			aspect,
			base,
			entityMode: this.view.entityMode,
			result,
			viewId: this.view.viewId,
		};
		return result;
	}

	private rebuildConversationTints(): void {
		this.conversationTints = this.index
			? buildConversationTints(this.index, this.tokens)
			: new Map();
	}

	private recomputeSpotlights(): void {
		const laidOut = this.currentLaidOut();
		if (!this.view || !laidOut) {
			this.spotlightMap.clear();
			return;
		}
		const ids = collectSpotlightIds(this.view);
		// Cards grow only in the fluid map: a grid view has no room around a card.
		if (ids.length === 0 || !laidOut.showEdges) {
			this.spotlightMap.clear();
			return;
		}
		const scale = quantiseSpotlightScale(this.cam.k, this.currentTier);
		this.spotlightScaleBucket = scale;
		if (scale <= 1.001) {
			this.spotlightMap.clear();
			return;
		}
		const hideBelow = this.view.belowHorizon === "hide";
		const visibleNodes = hideBelow
			? new Map([...laidOut.nodes.entries()].filter(([, n]) => !n.below))
			: laidOut.nodes;
		const grown = spotlightPlacements(visibleNodes, ids, this.boxes, scale);
		const moved = displaceNeighbours(visibleNodes, grown, this.boxes);
		this.spotlightMap = new Map([...moved, ...grown]);
	}

	private effectiveHoveredId(): string | null {
		return this.pointerHoveredId ?? this.externalHoveredId;
	}

	private currentZoomRange(): { min: number; max: number } {
		const laidOut = this.currentLaidOut();
		if (!laidOut) return { max: MAX_K, min: 0.1 };
		const fit = fitLayout(
			laidOut,
			this.boxes,
			this.view?.belowHorizon === "hide",
			this.stage,
		);
		return zoomRange(fit.k);
	}

	private applyLayoutSnapshot(laidOut: LaidOut | null): void {
		if (!laidOut) return;
		for (const [id, target] of laidOut.nodes) {
			const existing = this.renderNodes.get(id);
			if (existing) {
				existing.x = target.x;
				existing.y = target.y;
				existing.alpha = target.shown ? 1 : 0;
				existing.below = Boolean(target.below);
			} else {
				this.renderNodes.set(id, {
					alpha: target.shown ? 1 : 0,
					below: Boolean(target.below),
					id,
					type: target.type,
					x: target.x,
					y: target.y,
				});
			}
		}
		this.activeGuides = laidOut.guides;
		this.outgoingGuides = [];
		this.guideBlend = 1;
		this.edgesAlpha = laidOut.showEdges ? 1 : 0;
	}

	private startMorph(targetLayout: LaidOut): void {
		const fromNodes = new Map<string, MorphEndpoint>();
		const toNodes = new Map<string, MorphEndpoint>();
		const staggerTargets: Array<{ id: string; x: number; y: number }> = [];

		for (const [id, target] of targetLayout.nodes) {
			const cur = this.renderNodes.get(id);
			fromNodes.set(id, {
				alpha: cur ? cur.alpha : 0,
				x: cur ? cur.x : target.x,
				y: cur ? cur.y : target.y,
			});
			toNodes.set(id, {
				alpha: target.shown ? 1 : 0,
				x: target.x,
				y: target.y,
			});
			staggerTargets.push({ id, x: target.x, y: target.y });
			if (cur) {
				cur.below = Boolean(target.below);
			} else {
				this.renderNodes.set(id, {
					alpha: 0,
					below: Boolean(target.below),
					id,
					type: target.type,
					x: target.x,
					y: target.y,
				});
			}
		}

		this.morph = {
			duration: MORPH_TOTAL_MS,
			fromEdgesAlpha: this.edgesAlpha,
			fromGuides: this.activeGuides,
			fromNodes,
			staggers: computeStaggers(staggerTargets),
			startTime: nowMs(),
			toEdgesAlpha: targetLayout.showEdges ? 1 : 0,
			toGuides: targetLayout.guides,
			toNodes,
		};
	}

	private startCameraTween(to: Camera, duration: number): void {
		this.camTween = {
			duration: Math.max(1, duration),
			from: { ...this.cam },
			startTime: nowMs(),
			to,
		};
	}

	private setCamera(next: Camera): void {
		this.cam = next;
		this.currentTier = tierOf(next.k, this.currentTier);
		const nextScale = quantiseSpotlightScale(next.k, this.currentTier);
		if (nextScale !== this.spotlightScaleBucket) {
			this.spotlightScaleBucket = nextScale;
			this.recomputeSpotlights();
		}
		if (
			this.currentTier !== this.lastEmittedTier ||
			Math.abs(next.k - this.lastEmittedK) > 0.002
		) {
			this.lastEmittedK = next.k;
			this.lastEmittedTier = this.currentTier;
			const payload = { k: next.k, tier: this.currentTier };
			for (const cb of this.listeners.camera) cb(payload);
		}
		this.scheduleDraw();
	}

	/** Sprites or fonts arrived: card bitmaps hold stale pixels. */
	private contentChanged(): void {
		this.cardBitmaps.clear();
		this.scheduleDraw();
	}

	/**
	 * True while a morph, tween, glide or gesture runs. Arms one repaint after a gesture
	 * so the resting frame is drawn directly, sharp at the final zoom.
	 */
	private isMoving(): boolean {
		if (this.morph || this.camTween || this.inertia) return true;
		const sinceGesture = nowMs() - this.lastGestureAt;
		if (sinceGesture >= SETTLE_MS) return false;
		if (this.settleTimer === null && typeof setTimeout === "function") {
			this.settleTimer = setTimeout(
				() => {
					this.settleTimer = null;
					this.scheduleDraw();
				},
				SETTLE_MS - sinceGesture + 1,
			);
		}
		return true;
	}

	private emitSelect(id: string | null): void {
		for (const cb of this.listeners.select) cb(id);
	}

	private handleClick(px: number, py: number): void {
		const hit = this.hitTestAtScreen(px, py);
		this.emitSelect(hit);
	}

	private handleHover(px: number | null, py: number | null): void {
		const next =
			px === null || py === null ? null : this.hitTestAtScreen(px, py);
		if (next === this.pointerHoveredId) return;
		this.pointerHoveredId = next;
		if (this.canvas) {
			this.canvas.style.cursor = next ? "pointer" : "";
		}
		this.scheduleDraw();
	}

	private scheduleDraw(): void {
		if (this.destroyed) return;
		this.dirty = true;
		if (this.rafId !== null) return;
		if (typeof requestAnimationFrame === "function") {
			this.rafId = requestAnimationFrame((ts) => this.tick(ts));
		} else {
			this.tick(nowMs());
		}
	}

	private tick(ts: number): void {
		this.rafId = null;
		if (this.destroyed) return;

		let animating = false;

		// 1. Advance node morph.
		if (this.morph) {
			const m = this.morph;
			const elapsed = Math.max(0, ts - m.startTime);
			const rawT = Math.min(1, elapsed / m.duration);
			const easedT = easeCinematic(rawT);

			for (const [id, to] of m.toNodes) {
				const from = m.fromNodes.get(id) ?? to;
				const stagger = m.staggers.get(id) ?? 0;
				const sample = sampleMorphNode(from, to, elapsed, stagger);
				const rn = this.renderNodes.get(id);
				if (rn) {
					rn.x = sample.x;
					rn.y = sample.y;
					rn.alpha = sample.alpha;
				}
			}

			this.edgesAlpha =
				m.fromEdgesAlpha + (m.toEdgesAlpha - m.fromEdgesAlpha) * easedT;
			this.outgoingGuides = m.fromGuides;
			this.activeGuides = m.toGuides;
			this.guideBlend = easedT;

			if (elapsed >= m.duration) {
				this.morph = null;
				this.outgoingGuides = [];
				this.guideBlend = 1;
				this.edgesAlpha = m.toEdgesAlpha;
			} else {
				animating = true;
			}
			this.dirty = true;
		}

		// 2. Advance camera tween.
		if (this.camTween) {
			const tw = this.camTween;
			const elapsed = Math.max(0, ts - tw.startTime);
			const u = Math.min(1, elapsed / tw.duration);
			const next = interpolate(tw.from, tw.to, easeCinematic(u), this.stage);
			this.setCamera(next);
			if (u >= 1) {
				this.camTween = null;
			} else {
				animating = true;
			}
		}

		// 3. Advance inertial glide.
		if (this.inertia) {
			const dt = Math.max(1, ts - this.inertia.lastTime);
			this.inertia.lastTime = ts;
			const step = stepInertia(this.inertia.vx, this.inertia.vy, dt);
			this.setCamera({
				k: this.cam.k,
				x: this.cam.x + step.dx,
				y: this.cam.y + step.dy,
			});
			if (step.active) {
				this.inertia.vx = step.vx;
				this.inertia.vy = step.vy;
				animating = true;
			} else {
				this.inertia = null;
			}
		}

		if (this.dirty && this.fontsReady) {
			this.dirty = false;
			this.paint();
		}

		// setCamera() above may already have queued the next frame; queue at most one.
		if (
			animating &&
			this.rafId === null &&
			typeof requestAnimationFrame === "function"
		) {
			this.rafId = requestAnimationFrame((nextTs) => this.tick(nextTs));
		}
	}

	private paint(): void {
		const ctx = this.ctx;
		if (!ctx) return;

		ctx.save();
		ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

		// 1. Background.
		ctx.fillStyle = this.tokens.background;
		ctx.fillRect(0, 0, this.stage.w, this.stage.h);

		if (!this.index || !this.view || !this.labels) {
			ctx.restore();
			return;
		}

		const hideBelow = this.view.belowHorizon === "hide";

		// 2. Guides.
		if (this.outgoingGuides.length > 0 && this.guideBlend < 1) {
			drawGuides(
				ctx,
				this.outgoingGuides,
				this.cam,
				this.stage,
				this.index,
				this.labels,
				this.tokens,
				1 - this.guideBlend,
				hideBelow,
				this.view.markers ? this.boxes.popcorn : undefined,
			);
		}
		if (this.activeGuides.length > 0) {
			drawGuides(
				ctx,
				this.activeGuides,
				this.cam,
				this.stage,
				this.index,
				this.labels,
				this.tokens,
				this.guideBlend,
				hideBelow,
				this.view.markers ? this.boxes.popcorn : undefined,
			);
		}

		// Sync edge point map from current renderNodes.
		this.edgePoints.clear();
		const spot =
			this.morph === null && this.spotlightMap.size > 0
				? this.spotlightMap
				: null;
		for (const [id, rn] of this.renderNodes) {
			if (hideBelow && rn.below) continue;
			const p = spot?.get(id);
			this.edgePoints.set(id, p ? { alpha: rn.alpha, x: p.x, y: p.y } : rn);
		}

		const hoveredId = this.effectiveHoveredId();
		// A hovered theme lights its cards like a chapter's focus, over any selection or filter.
		const view: EngineView = this.hoverFocus
			? {
					...this.view,
					focusIds: this.hoverFocus,
					highlightIds: EMPTY_IDS,
					linkedIds: undefined,
					matchIds: null,
				}
			: this.view;

		// 3. Edges (batched strokes with zoom-compensated widths; tethers in "both"; spotlit in any view).
		const activeEdges =
			this.view.entityMode === "both" || this.view.entityMode === "projects"
				? []
				: this.view.entityMode === "conversations"
					? this.index.conversationEdges
					: this.index.popcornEdges;

		const graph = this.index.artifact?.graph;
		if (graph) {
			drawLinks(
				ctx,
				graph.links,
				this.edgePoints,
				this.cam,
				this.tokens,
				activeLink(view, hoveredId),
				this.edgesAlpha,
			);
		} else
			drawEdges(
				ctx,
				activeEdges,
				this.edgePoints,
				view,
				hoveredId,
				this.index,
				this.cam,
				this.stage,
				this.tokens,
				this.edgesAlpha,
				this.edgeBuckets,
				this.boxes,
			);

		// 4. Nodes (buckets back to front, enlarged spotlit cards on top, records drawnCards).
		drawNodes(
			ctx,
			this.renderNodes.values(),
			view,
			hoveredId,
			this.index,
			this.labels,
			this.cam,
			this.stage,
			this.currentTier,
			this.boxes,
			this.tokens,
			this.sprites,
			this.wrapCache,
			this.nodeBuckets,
			this.drawnCards,
			this.isMoving() ? this.cardBitmaps : null,
			this.morph === null && this.spotlightMap.size > 0
				? this.spotlightMap
				: null,
			this.conversationTints,
		);

		// 5. Edge labels in screen space after nodes (suppressed at the icon zoom tier).
		this.captions = graph
			? drawGraphLabels(
					ctx,
					graph,
					this.edgePoints,
					this.drawnCards,
					this.cam,
					this.stage,
					this.tokens,
					activeLink(view, hoveredId),
				)
			: this.view.captions &&
					hoveredId &&
					!this.isMoving() &&
					!this.view.selectedId
				? drawCaptions(
						ctx,
						this.drawnCards,
						this.cam,
						this.stage,
						this.index,
						this.labels,
						this.tokens,
						this.wrapCache,
						hoveredId,
					)
				: [];
		if (this.view.highlightEdges.length > 0) {
			drawEdgeLabels(
				ctx,
				this.view.highlightEdges,
				this.edgePoints,
				this.cam,
				this.stage,
				this.currentTier,
				this.tokens,
			);
		}

		ctx.restore();
	}
}

export function createMapEngine(
	onMove?: () => void,
	projector = false,
): MapEngine {
	return new CanvasMapEngine(CARD_BOXES, onMove, projector);
}

export type { DrawnCard, NodeType };
