import type { EngineView, IndexEdge, MapIndex } from "../../types";
import type { Camera, Size } from "../camera";
import type { CanvasTokens } from "../tokens";

export interface EdgePoint {
	x: number;
	y: number;
	alpha: number;
}

export interface SpotlitEdge {
	a: EdgePoint;
	b: EdgePoint;
	tree: boolean;
	label: string | null;
}

export interface EdgeBuckets {
	dimmed: Array<[EdgePoint, EdgePoint]>;
	normal: Array<[EdgePoint, EdgePoint]>;
	highlighted: Array<[EdgePoint, EdgePoint]>;
	selected: Array<[EdgePoint, EdgePoint]>;
	spotlit: SpotlitEdge[];
}

export function createEdgeBuckets(): EdgeBuckets {
	return {
		dimmed: [],
		highlighted: [],
		normal: [],
		selected: [],
		spotlit: [],
	};
}

const CULL_PAD = 40;

function pairKey(a: string, b: string): string {
	return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}

function segmentVisible(
	a: EdgePoint,
	b: EdgePoint,
	cam: Camera,
	stage: Size,
): boolean {
	const ax = a.x * cam.k + cam.x;
	const ay = a.y * cam.k + cam.y;
	const bx = b.x * cam.k + cam.x;
	const by = b.y * cam.k + cam.y;
	if (Math.max(ax, bx) < -CULL_PAD || Math.min(ax, bx) > stage.w + CULL_PAD) {
		return false;
	}
	if (Math.max(ay, by) < -CULL_PAD || Math.min(ay, by) > stage.h + CULL_PAD) {
		return false;
	}
	return true;
}

function strokeBatch(
	ctx: CanvasRenderingContext2D,
	pairs: ReadonlyArray<[EdgePoint, EdgePoint]>,
	strokeStyle: string,
	lineWidth: number,
	alpha: number,
	dash?: readonly number[],
): void {
	if (pairs.length === 0 || alpha <= 0.01) return;
	ctx.save();
	ctx.globalAlpha = alpha;
	ctx.strokeStyle = strokeStyle;
	ctx.lineWidth = lineWidth;
	if (dash && dash.length > 0 && typeof ctx.setLineDash === "function") {
		ctx.setLineDash([...dash]);
	}
	ctx.beginPath();
	for (const [a, b] of pairs) {
		ctx.moveTo(a.x, a.y);
		ctx.lineTo(b.x, b.y);
	}
	ctx.stroke();
	if (dash && dash.length > 0 && typeof ctx.setLineDash === "function") {
		ctx.setLineDash([]);
	}
	ctx.restore();
}

function buildTreeEdgeKeySet(
	index: MapIndex,
	entityMode: EngineView["entityMode"],
): Set<string> {
	const keys = new Set<string>();
	const all = entityMode === "both" || entityMode === "projects";
	if (entityMode === "popcorns" || all) {
		for (const e of index.popcornEdges) keys.add(pairKey(e.a, e.b));
	}
	if (entityMode === "conversations" || all) {
		for (const e of index.conversationEdges) keys.add(pairKey(e.a, e.b));
	}
	return keys;
}

/**
 * Draws MST edges in batched strokes (dimmed, normal, highlighted, selected) with
 * zoom-compensated widths, plus `view.highlightEdges` into `buckets.spotlit` in any view.
 * In "both" mode, draws tethers from each shown Popcorn to its parent Conversation instead
 * of tree edges. In "popcorns" mode, draws cross-selection lines from a selected
 * Conversation to its Popcorns in any layout.
 */
