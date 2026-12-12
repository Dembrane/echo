/** Minimum pointer travel in CSS pixels before a press becomes a drag. */
export const DRAG_THRESHOLD = 5;

/** Velocity threshold (CSS px per 16.667 ms frame) above which release triggers inertial glide. */
export const INERTIA_MIN_START = 1.8;

/** Per-frame (16.667 ms) velocity decay multiplier. */
export const INERTIA_DECAY = 0.9;

/** Velocity magnitude below which inertial glide stops. */
export const INERTIA_STOP = 0.25;

/** Nominal frame duration in ms used to normalize inertia decay across refresh rates. */
export const FRAME_MS = 16.667;

export const KEY_PAN_PX = 64;
export const KEY_ZOOM_FACTOR = 1.25;

export interface InertiaStep {
	vx: number;
	vy: number;
	dx: number;
	dy: number;
	active: boolean;
}

/**
 * Pure inertial glide integrator: advances velocity and displacement over `dtMs`
 * using `0.9^(dt/16.667)` decay and stops once speed drops below 0.25 px/frame.
 */
export function stepInertia(vx: number, vy: number, dtMs: number): InertiaStep {
	const safeDt = Math.max(0, Math.min(dtMs, 100));
	const frames = safeDt / FRAME_MS;
	const decay = INERTIA_DECAY ** frames;
	const dx = vx * frames;
	const dy = vy * frames;
	const nextVx = vx * decay;
	const nextVy = vy * decay;
	const active = Math.hypot(nextVx, nextVy) >= INERTIA_STOP;
	return {
		active,
		dx,
		dy,
		vx: active ? nextVx : 0,
		vy: active ? nextVy : 0,
	};
}

/**
 * Computes wheel zoom factor: exp(-delta * (ctrlKey ? 0.008 : 0.0022)).
 */
export function wheelZoomFactor(
	deltaY: number,
	ctrlKey: boolean,
	deltaMode = 0,
): number {
	const delta =
		deltaMode === 1 ? deltaY * 24 : deltaMode === 2 ? deltaY * 320 : deltaY;
	const k = ctrlKey ? 0.008 : 0.0022;
	return Math.exp(-delta * k);
}

export interface GestureHandlers {
	onInteractStart: () => void;
	onPan: (dx: number, dy: number) => void;
	onPinch: (
		factor: number,
		midX: number,
		midY: number,
		shiftX: number,
		shiftY: number,
	) => void;
	onWheelZoom: (factor: number, px: number, py: number) => void;
	onGlide: (vx: number, vy: number) => void;
	onClick: (px: number, py: number) => void;
	onHover: (px: number | null, py: number | null) => void;
	onKeyPan: (dx: number, dy: number) => void;
	onKeyZoom: (factor: number) => void;
	onFitAll: () => void;
	onEscape: () => void;
}

interface PointerSample {
	x: number;
	y: number;
}

/**
 * Attaches drag-pan with inertial glide, two-finger pinch around midpoint (handing back
 * to one-finger pan without a jump), pointer-centred wheel zoom, hover tracking, and
 * keyboard navigation to a canvas element.
 */
