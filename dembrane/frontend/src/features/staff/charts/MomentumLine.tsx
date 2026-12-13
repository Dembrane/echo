/** Momentum over time as a small line, oldest on the left. */
export function MomentumLine({ values }: { values: number[] }) {
	const max = Math.max(1, ...values);
	const w = 120;
	const h = 24;
	const points = values
		.map(
			(v, i) =>
				`${((i / Math.max(1, values.length - 1)) * w).toFixed(1)},${(h - (v / max) * h).toFixed(1)}`,
		)
		.join(" ");
	return (
		<svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
			<polyline
				points={points}
				fill="none"
				stroke="currentColor"
				strokeWidth={1.5}
			/>
		</svg>
	);
}
