import { Box, Group, Stack, Text, Tooltip } from "@mantine/core";
import type { CSSProperties } from "react";
import classes from "./charts.module.css";

export type StageTone = "primary" | "positive" | "danger" | "muted" | "default";

export interface StageFunnelItem {
	key: string;
	label: string;
	count: number;
	valueLabel?: string;
	tone?: StageTone;
	active?: boolean;
	onClick?: () => void;
}

export interface StageFunnelBarProps {
	title?: string;
	items: ReadonlyArray<StageFunnelItem>;
	emptyMessage?: string;
	locale?: string;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

const DEFAULT_STAGE_COLORS: ReadonlyArray<string> = [
	"var(--mantine-color-primary-7)",
	"var(--mantine-color-green-7)",
	"var(--mantine-color-text)",
	"var(--mantine-color-dimmed)",
	"var(--mantine-color-red-7)",
	"var(--mantine-color-default-border)",
];

function stageColor(tone: StageTone | undefined, index: number): string {
	switch (tone) {
		case "primary":
			return "var(--mantine-color-primary-7)";
		case "positive":
			return "var(--mantine-color-green-7)";
		case "danger":
			return "var(--mantine-color-red-7)";
		case "muted":
			return "var(--mantine-color-dimmed)";
		case "default":
			return "var(--mantine-color-text)";
		default:
			return DEFAULT_STAGE_COLORS[index % DEFAULT_STAGE_COLORS.length];
	}
}

export function StageFunnelBar({
	title,
	items,
	emptyMessage = "No stages to show",
	locale = "en-GB",
}: StageFunnelBarProps) {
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
	const total = items.reduce((sum, item) => sum + Math.max(0, item.count), 0);
	const resolved = items.map((item, idx) => {
		const safeCount = Math.max(0, item.count);
		const share = total > 0 ? (safeCount / total) * 100 : 0;
		return {
			...item,
			color: stageColor(item.tone, idx),
			safeCount,
			share,
		};
	});

	const visibleSegments = resolved.filter((item) => item.safeCount > 0);

	return (
		<figure
			aria-label={title ?? "Stage distribution"}
			className={classes.figure}
		>
			<Stack gap="sm">
				{title && (
					<figcaption>
						<Text size="sm">{title}</Text>
					</figcaption>
				)}

				<div className={classes.funnelTrack} role="presentation">
					{visibleSegments.map((item) => {
						const pct = `${item.share}%`;
						const summary = item.valueLabel
							? `${item.label}: ${nf.format(item.safeCount)} (${item.valueLabel})`
							: `${item.label}: ${nf.format(item.safeCount)}`;

						const segment = item.onClick ? (
							<button
								key={item.key}
								type="button"
								onClick={item.onClick}
								aria-label={summary}
								aria-pressed={item.active ? true : undefined}
								className={classes.funnelSegmentButton}
								style={{ backgroundColor: item.color, width: pct }}
							/>
						) : (
							<div
								key={item.key}
								role="img"
								aria-label={summary}
								className={classes.funnelSegment}
								style={{ backgroundColor: item.color, width: pct }}
							/>
						);

						return (
							<Tooltip key={item.key} label={summary}>
								{segment}
							</Tooltip>
						);
					})}
				</div>

				<ul className={classes.hairlineList}>
					{resolved.map((item) => {
						const rowContent = (
							<>
								<Group gap="sm" wrap="nowrap">
									<Box
										w={10}
										h={10}
										bg={item.color}
										style={{ flexShrink: 0 }}
										aria-hidden
									/>
									<Text size="sm">{item.label}</Text>
								</Group>
								<Group gap="md" wrap="nowrap">
									{item.valueLabel != null && (
										<Text size="sm" c="dimmed" style={TABULAR}>
											{item.valueLabel}
										</Text>
									)}
									<Text size="sm" style={TABULAR}>
										{nf.format(item.safeCount)}
									</Text>
									<Text
										size="xs"
										c="dimmed"
										style={TABULAR}
										miw={40}
										ta="right"
									>
										{Math.round(item.share)}%
									</Text>
								</Group>
							</>
						);

						return (
							<li key={item.key} className={classes.hairlineItem}>
								{item.onClick ? (
									<button
										type="button"
										onClick={item.onClick}
										aria-pressed={item.active ? true : undefined}
										data-active={item.active ? "" : undefined}
										className={classes.funnelRowButton}
									>
										{rowContent}
									</button>
								) : (
									<div
										data-active={item.active ? "" : undefined}
										className={classes.funnelRow}
									>
										{rowContent}
									</div>
								)}
							</li>
						);
					})}
				</ul>
			</Stack>
		</figure>
	);
}