export function drawEdges(
	ctx: CanvasRenderingContext2D,
	edges: readonly IndexEdge[],
	positions: ReadonlyMap<string, EdgePoint>,
	view: EngineView,
	hoveredId: string | null,
	index: MapIndex,
	cam: Camera,
	stage: Size,
	tokens: CanvasTokens,
	edgesAlpha: number,
	buckets: EdgeBuckets,
): void {
	buckets.dimmed.length = 0;
	buckets.normal.length = 0;
	buckets.highlighted.length = 0;
	buckets.selected.length = 0;
	buckets.spotlit.length = 0;

	const focusSet =
		view.focusIds && view.focusIds.size > 0 ? view.focusIds : null;
	const highlightSet = view.highlightIds.size > 0 ? view.highlightIds : null;
	const filterSet = view.matchIds;
	const edgeEndSet =
		view.highlightEdges.length > 0
			? new Set<string>(view.highlightEdges.flatMap((e) => [e.a, e.b]))
			: null;
	const hasActiveFilter =
		focusSet !== null || highlightSet !== null || filterSet !== null;

	const isProminent = (id: string): boolean => {
		if (view.selectedId === id || hoveredId === id) return true;
		if (focusSet?.has(id)) return true;
		if (highlightSet?.has(id)) return true;
		if (filterSet?.has(id)) return true;
		if (edgeEndSet?.has(id)) return true;
		return false;
	};

	// Projects mode draws tethers like "both", plus one from each project to its conversations.
	const isBothMode =
		view.entityMode === "both" || view.entityMode === "projects";
	const tethers: Array<{ child: string; parent: string }> = [];
	if (isBothMode) {
		for (const pop of index.popcorns.values()) {
			tethers.push({ child: pop.id, parent: pop.conversationId });
		}
		if (view.entityMode === "projects") {
			for (const [projectId, convIds] of index.projectMembers) {
				for (const convId of convIds) {
					tethers.push({ child: convId, parent: projectId });
				}
			}
		}
	}
	const crossSelected: Array<[EdgePoint, EdgePoint]> = [];

	if (isBothMode) {
		if (view.arrangeIds === null) {
			const isEmphasised = (popId: string, convId: string): boolean =>
				view.selectedId === popId ||
				view.selectedId === convId ||
				hoveredId === popId ||
				hoveredId === convId;

			if (edgesAlpha > 0.01) {
				for (const { child, parent } of tethers) {
					const pa = positions.get(child);
					const pb = positions.get(parent);
					if (!pa || !pb) continue;
					if (pa.alpha <= 0.05 || pb.alpha <= 0.05) continue;
					if (!segmentVisible(pa, pb, cam, stage)) continue;

					if (isEmphasised(child, parent)) {
						buckets.selected.push([pa, pb]);
					} else if (
						hasActiveFilter &&
						(isProminent(child) || isProminent(parent))
					) {
						buckets.highlighted.push([pa, pb]);
					} else if (hasActiveFilter) {
						buckets.dimmed.push([pa, pb]);
					} else {
						buckets.normal.push([pa, pb]);
					}
				}
			} else {
				// Even in views without persistent edges, draw tethers for the hovered
				// or selected Conversation or Popcorn so their relationship stays visible.
				const activeIds = [view.selectedId, hoveredId];
				const seenPop = new Set<string>();
				for (const activeId of activeIds) {
					if (!activeId) continue;
					const kind = index.typeOf.get(activeId);
					if (kind === "conversation") {
						const pb = positions.get(activeId);
						if (!pb || pb.alpha <= 0.05) continue;
						const members = index.conversationMembers.get(activeId) ?? [];
						for (const pid of members) {
							if (seenPop.has(pid)) continue;
							const pa = positions.get(pid);
							if (pa && pa.alpha > 0.05 && segmentVisible(pa, pb, cam, stage)) {
								seenPop.add(pid);
								crossSelected.push([pa, pb]);
							}
						}
					} else if (kind === "popcorn") {
						if (seenPop.has(activeId)) continue;
						const pop = index.popcorns.get(activeId);
						if (!pop) continue;
						const pa = positions.get(pop.id);
						const pb = positions.get(pop.conversationId);
						if (
							pa &&
							pb &&
							pa.alpha > 0.05 &&
							pb.alpha > 0.05 &&
							segmentVisible(pa, pb, cam, stage)
						) {
							seenPop.add(pop.id);
							crossSelected.push([pa, pb]);
						}
					}
				}
			}
		}
	} else {
		if (edgesAlpha > 0.01) {
			for (const edge of edges) {
				const pa = positions.get(edge.a);
				const pb = positions.get(edge.b);
				if (!pa || !pb) continue;
				if (pa.alpha <= 0.05 || pb.alpha <= 0.05) continue;
				if (!segmentVisible(pa, pb, cam, stage)) continue;

				if (
					view.selectedId &&
					(edge.a === view.selectedId || edge.b === view.selectedId)
				) {
					buckets.selected.push([pa, pb]);
				} else if (
					hasActiveFilter &&
					isProminent(edge.a) &&
					isProminent(edge.b)
				) {
					buckets.highlighted.push([pa, pb]);
				} else if (hasActiveFilter) {
					buckets.dimmed.push([pa, pb]);
				} else {
					buckets.normal.push([pa, pb]);
				}
			}
		}

		// Cross-selection: when a Conversation is selected in Popcorns mode, draw thin lines
		// from the conversation's centre to each of its Popcorns in any view.
		if (
			view.arrangeIds === null &&
			view.entityMode === "popcorns" &&
			view.selectedId &&
			index.typeOf.get(view.selectedId) === "conversation"
		) {
			const center = positions.get(view.selectedId);
			const memberIds = index.conversationMembers.get(view.selectedId) ?? [];
			if (center) {
				for (const pid of memberIds) {
					const pp = positions.get(pid);
					if (pp && segmentVisible(center, pp, cam, stage)) {
						crossSelected.push([center, pp]);
					}
				}
			}
		}
	}

	// Highlighted story edges: drawn in any view, solid for a tree edge of the current
	// building block and dashed otherwise (builder spec 5.5).
	if (view.highlightEdges.length > 0) {
		const treeKeys = buildTreeEdgeKeySet(index, view.entityMode);
		for (const he of view.highlightEdges) {
			const pa = positions.get(he.a);
			const pb = positions.get(he.b);
			if (!pa || !pb) continue;
			if (pa.alpha <= 0.05 || pb.alpha <= 0.05) continue;
			if (!segmentVisible(pa, pb, cam, stage)) continue;
			buckets.spotlit.push({
				a: pa,
				b: pb,
				label: he.label,
				tree: treeKeys.has(pairKey(he.a, he.b)),
			});
		}
	}

	if (
		buckets.dimmed.length === 0 &&
		buckets.normal.length === 0 &&
		buckets.highlighted.length === 0 &&
		buckets.selected.length === 0 &&
		crossSelected.length === 0 &&
		buckets.spotlit.length === 0
	) {
		return;
	}

	const invK = 1 / Math.max(0.05, cam.k);

	ctx.save();
	ctx.translate(cam.x, cam.y);
	ctx.scale(cam.k, cam.k);

	if (isBothMode) {
		strokeBatch(
			ctx,
			buckets.dimmed,
			tokens.controlRule,
			0.8 * invK,
			0.12 * edgesAlpha,
		);
		strokeBatch(
			ctx,
			buckets.normal,
			tokens.controlRule,
			0.9 * invK,
			0.38 * edgesAlpha,
		);
		strokeBatch(
			ctx,
			buckets.highlighted,
			tokens.action,
			1.4 * invK,
			0.68 * edgesAlpha,
		);
		strokeBatch(
			ctx,
			buckets.selected,
			tokens.action,
			1.8 * invK,
			0.88 * edgesAlpha,
		);
		strokeBatch(ctx, crossSelected, tokens.action, 1.6 * invK, 0.85);
	} else {
		strokeBatch(
			ctx,
			buckets.dimmed,
			tokens.controlRule,
			1.0 * invK,
			0.14 * edgesAlpha,
		);
		strokeBatch(
			ctx,
			buckets.normal,
			tokens.controlRule,
			(view.markers ? 1.8 : 1.3) * invK,
			(view.markers ? 0.9 : 0.62) * edgesAlpha,
		);
		strokeBatch(
			ctx,
			buckets.highlighted,
			tokens.action,
			2.0 * invK,
			0.88 * edgesAlpha,
		);
		strokeBatch(
			ctx,
			buckets.selected,
			tokens.action,
			2.4 * invK,
			1.0 * edgesAlpha,
		);
		strokeBatch(ctx, crossSelected, tokens.action, 1.2 * invK, 0.85);
	}

	if (buckets.spotlit.length > 0) {
		const solidPairs: Array<[EdgePoint, EdgePoint]> = [];
		const dashedPairs: Array<[EdgePoint, EdgePoint]> = [];
		for (const item of buckets.spotlit) {
			if (item.tree) solidPairs.push([item.a, item.b]);
			else dashedPairs.push([item.a, item.b]);
		}
		strokeBatch(ctx, solidPairs, tokens.action, 2.0 * invK, 1);
		strokeBatch(ctx, dashedPairs, tokens.action, 2.0 * invK, 1, [
			6 * invK,
			4 * invK,
		]);
	}

	ctx.restore();
}
