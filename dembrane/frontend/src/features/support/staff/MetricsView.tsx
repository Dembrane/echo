import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Loader, Stack, Table, Text } from "@mantine/core";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useLanguage } from "@/hooks/useLanguage";
import { categoryLabel } from "../labels";
import { type MonthMetrics, useSupportMetrics } from "./api";
import { humanDuration } from "./labels";

const duration = (m: number | null) =>
	m === null ? t`None` : humanDuration(m);

const topCategories = (m: MonthMetrics) =>
	m.top_categories.length
		? m.top_categories
				.map(
					(c) =>
						`${c.category ? categoryLabel(c.category) : t`Not set`} (${c.count})`,
				)
				.join(", ")
		: t`None`;

export function MetricsView() {
	const { i18n } = useLanguage();
	const { data, isLoading, error, refetch } = useSupportMetrics();
	const monthName = (month: string) =>
		new Intl.DateTimeFormat(i18n.locale, {
			month: "long",
			timeZone: "UTC",
			year: "numeric",
		}).format(new Date(`${month}-01T00:00:00Z`));
	if (isLoading) return <Loader size="sm" />;
	if (error) return <ErrorNotice error={error} onRetry={() => refetch()} />;
	if (!data) return null;
	const { open } = data;
	return (
		<Stack gap="sm">
			<Text size="sm" data-testid="support-metrics-open">
				<Trans>
					Open now: {open.all} · Unassigned {open.unassigned} · Mine {open.mine}{" "}
					· Waiting on dembrane {open.waiting_on_dembrane}
				</Trans>
			</Text>
			<Table.ScrollContainer minWidth={800}>
				<Table verticalSpacing="xs">
					<Table.Thead>
						<Table.Tr>
							<Table.Th>
								<Trans>Month</Trans>
							</Table.Th>
							<Table.Th>
								<Trans>Opened</Trans>
							</Table.Th>
							<Table.Th>
								<Trans>Resolved</Trans>
							</Table.Th>
							<Table.Th>
								<Trans>Median first response</Trans>
							</Table.Th>
							<Table.Th>
								<Trans>Median time to resolve</Trans>
							</Table.Th>
							<Table.Th>
								<Trans>Top categories</Trans>
							</Table.Th>
						</Table.Tr>
					</Table.Thead>
					<Table.Tbody>
						{data.months.map((m) => (
							<Table.Tr key={m.month} data-testid="support-metrics-row">
								<Table.Td>{monthName(m.month)}</Table.Td>
								<Table.Td>{m.opened}</Table.Td>
								<Table.Td>{m.resolved}</Table.Td>
								<Table.Td>{duration(m.median_first_response_minutes)}</Table.Td>
								<Table.Td>{duration(m.median_resolve_minutes)}</Table.Td>
								<Table.Td>{topCategories(m)}</Table.Td>
							</Table.Tr>
						))}
					</Table.Tbody>
				</Table>
			</Table.ScrollContainer>
			<Text size="xs" c="dimmed">
				<Trans>
					UTC months. Medians count requests only; first response leaves out
					tickets dembrane opened. Internal tickets are left out of the monthly
					rows, imported ones count only as opened.
				</Trans>
			</Text>
			<Text size="xs" c="dimmed">
				<Trans>A reopened ticket leaves the month it was resolved in.</Trans>
			</Text>
		</Stack>
	);
}
