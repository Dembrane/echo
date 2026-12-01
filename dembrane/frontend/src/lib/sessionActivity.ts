import { useEffect } from "react";

// Tells the server the person is still here. Only real input counts (pointer, keys,
// scrolling, coming back to the tab) and work they set going (an upload, a recording), at
// most once a minute in each tab, and a tab with nothing newer than another has reported
// stays quiet. Background requests never count. Each ping says how long ago the input was,
// so the idle limit runs from the input itself.

export const PING_EVERY_MS = 60_000;
const REPORTED_JUST_NOW_MS = 5_000;
// The server counts at most a minute back. A ping held up longer than this (a sleeping
// computer, a throttled tab) is kept back: sent, it would make old input look newer.
const OLDEST_INPUT_MS = PING_EVERY_MS + 1_000;

/** A ping that went out: when, and the time of the input it reported. */
export interface SentPing {
	at: number;
	inputAt: number;
}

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
	/** Another tab pinged: input it covered needs no ping from this one. */
	heard: (ping: SentPing) => void;
	/** Pings now, for a person who asks to stay signed in. */
	pingNow: () => void;
	stop: () => void;
}

export function startActivityTracker(options: {
	ping: (inputAgeMs: number) => void;
	/** Called with each ping, to pass on to other tabs. */
	onPing?: (ping: SentPing) => void;
	/** The last ping sent before this tracker started. */
	since?: SentPing;
}): ActivityTracker {
	let sentAt = options.since?.at ?? 0;
	let reportedInputAt = options.since?.inputAt ?? 0;
	let inputAt = 0;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let pointer = "";

	const send = () => {
		const now = Date.now();
		const age = Math.max(0, now - inputAt);
		if (age > OLDEST_INPUT_MS) return;
		sentAt = now;
		reportedInputAt = inputAt;
		options.onPing?.({ at: sentAt, inputAt });
		options.ping(age);
	};

	// Pings now if a minute has passed, or when it has, so the last thing someone did
	// before leaving is counted too.
	const schedule = () => {
		if (timer) return;
		const wait = sentAt + PING_EVERY_MS - Date.now();
		if (wait <= 0) return send();
		timer = setTimeout(() => {
			timer = null;
			if (inputAt > reportedInputAt) schedule();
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
		heard: (ping) => {
			reportedInputAt = Math.max(reportedInputAt, ping.inputAt);
			// Newer input here keeps its own turn: put off, it would be too old to report.
			if (inputAt <= reportedInputAt) sentAt = Math.max(sentAt, ping.at);
		},
		pingNow: () => {
			inputAt = Date.now();
			// The press itself may have just reported it.
			if (inputAt - reportedInputAt >= REPORTED_JUST_NOW_MS) send();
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
