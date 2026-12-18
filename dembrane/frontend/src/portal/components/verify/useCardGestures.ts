import { type RefObject, useEffect, useRef, useState } from "react";

export type CardIntent = "left" | "right";

/** Finger travel before a direction locks. */
const ARM_PX = 26;
/** Finger travel that fires on release. */
const FIRE_PX = 68;
/** The sideways travel must lead the vertical by this much to lock. */
const LOCK_RATIO = 1.4;
/** The card tilts this much per pixel it has moved, up to TILT_MAX_DEG. */
const TILT_DEG = 0.03;
const TILT_MAX_DEG = 5;
const IGNORE = 'button, a, input, textarea, [role="button"]';

interface Options {
	enabled: boolean;
	/** The card shown. A deck that outlives its cards passes it, so each new card is listened to. */
	card?: string;
	onLeft: () => void;
	onRight: () => void;
}

/**
 * The two gestures of a card, on pointer events: a swipe left or right. A vertical drag is
 * never the card's; the stage scrolls (the card sets touch-action: pan-y). The drag is
 * written as numbers on the card's parent, DeckCard's stack (no render per move):
 * --deck-x and --deck-r, the card's travel and tilt, and --deck-pull, 0 at the lock and 1
 * at the line where letting go fires. `data-dragging`, `data-intent` and, past that line,
 * `data-ready` go on the card. DeckCard.module.css draws all of it. Returns the locked
 * direction, for the stamp in the card's head row.
 */
export const useCardGestures = (
	ref: RefObject<HTMLElement | null>,
	options: Options,
): CardIntent | null => {
	const [intent, setIntent] = useState<CardIntent | null>(null);
	const opts = useRef(options);
	opts.current = options;

	// biome-ignore lint/correctness/useExhaustiveDependencies: a new card is a new element to listen to
	useEffect(() => {
		const el = ref.current;
		const stack = el?.parentElement;
		if (!el || !stack || !options.enabled) return;
		/** The one pointer that drags; a second finger is ignored. */
		let start: { id: number; x: number; y: number } | null = null;
		/** Where the card's own travel starts: the lock point, so it moves off from rest. 0 until locked. */
		let from = 0;
		let dead = false;

		const travel = (e: PointerEvent) =>
			start ? e.clientX - start.x - from : 0;

		/** The pointer is done with the card. */
		const release = () => {
			start = null;
			from = 0;
			dead = false;
			setIntent(null);
		};

		/** The card is drawn at rest again. */
		const clear = () => {
			for (const name of ["--deck-x", "--deck-r", "--deck-pull"])
				stack.style.removeProperty(name);
			delete el.dataset.intent;
			delete el.dataset.dragging;
			delete el.dataset.ready;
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
			if (!from) {
				const dx = e.clientX - start.x;
				const dy = e.clientY - start.y;
				if (Math.hypot(dx, dy) < ARM_PX) return;
				if (Math.abs(dx) <= LOCK_RATIO * Math.abs(dy)) {
					dead = true;
					return;
				}
				from = Math.sign(dx) * ARM_PX;
				el.dataset.dragging = "";
			}
			const x = travel(e);
			const pull = Math.min(1, Math.abs(x) / (FIRE_PX - ARM_PX));
			const next: CardIntent = (x || from) > 0 ? "right" : "left";
			if (el.dataset.intent !== next) {
				el.dataset.intent = next;
				setIntent(next);
			}
			if (pull === 1) el.dataset.ready = "";
			else delete el.dataset.ready;
			const tilt = Math.max(
				-TILT_MAX_DEG,
				Math.min(TILT_MAX_DEG, x * TILT_DEG),
			);
			stack.style.setProperty("--deck-x", `${x}px`);
			stack.style.setProperty("--deck-r", `${tilt}deg`);
			stack.style.setProperty("--deck-pull", String(pull));
		};

		const up = (e: PointerEvent) => {
			if (!start || !mine(e)) return;
			const x = from ? travel(e) : 0;
			release();
			if (Math.abs(x) <= FIRE_PX - ARM_PX) {
				clear();
				return;
			}
			// The pose stays for this frame: a card that leaves is drawn leaving from it (DeckCard).
			if (x > 0) opts.current.onRight();
			else opts.current.onLeft();
			requestAnimationFrame(clear);
		};

		// A cancelled drag, or one whose capture the browser took away, springs back.
		const drop = (e: PointerEvent) => {
			if (!mine(e)) return;
			release();
			clear();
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
			release();
			clear();
		};
	}, [ref, options.enabled, options.card]);

	return intent;
};
