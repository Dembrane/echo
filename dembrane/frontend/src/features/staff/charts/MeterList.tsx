import { Box, Group, Stack, Text } from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";
import classes from "./charts.module.css";

export type MeterTone = "primary" | "positive" | "danger" | "muted";

export interface MeterListItem {
	id: string;
	label: ReactNode;
	value: number;
	max?: number;
	valueLabel?: ReactNode;
	capLabel?: ReactNode;
	hint?: ReactNode;
	tone?: MeterTone;
	onClick?: () => void;
}

export interface MeterListProps {
	title?: string;
	items: ReadonlyArray<MeterListItem>;
	emptyMessage?: string;
	dangerThreshold?: number;
	locale?: string;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

function meterColor(tone: MeterTone): string {
	switch (tone) {
		case "positive":
			return "var(--mantine-color-green-7)";
		case "danger":
			return "var(--mantine-color-red-7)";
		case "muted":
			return "var(--mantine-color-dimmed)";
		default:
			return "var(--mantine-color-primary-7)";
	}
}

export function MeterList({
	title,
	items,
	emptyMessage = "No items to show",
	dangerThreshold = 0.9,
	locale = "en-GB",
}: MeterListProps) {
	if (items.length === 0) {
		return (
			<Stack gap="sm">
				{title && <Text size="sm">{title}</Text>}
				<Box className={classes.chartEmpty}>
					<Text size="sm" c="dimmed">
						{emptyMessage}
					</Text>
				</Box>
			</Stack>
		);
	}

	const nf = new Intl.NumberFormat(locale);
	const fallbackMax = Math.max(
		1,
		...items.map((item) => Math.max(0, item.value)),
	);

	return (
		<Stack gap="sm">
			{title && <Text size="sm">{title}</Text>}
			<ol className={classes.hairlineList}>
				{items.map((item) => {
					const safeValue = Math.max(0, item.value);
					const cap = item.max != null && item.max > 0 ? item.max : null;
					const effectiveMax = cap ?? fallbackMax;
					const rawRatio = effectiveMax > 0 ? safeValue / effectiveMax : 0;
					const clampedPct = Math.min(100, Math.max(0, rawRatio * 100));
					const resolvedTone: MeterTone =
						item.tone ??
						(cap != null && rawRatio >= dangerThreshold ? "danger" : "primary");
					const fillColor = meterColor(resolvedTone);

					const renderedValue = item.valueLabel ?? nf.format(safeValue);
					const renderedCap =
						item.capLabel ?? (cap != null ? nf.format(cap) : null);

					const rowContent = (
						<>
							<Group
								justify="space-between"
								align="baseline"
								gap="md"
								wrap="nowrap"
							>
								<Stack gap={0} style={{ minWidth: 0 }}>
									<Text size="sm" truncate>
										{item.label}
									</Text>
									{item.hint != null && (
										<Text size="xs" c="dimmed">
											{item.hint}
										</Text>
									)}
								</Stack>
								<Text
									size="sm"
									ta="right"
									style={{ ...TABULAR, flexShrink: 0 }}
								>
									{renderedValue}
									{renderedCap != null && (
										<Text span size="xs" c="dimmed" style={TABULAR}>
											{" / "}
											{renderedCap}
										</Text>
									)}
								</Text>
							</Group>
							<div
								className={classes.meterTrack}
								role="progressbar"
								aria-valuenow={safeValue}
								aria-valuemin={0}
								aria-valuemax={effectiveMax}
								aria-label={
									typeof item.label === "string" ? item.label : undefined
								}
							>
								<div
									className={classes.meterFill}
									style={{
										backgroundColor: fillColor,
										width: `${clampedPct}%`,
									}}
								/>
							</div>
						</>
					);

					return (
						<li key={item.id} className={classes.hairlineItem}>
							{item.onClick ? (
								<button
									type="button"
									onClick={item.onClick}
									className={classes.meterRowButton}
								>
									{rowContent}
								</button>
							) : (
								<div className={classes.meterRow}>{rowContent}</div>
							)}
						</li>
					);
				})}
			</ol>
		</Stack>
	);
}