export function attachGestures(
	canvas: HTMLCanvasElement,
	handlers: GestureHandlers,
): () => void {
	const pointers = new Map<number, PointerSample>();
	let downStart: { x: number; y: number } | null = null;
	let dragging = false;
	let pinched = false;
	let vx = 0;
	let vy = 0;
	let lastMoveTime = 0;

	const local = (e: { clientX: number; clientY: number }) => {
		const rect = canvas.getBoundingClientRect();
		return { x: e.clientX - rect.left, y: e.clientY - rect.top };
	};

	const onPointerDown = (e: PointerEvent) => {
		if (e.pointerType === "mouse" && e.button !== 0) return;
		handlers.onInteractStart();
		const p = local(e);
		pointers.set(e.pointerId, p);
		vx = 0;
		vy = 0;
		lastMoveTime = performance.now();

		if (pointers.size === 1) {
			downStart = p;
			dragging = false;
			pinched = false;
		} else {
			pinched = true;
			dragging = true;
			downStart = null;
		}
		canvas.setPointerCapture?.(e.pointerId);
	};

	const onPointerMove = (e: PointerEvent) => {
		const p = local(e);
		const prev = pointers.get(e.pointerId);

		if (!prev) {
			if (e.pointerType === "mouse") {
				handlers.onHover(p.x, p.y);
			}
			return;
		}

		const now = performance.now();
		if (pointers.size === 1) {
			const dx = p.x - prev.x;
			const dy = p.y - prev.y;

			if (!dragging && downStart) {
				if (
					Math.hypot(p.x - downStart.x, p.y - downStart.y) >= DRAG_THRESHOLD
				) {
					dragging = true;
				}
			}

			pointers.set(e.pointerId, p);

			if (dragging) {
				handlers.onPan(dx, dy);
				const dt = Math.max(1, now - lastMoveTime);
				const instVx = (dx / dt) * FRAME_MS;
				const instVy = (dy / dt) * FRAME_MS;
				vx = vx * 0.45 + instVx * 0.55;
				vy = vy * 0.45 + instVy * 0.55;
			}
			lastMoveTime = now;
			return;
		}

		// Two-finger pinch around midpoint.
		let other: PointerSample | undefined;
		for (const [id, sample] of pointers) {
			if (id !== e.pointerId) {
				other = sample;
				break;
			}
		}
		pointers.set(e.pointerId, p);
		if (pointers.size !== 2 || !other) return;

		const prevDist = Math.hypot(prev.x - other.x, prev.y - other.y);
		const nextDist = Math.hypot(p.x - other.x, p.y - other.y);
		if (prevDist < 1e-3) return;

		const prevMidX = (prev.x + other.x) * 0.5;
		const prevMidY = (prev.y + other.y) * 0.5;
		const nextMidX = (p.x + other.x) * 0.5;
		const nextMidY = (p.y + other.y) * 0.5;

		handlers.onPinch(
			nextDist / prevDist,
			prevMidX,
			prevMidY,
			nextMidX - prevMidX,
			nextMidY - prevMidY,
		);
		lastMoveTime = now;
	};

	const onPointerUp = (e: PointerEvent) => {
		if (!pointers.delete(e.pointerId)) return;
		if (canvas.hasPointerCapture?.(e.pointerId)) {
			canvas.releasePointerCapture?.(e.pointerId);
		}

		// Two fingers -> one finger: reset velocity so remaining finger pans smoothly without a jump.
		if (pointers.size === 1) {
			vx = 0;
			vy = 0;
			lastMoveTime = performance.now();
			downStart = null;
			dragging = true;
			return;
		}

		if (pointers.size > 0) return;

		const p = local(e);
		const wasDrag = dragging;
		const wasPinch = pinched;
		const stale = performance.now() - lastMoveTime > 90;
		const releaseVx = stale ? 0 : vx;
		const releaseVy = stale ? 0 : vy;

		dragging = false;
		pinched = false;
		downStart = null;
		vx = 0;
		vy = 0;

		if (!wasDrag && !wasPinch) {
			handlers.onClick(p.x, p.y);
			return;
		}

		if (!wasPinch && Math.hypot(releaseVx, releaseVy) > INERTIA_MIN_START) {
			handlers.onGlide(releaseVx, releaseVy);
		}
	};

	const onPointerCancel = (e: PointerEvent) => {
		if (!pointers.delete(e.pointerId)) return;
		if (pointers.size === 0) {
			dragging = false;
			pinched = false;
			downStart = null;
			vx = 0;
			vy = 0;
		}
	};

	const onPointerLeave = () => {
		if (pointers.size === 0) {
			handlers.onHover(null, null);
		}
	};

	const onWheel = (e: WheelEvent) => {
		e.preventDefault();
		handlers.onInteractStart();
		const p = local(e);
		const factor = wheelZoomFactor(e.deltaY, e.ctrlKey, e.deltaMode);
		handlers.onWheelZoom(factor, p.x, p.y);
	};

	const onKeyDown = (e: KeyboardEvent) => {
		switch (e.key) {
			case "ArrowLeft":
				handlers.onKeyPan(KEY_PAN_PX, 0);
				break;
			case "ArrowRight":
				handlers.onKeyPan(-KEY_PAN_PX, 0);
				break;
			case "ArrowUp":
				handlers.onKeyPan(0, KEY_PAN_PX);
				break;
			case "ArrowDown":
				handlers.onKeyPan(0, -KEY_PAN_PX);
				break;
			case "+":
			case "=":
				handlers.onKeyZoom(KEY_ZOOM_FACTOR);
				break;
			case "-":
			case "_":
				handlers.onKeyZoom(1 / KEY_ZOOM_FACTOR);
				break;
			case "0":
			case "f":
			case "F":
				handlers.onFitAll();
				break;
			case "Escape":
				handlers.onEscape();
				break;
			default:
				return;
		}
		e.preventDefault();
	};

	canvas.addEventListener("pointerdown", onPointerDown);
	canvas.addEventListener("pointermove", onPointerMove);
	canvas.addEventListener("pointerup", onPointerUp);
	canvas.addEventListener("pointercancel", onPointerCancel);
	canvas.addEventListener("lostpointercapture", onPointerCancel);
	canvas.addEventListener("pointerleave", onPointerLeave);
	canvas.addEventListener("wheel", onWheel, { passive: false });
	canvas.addEventListener("keydown", onKeyDown);

	return () => {
		canvas.removeEventListener("pointerdown", onPointerDown);
		canvas.removeEventListener("pointermove", onPointerMove);
		canvas.removeEventListener("pointerup", onPointerUp);
		canvas.removeEventListener("pointercancel", onPointerCancel);
		canvas.removeEventListener("lostpointercapture", onPointerCancel);
		canvas.removeEventListener("pointerleave", onPointerLeave);
		canvas.removeEventListener("wheel", onWheel);
		canvas.removeEventListener("keydown", onKeyDown);
	};
}
