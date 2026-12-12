import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Skeleton, Stack, Tabs, Text } from "@mantine/core";
import { ArrowSquareOut } from "@phosphor-icons/react";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { WorkflowAutomationsSection } from "@/features/staff/automations";
import {
	MeterList,
	type MeterListItem,
	StageFunnelBar,
	type StageFunnelItem,
	StatStrip,
	type StatStripItem,
} from "@/features/staff/charts";
import overviewClasses from "@/features/staff/overview/overview.module.css";
import {
	CRM_DEAL_KIND_LABELS,
	CRM_DEAL_STAGE_MAP,
	CRM_DEAL_STAGES,
	type CrmDeal,
	type CrmDealStage,
	type CrmQuote,
	resolveQuoteStatusGroup,
	useCrmDeals,
	useCrmQuotes,
} from "@/features/staff/sales-crm/api";
import {
	type SharedWorkspaceRow,
	useSharedWorkspaces,
} from "@/features/staff/shared-workspaces/api";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";

const OPEN_STAGE_OPTIONS = CRM_DEAL_STAGES.filter((stage) => stage.isOpen).map(
	(stage) => ({ color: stage.color, label: stage.label, value: stage.id }),
);

const DEAL_KIND_OPTIONS = Object.entries(CRM_DEAL_KIND_LABELS).map(
	([value, label]) => ({ label, value }),
);

function centsToEur(cents: number | null | undefined): number | null {
	return cents == null ? null : cents / 100;
}

function linkCell(to: string, label: ReactNode): ReactNode {
	return (
		<Text
			component={I18nLink}
			to={to}
			size="sm"
			truncate
			className="hover:underline"
			onClick={(event) => event.stopPropagation()}
		>
			{label}
		</Text>
	);
}

const CLOSED_QUOTE_STATUSES = new Set([
	"draft",
	"signed",
	"accepted",
	"void",
	"cancelled",
	"declined",
	"expired",
	"superseded",
	"revoked",
]);

function formatEurFromCents(cents: number | null | undefined): string {
	if (cents == null) return "-";
	return new Intl.NumberFormat("en-GB", {
		currency: "EUR",
		maximumFractionDigits: 0,
		style: "currency",
	}).format(cents / 100);
}

function isQuoteAwaitingSignature(quote: CrmQuote): boolean {
	if (quote.signed_at) return false;
	const status = (quote.status ?? "").toLowerCase();
	if (CLOSED_QUOTE_STATUSES.has(status)) return false;
	return resolveQuoteStatusGroup(status) === "awaiting";
}

