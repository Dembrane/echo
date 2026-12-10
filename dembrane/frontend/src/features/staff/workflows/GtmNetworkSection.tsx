import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Group, NativeSelect, Stack, Text, Title } from "@mantine/core";
import { useMemo, useState } from "react";
import {
	type GtmNetworkGroup,
	type GtmNetworkNode,
	useGtmNetwork,
} from "@/features/staff/gtm";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";

/** Momentum over the chosen history as a small line, oldest on the left. */
function MomentumLine({ values }: { values: number[] }) {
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

/** Prospects ranked by how close they sit to customers, with their momentum over time. */
export function GtmNetworkSection() {
	const [weeks, setWeeks] = useState(52);
	const query = useGtmNetwork(weeks);
	const nodes = query.data?.nodes ?? [];
	const groups = query.data?.groups ?? [];
	const historyOptions = [
		{ label: t`1 year`, value: "52" },
		{ label: t`2 years`, value: "104" },
		{ label: t`5 years`, value: "260" },
	];

	const nodeColumns = useMemo<StaffColumnDef<GtmNetworkNode>[]>(
		() => [
			{
				accessor: (row) => row.name,
				id: "name",
				isPrimary: true,
				kind: "text",
				label: t`Organisation or domain`,
				sortable: true,
				width: 240,
			},
			{
				accessor: (row) => (row.is_customer ? t`Customer` : t`Prospect`),
				groupable: true,
				id: "kind",
				kind: "text",
				label: t`Type`,
				sortable: true,
				width: 110,
			},
			{
				accessor: (row) => row.customer_links,
				align: "right",
				id: "customer_links",
				kind: "number",
				label: t`Linked customers`,
				sortable: true,
				width: 150,
			},
			{
				accessor: (row) => row.links,
				align: "right",
				id: "links",
				kind: "number",
				label: t`Links`,
				sortable: true,
				width: 90,
			},
			{
				accessor: (row) => row.momentum,
				align: "right",
				id: "momentum",
				kind: "number",
				label: t`Momentum`,
				sortable: true,
				width: 120,
			},
			{
				accessor: (row) => row.momentum_change,
				align: "right",
				id: "momentum_change",
				kind: "number",
				label: t`Change in 4 weeks`,
				render: (row) =>
					`${row.momentum_change > 0 ? "+" : ""}${row.momentum_change}`,
				sortable: true,
				width: 150,
			},
			{
				accessor: (row) => row.momentum,
				id: "momentum_history",
				kind: "text",
				label: t`Momentum history`,
				render: (row) => <MomentumLine values={row.momentum_weekly} />,
				width: 140,
			},
			{
				accessor: (row) => row.group,
				groupable: true,
				id: "group",
				kind: "number",
				label: t`Group`,
				sortable: true,
				width: 90,
			},
		],
		[],
	);

	const groupColumns = useMemo<StaffColumnDef<GtmNetworkGroup>[]>(
		() => [
			{
				accessor: (row) => row.top_names.join(", "),
				id: "top_names",
				isPrimary: true,
				kind: "text",
				label: t`Best-connected members`,
				width: 320,
			},
			{
				accessor: (row) => row.group,
				id: "group",
				kind: "number",
				label: t`Group`,
				sortable: true,
				width: 90,
			},
			{
				accessor: (row) => row.size,
				align: "right",
				id: "size",
				kind: "number",
				label: t`Members`,
				sortable: true,
				width: 110,
			},
			{
				accessor: (row) => row.customers,
				align: "right",
				id: "customers",
				kind: "number",
				label: t`Customers`,
				sortable: true,
				width: 110,
			},
			{
				accessor: (row) => row.momentum,
				align: "right",
				id: "momentum",
				kind: "number",
				label: t`Momentum`,
				sortable: true,
				width: 120,
			},
		],
		[],
	);

	return (
		<Stack gap="lg">
			<Stack gap="xs">
				<Group justify="space-between" align="end" gap="sm">
					<Stack gap={2}>
						<Title order={5}>
							<Trans>Warm prospects</Trans>
						</Title>
						<Text size="sm" c="dimmed">
							<Trans>
								Organisations linked to customers through shared emails,
								meetings, people or logged relationships. Momentum counts recent
								activity; activity four weeks old counts half.
							</Trans>
						</Text>
					</Stack>
					<NativeSelect
						aria-label={t`History`}
						data={historyOptions}
						value={String(weeks)}
						onChange={(e) => setWeeks(Number(e.currentTarget.value))}
						size="xs"
					/>
				</Group>
				<StaffDataView
					objectKey="gtm_network_node"
					urlNamespace="gtm_network"
					enableRemoteViews={false}
					availableLayouts={["table"]}
					rows={nodes}
					columns={nodeColumns}
					getRowId={(row) => row.key}
					isLoading={query.isLoading}
					searchPlaceholder={t`Search organisations and domains...`}
					csvFilename="gtm-warm-prospects.csv"
					emptyTitle={t`No network yet`}
					emptyDescription={t`Links appear once the mail and calendar reader sends emails and meetings, or once relationships are logged.`}
				/>
			</Stack>

			<Stack gap="xs">
				<Title order={5}>
					<Trans>Connected groups</Trans>
				</Title>
				<StaffDataView
					objectKey="gtm_network_group"
					urlNamespace="gtm_network_groups"
					enableRemoteViews={false}
					availableLayouts={["table"]}
					rows={groups}
					columns={groupColumns}
					getRowId={(row) => String(row.group)}
					isLoading={query.isLoading}
					searchPlaceholder={t`Search groups...`}
					csvFilename="gtm-network-groups.csv"
					emptyTitle={t`No groups yet`}
					emptyDescription={t`A group is every organisation reachable from another through links.`}
				/>
			</Stack>
		</Stack>
	);
}
