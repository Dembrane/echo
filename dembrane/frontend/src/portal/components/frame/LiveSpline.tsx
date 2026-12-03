import { useReducedMotion } from "@mantine/hooks";
import { useEffect, useRef } from "react";
import { testId } from "@/lib/testUtils";

export type ChannelTone = "healthy" | "warning" | "danger";

const TONE_COLOR: Record<ChannelTone, string> = {
	danger: "var(--app-danger)",
	healthy: "var(--app-action)",
	warning: "var(--app-warning)",
};

const WIDTH = 130;
const MID = 12;
const POINTS = 48;

/**
 * The line for one frame: flat at `amp` 0, a travelling wave as it rises. A strong
 * fundamental with four overtones, and a slow swell scaled by `amp` so silence stays flat.
 * Loud peaks clip to the box.
 */
export const splinePath = (amp: number, phase: number): string => {
	const gain = amp * 13 * (1 + 0.15 * Math.sin(phase * 0.9));
	let d = `M 0 ${MID}`;
	for (let i = 1; i <= POINTS; i++) {
		const t = i / POINTS;
		const wave =
			0.55 * Math.sin(t * 9 + phase) +
			0.25 * Math.sin(t * 16 - phase * 1.3) +
			0.15 * Math.sin(t * 24 + phase * 0.6) +
			0.1 * Math.cos(t * 33 - phase * 1.9) +
			0.07 * Math.sin(t * 43 + phase * 2.4);
		const y = Math.min(
			MID * 2 - 1,
			Math.max(1, MID + Math.sin(t * Math.PI) * gain * wave),
		);
		d += ` L ${(t * WIDTH).toFixed(1)} ${y.toFixed(1)}`;
	}
	return d;
};

/**
 * The level's curve: a quiet voice shows as a ripple and only a loud one fills the line.
 * An RMS of 0.05 gives about 0.12, 0.2 about 0.4, and 0.71 and up 1.
 */
export const targetOf = (level: number) =>
	Math.min(1, Math.max(0, level * 1.4)) ** 0.75;

const SPECTRUM_POINTS = 36;
/** How far the loudest bin reaches from the middle, in viewBox units of the 24 high box. */
const PEAK = 10;
/**
 * The byte that reads as nothing. With the analyser's default -100 to -30 dB range, 110 is
 * about -70 dB, above a quiet room, so silence draws flat. Soft speech lands near 150
 * (about 3 units), ordinary speech near 200 (6) and a loud voice near 250 (10).
 */
const FLOOR = 110;

const clampY = (y: number) => Math.min(MID * 2 - 1, Math.max(1, y));
const num = (n: number) => n.toFixed(1);

/**
 * Reads the voice band onto `out`, one point per slot, interpolating between bins, each
 * in [0, 1] above FLOOR. Writes into `out` so a frame allocates nothing.
 */
export const sampleSpectrum = (bins: ArrayLike<number>, out: Float32Array) => {
	const n = bins.length;
	for (let i = 0; i < out.length; i++) {
		if (n === 0) {
			out[i] = 0;
			continue;
		}
		const x = out.length > 1 ? (i / (out.length - 1)) * (n - 1) : 0;
		const lo = Math.floor(x);
		const hi = Math.min(n - 1, lo + 1);
		const byte = bins[lo] + (bins[hi] - bins[lo]) * (x - lo);
		out[i] = Math.max(0, (byte - FLOOR) / (255 - FLOOR));
	}
};

/**
 * The line through a spectrum: one point per value in `amps` ([0, 1]), alternately above
 * and below the middle, low frequencies on the left. A Hann window pins both ends to the
 * middle, and a Catmull-Rom curve through the points keeps it smooth. All zeros is flat.
 */
