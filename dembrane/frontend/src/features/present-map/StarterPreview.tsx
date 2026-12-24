import classes from "./AskMapActions.module.css";

export type Starter =
	| "story"
	| "stakeholders"
	| "feedback"
	| "popcorn"
	| "help"
	| "report"
	| "library";

const cells = [
	[1, 0, 3],
	[2, 0, 1],
	[2, 1, 3],
	[3, 0, 4],
	[3, 1, 0],
	[3, 2, 2],
	[4, 0, 2],
	[4, 1, 1],
	[4, 2, 1],
	[4, 3, 4],
] as const;
const points = [
	[10, 20],
	[31, 8],
	[39, 31],
	[66, 16],
	[59, 42],
	[86, 39],
] as const;

/** A small illustration of the interaction, independent of project data. */
export function StarterPreview({ kind }: { kind: Starter }) {
	const drawing = () => {
		switch (kind) {
			case "stakeholders":
				return (
					<>
						{[0, 1, 2, 3].map((i) => (
							<path key={i} d={`M11 ${9 + i * 12}h11 M${31 + i * 12} 1v2`} />
						))}
						{cells.map(([col, row, d]) => (
							<rect
								key={col * 10 + row}
								x={26 + (col - 1) * 12}
								y={5 + row * 12}
								width="9"
								height="9"
								fill="currentColor"
								fillOpacity={0.04 + d * 0.17}
								stroke="none"
							/>
						))}
						<path
							className={classes.pulse}
							d="M60 3.5h12v12H60z"
							stroke="var(--app-action)"
						/>
					</>
				);
			case "feedback":
				return (
					<>
						<path d="M6 4h50v23H21l-8 7v-7H6z" opacity=".55" />
						<path d="M13 12h26m-26 7h17" opacity=".55" />
						<g className={classes.arrive}>
							<path
								d="M39 21h49v22h-7v6l-9-6H39z"
								fill="var(--app-background)"
							/>
							<path d="M46 29h32m-32 6h21" />
						</g>
					</>
				);
			case "popcorn":
				return (
					<>
						<path d="M32 3h47v31H32z" opacity=".25" />
						<path
							d="M25 10h47v31H25z"
							fill="var(--app-background)"
							opacity=".55"
						/>
						<g className={classes.arrive}>
							<path d="M18 17h47v31H18z" fill="var(--app-background)" />
							<path d="M24 24h7m-7 8h34m-34 6h26" />
						</g>
					</>
				);
			case "report":
				return (
					<>
						<path d="M26 3h39v46H26z" />
						<path d="M32 11h20" strokeWidth="2.5" />
						<path
							className={classes.trace}
							pathLength={1}
							d="M32 19h27m-27 4h21m-21 7h27m-27 4h24m-24 4h15"
						/>
					</>
				);
			case "library":
				return (
					<>
						<path d="M18 7h11v35H18zM33 5h12v37H33zM50 10l10-4 12 32-10 4zM12 46h70" />
						<path d="M20 14h7m8-3h8m11 5l6-2" strokeWidth="2" />
					</>
				);
			case "help":
				return (
					<>
						<path d="M12 27h13l5-12 8 24 6-17 5 5h31" opacity=".6" />
						<circle cx="69" cy="27" r="13" fill="var(--app-background)" />
						<path d="M63 27l4 4 8-9" className={classes.trace} pathLength={1} />
					</>
				);
			case "story":
				return (
					<>
						<path d="M10 20L31 8l8 23 27-15-7 26 27-3" opacity=".25" />
						<path
							d="M10 20L31 8l8 23 27-15-7 26"
							pathLength={1}
							className={classes.trace}
						/>
						{points.map(([x, y]) => (
							<circle
								key={x}
								cx={x}
								cy={y}
								r={3.5}
								fill="var(--app-background)"
							/>
						))}
						<circle cx={59} cy={42} r={8} className={classes.pulse} />
					</>
				);
		}
	};
	return (
		<svg
			viewBox="0 0 96 52"
			width="96"
			height="52"
			aria-hidden="true"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.25"
			className={classes.example}
		>
			{drawing()}
		</svg>
	);
}