export function SalesWorkflowView() {
	const { automations } = useStaffPermissions();
	const [requestedTab, setActiveTab] = useState<string>("pipeline");
	const activeTab =
		requestedTab === "automations" && !automations ? "pipeline" : requestedTab;
	const [stageFilter, setStageFilter] = useState<CrmDealStage | null>(null);
	const [ownerFilter, setOwnerFilter] = useState<string | null>(null);
	const dealsQuery = useCrmDeals();
	const quotesQuery = useCrmQuotes();
	const roomsQuery = useSharedWorkspaces(false);
	const navigate = useI18nNavigate();

	const openDeals = useMemo<CrmDeal[]>(() => {
		const list = dealsQuery.data ?? [];
		return list
			.filter((deal) => CRM_DEAL_STAGE_MAP[deal.stage]?.isOpen)
			.sort(
				(a, b) => (b.expected_value_cents ?? 0) - (a.expected_value_cents ?? 0),
			);
	}, [dealsQuery.data]);

	const openPipelineCents = useMemo(
		() =>
			openDeals.reduce(
				(sum, deal) => sum + (deal.expected_value_cents ?? 0),
				0,
			),
		[openDeals],
	);

	const pendingQuotes = useMemo<CrmQuote[]>(() => {
		const list = quotesQuery.data ?? [];
		return list.filter(isQuoteAwaitingSignature).sort((a, b) => {
			const aTs = Date.parse(a.sent_at ?? a.created_at ?? "") || 0;
			const bTs = Date.parse(b.sent_at ?? b.created_at ?? "") || 0;
			return bTs - aTs;
		});
	}, [quotesQuery.data]);

	const pendingQuotesCents = useMemo(
		() => pendingQuotes.reduce((sum, q) => sum + (q.total_cents ?? 0), 0),
		[pendingQuotes],
	);

	const quoteIndexes = useMemo(() => {
		const quotedDealIds = new Set<string>();
		const quotedOrgIds = new Set<string>();
		const awaitingByDealId = new Map<string, number>();
		const awaitingByOrgId = new Map<string, number>();

		for (const quote of quotesQuery.data ?? []) {
			if (quote.deal_id) quotedDealIds.add(quote.deal_id);
			if (quote.org_id) quotedOrgIds.add(quote.org_id);
			if (isQuoteAwaitingSignature(quote)) {
				if (quote.deal_id) {
					awaitingByDealId.set(
						quote.deal_id,
						(awaitingByDealId.get(quote.deal_id) ?? 0) + 1,
					);
				} else if (quote.org_id) {
					awaitingByOrgId.set(
						quote.org_id,
						(awaitingByOrgId.get(quote.org_id) ?? 0) + 1,
					);
				}
			}
		}

		return { awaitingByDealId, awaitingByOrgId, quotedDealIds, quotedOrgIds };
	}, [quotesQuery.data]);

	const stageFunnelItems = useMemo<StageFunnelItem[]>(() => {
		if (openDeals.length === 0) return [];
		const openStages = CRM_DEAL_STAGES.filter((s) => s.isOpen);
		return openStages.map((stage) => {
			const stageDeals = openDeals.filter((d) => d.stage === stage.id);
			const valueCents = stageDeals.reduce(
				(sum, d) => sum + (d.expected_value_cents ?? 0),
				0,
			);
			const quotedCount = stageDeals.filter(
				(d) =>
					(d.quotes_count ?? 0) > 0 || quoteIndexes.quotedDealIds.has(d.id),
			).length;

			let valueLabel: string | undefined;
			if (valueCents > 0 && quotedCount > 0) {
				valueLabel = `${formatEurFromCents(valueCents)} (${t`${quotedCount} quoted`})`;
			} else if (valueCents > 0) {
				valueLabel = formatEurFromCents(valueCents);
			} else if (quotedCount > 0) {
				valueLabel = t`${quotedCount} quoted`;
			}

			return {
				active: stageFilter === stage.id,
				count: stageDeals.length,
				key: stage.id,
				label: stage.label,
				onClick: () => {
					setStageFilter((prev) => (prev === stage.id ? null : stage.id));
					setActiveTab("pipeline");
				},
				tone: stage.tone,
				valueLabel,
			};
		});
	}, [openDeals, quoteIndexes, stageFilter]);

	const ownerPipeline = useMemo(() => {
		interface OwnerBucket {
			key: string;
			label: string;
			dealCount: number;
			pipelineCents: number;
			quotedDealCount: number;
			awaitingQuoteCount: number;
		}
		const map = new Map<string, OwnerBucket>();
		const countedOrgForOwner = new Set<string>();

		for (const deal of openDeals) {
			const key =
				deal.owner_user_id ??
				deal.owner_email ??
				deal.owner_name ??
				"__unassigned__";
			const label = deal.owner_name ?? deal.owner_email ?? t`Unassigned`;
			const bucket = map.get(key) ?? {
				awaitingQuoteCount: 0,
				dealCount: 0,
				key,
				label,
				pipelineCents: 0,
				quotedDealCount: 0,
			};
			bucket.dealCount += 1;
			bucket.pipelineCents += deal.expected_value_cents ?? 0;
			const hasQuote =
				(deal.quotes_count ?? 0) > 0 ||
				quoteIndexes.quotedDealIds.has(deal.id) ||
				quoteIndexes.quotedOrgIds.has(deal.org_id);
			if (hasQuote) bucket.quotedDealCount += 1;

			bucket.awaitingQuoteCount +=
				quoteIndexes.awaitingByDealId.get(deal.id) ?? 0;
			const orgOwnerPair = `${key}:${deal.org_id}`;
			if (!countedOrgForOwner.has(orgOwnerPair)) {
				countedOrgForOwner.add(orgOwnerPair);
				bucket.awaitingQuoteCount +=
					quoteIndexes.awaitingByOrgId.get(deal.org_id) ?? 0;
			}

			map.set(key, bucket);
		}

		const ranked = Array.from(map.values())
			.sort(
				(a, b) =>
					b.pipelineCents - a.pipelineCents || b.dealCount - a.dealCount,
			)
			.slice(0, 6);

		const useEurMetric = ranked.some((o) => o.pipelineCents > 0);
		const labelByKey = new Map(ranked.map((o) => [o.key, o.label]));

		const items: MeterListItem[] = ranked.map((owner) => {
			const coveragePct =
				owner.dealCount > 0
					? Math.round((owner.quotedDealCount / owner.dealCount) * 100)
					: 0;
			const openDealsLabel =
				owner.dealCount === 1
					? t`1 open deal`
					: t`${owner.dealCount} open deals`;
			const hint =
				owner.awaitingQuoteCount > 0
					? t`${openDealsLabel}, ${coveragePct}% quoted, ${owner.awaitingQuoteCount} awaiting signature`
					: t`${openDealsLabel}, ${coveragePct}% quoted`;
			return {
				hint,
				id: `owner-${owner.key}`,
				label: owner.label,
				onClick: () => {
					setOwnerFilter((prev) => (prev === owner.key ? null : owner.key));
					setActiveTab("pipeline");
				},
				tone: ownerFilter === owner.key ? "positive" : "primary",
				value: useEurMetric ? owner.pipelineCents / 100 : owner.dealCount,
				valueLabel: useEurMetric
					? formatEurFromCents(owner.pipelineCents)
					: owner.dealCount === 1
						? t`1 deal`
						: t`${owner.dealCount} deals`,
			};
		});

		return { items, labelByKey };
	}, [openDeals, quoteIndexes, ownerFilter]);

	const filteredOpenDeals = useMemo<CrmDeal[]>(() => {
		return openDeals.filter((deal) => {
			if (stageFilter && deal.stage !== stageFilter) return false;
			if (ownerFilter) {
				const dealOwnerKey =
					deal.owner_user_id ??
					deal.owner_email ??
					deal.owner_name ??
					"__unassigned__";
				if (dealOwnerKey !== ownerFilter) return false;
			}
			return true;
		});
	}, [openDeals, stageFilter, ownerFilter]);

	const activeRooms = useMemo<SharedWorkspaceRow[]>(() => {
		const items = roomsQuery.data?.items ?? [];
		return items
			.filter((item) => item.provisioned)
			.sort((a, b) => (b.total_views ?? 0) - (a.total_views ?? 0));
	}, [roomsQuery.data]);

	const totalRoomViews = useMemo(
		() => activeRooms.reduce((sum, room) => sum + (room.total_views ?? 0), 0),
		[activeRooms],
	);

	const openDeal = useCallback(
		(deal: CrmDeal) => navigate(`/staff/deals/${deal.id}`),
		[navigate],
	);
	const openQuote = useCallback(
		(quote: CrmQuote) =>
			navigate(`/staff/accounts/${quote.org_id}/documents/${quote.id}`),
		[navigate],
	);
	const openRoom = useCallback(
		(room: SharedWorkspaceRow) => navigate(`/staff/accounts/${room.org_id}`),
		[navigate],
	);

	const dealColumns = useMemo<StaffColumnDef<CrmDeal>[]>(
		() => [
			{
				accessor: (deal) => deal.name,
				id: "name",
				isPrimary: true,
				kind: "text",
				label: t`Deal`,
				minWidth: 160,
				sortable: true,
				width: 220,
			},
			{
				accessor: (deal) => deal.org_name ?? deal.org_id,
				groupable: true,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				minWidth: 140,
				render: (deal) =>
					linkCell(
						`/staff/accounts/${deal.org_id}`,
						deal.org_name ?? deal.org_id,
					),
				sortable: true,
				width: 200,
			},
			{
				accessor: (deal) => deal.kind,
				groupable: true,
				id: "kind",
				kind: "select",
				label: t`Kind`,
				options: DEAL_KIND_OPTIONS,
				width: 130,
			},
			{
				accessor: (deal) => deal.stage,
				groupable: true,
				id: "stage",
				kind: "select",
				label: t`Stage`,
				options: OPEN_STAGE_OPTIONS,
				width: 140,
			},
			{
				accessor: (deal) => centsToEur(deal.expected_value_cents),
				align: "right",
				id: "value",
				kind: "currency_eur",
				label: t`Value`,
				sortable: true,
				width: 120,
			},
			{
				accessor: (deal) => deal.expected_close_date,
				deadline: true,
				id: "expected_close",
				kind: "date",
				label: t`Expected close`,
				sortable: true,
				width: 150,
			},
			{
				accessor: (deal) => deal.owner_name ?? deal.owner_email ?? "",
				groupable: true,
				id: "owner",
				kind: "text",
				label: t`Owner`,
				sortable: true,
				width: 170,
			},
		],
		[],
	);

	const quoteColumns = useMemo<StaffColumnDef<CrmQuote>[]>(
		() => [
			{
				accessor: (quote) => quote.title || quote.reference || quote.id,
				id: "quote",
				isPrimary: true,
				kind: "text",
				label: t`Quote`,
				minWidth: 160,
				sortable: true,
				width: 220,
			},
			{
				accessor: (quote) => quote.org_name ?? quote.org_id,
				groupable: true,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				minWidth: 140,
				render: (quote) =>
					linkCell(
						`/staff/accounts/${quote.org_id}`,
						quote.org_name ?? quote.org_id,
					),
				sortable: true,
				width: 200,
			},
			{
				accessor: (quote) => quote.deal_name ?? quote.deal_id ?? "",
				id: "deal",
				kind: "text",
				label: t`Deal`,
				render: (quote) =>
					quote.deal_id ? (
						linkCell(
							`/staff/deals/${quote.deal_id}`,
							quote.deal_name ?? quote.deal_id,
						)
					) : (
						<Text size="sm" c="dimmed">
							-
						</Text>
					),
				sortable: true,
				width: 180,
			},
			{
				accessor: (quote) => quote.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				width: 130,
			},
			{
				accessor: (quote) => centsToEur(quote.total_cents),
				align: "right",
				id: "total",
				kind: "currency_eur",
				label: t`Total`,
				sortable: true,
				width: 120,
			},
			{
				accessor: (quote) => quote.sent_at ?? quote.created_at,
				id: "sent",
				kind: "date",
				label: t`Sent`,
				sortable: true,
				width: 130,
			},
			{
				accessor: (quote) => quote.valid_until,
				deadline: true,
				id: "valid_until",
				kind: "date",
				label: t`Valid until`,
				sortable: true,
				width: 140,
			},
		],
		[],
	);

	const roomColumns = useMemo<StaffColumnDef<SharedWorkspaceRow>[]>(
		() => [
			{
				accessor: (room) => room.org_name,
				id: "organisation",
				isPrimary: true,
				kind: "text",
				label: t`Organisation`,
				minWidth: 160,
				sortable: true,
				width: 220,
			},
			{
				accessor: (room) => room.workspace_name ?? "",
				id: "workspace",
				kind: "text",
				label: t`Workspace`,
				sortable: true,
				width: 200,
			},
			{
				accessor: (room) => room.project_count,
				align: "right",
				id: "projects",
				kind: "number",
				label: t`Projects`,
				sortable: true,
				width: 110,
			},
			{
				accessor: (room) => room.conversation_count,
				align: "right",
				id: "conversations",
				kind: "number",
				label: t`Conversations`,
				sortable: true,
				width: 140,
			},
			{
				accessor: (room) => room.observer_count,
				align: "right",
				id: "observers",
				kind: "number",
				label: t`Observers`,
				sortable: true,
				width: 120,
			},
			{
				accessor: (room) => room.total_views,
				align: "right",
				id: "views",
				kind: "number",
				label: t`Views`,
				sortable: true,
				width: 100,
			},
			{
				accessor: (room) => room.last_viewed_at,
				id: "last_viewed",
				kind: "date",
				label: t`Last viewed`,
				sortable: true,
				width: 140,
			},
		],
		[],
	);

	const statItems: StatStripItem[] = [
		{
			active: activeTab === "pipeline",
			hint:
				openDeals.length === 1
					? t`1 open deal`
					: t`${openDeals.length} open deals`,
			id: "open-pipeline",
			label: t`Open pipeline`,
			onClick: () => setActiveTab("pipeline"),
			tone: "primary",
			value: formatEurFromCents(openPipelineCents),
		},
		{
			active: activeTab === "quotes",
			hint: formatEurFromCents(pendingQuotesCents),
			id: "quotes-pending",
			label: t`Quotes awaiting signature`,
			onClick: () => setActiveTab("quotes"),
			value: pendingQuotes.length,
		},
		{
			active: activeTab === "rooms",
			hint:
				totalRoomViews === 1
					? t`1 total view`
					: t`${totalRoomViews} total views`,
			id: "shared-rooms",
			label: t`Shared client rooms`,
			onClick: () => setActiveTab("rooms"),
			value: activeRooms.length,
		},
	];

	const hasPipelineFilter = stageFilter !== null || ownerFilter !== null;
	const activeFilterParts: string[] = [];
	if (stageFilter) {
		activeFilterParts.push(
			CRM_DEAL_STAGE_MAP[stageFilter]?.label ?? stageFilter,
		);
	}
	if (ownerFilter) {
		activeFilterParts.push(
			ownerPipeline.labelByKey.get(ownerFilter) ?? t`Selected owner`,
		);
	}

	return (
		<Stack gap="md" data-testid="sales-workflow-view">
			<StatStrip items={statItems} ariaLabel={t`Sales workflow summary`} />

			<div className={overviewClasses.analyticsGrid}>
				<div className={overviewClasses.analyticsCell}>
					{dealsQuery.isLoading ? (
						<Skeleton h={220} />
					) : (
						<StageFunnelBar
							title={t`Pipeline stage & value`}
							items={stageFunnelItems}
							emptyMessage={t`No open deals in the pipeline`}
						/>
					)}
				</div>

				<div className={overviewClasses.analyticsCell}>
					{dealsQuery.isLoading && quotesQuery.isLoading ? (
						<Skeleton h={220} />
					) : (
						<MeterList
							title={t`Account lead pipeline`}
							items={ownerPipeline.items}
							emptyMessage={t`No active pipeline assigned yet`}
						/>
					)}
				</div>
			</div>

			<Tabs
				value={activeTab}
				onChange={(val) => setActiveTab(val ?? "pipeline")}
				keepMounted={false}
			>
				<Tabs.List style={{ flexWrap: "wrap", rowGap: 4 }}>
					<Tabs.Tab value="pipeline" style={{ whiteSpace: "nowrap" }}>
						<Trans>Open pipeline</Trans> ({openDeals.length})
					</Tabs.Tab>
					<Tabs.Tab value="quotes" style={{ whiteSpace: "nowrap" }}>
						<Trans>Quotes awaiting signature</Trans> ({pendingQuotes.length})
					</Tabs.Tab>
					<Tabs.Tab value="rooms" style={{ whiteSpace: "nowrap" }}>
						<Trans>Shared client rooms</Trans> ({activeRooms.length})
					</Tabs.Tab>
					{automations && (
						<Tabs.Tab value="automations" style={{ whiteSpace: "nowrap" }}>
							<Trans>Automations</Trans>
						</Tabs.Tab>
					)}
				</Tabs.List>

				<Tabs.Panel value="pipeline" pt="md">
					<Stack gap="sm">
						<Group justify="space-between" align="center" wrap="wrap">
							<Group gap="sm" align="center" wrap="wrap">
								<Text size="sm" c="dimmed">
									{hasPipelineFilter
										? t`Filtered by ${activeFilterParts.join(", ")} (${filteredOpenDeals.length})`
										: t`Active commercial opportunities across prospect, qualified, proposal, and negotiation stages.`}
								</Text>
								{hasPipelineFilter && (
									<Button
										size="compact-xs"
										variant="subtle"
										onClick={() => {
											setStageFilter(null);
											setOwnerFilter(null);
										}}
									>
										<Trans>Clear filter</Trans>
									</Button>
								)}
							</Group>
							<Button
								component={I18nLink}
								to="/staff/deals"
								size="xs"
								variant="outline"
								rightSection={<ArrowSquareOut size={16} />}
							>
								<Trans>All deals</Trans>
							</Button>
						</Group>

						<StaffDataView
							objectKey="sales_deal"
							urlNamespace="sales_deals"
							rows={filteredOpenDeals}
							columns={dealColumns}
							getRowId={(deal) => deal.id}
							enableRemoteViews={false}
							availableLayouts={["table"]}
							defaultState={{ aggregations: { value: "sum" } }}
							csvFilename="open-pipeline"
							isLoading={dealsQuery.isLoading}
							onRowClick={openDeal}
							onOpenFull={openDeal}
							searchPlaceholder={t`Search deals, organisations, or owners`}
							emptyTitle={
								hasPipelineFilter
									? t`No open deals match the selected filter`
									: t`No open deals in the pipeline right now`
							}
							emptyDescription={t`Open deals appear here from prospect to negotiation.`}
						/>
					</Stack>
				</Tabs.Panel>

				<Tabs.Panel value="quotes" pt="md">
					<Stack gap="sm">
						<Group justify="space-between" align="center">
							<Text size="sm" c="dimmed">
								<Trans>
									Offers and order forms waiting on customer review or
									signature.
								</Trans>
							</Text>
							<Button
								component={I18nLink}
								to="/staff/quotes"
								size="xs"
								variant="outline"
								rightSection={<ArrowSquareOut size={16} />}
							>
								<Trans>All quotes</Trans>
							</Button>
						</Group>

						<StaffDataView
							objectKey="sales_quote"
							urlNamespace="sales_quotes"
							rows={pendingQuotes}
							columns={quoteColumns}
							getRowId={(quote) => quote.id}
							enableRemoteViews={false}
							availableLayouts={["table"]}
							defaultState={{ aggregations: { total: "sum" } }}
							csvFilename="quotes-awaiting-signature"
							isLoading={quotesQuery.isLoading}
							onRowClick={openQuote}
							onOpenFull={openQuote}
							searchPlaceholder={t`Search quotes, organisations, or deals`}
							emptyTitle={t`No quotes awaiting signature`}
							emptyDescription={t`Sent offers and order forms appear here until the customer signs.`}
						/>
					</Stack>
				</Tabs.Panel>

				<Tabs.Panel value="rooms" pt="md">
					<Stack gap="sm">
						<Group justify="space-between" align="center">
							<Text size="sm" c="dimmed">
								<Trans>
									Provisioned customer data rooms and shared onboarding spaces.
								</Trans>
							</Text>
							<Button
								component={I18nLink}
								to="/staff/shared-workspaces"
								size="xs"
								variant="outline"
								rightSection={<ArrowSquareOut size={16} />}
							>
								<Trans>All shared workspaces</Trans>
							</Button>
						</Group>

						<StaffDataView
							objectKey="sales_room"
							urlNamespace="sales_rooms"
							rows={activeRooms}
							columns={roomColumns}
							getRowId={(room) => room.org_id}
							enableRemoteViews={false}
							availableLayouts={["table"]}
							defaultState={{ aggregations: { views: "sum" } }}
							csvFilename="shared-client-rooms"
							isLoading={roomsQuery.isLoading}
							onRowClick={openRoom}
							onOpenFull={openRoom}
							searchPlaceholder={t`Search organisations or workspaces`}
							emptyTitle={t`No shared client rooms provisioned yet`}
							emptyDescription={t`Provisioned customer data rooms appear here.`}
						/>
					</Stack>
				</Tabs.Panel>
				{automations && (
					<Tabs.Panel value="automations" pt="md">
						<WorkflowAutomationsSection domain="sales" />
					</Tabs.Panel>
				)}
			</Tabs>
		</Stack>
	);
}