export const spectrumPath = (amps: ArrayLike<number>): string => {
	const n = amps.length;
	const x = (k: number) => (k / (n + 1)) * WIDTH;
	const y = (k: number) => {
		if (k <= 0 || k > n) return MID;
		const sign = k % 2 ? -1 : 1;
		return clampY(
			MID + sign * amps[k - 1] * PEAK * Math.sin((k / (n + 1)) * Math.PI),
		);
	};
	let d = `M 0 ${MID}`;
	for (let k = 0; k <= n; k++) {
		const a = Math.max(0, k - 1);
		const b = Math.min(n + 1, k + 2);
		d += ` C ${num(x(k) + (x(k + 1) - x(a)) / 6)} ${num(clampY(y(k) + (y(k + 1) - y(a)) / 6))}`;
		d += ` ${num(x(k + 1) - (x(b) - x(k)) / 6)} ${num(clampY(y(k + 1) - (y(b) - y(k)) / 6))}`;
		d += ` ${num(x(k + 1))} ${num(y(k + 1))}`;
	}
	return d;
};

const FLAT = splinePath(0, 0);

/**
 * The Channel's live microphone line. Given `frequencyData` that returns bins, it draws the
 * voice band's spectrum; otherwise a travelling wave scaled by `level`. A
 * requestAnimationFrame loop writes the path through a ref, so nothing re-renders per frame. Paused, it stops and leaves the line as it is; a
 * hidden tab stops it too. Under reduced motion it swells and flattens every 250 ms but
 * does not travel.
 */
export const LiveSpline = ({
	level,
	frequencyData,
	tone,
	paused,
}: {
	level: () => number;
	/** The recorder's voice-band spectrum (getFrequencyData). Null or absent: the level line. */
	frequencyData?: () => Uint8Array | null;
	tone: ChannelTone;
	paused: boolean;
}) => {
	const path = useRef<SVGPathElement>(null);
	const levelRef = useRef(level);
	levelRef.current = level;
	const frequencyRef = useRef(frequencyData);
	frequencyRef.current = frequencyData;
	const target = useRef(new Float32Array(SPECTRUM_POINTS));
	const bins = useRef(new Float32Array(SPECTRUM_POINTS));
	const amp = useRef(0);
	const phase = useRef(0);
	// Read at once, not after mount, so a reduced-motion device never starts the loop.
	const reducedMotion = useReducedMotion(false, {
		getInitialValueInEffect: false,
	});

	useEffect(() => {
		const el = path.current;
		if (!el || paused) return;
		// One frame: the spectrum when there is one, else the level. `ease` false jumps
		// straight to the target; true rises fast and falls slowly, so a quiet voice shows.
		const step = (ease: boolean) => {
			const spectrum = frequencyRef.current?.();
			if (spectrum) {
				sampleSpectrum(spectrum, target.current);
				for (let i = 0; i < SPECTRUM_POINTS; i++) {
					const to = target.current[i];
					const from = bins.current[i];
					bins.current[i] = ease
						? from + (to - from) * (to > from ? 0.45 : 0.16)
						: to;
				}
				el.setAttribute("d", spectrumPath(bins.current));
				return;
			}
			const to = targetOf(levelRef.current());
			amp.current = ease
				? amp.current + (to - amp.current) * (to > amp.current ? 0.4 : 0.12)
				: to;
			phase.current = ease ? phase.current + 0.1 + 0.32 * amp.current : 0;
			el.setAttribute("d", splinePath(amp.current, phase.current));
		};

		if (reducedMotion) {
			const id = setInterval(() => step(false), 250);
			return () => clearInterval(id);
		}

		let frame = 0;
		const tick = () => {
			step(true);
			frame = requestAnimationFrame(tick);
		};
		const start = () => {
			if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
		};
		const stop = () => {
			cancelAnimationFrame(frame);
			frame = 0;
		};
		const onVisibility = () => (document.hidden ? stop() : start());
		document.addEventListener("visibilitychange", onVisibility);
		start();
		return () => {
			stop();
			document.removeEventListener("visibilitychange", onVisibility);
		};
	}, [paused, reducedMotion]);

	return (
		<span
			aria-hidden
			className="flex h-6 min-w-0 flex-1 items-center"
			style={{ color: TONE_COLOR[tone] }}
			data-tone={tone}
			{...testId("portal-channel-spline")}
		>
			<svg
				aria-hidden="true"
				viewBox={`0 0 ${WIDTH} 24`}
				preserveAspectRatio="none"
				className="block h-6 w-full"
			>
				<path
					ref={path}
					d={FLAT}
					fill="none"
					stroke="currentColor"
					strokeWidth={1.6}
					strokeLinecap="round"
					strokeLinejoin="round"
				/>
			</svg>
		</span>
	);
};
