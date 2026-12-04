import { type RefObject, useEffect, useRef, useState } from "react";

export type CardIntent = "left" | "right";

/** Travel before a direction locks. */
const ARM_PX = 26;
/** Sideways travel that fires on release. */
const FIRE_PX = 68;
/** The sideways travel must lead the vertical by this much to lock. */
const LOCK_RATIO = 1.4;
const IGNORE = 'button, a, input, textarea, [role="button"]';

interface Options {
	enabled: boolean;
	onLeft: () => void;
	onRight: () => void;
}

/**
 * The two gestures of a card, on pointer events: a swipe left or right. A vertical drag is
 * never the card's; the stage scrolls (the card sets touch-action: pan-y). The drag is
 * written to the element through the ref (no render per move); `data-intent` and
 * `data-dragging` on it drive the tints and the spring back in ReceiptCard.module.css.
 * Returns the locked direction, for the stamp in the card's head row.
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
		let locked = false;
		let dead = false;

		const reset = () => {
			start = null;
			locked = false;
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
			if (!locked) {
				if (Math.hypot(dx, dy) < ARM_PX) return;
				if (Math.abs(dx) <= LOCK_RATIO * Math.abs(dy)) {
					dead = true;
					return;
				}
				locked = true;
				el.dataset.dragging = "";
			}
			const next: CardIntent = dx > 0 ? "right" : "left";
			if (el.dataset.intent !== next) {
				el.dataset.intent = next;
				setIntent(next);
			}
			el.style.transform = `translateX(${dx}px) rotate(${dx * 0.03}deg)`;
		};

		const up = (e: PointerEvent) => {
			if (!start || !mine(e)) return;
			const dx = e.clientX - start.x;
			const fire = locked && Math.abs(dx) > FIRE_PX;
			reset();
			if (!fire) return;
			if (dx > 0) opts.current.onRight();
			else opts.current.onLeft();
		};

		// A cancelled drag, or one whose capture the browser took away, springs back.
		const drop = (e: PointerEvent) => {
			if (mine(e)) reset();
		};

		el.addEventListener("pointerdown", down);
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerup", up);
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
