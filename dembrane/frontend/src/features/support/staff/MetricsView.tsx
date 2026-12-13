import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Box,
	Button,
	Group,
	Loader,
	Paper,
	SimpleGrid,
	Stack,
	Text,
	Title,
	Tooltip,
} from "@mantine/core";
import { type ReactNode, useMemo, useState } from "react";
import { roles } from "@/colors";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import { useLanguage } from "@/hooks/useLanguage";
import { categoryLabel } from "../labels";
import { type MonthMetrics, useSupportMetrics } from "./api";
import { humanDuration } from "./labels";

// Opened is the blue that means "needs us", resolved the green of a resolved tag.
const OPENED = roles.action;
const RESOLVED = roles.success;
const PLOT_HEIGHT = 180;
const TABULAR = { fontVariantNumeric: "tabular-nums" } as const;

const duration = (m: number | null | undefined) =>
	m == null ? t`None` : humanDuration(m);

// Round axis steps (1, 2, 5 x 10^n), about four above zero.
function axisTicks(max: number): number[] {
	const raw = Math.max(max, 1) / 4;
	const mag = 10 ** Math.floor(Math.log10(raw));
	const step = Math.max(
		1,
		[1, 2, 5, 10].map((s) => s * mag).find((s) => s >= raw) ?? mag,
	);
	const top = Math.max(step, Math.ceil(max / step) * step);
	return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

type Fmt = {
	monthLabel: (m: string) => string;
	monthName: (m: string) => string;
	num: (n: number) => string;
};

function Tile({
	label,
	value,
	note,
	testId,
}: {
	label: string;
	value: string;
	note: ReactNode;
	testId?: string;
}) {
	return (
		<Paper withBorder p="md" data-testid={testId}>
			<Stack gap={4}>
				<Text size="xs" c="dimmed">
					{label}
				</Text>
				<Text size="xl" lh={1.15}>
					{value}
				</Text>
				<Text size="xs" c="dimmed" component="div" mih={20}>
					{note}
				</Text>
			</Stack>
		</Paper>
	);
}

const Key = ({ color, label }: { color: string; label: string }) => (
	<Group gap="xs" wrap="nowrap">
		<Box w={10} h={10} bg={color} aria-hidden />
		<Text size="xs">{label}</Text>
	</Group>
);

function MonthChart({
	months,
	monthLabel,
	monthName,
	num,
}: Fmt & { months: MonthMetrics[] }) {
	const [active, setActive] = useState<string | null>(null);
	const ticks = axisTicks(
		Math.max(0, ...months.flatMap((m) => [m.opened, m.resolved])),
	);
	const top = ticks[ticks.length - 1];
	const pct = (v: number) => `${(v / top) * 100}%`;
	return (
		<Box
			pt={8}
			style={{ columnGap: 8, display: "grid", gridTemplateColumns: "auto 1fr" }}
		>
			<Box pos="relative" h={PLOT_HEIGHT} aria-hidden>
				{ticks.map((v) => (
					<Text
						key={v}
						size="xs"
						c="dimmed"
						pos="absolute"
						right={0}
						bottom={pct(v)}
						style={{ ...TABULAR, transform: "translateY(50%)" }}
					>
						{num(v)}
					</Text>
				))}
				{/* Sizes the column to the widest tick label. */}
				<Text size="xs" style={{ ...TABULAR, visibility: "hidden" }}>
					{num(top)}
				</Text>
			</Box>
			<Box pos="relative" h={PLOT_HEIGHT}>
				{ticks.map((v) => (
					<Box
						key={v}
						pos="absolute"
						left={0}
						right={0}
						bottom={pct(v)}
						h={1}
						bg={v === 0 ? "var(--app-control-rule)" : "var(--app-quiet)"}
						aria-hidden
					/>
				))}
				<Box pos="absolute" inset={0} style={{ display: "flex" }}>
					{months.map((m) => {
						const series = [
							{ color: OPENED, name: t`Opened`, value: m.opened },
							{ color: RESOLVED, name: t`Resolved`, value: m.resolved },
						];
						return (
							<Tooltip
								key={m.month}
								events={{ focus: true, hover: true, touch: true }}
								label={
									<Stack gap="xs">
										<Text size="xs">{monthName(m.month)}</Text>
										{series.map((s) => (
											<Group key={s.name} gap="xs" wrap="nowrap">
												<Box w={10} h={2} bg={s.color} aria-hidden />
												<Text size="xs">{num(s.value)}</Text>
												<Text size="xs">{s.name}</Text>
											</Group>
										))}
									</Stack>
								}
							>
								<Box
									tabIndex={0}
									role="img"
									aria-label={`${monthName(m.month)}: ${series.map((s) => `${s.name} ${num(s.value)}`).join(", ")}`}
									data-testid="support-metrics-month"
									onMouseEnter={() => setActive(m.month)}
									onMouseLeave={() => setActive(null)}
									onFocus={() => setActive(m.month)}
									onBlur={() => setActive(null)}
									bg={active === m.month ? "var(--app-action-tint)" : undefined}
									style={{
										alignItems: "flex-end",
										display: "flex",
										flex: 1,
										gap: 4,
										justifyContent: "center",
										outlineOffset: -2,
									}}
								>
									{series.map((s) => (
										<Box
											key={s.name}
											w="min(24px, 30%)"
											h={pct(s.value)}
											bg={s.color}
										/>
									))}
								</Box>
							</Tooltip>
						);
					})}
				</Box>
			</Box>
			<span />
			<Box style={{ display: "flex" }} pt="xs" aria-hidden>
				{months.map((m) => (
					<Text
						key={m.month}
						size="xs"
						c="dimmed"
						ta="center"
						style={{ flex: 1 }}
					>
						{monthLabel(m.month)}
					</Text>
				))}
			</Box>
		</Box>
	);
}

function MonthTable({
	months,
	monthName,
	num,
}: Fmt & { months: MonthMetrics[] }) {
	const rows = useMemo(() => [...months].reverse(), [months]);
	const columns = useMemo<StaffColumnDef<MonthMetrics>[]>(
		() => [
			{
				accessor: (m) => m.month,
				csvValue: (m) => monthName(m.month),
				id: "month",
				isPrimary: true,
				kind: "text",
				label: t`Month`,
				render: (m) => (
					<Text size="sm" data-testid="support-metrics-row">
						{monthName(m.month)}
					</Text>
				),
				width: 180,
			},
			{
				accessor: (m) => m.opened,
				align: "right",
				id: "opened",
				kind: "number",
				label: t`Opened`,
				render: (m) => num(m.opened),
				width: 120,
			},
			{
				accessor: (m) => m.resolved,
				align: "right",
				id: "resolved",
				kind: "number",
				label: t`Resolved`,
				render: (m) => num(m.resolved),
				width: 120,
			},
			{
				accessor: (m) => m.median_first_response_minutes,
				align: "right",
				csvValue: (m) => duration(m.median_first_response_minutes),
				id: "median_first_response",
				kind: "number",
				label: t`Median first response`,
				render: (m) => duration(m.median_first_response_minutes),
				width: 200,
			},
			{
				accessor: (m) => m.median_resolve_minutes,
				align: "right",
				csvValue: (m) => duration(m.median_resolve_minutes),
				id: "median_resolve",
				kind: "number",
				label: t`Median time to resolve`,
				render: (m) => duration(m.median_resolve_minutes),
				width: 200,
			},
		],
		[monthName, num],
	);
	return (
		<StaffDataView<MonthMetrics>
			objectKey="support_monthly_metrics"
			urlNamespace="metrics"
			enableRemoteViews={false}
			rows={rows}
			columns={columns}
			getRowId={(m) => m.month}
			csvFilename="support-monthly-metrics.csv"
			emptyTitle={t`No months yet`}
			emptyDescription={t`Monthly support numbers will appear here.`}
		/>
	);
}

export function MetricsView() {
	const { i18n } = useLanguage();
	const { data, isLoading, error, refetch } = useSupportMetrics();
	const [asTable, setAsTable] = useState(false);
	if (isLoading) return <Loader size="sm" />;
	if (error)
		return <ErrorNotice error={error} onRetry={() => refetch()} inSupport />;
	if (!data) return null;

	const date = (month: string, opts: Intl.DateTimeFormatOptions) =>
		new Intl.DateTimeFormat(i18n.locale, { ...opts, timeZone: "UTC" }).format(
			new Date(`${month}-01T00:00:00Z`),
		);
	const nf = new Intl.NumberFormat(i18n.locale);
	const fmt: Fmt = {
		monthLabel: (m) => date(m, { month: "short" }),
		monthName: (m) => date(m, { month: "long", year: "numeric" }),
		num: (n) => nf.format(n),
	};
	const { num } = fmt;

	const { open } = data;
	// Oldest first, so the chart reads left to right.
	const months = [...data.months].sort((a, b) =>
		a.month.localeCompare(b.month),
	);
	const cur = months.at(-1);
	const prev = months.at(-2);
	const lastMonth = (v: string) => (prev ? t`Last month ${v}` : null);
	const categories = cur?.top_categories ?? [];
	const maxCategory = Math.max(1, ...categories.map((c) => c.count));

	return (
		<Stack gap="lg">
			<SimpleGrid type="container" cols={{ "720px": 4, base: 2 }} spacing="sm">
				<Tile
					testId="support-metrics-open"
					label={t`Open now`}
					value={num(open.all)}
					note={t`${num(open.unassigned)} unassigned · ${num(open.waiting_on_dembrane)} waiting on dembrane`}
				/>
				<Tile
					label={t`Opened this month`}
					value={num(cur?.opened ?? 0)}
					note={lastMonth(num(prev?.opened ?? 0))}
				/>
				<Tile
					label={t`Median first response`}
					value={duration(cur?.median_first_response_minutes)}
					note={lastMonth(duration(prev?.median_first_response_minutes))}
				/>
				<Tile
					label={t`Median time to resolve`}
					value={duration(cur?.median_resolve_minutes)}
					note={lastMonth(duration(prev?.median_resolve_minutes))}
				/>
			</SimpleGrid>

			<Stack gap="sm">
				<Group justify="space-between" wrap="nowrap" align="flex-start">
					<Stack gap={4}>
						<Title order={5}>
							<Trans>Opened and resolved per month</Trans>
						</Title>
						<Group gap="md">
							<Key color={OPENED} label={t`Opened`} />
							<Key color={RESOLVED} label={t`Resolved`} />
						</Group>
					</Stack>
					<Button
						variant="subtle"
						size="compact-xs"
						onClick={() => setAsTable((v) => !v)}
					>
						{asTable ? <Trans>Show chart</Trans> : <Trans>Show table</Trans>}
					</Button>
				</Group>
				{asTable ? (
					<MonthTable months={months} {...fmt} />
				) : (
					<MonthChart months={months} {...fmt} />
				)}
			</Stack>

			<Stack gap="xs">
				<Title order={5}>
					<Trans>Top categories this month</Trans>
				</Title>
				{categories.length === 0 ? (
					<Text size="sm" c="dimmed">
						<Trans>None</Trans>
					</Text>
				) : (
					<Box
						component="ol"
						m={0}
						p={0}
						maw={640}
						style={{ display: "grid", listStyle: "none", rowGap: 8 }}
					>
						{categories.map((c) => (
							<Box
								component="li"
								key={c.category ?? "none"}
								data-testid="support-metrics-category"
								style={{
									alignItems: "center",
									columnGap: 16,
									display: "grid",
									gridTemplateColumns: "minmax(120px, 200px) 1fr 3em",
								}}
							>
								<Text size="sm">
									{c.category ? categoryLabel(c.category) : t`Not set`}
								</Text>
								<Box h={6} aria-hidden>
									<Box
										h="100%"
										w={`${(c.count / maxCategory) * 100}%`}
										bg={OPENED}
									/>
								</Box>
								<Text size="sm" ta="right" style={TABULAR}>
									{num(c.count)}
								</Text>
							</Box>
						))}
					</Box>
				)}
			</Stack>

			<Text size="xs" c="dimmed">
				<Trans>
					UTC months. Medians count requests only and leave out tickets dembrane
					opened. Internal tickets are left out of the monthly counts. A
					reopened ticket leaves the month it was resolved in.
				</Trans>
			</Text>
		</Stack>
	);
}
