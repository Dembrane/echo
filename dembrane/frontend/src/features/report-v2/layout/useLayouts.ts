import { useEffect, useMemo, useRef, useState } from "react";
import type { Layouts, ReportIndex } from "../types";
import { computeLayouts } from "./compute";
import type { LayoutsAnswer } from "./layouts.worker";

export interface ReadyLayouts {
	index: ReportIndex;
	layouts: Layouts;
}

/**
 * The layouts of `index`, computed in a Web Worker. Until they arrive `ready` holds the last
 * finished ones (null at first) and `pending` is true. Where no Worker exists (tests) or the
 * worker fails, they are computed here, on the main thread.
 */
export function useLayouts(index: ReportIndex): {
	ready: ReadyLayouts | null;
	pending: boolean;
} {
	const [broken, setBroken] = useState(false);
	const inline = typeof Worker === "undefined" || broken;
	const inlineReady = useMemo(
		() => (inline ? { index, layouts: computeLayouts(index) } : null),
		[inline, index],
	);
	const [ready, setReady] = useState<ReadyLayouts | null>(null);
	const worker = useRef<Worker | null>(null);
	const requestId = useRef(0);
	// Keep the full map while looking at a group, so returning needs no second settle.
	const cache = useRef(new WeakMap<ReportIndex, ReadyLayouts>());

	useEffect(() => {
		if (inline) return;
		const created = new Worker(
			new URL("./layouts.worker.ts", import.meta.url),
			{ type: "module" },
		);
		created.onerror = () => setBroken(true);
		worker.current = created;
		return () => {
			created.terminate();
			worker.current = null;
		};
	}, [inline]);

	useEffect(() => {
		const current = worker.current;
		if (inline || !current) return;
		const id = ++requestId.current;
		const cached = cache.current.get(index);
		if (cached) {
			setReady(cached);
			return;
		}
		current.onmessage = (event: MessageEvent<LayoutsAnswer>) => {
			if (event.data.id === requestId.current) {
				const result = { index, layouts: event.data.layouts };
				cache.current.set(index, result);
				setReady(result);
			}
		};
		current.postMessage({ artifact: index.artifact, id });
	}, [inline, index]);

	if (inline) return { pending: false, ready: inlineReady };
	return { pending: ready?.index !== index, ready };
}
