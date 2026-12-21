import { type RefObject, useEffect, useMemo, useState } from "react";
import type { DisplayCamera, EngineView, MapEngine } from "../types";

/** Sample manual navigation without rendering React on every animation frame.
 * A new layout or chapter supersedes any gliding motion from the old one.
 * The observed camera goes to the room, never back into the moving canvas. */
export function usePresentationCamera(
	engine: RefObject<MapEngine | null>,
	view: EngineView,
	camera: DisplayCamera | undefined,
	enabled: boolean,
) {
	const [position, setPosition] = useState<{
		view: EngineView;
		camera?: DisplayCamera;
		observed: DisplayCamera;
	} | null>(null);
	const sampler = useMemo(() => {
		let timer: number | null = null;
		function moved() {
			if (timer === null) timer = window.setTimeout(read, 100);
		}
		function read() {
			timer = null;
			const current = engine.current?.readingPosition?.();
			if (!current) return;
			setPosition({ camera, observed: current.camera, view });
			if (current.moving) moved();
		}
		return {
			cancel() {
				if (timer !== null) window.clearTimeout(timer);
				timer = null;
			},
			moved,
		};
	}, [view, camera, engine]);
	useEffect(() => sampler.cancel, [sampler]);
	return {
		current:
			position?.view === view && position.camera === camera
				? position.observed
				: camera,
		moved: enabled ? sampler.moved : undefined,
	};
}
