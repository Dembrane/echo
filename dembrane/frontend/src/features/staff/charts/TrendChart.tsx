import { Box, Group, Stack, Text } from "@mantine/core";
import type { CSSProperties } from "react";
import {
	Area,
	AreaChart,
	Bar,
	BarChart,
	CartesianGrid,
	Line,
	LineChart,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import classes from "./charts.module.css";

export type TrendChartKind = "area" | "bar" | "line";
export type TrendValueFormat =
	| "currency_eur"
	| "number"
	| "percent"
	| "minutes";
export type TrendSeriesTone = "primary" | "positive" | "danger" | "muted";

export interface TrendSeries {
	key: string;
	label: string;
	tone?: TrendSeriesTone;
}

export type TrendDatum = Record<string, string | number | null | undefined>;

export interface TrendChartProps<T extends TrendDatum = TrendDatum> {
	title: string;
	subtitle?: string;
	data: ReadonlyArray<T>;
	xKey: keyof T & string;
	series: ReadonlyArray<TrendSeries>;
	kind?: TrendChartKind;
	format?: TrendValueFormat;
	height?: number;
	emptyMessage?: string;
	locale?: string;
	xTickFormatter?: (value: string | number) => string;
	valueFormatter?: (value: number) => string;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };
const AXIS_TICK_STYLE = {
	fill: "var(--mantine-color-dimmed)",
	fontSize: "var(--app-font-size-xs)",
};
const AXIS_LINE_STYLE = {
	stroke: "var(--mantine-color-default-border)",
};
const DEFAULT_TONES: ReadonlyArray<TrendSeriesTone> = ["primary", "positive"];

function seriesColor(tone: TrendSeriesTone): string {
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

export function formatTrendValue(
	value: number,
	format: TrendValueFormat = "number",
	locale = "en-GB",
): string {
	if (!Number.isFinite(value)) return "0";
	switch (format) {
		case "currency_eur":
			return new Intl.NumberFormat(locale, {
				currency: "EUR",
				maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
				style: "currency",
			}).format(value);
		case "percent":
			return `${new Intl.NumberFormat(locale, {
				maximumFractionDigits: 1,
			}).format(value)}%`;
		case "minutes": {
			const rounded = Math.round(value);
			if (rounded < 60) return `${rounded} min`;
			if (rounded < 1440) {
				const hours = Math.floor(rounded / 60);
				const mins = rounded % 60;
				return mins === 0 ? `${hours} h` : `${hours} h ${mins} min`;
			}
			return `${Math.round(rounded / 1440)} d`;
		}
		default:
			return new Intl.NumberFormat(locale, {
				maximumFractionDigits: 2,
			}).format(value);
	}
}

interface TooltipEntry {
	color?: string;
	dataKey?: string | number;
	name?: string;
	value?: number | string;
}

interface CustomTooltipProps {
	active?: boolean;
	label?: string | number;
	payload?: ReadonlyArray<TooltipEntry>;
	formatValue: (value: number) => string;
}

function ChartTooltip({
	active,
	label,
	payload,
	formatValue,
}: CustomTooltipProps) {
	if (!active || !payload || payload.length === 0) return null;

	return (
		<div className={classes.chartTooltip}>
			<Stack gap="xs">
				{label != null && (
					<Text size="xs" c="dimmed">
						{String(label)}
					</Text>
				)}
				{payload.map((entry) => {
					const numeric = Number(entry.value ?? 0);
					return (
						<Group
							key={String(entry.dataKey ?? entry.name)}
							gap="xs"
							wrap="nowrap"
							justify="space-between"
						>
							<Group gap="xs" wrap="nowrap">
								<Box
									w={8}
									h={8}
									bg={entry.color ?? "var(--mantine-color-primary-7)"}
									aria-hidden
								/>
								<Text size="xs">{entry.name}</Text>
							</Group>
							<Text size="xs" style={TABULAR}>
								{formatValue(numeric)}
							</Text>
						</Group>
					);
				})}
			</Stack>
		</div>
	);
}

export function TrendChart<T extends TrendDatum = TrendDatum>({
	title,
	subtitle,
	data,
	xKey,
	series,
	kind = "area",
	format = "number",
	height = 220,
	emptyMessage = "No data available",
	locale = "en-GB",
	xTickFormatter,
	valueFormatter,
}: TrendChartProps<T>) {
	const visibleSeries = series.slice(0, 2).map((s, idx) => ({
		...s,
		color: seriesColor(s.tone ?? DEFAULT_TONES[idx] ?? "primary"),
	}));

	const formatValue = (v: number) =>
		valueFormatter ? valueFormatter(v) : formatTrendValue(v, format, locale);

	const chartData = data as T[];

	const tooltipContent = <ChartTooltip formatValue={formatValue} />;
	const formatYAxisTick = (v: unknown) => formatValue(Number(v));
	const allowYAxisDecimals = format === "currency_eur";

	return (
		<figure aria-label={title} className={classes.figure}>
			<Stack gap="sm">
				<figcaption>
					<Group justify="space-between" align="flex-end" gap="md" wrap="wrap">
						<Stack gap={0}>
							<Text size="sm">{title}</Text>
							{subtitle && (
								<Text size="xs" c="dimmed">
									{subtitle}
								</Text>
							)}
						</Stack>
						{visibleSeries.length > 0 && (
							<Group gap="md" wrap="wrap">
								{visibleSeries.map((s) => (
									<Group key={s.key} gap="xs" wrap="nowrap">
										<Box w={10} h={10} bg={s.color} aria-hidden />
										<Text size="xs" c="dimmed">
											{s.label}
										</Text>
									</Group>
								))}
							</Group>
						)}
					</Group>
				</figcaption>

				{chartData.length === 0 || visibleSeries.length === 0 ? (
					<Box className={classes.chartEmpty} h={height}>
						<Text size="sm" c="dimmed">
							{emptyMessage}
						</Text>
					</Box>
				) : (
					<Box h={height} w="100%" style={TABULAR}>
						<ResponsiveContainer width="100%" height={height}>
							{kind === "bar" ? (
								<BarChart data={chartData}>
									<CartesianGrid
										vertical={false}
										stroke="var(--mantine-color-default-border)"
									/>
									<XAxis
										dataKey={xKey}
										axisLine={AXIS_LINE_STYLE}
										tickLine={false}
										tick={AXIS_TICK_STYLE}
										tickFormatter={xTickFormatter}
									/>
									<YAxis
										allowDecimals={allowYAxisDecimals}
										axisLine={false}
										tickLine={false}
										width={64}
										tick={AXIS_TICK_STYLE}
										tickFormatter={formatYAxisTick}
									/>
									<Tooltip
										cursor={{ stroke: "var(--mantine-color-default-border)" }}
										content={tooltipContent}
									/>
									{visibleSeries.map((s) => (
										<Bar
											key={s.key}
											dataKey={s.key}
											name={s.label}
											fill={s.color}
											radius={0}
											isAnimationActive={false}
										/>
									))}
								</BarChart>
							) : kind === "line" ? (
								<LineChart data={chartData}>
									<CartesianGrid
										vertical={false}
										stroke="var(--mantine-color-default-border)"
									/>
									<XAxis
										dataKey={xKey}
										axisLine={AXIS_LINE_STYLE}
										tickLine={false}
										tick={AXIS_TICK_STYLE}
										tickFormatter={xTickFormatter}
									/>
									<YAxis
										allowDecimals={allowYAxisDecimals}
										axisLine={false}
										tickLine={false}
										width={64}
										tick={AXIS_TICK_STYLE}
										tickFormatter={formatYAxisTick}
									/>
									<Tooltip
										cursor={{ stroke: "var(--mantine-color-default-border)" }}
										content={tooltipContent}
									/>
									{visibleSeries.map((s) => (
										<Line
											key={s.key}
											type="monotone"
											dataKey={s.key}
											name={s.label}
											stroke={s.color}
											strokeWidth={1.5}
											dot={false}
											activeDot={{ r: 3, strokeWidth: 0 }}
											isAnimationActive={false}
										/>
									))}
								</LineChart>
							) : (
								<AreaChart data={chartData}>
									<CartesianGrid
										vertical={false}
										stroke="var(--mantine-color-default-border)"
									/>
									<XAxis
										dataKey={xKey}
										axisLine={AXIS_LINE_STYLE}
										tickLine={false}
										tick={AXIS_TICK_STYLE}
										tickFormatter={xTickFormatter}
									/>
									<YAxis
										allowDecimals={allowYAxisDecimals}
										axisLine={false}
										tickLine={false}
										width={64}
										tick={AXIS_TICK_STYLE}
										tickFormatter={formatYAxisTick}
									/>
									<Tooltip
										cursor={{ stroke: "var(--mantine-color-default-border)" }}
										content={tooltipContent}
									/>
									{visibleSeries.map((s) => (
										<Area
											key={s.key}
											type="monotone"
											dataKey={s.key}
											name={s.label}
											stroke={s.color}
											strokeWidth={1.5}
											fill={s.color}
											fillOpacity={0.12}
											isAnimationActive={false}
										/>
									))}
								</AreaChart>
							)}
						</ResponsiveContainer>
					</Box>
				)}
			</Stack>
		</figure>
	);
}
