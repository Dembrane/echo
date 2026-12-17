import { type RefObject, useEffect, useMemo, useRef } from "react";
import {
	type Camera,
	easeOutCubic,
	interpolate,
	type Size,
	zoomAround,
} from "./camera";

export interface PanZoomOptions {
	/** Gestures on or off; programmatic moves work either way. */
	enabled: boolean;
	/** A direct camera move takes precedence over auto-fitting on resize. */
	onMove?: () => void;
	min: number;
	max: number;
	/** Every camera change, once per frame at most. Write it to the DOM, not to state. */
	onChange: (camera: Camera) => void;
	/** A press that moved under 6 px. Return true when it was handled (a card was tapped). */
	onTap?: (
		target: EventTarget | null,
		point: { x: number; y: number },
	) => boolean;
	initial?: Camera;
}

export interface PanZoom {
	camera: () => Camera;
	set: (camera: Camera) => void;
	/** Moves over 600 ms (log zoom, ease-out cubic); jumps with reduced motion. */
	animateTo: (camera: Camera, ms?: number) => void;
	/** Zooms around the stage's centre, as the + and - controls do. */
	zoomBy: (factor: number) => void;
	/** Ends a move where it is. */
	stop: () => void;
}

const TAP_SLOP = 6;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_SLOP = 24;
const DOUBLE_TAP_ZOOM = 1.6;
const KEY_ZOOM = 1.25;
const KEY_PAN = 48;

const reducedMotion = () =>
	typeof window !== "undefined" &&
	typeof window.matchMedia === "function" &&
	window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Press = {
	x: number;
	y: number;
	target: EventTarget | null;
	moved: boolean;
};

/**
 * Pan and zoom for the map's stage: one finger or a mouse drags, two fingers pinch around
 * their midpoint, the wheel zooms around the cursor (a trackpad pinch arrives as a wheel
 * with ctrlKey), a double tap zooms in, and + - and the arrows work on the focused stage.
 * The camera lives in a ref; nothing here sets React state.
 */
