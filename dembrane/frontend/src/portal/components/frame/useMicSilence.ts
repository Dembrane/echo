import { useEffect, useRef, useState } from "react";

/**
 * Below this the microphone is producing nothing at all. Not "nobody is talking": a live
 * microphone in a silent room still returns room tone well above this. A muted, unplugged
 * or stolen-by-another-app microphone returns a flat signal, which is what this catches.
 */
export const SILENT_LEVEL = 0.002;

/**
 * How long that has to hold before we say so. Long enough to sit through a pause in the
 * conversation, short enough that somebody talking into a dead microphone finds out while
 * they still remember what they said.
 */
export const SILENCE_MS = 8000;

const SAMPLE_MS = 100;

/**
 * Whether the microphone has been silent for SILENCE_MS. Any sound clears it at once. A
 * pause resets the count and is never silence: counting it would report a dead microphone
 * the moment recording resumed.
 */
export const useMicSilence = (
	peekAudioLevel: (() => number | null) | undefined,
	paused: boolean,
): boolean => {
	const [silent, setSilent] = useState(false);
	const silentSince = useRef<number | null>(null);
	// Read through a ref: a new function each render must not restart the count.
	const peek = useRef(peekAudioLevel);
	peek.current = peekAudioLevel;
	const metered = peekAudioLevel !== undefined;

	useEffect(() => {
		silentSince.current = null;
		setSilent(false);
		if (!metered || paused) return;
		const id = setInterval(() => {
			// An unavailable or suspended analyser is not evidence of a muted mic.
			const level = peek.current?.();
			if (level == null || level > SILENT_LEVEL) {
				silentSince.current = null;
				setSilent(false);
				return;
			}
			silentSince.current ??= Date.now();
			if (Date.now() - silentSince.current >= SILENCE_MS) setSilent(true);
		}, SAMPLE_MS);
		return () => clearInterval(id);
	}, [metered, paused]);

	return silent;
};
