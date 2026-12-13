import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Badge,
	Box,
	Button,
	Group,
	NativeSelect,
	Stack,
	Text,
	TextInput,
	Title,
} from "@mantine/core";
import { ArrowSquareOut, Plus } from "@phosphor-icons/react";
import {
	type CSSProperties,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import {
	StageFunnelBar,
	type StageFunnelItem,
	StatStrip,
	type StatStripItem,
} from "@/features/staff/charts";
import { SplitDrawer, StaffPageHeader } from "@/features/staff/shell";
import { LoadFailure } from "@/features/staff/shell/LoadFailure";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import {
	type CustomFieldDef,
	CustomFieldsSection,
	type CustomFieldValueRecord,
	type KanbanStageDef,
	type QuickFilterDef,
	type SavedViewPreset,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import {
	CRM_DEAL_KIND_LABELS,
	CRM_DEAL_KIND_VALUES,
	CRM_DEAL_STAGE_MAP,
	CRM_DEAL_STAGES,
	CRM_KANBAN_STAGES,
	type CrmDeal,
	type CrmDealStage,
	type CrmOrganisation,
	centsToEur,
	eurToCents,
	formatEurCents,
	useCrmDeals,
	useUpdateCrmDeal,
} from "./api";
import { DealWonReview, evidenceFor, needsWonReview } from "./DealWonReview";
import { NewDealModal } from "./NewDealModal";

export interface DealsPanelProps {
	deals?: readonly CrmDeal[];
	organisations?: readonly CrmOrganisation[];
	customFields?: readonly CustomFieldDef[];
	customFieldValues?: readonly CustomFieldValueRecord[];
	enableRemoteViews?: boolean;
	hideHeader?: boolean;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

const DEFAULT_DEALS_VIEW_STATE = { layout: "board" as const };

const BOARD_STAGES: readonly KanbanStageDef[] = CRM_KANBAN_STAGES.map(
	(stage) => ({
		...stage,
		terminal:
			stage.id === "parked" || stage.id === "won" || stage.id === "lost",
	}),
);

const CONVERSION_STAGES: readonly CrmDealStage[] = [
	...CRM_DEAL_STAGES.filter((s) => s.isOpen).map((s) => s.id),
	"won",
];

const BOARD_DEFAULT_CARD_FIELDS = [
	"org_name",
	"expected_value_eur",
	"expected_close_date",
	"owner",
] as const;

function DealSummaryView({
	filteredDeals,
}: {
	filteredDeals: readonly CrmDeal[];
}) {
	const stageStats = useMemo(() => {
		const counts = new Map<CrmDealStage, { count: number; cents: number }>();
		for (const stage of CRM_DEAL_STAGES) {
			counts.set(stage.id, { cents: 0, count: 0 });
		}
		for (const deal of filteredDeals) {
			const entry = counts.get(deal.stage);
			if (!entry) continue;
			entry.count += 1;
			entry.cents += deal.expected_value_cents ?? 0;
		}
		return CRM_DEAL_STAGES.map((stage) => {
			const entry = counts.get(stage.id) ?? { cents: 0, count: 0 };
			const conversionIndex = CONVERSION_STAGES.indexOf(stage.id);
			const prevStageId =
				conversionIndex > 0 ? CONVERSION_STAGES[conversionIndex - 1] : null;
			const prevCount = prevStageId ? (counts.get(prevStageId)?.count ?? 0) : 0;
			const conversionPct =
				prevStageId && prevCount > 0
					? Math.round((entry.count / prevCount) * 100)
					: null;
			const sharePct =
				filteredDeals.length > 0
					? Math.round((entry.count / filteredDeals.length) * 100)
					: 0;
			return {
				cents: entry.cents,
				conversionPct,
				count: entry.count,
				sharePct,
				stage,
			};
		});
	}, [filteredDeals]);

	const funnelItems: StageFunnelItem[] = stageStats.map((row) => ({
		count: row.count,
		key: row.stage.id,
		label: row.stage.label,
		tone: row.stage.tone,
		valueLabel: formatEurCents(row.cents),
	}));

	const wonRow = stageStats.find((s) => s.stage.id === "won");
	const lostRow = stageStats.find((s) => s.stage.id === "lost");
	const closedCount = (wonRow?.count ?? 0) + (lostRow?.count ?? 0);
	const winRate =
		closedCount > 0
			? Math.round(((wonRow?.count ?? 0) / closedCount) * 100)
			: 0;
	const openRows = stageStats.filter((s) => s.stage.isOpen);
	const openPipelineCents = openRows.reduce((sum, s) => sum + s.cents, 0);
	const openCount = openRows.reduce((sum, s) => sum + s.count, 0);
	const avgDealCents =
		filteredDeals.length > 0
			? Math.round(
					filteredDeals.reduce(
						(sum, deal) => sum + (deal.expected_value_cents ?? 0),
						0,
					) / filteredDeals.length,
				)
			: 0;

	const conversionStrip: StatStripItem[] = [
		{
			id: "summary-open-count",
			label: t`Open deals`,
			value: openCount.toLocaleString("en-GB"),
		},
		{
			id: "summary-open-pipeline",
			label: t`Open pipeline`,
			tone: "primary",
			value: formatEurCents(openPipelineCents),
		},
		{
			hint: t`${wonRow?.count ?? 0} won · ${lostRow?.count ?? 0} lost`,
			id: "summary-win-rate",
			label: t`Win rate`,
			tone: winRate >= 40 ? "positive" : "default",
			value: `${winRate}%`,
		},
		{
			id: "summary-average-deal",
			label: t`Average deal value`,
			value: formatEurCents(avgDealCents),
		},
	];

	const stageColumns = useMemo<StaffColumnDef<(typeof stageStats)[number]>[]>(
		() => [
			{
				accessor: (row) => row.stage.label,
				id: "stage",
				isPrimary: true,
				kind: "text",
				label: t`Stage`,
				render: (row) => (
					<Badge
						color={row.stage.color}
						size="xs"
						style={{ whiteSpace: "nowrap" }}
					>
						{row.stage.label}
					</Badge>
				),
				width: 170,
			},
			{
				accessor: (row) => row.count,
				align: "right",
				id: "deals",
				kind: "number",
				label: t`Deals`,
				render: (row) => (
					<Text size="sm" style={TABULAR}>
						{row.count}
					</Text>
				),
				width: 100,
			},
			{
				accessor: (row) => row.cents,
				align: "right",
				id: "pipeline_value",
				kind: "number",
				label: t`Pipeline value`,
				render: (row) => (
					<Text size="sm" style={TABULAR}>
						{formatEurCents(row.cents)}
					</Text>
				),
				width: 150,
			},
			{
				accessor: (row) => row.sharePct,
				align: "right",
				id: "share",
				kind: "number",
				label: t`Share`,
				render: (row) => (
					<Text size="sm" style={TABULAR}>
						{row.sharePct}%
					</Text>
				),
				width: 100,
			},
			{
				accessor: (row) => row.conversionPct ?? -1,
				align: "right",
				id: "step_ratio",
				kind: "number",
				label: t`Step ratio`,
				render: (row) => (
					<Text size="sm" style={TABULAR}>
						{row.conversionPct !== null ? `${row.conversionPct}%` : "-"}
					</Text>
				),
				width: 120,
			},
		],
		[],
	);

	return (
		<Stack gap="lg" data-testid="deals-summary-view">
			<StatStrip
				items={conversionStrip}
				ariaLabel={t`Pipeline conversion summary`}
			/>

			<Box
				p="md"
				style={{
					border: "1px solid var(--mantine-color-default-border)",
				}}
			>
				<StageFunnelBar
					title={t`Pipeline funnel by stage`}
					items={funnelItems}
					emptyMessage={t`No deals match the current filters.`}
				/>
			</Box>

			<Stack gap="sm" style={{ minWidth: 0 }}>
				<Title order={5}>
					<Trans>Stage conversion breakdown</Trans>
				</Title>
				<StaffDataView
					objectKey="deal_stage_breakdown"
					urlNamespace="deals_stage_breakdown"
					rows={stageStats}
					columns={stageColumns}
					getRowId={(row) => row.stage.id}
					enableRemoteViews={false}
					enableCsvExport
					searchPlaceholder={t`Search stages...`}
					emptyTitle={t`No stages`}
					emptyDescription={t`Stage conversion figures will appear here.`}
				/>
			</Stack>
		</Stack>
	);
}

export function DealsPanel({
	deals: providedDeals,
	organisations: providedOrgs,
	customFields,
	customFieldValues,
	enableRemoteViews = true,
	hideHeader = false,
}: DealsPanelProps = {}) {
	const navigate = useI18nNavigate();
	const dealsQuery = useCrmDeals(undefined, providedDeals === undefined);
	const { write: mayEdit } = useStaffGrant("staff:accounts");
	const updateDeal = useUpdateCrmDeal();

	const rows = providedDeals ?? dealsQuery.data ?? [];
	const canEdit =
		mayEdit && (providedDeals !== undefined || dealsQuery.isSuccess);

	const [searchParams, setSearchParams] = useSearchParams();
	const rawStageParam = searchParams.get("stage");
	const initialStageFilter: CrmDealStage | null =
		rawStageParam && CRM_DEAL_STAGES.some((s) => s.id === rawStageParam)
			? (rawStageParam as CrmDealStage)
			: null;

	const defaultViewState = useMemo(
		() =>
			initialStageFilter
				? {
						...DEFAULT_DEALS_VIEW_STATE,
						...(!CRM_DEAL_STAGE_MAP[initialStageFilter].isOpen
							? { activeViewId: initialStageFilter, collapsedGroups: [] }
							: {}),
						filters: [
							{
								field: "stage",
								operator: "eq" as const,
								value: initialStageFilter,
							},
						],
					}
				: DEFAULT_DEALS_VIEW_STATE,
		[initialStageFilter],
	);

	const [newDealOpen, setNewDealOpen] = useState(
		() => searchParams.get("new") === "1",
	);
	const [newDealDefaultStage, setNewDealDefaultStage] =
		useState<CrmDealStage>("prospect");
	const [selectedDealId, setSelectedDealId] = useState<string | null>(null);
	const [quickStage, setQuickStage] = useState<CrmDealStage>("prospect");
	const [quickValueEur, setQuickValueEur] = useState("");
	const [quickCloseDate, setQuickCloseDate] = useState("");
	const [drawerMessage, setDrawerMessage] = useState<string | null>(null);
	const [wonReview, setWonReview] = useState<{
		deal: CrmDeal;
		source: "board" | "quick";
	} | null>(null);

	const openNewDeal = useCallback((stage: CrmDealStage = "prospect") => {
		setNewDealDefaultStage(stage);
		setNewDealOpen(true);
	}, []);

	const openDealPeek = useCallback((deal: CrmDeal) => {
		setSelectedDealId(deal.id);
	}, []);

	const openDealFull = useCallback(
		(deal: CrmDeal) => {
			navigate(`/staff/deals/${deal.id}`);
		},
		[navigate],
	);

	useEffect(() => {
		if (searchParams.get("new") !== "1") return;
		openNewDeal();
		const next = new URLSearchParams(searchParams);
		next.delete("new");
		setSearchParams(next, { replace: true });
	}, [openNewDeal, searchParams, setSearchParams]);

	const selectedIndex = useMemo(
		() => rows.findIndex((deal) => deal.id === selectedDealId),
		[rows, selectedDealId],
	);
	const selectedDeal = selectedIndex >= 0 ? rows[selectedIndex] : null;

	useEffect(() => {
		if (!selectedDeal) return;
		setQuickStage(selectedDeal.stage);
		setQuickValueEur(
			selectedDeal.expected_value_cents != null
				? String(centsToEur(selectedDeal.expected_value_cents))
				: "",
		);
		setQuickCloseDate(selectedDeal.expected_close_date?.slice(0, 10) ?? "");
		setDrawerMessage(null);
	}, [selectedDeal]);

	const topStats = useMemo<StatStripItem[]>(() => {
		let openCount = 0;
		let openCents = 0;
		let wonCount = 0;
		let wonCents = 0;
		let lostCount = 0;

		for (const deal of rows) {
			const meta = CRM_DEAL_STAGE_MAP[deal.stage];
			if (deal.stage === "won") {
				wonCount += 1;
				wonCents += deal.expected_value_cents ?? 0;
			} else if (deal.stage === "lost") {
				lostCount += 1;
			} else if (meta?.isOpen) {
				openCount += 1;
				openCents += deal.expected_value_cents ?? 0;
			}
		}

		const closedCount = wonCount + lostCount;
		const winRate =
			closedCount > 0 ? Math.round((wonCount / closedCount) * 100) : 0;

		return [
			{
				id: "deals-open-count",
				label: t`Open deals`,
				value: openCount.toLocaleString("en-GB"),
			},
			{
				id: "deals-open-pipeline",
				label: t`Open pipeline`,
				tone: "primary",
				value: formatEurCents(openCents),
			},
			{
				hint: t`${wonCount} won deals`,
				id: "deals-won-value",
				label: t`Won value`,
				tone: "positive",
				value: formatEurCents(wonCents),
			},
			{
				hint: t`${wonCount} won · ${lostCount} lost`,
				id: "deals-win-rate",
				label: t`Win rate`,
				value: `${winRate}%`,
			},
		];
	}, [rows]);

	const presets = useMemo<readonly SavedViewPreset[]>(() => {
		const openCount = rows.filter(
			(deal) => CRM_DEAL_STAGE_MAP[deal.stage]?.isOpen,
		).length;
		const lateCount = rows.filter(
			(deal) => deal.stage === "proposal" || deal.stage === "negotiation",
		).length;
		const parkedCount = rows.filter((deal) => deal.stage === "parked").length;
		const wonCount = rows.filter((deal) => deal.stage === "won").length;
		const lostCount = rows.filter((deal) => deal.stage === "lost").length;

		return [
			{ badgeCount: rows.length, id: "all", name: t`All deals` },
			{
				badgeCount: openCount,
				filters: [
					{
						field: "stage",
						operator: "in",
						value: ["prospect", "qualified", "proposal", "negotiation"],
					},
				],
				id: "open",
				name: t`Open pipeline`,
			},
			{
				badgeCount: lateCount,
				filters: [
					{
						field: "stage",
						operator: "in",
						value: ["proposal", "negotiation"],
					},
				],
				id: "closing",
				name: t`Proposal and negotiation`,
			},
			{
				badgeCount: parkedCount,
				filters: [{ field: "stage", operator: "eq", value: "parked" }],
				id: "parked",
				name: t`Parked`,
			},
			{
				badgeCount: wonCount,
				filters: [{ field: "stage", operator: "eq", value: "won" }],
				id: "won",
				name: t`Won`,
			},
			{
				badgeCount: lostCount,
				filters: [{ field: "stage", operator: "eq", value: "lost" }],
				id: "lost",
				name: t`Lost`,
			},
		];
	}, [rows]);

	const quickFilters = useMemo<readonly QuickFilterDef[]>(
		() => [
			{
				clauses: [
					{
						field: "expected_close_date",
						operator: "in_next_days",
						value: 30,
					},
				],
				id: "closing-30d",
				label: t`Closing in 30 days`,
			},
			{
				clauses: [
					{
						field: "expected_close_date",
						operator: "is_overdue",
					},
				],
				id: "overdue-close",
				label: t`Overdue close date`,
			},
			{
				clauses: [
					{
						field: "expected_close_date",
						operator: "in_current_quarter",
					},
				],
				id: "closing-quarter",
				label: t`Closing this quarter`,
			},
		],
		[],
	);

	const columns = useMemo<readonly StaffColumnDef<CrmDeal>[]>(
		() => [
			{
				accessor: (deal) => deal.name,
				aggregation: { kind: "count" },
				id: "name",
				isPrimary: true,
				kind: "text",
				label: t`Deal`,
				minWidth: 200,
				width: 240,
			},
			{
				accessor: (deal) => deal.org_name ?? deal.org_id,
				id: "org_name",
				kind: "text",
				label: t`Organisation`,
				minWidth: 140,
				render: (deal) => {
					const label = deal.org_name ?? deal.org_id;
					return (
						<I18nLink
							to={`/staff/accounts/${deal.org_id}`}
							title={label}
							className="block truncate hover:underline"
						>
							{label}
						</I18nLink>
					);
				},
				width: 180,
			},
			{
				accessor: (deal) => deal.stage,
				groupable: true,
				id: "stage",
				kind: "select",
				label: t`Stage`,
				minWidth: 100,
				options: CRM_DEAL_STAGES.map((stage) => ({
					color: stage.color,
					label: stage.label,
					value: stage.id,
				})),
				width: 124,
			},
			{
				accessor: (deal) => deal.kind,
				groupable: true,
				id: "kind",
				kind: "select",
				label: t`Kind`,
				minWidth: 96,
				options: CRM_DEAL_KIND_VALUES.map((kind) => ({
					label: CRM_DEAL_KIND_LABELS[kind],
					value: kind,
				})),
				width: 116,
			},
			{
				accessor: (deal) =>
					deal.expected_value_cents != null
						? centsToEur(deal.expected_value_cents)
						: null,
				aggregation: { format: "currency", kind: "sum" },
				align: "right",
				id: "expected_value_eur",
				kind: "currency_eur",
				label: t`Expected value`,
				minWidth: 112,
				width: 136,
			},
			{
				accessor: (deal) => deal.expected_close_date,
				deadline: true,
				id: "expected_close_date",
				kind: "date",
				label: t`Expected close`,
				minWidth: 130,
				width: 160,
			},
			{
				accessor: (deal) => deal.owner_name ?? deal.owner_email ?? "",
				groupable: true,
				id: "owner",
				kind: "text",
				label: t`Owner`,
				minWidth: 120,
				width: 160,
			},
		],
		[],
	);

	const handleMoveStage = (deal: CrmDeal, newStage: string) => {
		const typedStage = newStage as CrmDealStage;
		if (!canEdit || deal.stage === typedStage || updateDeal.isPending) return;
		if (needsWonReview(deal.stage, typedStage)) {
			setWonReview({ deal, source: "board" });
			return;
		}
		updateDeal.mutate({
			dealId: deal.id,
			payload: { stage: typedStage },
		});
	};

	const handleQuickSave = async (reviewed = false) => {
		if (!canEdit || !selectedDeal || updateDeal.isPending) return;
		if (!reviewed && needsWonReview(selectedDeal.stage, quickStage)) {
			setWonReview({ deal: selectedDeal, source: "quick" });
			return;
		}
		setDrawerMessage(null);
		try {
			await updateDeal.mutateAsync({
				dealId: selectedDeal.id,
				payload: {
					expected_close_date: quickCloseDate.trim() || null,
					expected_value_cents: eurToCents(quickValueEur),
					stage: quickStage,
				},
			});
			setDrawerMessage(t`Changes saved.`);
		} catch (err) {
			setDrawerMessage(
				err instanceof Error ? err.message : t`Could not update deal.`,
			);
		}
	};

	if (providedDeals === undefined && dealsQuery.isError) {
		return <LoadFailure retry={() => void dealsQuery.refetch()} />;
	}
	return (
		<Stack
			gap="lg"
			data-testid="deals-panel"
			style={{ maxWidth: "100%", minWidth: 0 }}
		>
			{!hideHeader && <StaffPageHeader navId="deals" />}

			<StatStrip items={topStats} ariaLabel={t`Deals pipeline metrics`} />

			{updateDeal.isError && !selectedDeal && (
				<Text c="red" role="alert">
					{updateDeal.error.message || t`Could not update deal.`}
				</Text>
			)}

			<StaffDataView
				objectKey="deal"
				rows={rows}
				columns={columns}
				getRowId={(deal) => deal.id}
				presets={presets}
				quickFilters={quickFilters}
				primaryAction={
					canEdit && (
						<Button
							size="xs"
							variant="filled"
							leftSection={<Plus size={16} weight="light" />}
							onClick={() => openNewDeal()}
						>
							<Trans>New deal</Trans>
						</Button>
					)
				}
				onCreateRow={canEdit ? () => openNewDeal() : undefined}
				createRowLabel={t`Add deal`}
				enableRemoteViews={enableRemoteViews}
				enableCustomFields
				customFields={customFields}
				customFieldValues={customFieldValues}
				defaultState={defaultViewState}
				availableLayouts={["table", "board", "summary"]}
				enableCsvExport
				csvFilename="deals"
				searchPlaceholder={t`Search deals or organisations...`}
				isLoading={dealsQuery.isLoading && providedDeals === undefined}
				emptyTitle={t`No deals yet`}
				emptyDescription={t`Create a deal to start tracking opportunities through the pipeline.`}
				onOpenPeek={openDealPeek}
				onOpenFull={openDealFull}
				board={{
					defaultCardFields: BOARD_DEFAULT_CARD_FIELDS,
					getCardSubtitle: (deal) =>
						CRM_DEAL_KIND_LABELS[deal.kind] ?? deal.kind,
					getCardTitle: (deal) => deal.name,
					getStage: (deal) => deal.stage,
					getValueEur: (deal) =>
						deal.expected_value_cents != null
							? centsToEur(deal.expected_value_cents)
							: null,
					onCreateInStage: canEdit
						? (stageId) => openNewDeal(stageId as CrmDealStage)
						: undefined,
					onMoveStage: canEdit ? handleMoveStage : undefined,
					stages: BOARD_STAGES,
				}}
				renderSummary={(filtered) => (
					<DealSummaryView filteredDeals={filtered} />
				)}
			/>

			{canEdit && wonReview && rows.includes(wonReview.deal) && (
				<DealWonReview
					{...evidenceFor(wonReview.deal)}
					onCancel={() => setWonReview(null)}
					onConfirm={() => {
						setWonReview(null);
						if (updateDeal.isPending) return;
						if (wonReview.source === "board")
							updateDeal.mutate({
								dealId: wonReview.deal.id,
								payload: { stage: "won" },
							});
						else if (selectedDeal === wonReview.deal)
							void handleQuickSave(true);
					}}
				/>
			)}
			<NewDealModal
				opened={canEdit && newDealOpen}
				onClose={() => setNewDealOpen(false)}
				organisations={providedOrgs}
				deals={providedDeals}
				defaultStage={newDealDefaultStage}
				onCreated={(deal) => setSelectedDealId(deal.id)}
			/>

			<SplitDrawer
				opened={selectedDeal !== null}
				onClose={() => setSelectedDealId(null)}
				title={selectedDeal?.name ?? t`Deal`}
				subtitle={
					selectedDeal
						? `${selectedDeal.org_name ?? selectedDeal.org_id} · ${CRM_DEAL_KIND_LABELS[selectedDeal.kind] ?? selectedDeal.kind}`
						: undefined
				}
				hasPrevious={selectedIndex > 0}
				hasNext={selectedIndex >= 0 && selectedIndex < rows.length - 1}
				onPrevious={() => {
					if (selectedIndex > 0) {
						setSelectedDealId(rows[selectedIndex - 1].id);
					}
				}}
				onNext={() => {
					if (selectedIndex >= 0 && selectedIndex < rows.length - 1) {
						setSelectedDealId(rows[selectedIndex + 1].id);
					}
				}}
				actions={
					selectedDeal ? (
						<Button
							component={I18nLink}
							to={`/staff/deals/${selectedDeal.id}`}
							size="xs"
							variant="outline"
							rightSection={<ArrowSquareOut size={16} weight="light" />}
						>
							<Trans>Open full deal</Trans>
						</Button>
					) : undefined
				}
			>
				{selectedDeal && (
					<Stack gap="lg">
						<Group gap="xs" wrap="wrap">
							<Badge
								color={CRM_DEAL_STAGE_MAP[selectedDeal.stage]?.color ?? "gray"}
								size="xs"
							>
								{CRM_DEAL_STAGE_MAP[selectedDeal.stage]?.label ??
									selectedDeal.stage}
							</Badge>
							<Badge color="gray" size="xs">
								{CRM_DEAL_KIND_LABELS[selectedDeal.kind] ?? selectedDeal.kind}
							</Badge>
							<I18nLink
								to={`/staff/accounts/${selectedDeal.org_id}`}
								className="text-xs hover:underline"
								style={{ color: "var(--mantine-color-primary-7)" }}
							>
								{selectedDeal.org_name ?? t`Open organisation`}
							</I18nLink>
						</Group>

						{canEdit && (
							<Stack gap="sm">
								<Title order={5}>
									<Trans>Quick update</Trans>
								</Title>
								{drawerMessage && (
									<Text size="xs" c="dimmed">
										{drawerMessage}
									</Text>
								)}
								<NativeSelect
									label={t`Stage`}
									size="sm"
									value={quickStage}
									onChange={(e) =>
										setQuickStage(e.currentTarget.value as CrmDealStage)
									}
									data={CRM_DEAL_STAGES.map((stage) => ({
										label: stage.label,
										value: stage.id,
									}))}
								/>
								<Group gap="md" grow>
									<TextInput
										label={t`Expected value (EUR)`}
										size="sm"
										type="number"
										min={0}
										step="100"
										value={quickValueEur}
										onChange={(e) => setQuickValueEur(e.currentTarget.value)}
									/>
									<TextInput
										label={t`Expected close date`}
										size="sm"
										type="date"
										value={quickCloseDate}
										onChange={(e) => setQuickCloseDate(e.currentTarget.value)}
									/>
								</Group>
								<Group gap="sm">
									<Button
										size="xs"
										variant="filled"
										loading={updateDeal.isPending}
										onClick={() => void handleQuickSave()}
									>
										<Trans>Save changes</Trans>
									</Button>
									<Button
										component={I18nLink}
										to={`/staff/deals/${selectedDeal.id}`}
										size="xs"
										variant="subtle"
									>
										<Trans>Open full deal</Trans>
									</Button>
								</Group>
							</Stack>
						)}

						{selectedDeal.notes && (
							<Stack gap="xs">
								<Title order={5}>
									<Trans>Notes</Trans>
								</Title>
								<Text size="sm" c="dimmed">
									{selectedDeal.notes}
								</Text>
							</Stack>
						)}

						<CustomFieldsSection
							objectKey="deal"
							entityId={selectedDeal.id}
							fields={customFields}
							values={
								customFieldValues
									? customFieldValues.filter(
											(val) => val.entity_id === selectedDeal.id,
										)
									: undefined
							}
						/>
					</Stack>
				)}
			</SplitDrawer>
		</Stack>
	);
}
