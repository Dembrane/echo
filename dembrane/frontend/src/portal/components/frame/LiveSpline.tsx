import { useReducedMotion } from "@mantine/hooks";
import { useEffect, useRef } from "react";
import { testId } from "@/lib/testUtils";

export type ChannelTone = "healthy" | "warning" | "danger";

const TONE_COLOR: Record<ChannelTone, string> = {
	danger: "var(--app-danger)",
	healthy: "var(--app-action)",
	warning: "var(--app-warning)",
};

const WIDTH = 180;
const MID = 12;
/** Samples on screen. At one per SAMPLE_MS, a sound crosses the line in about 3.3 s. */
export const HISTORY = 60;
/** One sample every 55 ms, about 18 a second. */
export const SAMPLE_MS = 55;
/** Under reduced motion: one sample, and one redraw, every 250 ms. */
const REDUCED_MS = 250;
/** RMS at or under this is silence and draws flat. */
const NOISE_FLOOR = 0.008;
/** RMS that reaches the full height. */
const LOUD = 0.3;
/** The tallest a sample draws from the middle, in viewBox units of the 24 high box. */
const PEAK = 10;
const STEP = WIDTH / (HISTORY + 1);

/**
 * A level's height from the middle: 0 at the noise floor, about 2.1 at a soft 0.02, 3.8 at
 * 0.05, 7 at 0.15, 9.1 at 0.25 and PEAK from 0.3 up.
 */
export const heightOf = (level: number) =>
	level <= NOISE_FLOOR
		? 0
		: PEAK * Math.min(1, (level - NOISE_FLOOR) / (LOUD - NOISE_FLOOR)) ** 0.5;

const clampY = (y: number) => Math.min(MID * 2 - 1, Math.max(1, y));
const num = (n: number) => n.toFixed(1);

/**
 * The line through the history: `heights` oldest first on the left, newest on the right,
 * every sample shifted `offset` (0 to 1) of a step to the left so it glides between
 * samples. Samples alternate above and below the middle by `parity` + index, so each keeps
 * its side as it travels. A new sample enters flat and grows over the rightmost 2 steps and out over the leftmost
 * 4, both ends pinned to the middle, a Catmull-Rom curve through the points. All zeros is
 * flat.
 */
export const historyPath = (
	heights: ArrayLike<number>,
	offset = 0,
	parity = 0,
): string => {
	const n = heights.length;
	const xs = [0];
	const ys = [MID];
	for (let i = 0; i < n; i++) {
		const x = (i + 1 - offset) * STEP;
		const fade = Math.min(1, x / (5 * STEP), (WIDTH - x - STEP) / (2 * STEP));
		const sign = (i + parity) % 2 ? -1 : 1;
		xs.push(x);
		ys.push(clampY(MID + sign * heights[i] * Math.max(0, fade)));
	}
	xs.push(WIDTH);
	ys.push(MID);
	const last = xs.length - 1;
	let d = `M 0 ${MID}`;
	for (let k = 0; k < last; k++) {
		const a = Math.max(0, k - 1);
		const b = Math.min(last, k + 2);
		d += ` C ${num(xs[k] + (xs[k + 1] - xs[a]) / 6)} ${num(clampY(ys[k] + (ys[k + 1] - ys[a]) / 6))}`;
		d += ` ${num(xs[k + 1] - (xs[b] - xs[k]) / 6)} ${num(clampY(ys[k + 1] - (ys[b] - ys[k]) / 6))}`;
		d += ` ${num(xs[k + 1])} ${num(ys[k + 1])}`;
	}
	return d;
};

const FLAT = historyPath(new Float32Array(HISTORY));

/**
 * The Channel's live microphone line: the last few seconds of `level`, entering on the
 * right and travelling left towards the logo, so speech stays visible after it stops. Each
 * sample is the loudest level read since the previous one. A requestAnimationFrame loop
 * writes the path through a ref, so nothing re-renders per frame. Paused, it stops and
 * leaves the line as it is; a hidden tab stops it too. Under reduced motion it takes a
 * sample and steps every 250 ms without gliding.
 */
export const LiveSpline = ({
	level,
	tone,
	paused,
}: {
	level: () => number;
	tone: ChannelTone;
	paused: boolean;
}) => {
	const path = useRef<SVGPathElement>(null);
	const levelRef = useRef(level);
	levelRef.current = level;
	const history = useRef(new Float32Array(HISTORY));
	const count = useRef(0);
	const loudest = useRef(0);
	// Read at once, not after mount, so a reduced-motion device never starts the loop.
	const reducedMotion = useReducedMotion(false, {
		getInitialValueInEffect: false,
	});

	useEffect(() => {
		const el = path.current;
		if (!el || paused) return;
		const push = () => {
			const h = history.current;
			h.copyWithin(0, 1);
			h[HISTORY - 1] = heightOf(loudest.current);
			loudest.current = 0;
			count.current++;
		};
		const draw = (offset: number) =>
			el.setAttribute(
				"d",
				historyPath(history.current, offset, count.current % 2),
			);

		if (reducedMotion) {
			const id = setInterval(() => {
				loudest.current = levelRef.current();
				push();
				// Offset 1: the newest sample shows at half height and the oldest sits at the edge.
				draw(1);
			}, REDUCED_MS);
			return () => clearInterval(id);
		}

		let frame = 0;
		let last = -1;
		const tick = (now: number) => {
			loudest.current = Math.max(loudest.current, levelRef.current());
			if (last < 0) last = now;
			// ponytail: a long-stalled frame pushes once per missed sample, capped at a screenful.
			for (let i = 0; now - last >= SAMPLE_MS && i < HISTORY; i++) {
				push();
				last += SAMPLE_MS;
			}
			if (now - last >= SAMPLE_MS) last = now;
			draw((now - last) / SAMPLE_MS);
			frame = requestAnimationFrame(tick);
		};
		const start = () => {
			if (frame || document.hidden) return;
			last = -1;
			frame = requestAnimationFrame(tick);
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