export function usePanZoom(
	stageRef: RefObject<HTMLElement | null>,
	options: PanZoomOptions,
): PanZoom {
	const opts = useRef(options);
	opts.current = options;
	const cam = useRef<Camera>(options.initial ?? { k: 1, x: 0, y: 0 });
	const frame = useRef<number | null>(null);

	const api = useMemo<PanZoom>(() => {
		const size = (): Size => ({
			h: stageRef.current?.clientHeight ?? 0,
			w: stageRef.current?.clientWidth ?? 0,
		});
		const stop = () => {
			if (frame.current !== null) cancelAnimationFrame(frame.current);
			frame.current = null;
		};
		const set = (next: Camera) => {
			cam.current = next;
			opts.current.onChange(next);
		};
		const animateTo = (to: Camera, ms = 600) => {
			stop();
			if (reducedMotion() || ms <= 0) {
				set(to);
				return;
			}
			const from = cam.current;
			const stage = size();
			const started = performance.now();
			const step = (now: number) => {
				const t = Math.min(1, (now - started) / ms);
				set(t >= 1 ? to : interpolate(from, to, easeOutCubic(t), stage));
				frame.current = t >= 1 ? null : requestAnimationFrame(step);
			};
			frame.current = requestAnimationFrame(step);
		};
		const zoomBy = (factor: number) => {
			opts.current.onMove?.();
			const { w, h } = size();
			const { min, max } = opts.current;
			animateTo(zoomAround(cam.current, factor, w / 2, h / 2, min, max), 200);
		};
		return { animateTo, camera: () => cam.current, set, stop, zoomBy };
	}, [stageRef]);

	useEffect(() => {
		const el = stageRef.current;
		if (!el) return;
		const pointers = new Map<number, { x: number; y: number }>();
		let press: Press | null = null;
		let lastTap: { at: number; x: number; y: number } | null = null;

		const local = (e: { clientX: number; clientY: number }) => {
			const rect = el.getBoundingClientRect();
			return { x: e.clientX - rect.left, y: e.clientY - rect.top };
		};

		const down = (e: PointerEvent) => {
			// Only the primary mouse button pans: a right click opens a menu, not a drag.
			if (
				!opts.current.enabled ||
				(e.pointerType === "mouse" && e.button !== 0)
			)
				return;
			api.stop();
			const p = local(e);
			pointers.set(e.pointerId, p);
			press =
				pointers.size === 1
					? { moved: false, target: e.target, x: p.x, y: p.y }
					: press && { ...press, moved: true };
			el.setPointerCapture?.(e.pointerId);
		};

		const move = (e: PointerEvent) => {
			const prev = pointers.get(e.pointerId);
			if (!prev || !opts.current.enabled) return;
			opts.current.onMove?.();
			const p = local(e);
			if (pointers.size === 1) {
				if (
					press &&
					!press.moved &&
					Math.hypot(p.x - press.x, p.y - press.y) >= TAP_SLOP
				)
					press.moved = true;
				pointers.set(e.pointerId, p);
				const c = cam.current;
				api.set({ k: c.k, x: c.x + p.x - prev.x, y: c.y + p.y - prev.y });
				return;
			}
			const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
			pointers.set(e.pointerId, p);
			if (pointers.size !== 2 || !other) return;
			const before = {
				d: Math.hypot(prev.x - other.x, prev.y - other.y),
				x: (prev.x + other.x) / 2,
				y: (prev.y + other.y) / 2,
			};
			const after = {
				d: Math.hypot(p.x - other.x, p.y - other.y),
				x: (p.x + other.x) / 2,
				y: (p.y + other.y) / 2,
			};
			if (before.d === 0) return;
			const { min, max } = opts.current;
			const zoomed = zoomAround(
				cam.current,
				after.d / before.d,
				before.x,
				before.y,
				min,
				max,
			);
			api.set({
				k: zoomed.k,
				x: zoomed.x + after.x - before.x,
				y: zoomed.y + after.y - before.y,
			});
		};

		const up = (e: PointerEvent) => {
			if (!pointers.delete(e.pointerId)) return;
			if (el.hasPointerCapture?.(e.pointerId))
				el.releasePointerCapture?.(e.pointerId);
			if (pointers.size > 0 || !press) return;
			const tap = press;
			press = null;
			if (tap.moved) return;
			const handled = opts.current.onTap?.(tap.target, tap) ?? false;
			const now = performance.now();
			const second =
				lastTap &&
				now - lastTap.at < DOUBLE_TAP_MS &&
				Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < DOUBLE_TAP_SLOP;
			if (second && !handled) {
				opts.current.onMove?.();
				const { min, max } = opts.current;
				api.animateTo(
					zoomAround(cam.current, DOUBLE_TAP_ZOOM, tap.x, tap.y, min, max),
					250,
				);
				lastTap = null;
				return;
			}
			lastTap = { at: now, x: tap.x, y: tap.y };
		};

		// A pointer `up` already let go is not tracked, so its own lost capture is ignored.
		const cancel = (e: PointerEvent) => {
			if (pointers.delete(e.pointerId)) press = null;
		};

		const wheel = (e: WheelEvent) => {
			if (!opts.current.enabled) return;
			e.preventDefault();
			opts.current.onMove?.();
			api.stop();
			const p = local(e);
			const { min, max } = opts.current;
			const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
			api.set(zoomAround(cam.current, factor, p.x, p.y, min, max));
		};

		const key = (e: KeyboardEvent) => {
			if (!opts.current.enabled || e.target !== el) return;
			const c = cam.current;
			const pan = (dx: number, dy: number) => {
				opts.current.onMove?.();
				api.animateTo({ k: c.k, x: c.x + dx, y: c.y + dy }, 150);
			};
			switch (e.key) {
				case "+":
				case "=":
					api.zoomBy(KEY_ZOOM);
					break;
				case "-":
				case "_":
					api.zoomBy(1 / KEY_ZOOM);
					break;
				case "ArrowLeft":
					pan(KEY_PAN, 0);
					break;
				case "ArrowRight":
					pan(-KEY_PAN, 0);
					break;
				case "ArrowUp":
					pan(0, KEY_PAN);
					break;
				case "ArrowDown":
					pan(0, -KEY_PAN);
					break;
				default:
					return;
			}
			e.preventDefault();
		};

		el.addEventListener("pointerdown", down);
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerup", up);
		el.addEventListener("pointercancel", cancel);
		// A capture lost to a context menu or a window switch ends the drag too.
		el.addEventListener("lostpointercapture", cancel);
		// Not React's onWheel: that listener is passive, so it could not stop the page zoom.
		el.addEventListener("wheel", wheel, { passive: false });
		el.addEventListener("keydown", key);
		return () => {
			el.removeEventListener("pointerdown", down);
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerup", up);
			el.removeEventListener("pointercancel", cancel);
			el.removeEventListener("lostpointercapture", cancel);
			el.removeEventListener("wheel", wheel);
			el.removeEventListener("keydown", key);
			api.stop();
		};
	}, [api, stageRef]);

	return api;
}
