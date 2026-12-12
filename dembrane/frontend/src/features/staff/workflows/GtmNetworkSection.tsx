import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Drawer, Group, NativeSelect, Stack, Text, Title } from "@mantine/core";
import { useMemo, useState } from "react";
import { GtmNetworkMap } from "@/features/staff/charts/GtmNetworkMap";
import { MomentumLine } from "@/features/staff/charts/MomentumLine";
import { type GtmNetworkNode, useGtmNetwork } from "@/features/staff/gtm";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { DomainReviewPanel } from "../gtm/DomainReviewPanel";
import { OrgSignalsPanel } from "../org360/OrgSignalsPanel";
import { useStaffGrant } from "../shell/useStaffGrant";

/** Prospects ranked by how close they sit to customers, with their momentum over time. */
export function GtmNetworkSection() {
	const navigate = useI18nNavigate();
	const accounts = useStaffGrant("staff:accounts");
	const [selected, setSelected] = useState<{ id: string; name: string } | null>(
		null,
	);
	const [weeks, setWeeks] = useState(52);
	const query = useGtmNetwork(weeks);
	const nodes = query.data?.nodes ?? [];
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
				label: t`Organisation`,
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
				accessor: (row) => row.community,
				groupable: true,
				id: "community",
				kind: "number",
				label: t`Cluster`,
				sortable: true,
				width: 90,
			},
		],
		[],
	);

	return (
		<Stack gap="lg">
			<DomainReviewPanel />
			<Stack gap="xs">
				<Title order={5}>
					<Trans>Network map</Trans>
				</Title>
				<Text size="sm" c="dimmed">
					<Trans>
						Linked organisations sit close together. Select one to see its
						links.
					</Trans>
				</Text>
				{query.data && query.data.nodes.length > 0 ? (
					<GtmNetworkMap data={query.data} />
				) : (
					<Text size="sm" c="dimmed">
						{query.isError
							? t`Could not load the network.`
							: query.isLoading
								? t`Loading the network...`
								: t`No links yet.`}
					</Text>
				)}
			</Stack>

			<Stack gap="xs">
				<Group justify="space-between" align="end" gap="sm">
					<Stack gap="xs">
						<Title order={5}>
							<Trans>Warm prospects</Trans>
						</Title>
						<Text size="sm" c="dimmed">
							<Trans>
								Organisations linked to customers through shared emails,
								meetings, people or logged relationships. Momentum counts recent
								activity. A signal from four weeks ago counts half as much as
								one today.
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
					searchPlaceholder={t`Search organisations...`}
					enableCsvExport={false}
					onRowClick={(row) => {
						if (!row.org_id) return;
						if (accounts.read) navigate(`/staff/accounts/${row.org_id}`);
						else setSelected({ id: row.org_id, name: row.name });
					}}
					emptyTitle={t`No network yet`}
					emptyDescription={t`Links appear after a relationship is logged or a daily signal connects two reviewed organisations.`}
				/>
			</Stack>
			{selected && !accounts.read && (
				<Drawer
					opened
					onClose={() => setSelected(null)}
					title={selected.name}
					position="right"
					size="lg"
				>
					<OrgSignalsPanel
						key={selected.id}
						orgId={selected.id}
						initiallyOpen
					/>
				</Drawer>
			)}
		</Stack>
	);
}
