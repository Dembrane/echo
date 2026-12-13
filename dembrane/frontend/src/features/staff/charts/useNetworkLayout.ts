import { useEffect, useRef, useState } from "react";
import {
	type LayoutEdge,
	type LayoutNode,
	layoutNetwork,
	type Point,
} from "./gtmNetworkLayout";
import type { LayoutRequest, LayoutResponse } from "./gtmNetworkLayout.worker";

/** Layouts kept for the inputs seen most recently, so going back (a toggle, the dial) is instant. */
const CACHE_SIZE = 12;

const keyOf = (
	nodes: readonly LayoutNode[],
	edges: readonly LayoutEdge[],
	aspect: number,
	density: number,
) =>
	[
		aspect,
		density.toFixed(4),
		nodes
			.map((n) => `${n.key}:${n.group}:${Math.round(n.size ?? 0)}`)
			.join(","),
		edges.map((e) => `${e.a}-${e.b}:${e.weight ?? 1}`).join(","),
	].join("|");

/**
 * The map's layout, computed in a worker so the page never freezes while it runs. Until the
 * first layout arrives it returns null; while a new one is computed it keeps returning the
 * last one, and `pending` is true. Without worker support (tests) it computes in place.
 */
export function useNetworkLayout(
	nodes: readonly LayoutNode[],
	edges: readonly LayoutEdge[],
	aspect: number,
	density: number,
): { positions: Map<string, Point> | null; pending: boolean } {
	const cache = useRef(new Map<string, Map<string, Point>>());
	const worker = useRef<Worker | null>(null);
	const lastId = useRef(0);
	const [state, setState] = useState<{
		key: string | null;
		positions: Map<string, Point> | null;
	}>({ key: null, positions: null });

	useEffect(
		() => () => {
			worker.current?.terminate();
			worker.current = null;
		},
		[],
	);

	const key = keyOf(nodes, edges, aspect, density);
	// The effect runs per key; it reads the inputs that key stands for from here.
	const inputs = useRef({ aspect, density, edges, nodes });
	inputs.current = { aspect, density, edges, nodes };
	useEffect(() => {
		const { aspect, density, edges, nodes } = inputs.current;
		const remember = (positions: Map<string, Point>) => {
			cache.current.delete(key);
			cache.current.set(key, positions);
			if (cache.current.size > CACHE_SIZE)
				cache.current.delete(cache.current.keys().next().value as string);
			setState({ key, positions });
		};
		const cached = cache.current.get(key);
		if (cached) {
			remember(cached);
			return;
		}
		if (typeof Worker === "undefined") {
			remember(layoutNetwork(nodes, edges, aspect, density));
			return;
		}
		worker.current ??= new Worker(
			new URL("./gtmNetworkLayout.worker.ts", import.meta.url),
			{ type: "module" },
		);
		const id = ++lastId.current;
		const onMessage = ({ data }: MessageEvent<LayoutResponse>) => {
			// Only the newest request counts; older answers are dropped.
			if (data.id !== lastId.current) return;
			remember(new Map(data.points.map(([k, x, y]) => [k, { x, y }])));
		};
		worker.current.addEventListener("message", onMessage);
		const request: LayoutRequest = {
			aspect,
			density,
			edges: edges.map((e) => ({ ...e })),
			id,
			nodes: nodes.map((n) => ({ ...n })),
		};
		worker.current.postMessage(request);
		return () => worker.current?.removeEventListener("message", onMessage);
	}, [key]);

	return { pending: state.key !== key, positions: state.positions };
}
