import { useLayoutEffect, useMemo, useRef } from "react";
import { MIN_GROUP_NODES } from "@/components/map/hooks/useMapGroups";
import type { LocalCardLayer } from "@/components/map/renderers/LocalMapGraph";
import type { MapGraphNode } from "@/components/map/types";
import { MAX_K, tierOf } from "@/features/report-v2/engine/camera";
import {
	buildConversationTints,
	createNodeBuckets,
	type DrawnCard,
	drawNodes,
	type MapNote,
	markerRadius,
	type RenderNode,
	showsDot,
} from "@/features/report-v2/engine/draw/nodes";
import { KindSpriteCache } from "@/features/report-v2/engine/sprites";
import {
	readTokens,
	watchColorScheme,
} from "@/features/report-v2/engine/tokens";
import { CARD_BOXES } from "@/features/report-v2/layout/compute";
import type {
	ColorBy,
	MapCanvasProps,
	MapIndex,
} from "@/features/report-v2/types";
import { useMapLabels } from "@/features/report-v2/ui/MapCanvas";

/** Fit a note's diagonal inside the collision diameter (4 radii). The
 * simulation and its camera stay in LocalMAP units at every zoom. */
export function localScale(nodeRadius: number) {
	const unit = (3 * nodeRadius) / CARD_BOXES.popcorn.w;
	// Let a fitted phone overview shrink past the usual icon minimum. At
	// twice the collision radius the neighbours would touch.
	const minimum = (zoom: number) =>
		Math.min(11, Math.max(3, nodeRadius * zoom * 1.8));
	return {
		bounds(type: "conversation" | "popcorn", zoom: number) {
			const box = CARD_BOXES[type];
			const k = zoom * unit;
			if (showsDot(type, box.w * k)) {
				const radius = markerRadius(box, k, minimum(zoom)) / zoom;
				return { h: 2 * radius, radius, w: 2 * radius };
			}
			return { h: box.h * unit, radius: 0, w: box.w * unit };
		},
		maxZoom: MAX_K / unit,
		minimum,
		unit,
	};
}

interface Props {
	index: MapIndex;
	nodes: MapGraphNode[];
	notes?: ReadonlyMap<string, MapNote>;
	colorBy: ColorBy;
	pointLabels?: MapCanvasProps["pointLabels"];
	nodeRadius: number;
	inspectedIds?: ReadonlySet<string>;
	selected: string | null;
	hover: string | null;
}

const empty = new Set<string>();

export function useLocalCards({
	index,
	nodes,
	notes,
	colorBy,
	pointLabels,
	nodeRadius,
	inspectedIds,
	selected,
	hover,
}: Props) {
	const iconHost = useRef<HTMLDivElement>(null);
	const labels = useMapLabels(index, pointLabels);
	const scale = useMemo(() => localScale(nodeRadius), [nodeRadius]);
	const faces = useMemo(() => {
		const items = new Map<string, RenderNode>();
		for (const { id } of nodes) {
			const note = notes?.get(id);
			items.set(id, {
				alpha: 1,
				below: false,
				id,
				note,
				type: !note && index.conversations.has(id) ? "conversation" : "popcorn",
				x: 0,
				y: 0,
			});
		}
		return items;
	}, [index, notes, nodes]);

	// Sprites and fonts may finish loading after the host has paused motion.
	const redraw = useRef<(() => void) | null>(null);
	const paint = useMemo(() => {
		const tokens = readTokens();
		return {
			buckets: createNodeBuckets(),
			drawn: [] as DrawnCard[],
			faces,
			labels,
			sprites: new KindSpriteCache(),
			tints:
				colorBy === "conversation"
					? buildConversationTints(index, tokens)
					: null,
			tokens,
			wrap: new Map<string, string[]>(),
		};
	}, [index, colorBy, faces, labels]);
	useLayoutEffect(() => {
		let frame = 0;
		let active = true;
		const schedule = () => {
			if (!active || frame) return;
			frame = requestAnimationFrame(() => {
				frame = 0;
				redraw.current?.();
			});
		};
		const refresh = () => {
			paint.tokens = readTokens(iconHost.current);
			paint.tints =
				colorBy === "conversation"
					? buildConversationTints(index, paint.tokens)
					: null;
			paint.sprites.rebuild(iconHost.current, paint.tokens.text, schedule);
			schedule();
		};
		refresh();
		const unsubscribe = watchColorScheme(refresh);
		document.fonts?.ready.then(() => {
			paint.wrap.clear();
			schedule();
		});
		return () => {
			active = false;
			unsubscribe();
			cancelAnimationFrame(frame);
			paint.sprites.clear();
			redraw.current = null;
		};
	}, [paint, colorBy, index]);

	const cards = useMemo<LocalCardLayer>(
		() => ({
			bounds: (id, zoom) =>
				scale.bounds(
					paint.faces.get(id)?.type === "conversation"
						? "conversation"
						: "popcorn",
					zoom,
				),
			draw(canvas, positions, transform, { width, height }, highlighted) {
				const ctx = canvas.getContext("2d");
				if (!ctx || !width || !height) return;
				const dpr = Math.min(2, window.devicePixelRatio || 1);
				const w = Math.round(width * dpr);
				const h = Math.round(height * dpr);
				if (canvas.width !== w) canvas.width = w;
				if (canvas.height !== h) canvas.height = h;
				const camera = {
					k: transform.k * scale.unit,
					x: transform.x,
					y: transform.y,
				};
				for (const face of paint.faces.values()) {
					const position = positions.get(face.id);
					face.alpha = position ? 1 : 0;
					face.x = (position?.x ?? 0) / scale.unit;
					face.y = (position?.y ?? 0) / scale.unit;
				}
				const render = () => {
					ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
					ctx.clearRect(0, 0, width, height);
					drawNodes(
						ctx,
						paint.faces.values(),
						{
							belowHorizon: "dim",
							colorBy,
							focusIds: inspectedIds ?? null,
							highlightEdges: [],
							highlightIds: inspectedIds ? highlighted : empty,
							markerFloor: scale.minimum(transform.k),
							matchIds: null,
							nearbyIds: highlighted,
							selectedId: selected,
						},
						hover,
						index,
						paint.labels,
						camera,
						{ h: height, w: width },
						tierOf(camera.k),
						CARD_BOXES,
						paint.tokens,
						paint.sprites,
						paint.wrap,
						paint.buckets,
						paint.drawn,
						null,
						null,
						paint.tints,
					);
				};
				redraw.current = render;
				render();
			},
			maxZoom: scale.maxZoom,
			minGroupSize: MIN_GROUP_NODES,
		}),
		[scale, index, colorBy, selected, inspectedIds, hover, paint],
	);
	return { cards, iconHost };
}
