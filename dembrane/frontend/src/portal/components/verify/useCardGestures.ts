import { type RefObject, useEffect, useRef, useState } from "react";

export type CardIntent = "left" | "right" | "up" | "down";

/** Travel before a direction locks. */
const ARM_PX = 26;
/** Travel along the locked axis that fires on release. */
const FIRE_PX = 68;
/** One axis must lead the other by this much to lock. */
const LOCK_RATIO = 1.4;
const IGNORE = 'button, a, input, textarea, [role="button"]';

interface Options {
	enabled: boolean;
	/** The stage does not scroll, so a vertical drag is the card's. */
	canVertical: boolean;
	onLeft: () => void;
	onRight: () => void;
	onUp: () => void;
	onDown: () => void;
}

const intentOf = (axis: "x" | "y", dx: number, dy: number): CardIntent =>
	axis === "x" ? (dx > 0 ? "right" : "left") : dy < 0 ? "up" : "down";

/**
 * The four gestures of a card, on pointer events. The drag is written to the element
 * through the ref (no render per move); `data-intent` and `data-dragging` on it drive the
 * tints and the spring back in ReceiptCard.module.css. Returns the locked direction, for
 * the stamp in the card's head row.
 */
export const useCardGestures = (
	ref: RefObject<HTMLElement | null>,
	options: Options,
): CardIntent | null => {
	const [intent, setIntent] = useState<CardIntent | null>(null);
	const opts = useRef(options);
	opts.current = options;

	useEffect(() => {
		const el = ref.current;
		if (!el || !options.enabled) return;
		/** The one pointer that drags; a second finger is ignored. */
		let start: { id: number; x: number; y: number } | null = null;
		let axis: "x" | "y" | null = null;
		let dead = false;

		const reset = () => {
			start = null;
			axis = null;
			dead = false;
			el.style.transform = "";
			delete el.dataset.intent;
			delete el.dataset.dragging;
			setIntent(null);
		};

		const down = (e: PointerEvent) => {
			if (start || e.button > 0) return;
			if ((e.target as Element | null)?.closest?.(IGNORE)) return;
			start = { id: e.pointerId, x: e.clientX, y: e.clientY };
			// The release lands here even off the card (a mouse); touch does this by itself.
			try {
				el.setPointerCapture(e.pointerId);
			} catch {}
		};

		const mine = (e: PointerEvent) => start?.id === e.pointerId;

		const move = (e: PointerEvent) => {
			if (!start || !mine(e) || dead) return;
			const dx = e.clientX - start.x;
			const dy = e.clientY - start.y;
			if (!axis) {
				if (Math.hypot(dx, dy) < ARM_PX) return;
				if (Math.abs(dx) > LOCK_RATIO * Math.abs(dy)) axis = "x";
				else if (
					Math.abs(dy) > LOCK_RATIO * Math.abs(dx) &&
					opts.current.canVertical
				)
					axis = "y";
				else {
					dead = true;
					return;
				}
				el.dataset.dragging = "";
			}
			const next = intentOf(axis, dx, dy);
			if (el.dataset.intent !== next) {
				el.dataset.intent = next;
				setIntent(next);
			}
			el.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx * 0.03}deg)`;
		};

		const up = (e: PointerEvent) => {
			if (!start || !mine(e)) return;
			const dx = e.clientX - start.x;
			const dy = e.clientY - start.y;
			const locked = axis;
			reset();
			if (!locked || Math.abs(locked === "x" ? dx : dy) <= FIRE_PX) return;
			const o = opts.current;
			({ down: o.onDown, left: o.onLeft, right: o.onRight, up: o.onUp })[
				intentOf(locked, dx, dy)
			]();
		};

		el.addEventListener("pointerdown", down);
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerup", up);
		// A cancelled drag, or one whose capture the browser took away, springs back.
		const drop = (e: PointerEvent) => {
			if (mine(e)) reset();
		};

		el.addEventListener("pointercancel", drop);
		el.addEventListener("lostpointercapture", drop);
		return () => {
			el.removeEventListener("pointerdown", down);
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerup", up);
			el.removeEventListener("pointercancel", drop);
			el.removeEventListener("lostpointercapture", drop);
			reset();
		};
	}, [ref, options.enabled]);

	return intent;
};

/**
 * True while the scrolling element around `inner` (its parent) does not scroll: then a
 * vertical drag on the card can be a gesture. Measured with a ResizeObserver on both.
 */
export const useStageFits = (inner: HTMLElement | null): boolean => {
	const [fits, setFits] = useState(true);
	useEffect(() => {
		const outer = inner?.parentElement;
		if (!inner || !outer || typeof ResizeObserver === "undefined") return;
		const measure = () => setFits(outer.scrollHeight <= outer.clientHeight + 1);
		const observer = new ResizeObserver(measure);
		observer.observe(inner);
		observer.observe(outer);
		measure();
		return () => observer.disconnect();
	}, [inner]);
	return fits;
};
