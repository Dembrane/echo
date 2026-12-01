import { useEffect } from "react";

// Tells the server the person is still here. Only real input counts (pointer, keys,
// scrolling, coming back to the tab) and work they set going (an upload, a recording), at
// most once a minute across all their tabs. Background requests never count.

export const PING_EVERY_MS = 60_000;
const PING_JUST_SENT_MS = 5_000;

let busy = 0;
const busyListeners = new Set<() => void>();

/** Counts as activity until released. Returns the release. */
export function holdActive(): () => void {
	busy++;
	for (const listener of busyListeners) listener();
	let released = false;
	return () => {
		if (released) return;
		released = true;
		busy--;
		for (const listener of busyListeners) listener();
	};
}

/** Something the person did that no input on this page shows, such as a key in a frame. */
export function noteActivity(): void {
	holdActive()();
}

/** Counts as activity while `active`: for uploads and recordings left to run. */
export function useKeepActive(active: boolean): void {
	useEffect(() => (active ? holdActive() : undefined), [active]);
}

export interface ActivityTracker {
	/** Another tab pinged at this time, so this one need not for a minute. */
	heard: (at: number) => void;
	/** Pings now, for a person who asks to stay signed in. */
	pingNow: () => void;
	stop: () => void;
}

export function startActivityTracker(options: {
	ping: () => void;
	/** Called with the time of each ping, to pass on to other tabs. */
	onPing?: (at: number) => void;
	/** The last ping sent before this tracker started. */
	since?: number;
}): ActivityTracker {
	let sentAt = options.since ?? 0;
	let inputAt = 0;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let pointer = "";

	const send = () => {
		sentAt = Date.now();
		options.onPing?.(sentAt);
		options.ping();
	};

	// Pings now if a minute has passed, or when it has, so the last thing someone did
	// before leaving is counted too.
	const schedule = () => {
		if (timer) return;
		const wait = sentAt + PING_EVERY_MS - Date.now();
		if (wait <= 0) return send();
		timer = setTimeout(() => {
			timer = null;
			if (inputAt > sentAt) schedule();
		}, wait);
	};

	const active = () => {
		inputAt = Date.now();
		schedule();
	};

	// Browsers report a move when the page shifts under a still pointer.
	const moved = (event: Event) => {
		const { screenX, screenY } = event as PointerEvent;
		const at = `${screenX},${screenY}`;
		if (at === pointer) return;
		pointer = at;
		active();
	};

	const returned = () => {
		if (document.visibilityState === "visible") active();
	};

	// Not "scroll": the page scrolls itself while an answer streams in.
	const inputs = ["pointerdown", "keydown", "wheel", "touchstart", "touchmove"];
	const listening = { capture: true, passive: true };
	for (const type of inputs) window.addEventListener(type, active, listening);
	window.addEventListener("pointermove", moved, listening);
	document.addEventListener("visibilitychange", returned);

	let whileBusy: ReturnType<typeof setInterval> | null = null;
	const busyChanged = () => {
		if (busy > 0 && !whileBusy) {
			active();
			whileBusy = setInterval(active, PING_EVERY_MS);
		} else if (busy === 0 && whileBusy) {
			clearInterval(whileBusy);
			whileBusy = null;
			active();
		}
	};
	busyListeners.add(busyChanged);
	busyChanged();

	return {
		heard: (at) => {
			sentAt = Math.max(sentAt, at);
		},
		pingNow: () => {
			inputAt = Date.now();
			// The press itself may have just sent one.
			if (inputAt - sentAt >= PING_JUST_SENT_MS) send();
		},
		stop: () => {
			for (const type of inputs)
				window.removeEventListener(type, active, listening);
			window.removeEventListener("pointermove", moved, listening);
			document.removeEventListener("visibilitychange", returned);
			busyListeners.delete(busyChanged);
			if (timer) clearTimeout(timer);
			if (whileBusy) clearInterval(whileBusy);
		},
	};
}
