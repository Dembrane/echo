import { Box, Text } from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";
import classes from "./charts.module.css";

export type StatStripTone = "default" | "primary" | "positive" | "danger";

export interface StatStripItem {
	id: string;
	label: ReactNode;
	value: ReactNode;
	hint?: ReactNode;
	tone?: StatStripTone;
	onClick?: () => void;
	active?: boolean;
}

export interface StatStripProps {
	items: ReadonlyArray<StatStripItem>;
	ariaLabel?: string;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

function toneColor(tone: StatStripTone = "default"): string | undefined {
	switch (tone) {
		case "primary":
			return "var(--mantine-color-primary-7)";
		case "positive":
			return "var(--mantine-color-green-7)";
		case "danger":
			return "var(--mantine-color-red-7)";
		default:
			return undefined;
	}
}

export function StatStrip({ items, ariaLabel }: StatStripProps) {
	if (items.length === 0) return null;

	const stripStyle = {
		"--stat-cols": Math.min(Math.max(items.length, 1), 6),
	} as CSSProperties;

	return (
		<Box
			role={ariaLabel ? "region" : undefined}
			aria-label={ariaLabel}
			data-joined=""
			className={classes.statStrip}
			style={stripStyle}
		>
			{items.map((item) => {
				const valueColor = toneColor(item.tone);
				const content = (
					<>
						<Text size="xs" c="dimmed" className={classes.statLabel}>
							{item.label}
						</Text>
						<Text
							size="xl"
							lh={1.15}
							className={classes.statValue}
							style={valueColor ? { ...TABULAR, color: valueColor } : TABULAR}
						>
							{item.value}
						</Text>
						{item.hint != null && (
							<Text
								size="xs"
								c="dimmed"
								component="div"
								className={classes.statHint}
								style={TABULAR}
							>
								{item.hint}
							</Text>
						)}
					</>
				);

				if (item.onClick) {
					return (
						<button
							key={item.id}
							type="button"
							onClick={item.onClick}
							aria-pressed={item.active ? true : undefined}
							data-active={item.active ? "" : undefined}
							className={classes.statCellButton}
						>
							{content}
						</button>
					);
				}

				return (
					<div
						key={item.id}
						data-active={item.active ? "" : undefined}
						className={classes.statCell}
					>
						{content}
					</div>
				);
			})}
		</Box>
	);
}
