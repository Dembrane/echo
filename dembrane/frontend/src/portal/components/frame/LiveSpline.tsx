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
const POINTS = 26;

/** The line for one frame: flat at `amp` 0, a travelling wave as it rises. */
export const splinePath = (amp: number, phase: number): string => {
	let d = `M 0 ${MID}`;
	for (let i = 1; i <= POINTS; i++) {
		const t = i / POINTS;
		const wave =
			0.62 * Math.sin(t * 14 + phase) +
			0.28 * Math.sin(t * 25 - phase * 1.4) +
			0.1 * Math.cos(t * 37 + phase * 0.7);
		const y = MID + Math.sin(t * Math.PI) * amp * 8.5 * wave;
		d += ` L ${(t * WIDTH).toFixed(1)} ${y.toFixed(1)}`;
	}
	return d;
};

/** The bar meter's curve and gain: a level of 0.25 fills the line. */
const targetOf = (level: number) =>
	Math.min(1, Math.max(0, Math.sqrt(Math.max(0, level)) * 2));

const FLAT = splinePath(0, 0);

/**
 * The Channel's live microphone line. A requestAnimationFrame loop writes the path through a
 * ref, so nothing re-renders per frame. Paused, it stops and leaves the line as it is; a
 * hidden tab stops it too. Under reduced motion it swells and flattens every 250 ms but
 * does not travel.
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
	const amp = useRef(0);
	const phase = useRef(0);
	// Read at once, not after mount, so a reduced-motion device never starts the loop.
	const reducedMotion = useReducedMotion(false, {
		getInitialValueInEffect: false,
	});

	useEffect(() => {
		const el = path.current;
		if (!el || paused) return;
		const draw = () =>
			el.setAttribute("d", splinePath(amp.current, phase.current));

		if (reducedMotion) {
			const id = setInterval(() => {
				amp.current = targetOf(levelRef.current());
				phase.current = 0;
				draw();
			}, 250);
			return () => clearInterval(id);
		}

		let frame = 0;
		const tick = () => {
			amp.current += (targetOf(levelRef.current()) - amp.current) * 0.18;
			phase.current += 0.08 + 0.26 * amp.current;
			draw();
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
