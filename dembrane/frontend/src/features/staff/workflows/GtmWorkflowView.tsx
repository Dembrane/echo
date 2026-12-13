import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Anchor,
	Badge,
	Button,
	Group,
	Modal,
	NativeSelect,
	NumberInput,
	Skeleton,
	Stack,
	Tabs,
	Text,
	Textarea,
	TextInput,
	Title,
} from "@mantine/core";
import { ArrowSquareOut, Plus, Trash } from "@phosphor-icons/react";
import {
	type FormEvent,
	type ReactNode,
	useCallback,
	useMemo,
	useState,
} from "react";
import { useSearchParams } from "react-router";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { WorkflowAutomationsSection } from "@/features/staff/automations";
import {
	MeterList,
	type MeterListItem,
	StatStrip,
	type StatStripItem,
} from "@/features/staff/charts";
import {
	formatGtmChannelLabel,
	formatGtmCostCategoryLabel,
	formatGtmIntermediaryModeLabel,
	formatGtmRelationKindLabel,
	GTM_ASSET_KIND_META,
	GTM_ASSET_KIND_OPTIONS,
	GTM_CHANNEL_OPTIONS,
	GTM_CLUSTER_STATUS_META,
	GTM_COST_CATEGORY_OPTIONS,
	GTM_EDITORIAL_STAGE_LIST,
	GTM_EDITORIAL_STAGE_META,
	GTM_ENABLEMENT_STAGE_LIST,
	GTM_ENABLEMENT_STAGE_META,
	GTM_FINANCING_MODEL_META,
	GTM_FINANCING_MODEL_OPTIONS,
	GTM_INTERMEDIARY_MODE_OPTIONS,
	GTM_RELATION_CONFIDENCE_OPTIONS,
	GTM_RELATION_KIND_OPTIONS,
	type GtmAcquisitionCostRow,
	type GtmChannelEconomicsRow,
	type GtmClusterRow,
	type GtmClusterStatus,
	type GtmEditorialStage,
	type GtmEnablementStage,
	type GtmFinancingModel,
	type GtmIntermediaryMode,
	type GtmMediaAssetRow,
	type GtmPartnerPlaybookRow,
	type GtmRelationConfidence,
	type GtmRelationKind,
	type GtmRelationRow,
	useCreateGtmCost,
	useCreateGtmRelation,
	useDeleteGtmCost,
	useDeleteGtmRelation,
	useGtmOverview,
	useUpdatePartnerPlaybook,
	useUpdateResourceEditorial,
} from "@/features/staff/gtm";
import {
	emptySearch,
	type OrganisationChoice,
	OrganisationSearch,
} from "@/features/staff/sales-crm/OrganisationSearch";
import { LoadFailure } from "@/features/staff/shell/LoadFailure";
import {
	useStaffGrant,
	useStaffPermissions,
} from "@/features/staff/shell/useStaffGrant";
import {
	type StaffBoardConfig,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { DomainReviewPanel } from "../gtm/DomainReviewPanel";
import { GtmNetworkSection } from "./GtmNetworkSection";

type GtmTabKey = "network" | "partners" | "media" | "economics" | "automations";

const VALID_TABS: readonly GtmTabKey[] = [
	"network",
	"partners",
	"media",
	"economics",
	"automations",
];

const INTERMEDIARY_SELECT_DATA = [
	{ label: "None", value: "" },
	...GTM_INTERMEDIARY_MODE_OPTIONS,
];

const CLUSTER_STATUS_OPTIONS = (
	Object.entries(GTM_CLUSTER_STATUS_META) as [
		GtmClusterStatus,
		{
			label: string;
			color: "gray" | "primary" | "green" | "red" | "limeYellow";
		},
	][]
).map(([value, meta]) => ({
	color: meta.color,
	label: meta.label,
	value,
}));

const ENABLEMENT_STAGE_SELECT_DATA = GTM_ENABLEMENT_STAGE_LIST.map((stage) => ({
	label: stage.label,
	value: stage.id,
}));

const ENABLEMENT_STAGE_COLUMN_OPTIONS = GTM_ENABLEMENT_STAGE_LIST.map(
	(stage) => ({
		color: stage.color,
		label: stage.label,
		value: stage.id,
	}),
);

const FINANCING_MODEL_SELECT_DATA = GTM_FINANCING_MODEL_OPTIONS.map((opt) => ({
	label: opt.label,
	value: opt.value,
}));

const EDITORIAL_STAGE_SELECT_DATA = GTM_EDITORIAL_STAGE_LIST.map((stage) => ({
	label: stage.label,
	value: stage.id,
}));

const EDITORIAL_STAGE_COLUMN_OPTIONS = GTM_EDITORIAL_STAGE_LIST.map(
	(stage) => ({
		color: stage.color,
		label: stage.label,
		value: stage.id,
	}),
);

function currentYearMonth(): string {
	const now = new Date();
	const y = now.getUTCFullYear();
	const m = String(now.getUTCMonth() + 1).padStart(2, "0");
	return `${y}-${m}`;
}

function formatEur(eur: number | null | undefined): string {
	if (eur == null || !Number.isFinite(eur)) return "-";
	return new Intl.NumberFormat("en-GB", {
		currency: "EUR",
		maximumFractionDigits: 0,
		style: "currency",
	}).format(eur);
}

function formatPercent(pct: number | null | undefined): string {
	if (pct == null || !Number.isFinite(pct)) return "-";
	return `${Math.round(pct)}%`;
}

function formatBpsAsPercent(bps: number | null | undefined): string {
	if (bps == null || !Number.isFinite(bps)) return "-";
	const pct = bps / 100;
	return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(1)}%`;
}

function formatMonths(months: number | null | undefined): string {
	if (months == null || !Number.isFinite(months)) return "-";
	return `${months.toFixed(1)} mo`;
}

function clusterDisplayLabel(cluster: GtmClusterRow): string {
	const parts = [cluster.country_code, cluster.region, cluster.sector].filter(
		(part): part is string => Boolean(part?.trim()),
	);
	return parts.join(" · ") || cluster.id;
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

function LogRelationModal({ onClose }: { onClose: () => void }) {
	const createRelation = useCreateGtmRelation();
	const [source, setSource] = useState<OrganisationChoice>(emptySearch);
	const [target, setTarget] = useState<OrganisationChoice>(emptySearch);
	const sourceId = source.kind === "selected" ? source.id : null;
	const targetId = target.kind === "selected" ? target.id : null;
	const [relationKind, setRelationKind] =
		useState<GtmRelationKind>("introduced_by");
	const [intermediaryMode, setIntermediaryMode] = useState("");
	const [confidence, setConfidence] = useState<GtmRelationConfidence | "">("");
	const [occurredAt, setOccurredAt] = useState("");
	const [notes, setNotes] = useState("");

	const handleSubmit = async (event: FormEvent) => {
		event.preventDefault();
		if (
			!sourceId ||
			!targetId ||
			sourceId === targetId ||
			!confidence ||
			createRelation.isPending
		)
			return;
		try {
			await createRelation.mutateAsync({
				confidence,
				intermediary_mode: intermediaryMode
					? (intermediaryMode as GtmIntermediaryMode)
					: null,
				notes: notes.trim() || null,
				...(occurredAt.trim() ? { occurred_at: occurredAt.trim() } : {}),
				relation_kind: relationKind,
				source_org_id: sourceId,
				target_org_id: targetId,
			});
			toast.success(t`Relationship logged.`);
			onClose();
		} catch (error) {
			void notifyError(error);
		}
	};

	return (
		<Modal
			opened
			onClose={() => {
				if (!createRelation.isPending) onClose();
			}}
			title={t`Log relationship`}
			size="md"
		>
			<form onSubmit={handleSubmit}>
				<Stack gap="sm">
					<OrganisationSearch
						label={t`Source organisation`}
						value={source}
						onChange={setSource}
					/>
					<OrganisationSearch
						label={t`Target organisation`}
						value={target}
						onChange={setTarget}
					/>
					{source.kind === "selected" &&
						target.kind === "selected" &&
						(source.id === target.id ? (
							<Text role="alert" c="red" size="sm">
								<Trans>Choose two different organisations.</Trans>
							</Text>
						) : (
							<Text role="status" size="sm">
								{source.label} → {formatGtmRelationKindLabel(relationKind)} →{" "}
								{target.label}
							</Text>
						))}
					<NativeSelect
						label={t`Relation kind`}
						data={[...GTM_RELATION_KIND_OPTIONS]}
						value={relationKind}
						onChange={(event) =>
							setRelationKind(event.currentTarget.value as GtmRelationKind)
						}
					/>
					<NativeSelect
						label={t`Intermediary mode`}
						data={INTERMEDIARY_SELECT_DATA}
						value={intermediaryMode}
						onChange={(event) => setIntermediaryMode(event.currentTarget.value)}
					/>
					<Group grow gap="sm">
						<NativeSelect
							label={t`Confidence`}
							required
							data={[
								{ label: t`Choose a confidence level`, value: "" },
								...GTM_RELATION_CONFIDENCE_OPTIONS,
							]}
							value={confidence}
							onChange={(event) =>
								setConfidence(
									event.currentTarget.value as GtmRelationConfidence,
								)
							}
						/>
						<TextInput
							label={t`Occurred date`}
							type="date"
							value={occurredAt}
							onChange={(event) => setOccurredAt(event.currentTarget.value)}
						/>
					</Group>
					<Textarea
						label={t`Notes`}
						minRows={2}
						value={notes}
						onChange={(event) => setNotes(event.currentTarget.value)}
					/>
					<Group gap="sm" mt="xs">
						<Button
							type="submit"
							loading={createRelation.isPending}
							disabled={
								!sourceId || !targetId || sourceId === targetId || !confidence
							}
						>
							<Trans>Save relationship</Trans>
						</Button>
						<Button
							type="button"
							disabled={createRelation.isPending}
							variant="subtle"
							onClick={onClose}
						>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</form>
		</Modal>
	);
}

function LogSpendModal({ onClose }: { onClose: () => void }) {
	const createCost = useCreateGtmCost();
	const [periodMonth, setPeriodMonth] = useState(currentYearMonth);
	const [costCategory, setCostCategory] = useState("partner_grant");
	const [channel, setChannel] = useState("partner_hub");
	const [amountEur, setAmountEur] = useState<number | string>(0);
	const [hoursSpent, setHoursSpent] = useState<number | string>("");
	const [cluster, setCluster] = useState("");
	const [partner, setPartner] = useState<OrganisationChoice>(emptySearch);
	const partnerIncomplete =
		partner.kind === "search" && Boolean(partner.text.trim());
	const [notes, setNotes] = useState("");

	const parsedAmount =
		typeof amountEur === "number" ? amountEur : Number(amountEur);
	const parsedHours =
		hoursSpent === ""
			? null
			: typeof hoursSpent === "number"
				? hoursSpent
				: Number(hoursSpent);

	const handleSubmit = async (event: FormEvent) => {
		event.preventDefault();
		if (
			partnerIncomplete ||
			!periodMonth.trim() ||
			amountEur === "" ||
			!Number.isFinite(parsedAmount) ||
			createCost.isPending
		)
			return;
		try {
			await createCost.mutateAsync({
				amount_cents: Math.round(parsedAmount * 100),
				channel,
				cluster: cluster.trim() || null,
				cost_category: costCategory,
				currency: "EUR",
				hours_spent:
					parsedHours != null && Number.isFinite(parsedHours)
						? parsedHours
						: null,
				notes: notes.trim() || null,
				partner_org_id: partner.kind === "selected" ? partner.id : null,
				period_month: periodMonth.trim(),
			});
			toast.success(t`Acquisition spend logged.`);
			onClose();
		} catch (error) {
			void notifyError(error);
		}
	};

	return (
		<Modal
			opened
			onClose={() => {
				if (!createCost.isPending) onClose();
			}}
			title={t`Log acquisition spend`}
			size="md"
		>
			<form onSubmit={handleSubmit}>
				<Stack gap="sm">
					<Group grow gap="sm">
						<TextInput
							label={t`Period month`}
							placeholder="2026-12"
							required
							value={periodMonth}
							onChange={(event) => setPeriodMonth(event.currentTarget.value)}
						/>
						<NumberInput
							label={t`Amount (EUR)`}
							min={0}
							step={50}
							required
							value={amountEur}
							onChange={setAmountEur}
						/>
					</Group>
					<Group grow gap="sm">
						<NativeSelect
							label={t`Cost category`}
							data={[...GTM_COST_CATEGORY_OPTIONS]}
							value={costCategory}
							onChange={(event) => setCostCategory(event.currentTarget.value)}
						/>
						<NativeSelect
							label={t`Channel`}
							data={[...GTM_CHANNEL_OPTIONS]}
							value={channel}
							onChange={(event) => setChannel(event.currentTarget.value)}
						/>
					</Group>
					<Group grow gap="sm">
						<TextInput
							label={t`Cluster`}
							placeholder={t`e.g. NL · Brabant`}
							value={cluster}
							onChange={(event) => setCluster(event.currentTarget.value)}
						/>
						<NumberInput
							label={t`Hours spent`}
							min={0}
							step={1}
							value={hoursSpent}
							onChange={setHoursSpent}
						/>
					</Group>
					<OrganisationSearch
						label={t`Partner organisation`}
						optional
						value={partner}
						onChange={setPartner}
					/>
					<Textarea
						label={t`Notes`}
						minRows={2}
						value={notes}
						onChange={(event) => setNotes(event.currentTarget.value)}
					/>
					<Group gap="sm" mt="xs">
						<Button
							type="submit"
							loading={createCost.isPending}
							disabled={
								partnerIncomplete ||
								!periodMonth.trim() ||
								amountEur === "" ||
								!Number.isFinite(parsedAmount)
							}
						>
							<Trans>Save spend</Trans>
						</Button>
						<Button
							type="button"
							disabled={createCost.isPending}
							variant="subtle"
							onClick={onClose}
						>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			</form>
		</Modal>
	);
}

/** Go-To-Market workflow: clusters, partner playbooks, media assets, CAC & economics, automations. */
export function GtmWorkflowView() {
	const accounts = useStaffGrant("staff:accounts");
	const signals = useStaffGrant("staff:gtm_signals");
	if (accounts.read)
		return (
			<GtmOverview canWrite={accounts.write} canReadSignals={signals.read} />
		);
	return signals.read ? (
		<GtmNetworkSection />
	) : (
		<DomainReviewPanel standalone />
	);
}

function GtmOverview({
	canWrite,
	canReadSignals,
}: {
	canWrite: boolean;
	canReadSignals: boolean;
}) {
	const [searchParams, setSearchParams] = useSearchParams();
	const [dialog, setDialog] = useState<
		null | "relation" | "spend" | { kind: "relation" | "spend"; id: string }
	>(null);

	const { automations } = useStaffPermissions();
	const rawTab = searchParams.get("tab") as GtmTabKey | null;
	const activeTab: GtmTabKey =
		rawTab &&
		VALID_TABS.includes(rawTab) &&
		(rawTab !== "automations" || automations)
			? rawTab
			: "network";

	const handleTabChange = useCallback(
		(next: string | null) => {
			if (!next || !VALID_TABS.includes(next as GtmTabKey)) return;
			const nextTab = next as GtmTabKey;
			if (nextTab === activeTab) return;
			const nextParams = new URLSearchParams(searchParams);
			if (nextTab === "network") {
				nextParams.delete("tab");
			} else {
				nextParams.set("tab", nextTab);
			}
			setSearchParams(nextParams, { replace: true });
		},
		[activeTab, searchParams, setSearchParams],
	);

	const overviewQuery = useGtmOverview();
	const deleteRelation = useDeleteGtmRelation();
	const deleteCost = useDeleteGtmCost();
	const updatePlaybook = useUpdatePartnerPlaybook();
	const updateEditorial = useUpdateResourceEditorial();

	const { mutate: mutateDeleteRelation, isPending: deletingRelation } =
		deleteRelation;
	const deletingRelationId = deleteRelation.variables;
	const { mutate: mutateDeleteCost, isPending: deletingCost } = deleteCost;
	const deletingCostId = deleteCost.variables;
	const { mutate: mutatePlaybook } = updatePlaybook;
	const { mutate: mutateEditorial } = updateEditorial;

	const data = overviewQuery.data;
	const clusters = data?.clusters ?? [];
	const relations = data?.relations ?? [];
	const partners = data?.partners ?? [];
	const mediaAssets = data?.media_assets ?? [];
	const channelEconomics = data?.channel_economics ?? [];
	const costs = data?.costs ?? [];
	const kpis = data?.kpis;

	const statItems = useMemo<StatStripItem[]>(() => {
		const tippingClusters = kpis?.tipping_clusters ?? 0;
		const emergingCount = clusters.filter(
			(cluster) => cluster.status === "emerging",
		).length;
		const activePartnerHubs = kpis?.active_partner_hubs ?? 0;
		const repeatablePartners = partners.filter(
			(partner) => partner.enablement_stage === "repeatable",
		).length;
		const pipelineMedia = kpis?.pipeline_media_assets ?? 0;
		const publishedMedia = mediaAssets.filter(
			(asset) =>
				asset.editorial_stage === "published" ||
				asset.editorial_stage === "distributed",
		).length;
		const blendedCac = formatEur(kpis?.blended_cac_eur);
		const paybackLabel = formatMonths(kpis?.payback_months);
		const newLogos = kpis?.new_logos_12m ?? 0;

		return [
			{
				active: activeTab === "network",
				hint: t`${emergingCount} emerging · ${clusters.length} tracked`,
				id: "tipping-clusters",
				label: t`Tipping clusters`,
				onClick: () => handleTabChange("network"),
				tone: tippingClusters > 0 ? "positive" : "default",
				value: tippingClusters.toLocaleString("en-GB"),
			},
			{
				active: activeTab === "partners",
				hint: t`${repeatablePartners} repeatable · ${partners.length} total`,
				id: "active-partner-hubs",
				label: t`Active partner hubs`,
				onClick: () => handleTabChange("partners"),
				tone: activePartnerHubs > 0 ? "primary" : "default",
				value: activePartnerHubs.toLocaleString("en-GB"),
			},
			{
				active: activeTab === "media",
				hint: t`${publishedMedia} published · ${mediaAssets.length} total`,
				id: "pipeline-media",
				label: t`Media assets in pipeline`,
				onClick: () => handleTabChange("media"),
				value: pipelineMedia.toLocaleString("en-GB"),
			},
			{
				active: activeTab === "economics",
				hint: t`Payback ${paybackLabel} · ${newLogos} new logos (12m)`,
				id: "blended-cac",
				label: t`Blended CAC`,
				onClick: () => handleTabChange("economics"),
				value: blendedCac,
			},
		];
	}, [activeTab, clusters, handleTabChange, kpis, mediaAssets, partners]);

	const topClusterMeterItems = useMemo<MeterListItem[]>(() => {
		return [...clusters]
			.sort((a, b) => b.won_peers - a.won_peers)
			.slice(0, 6)
			.map((cluster) => ({
				hint: t`${cluster.open_deals} open · ${cluster.active_bridges} bridges · ${formatPercent(cluster.warm_win_rate_pct)} warm win`,
				id: cluster.id,
				label: clusterDisplayLabel(cluster),
				tone:
					cluster.status === "tipping"
						? "positive"
						: cluster.status === "emerging"
							? "primary"
							: "muted",
				value: cluster.won_peers,
				valueLabel: t`${cluster.won_peers} won`,
			}));
	}, [clusters]);

	const clusterColumns = useMemo<StaffColumnDef<GtmClusterRow>[]>(
		() => [
			{
				accessor: (row) => row.country_code ?? "",
				id: "country_code",
				isPrimary: true,
				kind: "text",
				label: t`Country`,
				sortable: true,
				width: 110,
			},
			{
				accessor: (row) => row.region ?? "",
				groupable: true,
				id: "region",
				kind: "text",
				label: t`Region`,
				sortable: true,
				width: 150,
			},
			{
				accessor: (row) => row.sector ?? "",
				groupable: true,
				id: "sector",
				kind: "text",
				label: t`Sector`,
				sortable: true,
				width: 150,
			},
			{
				accessor: (row) => row.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: CLUSTER_STATUS_OPTIONS,
				sortable: true,
				width: 120,
			},
			{
				accessor: (row) => row.won_peers,
				align: "right",
				id: "won_peers",
				kind: "number",
				label: t`Won peers`,
				sortable: true,
				width: 115,
			},
			{
				accessor: (row) => row.open_deals,
				align: "right",
				id: "open_deals",
				kind: "number",
				label: t`Open deals`,
				sortable: true,
				width: 115,
			},
			{
				accessor: (row) => row.decided_deals,
				align: "right",
				id: "decided_deals",
				kind: "number",
				label: t`Decided`,
				sortable: true,
				width: 110,
			},
			{
				accessor: (row) => row.warm_win_rate_pct,
				align: "right",
				id: "warm_win_rate_pct",
				kind: "number",
				label: t`Warm win rate`,
				render: (row) => formatPercent(row.warm_win_rate_pct),
				sortable: true,
				width: 135,
			},
			{
				accessor: (row) => row.active_bridges,
				align: "right",
				id: "active_bridges",
				kind: "number",
				label: t`Active bridges`,
				sortable: true,
				width: 130,
			},
		],
		[],
	);

	const remove = dialog && typeof dialog !== "string" ? dialog : null;
	const relation =
		remove?.kind === "relation"
			? relations.find((row) => row.id === remove.id)
			: undefined;
	const cost =
		remove?.kind === "spend"
			? costs.find((row) => row.id === remove.id)
			: undefined;
	const deleting = deletingRelation || deletingCost;
	const confirmDelete = () => {
		if (!canWrite || deleting || !remove || (!relation && !cost)) return;
		const mutate = relation ? mutateDeleteRelation : mutateDeleteCost;
		mutate(remove.id, {
			onError: (error) => {
				void notifyError(error);
			},
			onSuccess: () => {
				setDialog(null);
				toast.success(
					relation ? t`Relationship deleted.` : t`Spend entry deleted.`,
				);
			},
		});
	};

	const relationColumns = useMemo<StaffColumnDef<GtmRelationRow>[]>(
		() => [
			{
				accessor: (row) => row.source_org_name ?? row.source_org_id,
				id: "source_org",
				isPrimary: true,
				kind: "text",
				label: t`Source organisation`,
				minWidth: 160,
				render: (row) =>
					linkCell(
						`/staff/accounts/${row.source_org_id}`,
						row.source_org_name ?? row.source_org_id,
					),
				sortable: true,
				width: 190,
			},
			{
				accessor: (row) => row.target_org_name ?? row.target_org_id,
				id: "target_org",
				kind: "text",
				label: t`Target organisation`,
				minWidth: 160,
				render: (row) =>
					linkCell(
						`/staff/accounts/${row.target_org_id}`,
						row.target_org_name ?? row.target_org_id,
					),
				sortable: true,
				width: 190,
			},
			{
				accessor: (row) => row.relation_kind,
				groupable: true,
				id: "relation_kind",
				kind: "select",
				label: t`Relation kind`,
				options: [...GTM_RELATION_KIND_OPTIONS],
				render: (row) => formatGtmRelationKindLabel(row.relation_kind),
				sortable: true,
				width: 150,
			},
			{
				accessor: (row) => row.intermediary_mode ?? "",
				groupable: true,
				id: "intermediary_mode",
				kind: "select",
				label: t`Intermediary mode`,
				options: [...GTM_INTERMEDIARY_MODE_OPTIONS],
				render: (row) => formatGtmIntermediaryModeLabel(row.intermediary_mode),
				sortable: true,
				width: 170,
			},
			{
				accessor: (row) => row.confidence ?? "",
				groupable: true,
				id: "confidence",
				kind: "select",
				label: t`Confidence`,
				options: [...GTM_RELATION_CONFIDENCE_OPTIONS],
				sortable: true,
				width: 115,
			},
			{
				accessor: (row) => row.provenance ?? "",
				id: "provenance",
				kind: "text",
				label: t`Provenance`,
				sortable: true,
				width: 130,
			},
			{
				accessor: (row) => row.occurred_at ?? row.created_at,
				id: "occurred_at",
				kind: "date",
				label: t`Occurred`,
				sortable: true,
				width: 125,
			},
			{
				accessor: (row) => row.notes ?? "",
				id: "notes",
				kind: "text",
				label: t`Notes`,
				width: 200,
			},
			{
				accessor: (row) => row.id,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 112,
				render: (row) => (
					<Button
						size="xs"
						variant="subtle"
						color="red"
						leftSection={<Trash size={16} weight="light" />}
						disabled={!canWrite}
						loading={deletingRelation && deletingRelationId === row.id}
						onClick={(event) => {
							event.stopPropagation();
							setDialog({ id: row.id, kind: "relation" });
						}}
					>
						<Trans>Delete</Trans>
					</Button>
				),
				width: 112,
			},
		],
		[canWrite, deletingRelation, deletingRelationId],
	);

	const handlePartnerStageChange = useCallback(
		(partner: GtmPartnerPlaybookRow, nextStage: GtmEnablementStage) => {
			if (nextStage === partner.enablement_stage) return;
			mutatePlaybook(
				{ enablement_stage: nextStage, org_id: partner.org_id },
				{
					onError: (error) => {
						void notifyError(error);
					},
					onSuccess: () => {
						toast.success(
							t`${partner.org_name} moved to ${GTM_ENABLEMENT_STAGE_META[nextStage].label}.`,
						);
					},
				},
			);
		},
		[mutatePlaybook],
	);

	const handlePartnerFinancingChange = useCallback(
		(partner: GtmPartnerPlaybookRow, nextModel: GtmFinancingModel) => {
			if (nextModel === partner.financing_model) return;
			mutatePlaybook(
				{ financing_model: nextModel, org_id: partner.org_id },
				{
					onError: (error) => {
						void notifyError(error);
					},
					onSuccess: () => {
						toast.success(
							t`${partner.org_name} financing set to ${GTM_FINANCING_MODEL_META[nextModel].label}.`,
						);
					},
				},
			);
		},
		[mutatePlaybook],
	);

	const partnerColumns = useMemo<StaffColumnDef<GtmPartnerPlaybookRow>[]>(
		() => [
			{
				accessor: (row) => row.org_name,
				id: "org_name",
				isPrimary: true,
				kind: "text",
				label: t`Partner`,
				minWidth: 160,
				render: (row) =>
					linkCell(`/staff/partners/${row.org_id}`, row.org_name),
				sortable: true,
				width: 195,
			},
			{
				accessor: (row) => row.tier,
				groupable: true,
				id: "tier",
				kind: "select",
				label: t`Tier`,
				sortable: true,
				width: 115,
			},
			{
				accessor: (row) => row.enablement_stage,
				groupable: true,
				id: "enablement_stage",
				kind: "select",
				label: t`Enablement stage`,
				options: ENABLEMENT_STAGE_COLUMN_OPTIONS,
				render: (row) => (
					<NativeSelect
						disabled={!canWrite}
						aria-label={t`Enablement stage for ${row.org_name}`}
						data={ENABLEMENT_STAGE_SELECT_DATA}
						size="xs"
						value={row.enablement_stage}
						onClick={(event) => event.stopPropagation()}
						onChange={(event) =>
							handlePartnerStageChange(
								row,
								event.currentTarget.value as GtmEnablementStage,
							)
						}
					/>
				),
				sortable: true,
				width: 180,
			},
			{
				accessor: (row) => row.financing_model,
				groupable: true,
				id: "financing_model",
				kind: "select",
				label: t`Financing model`,
				options: GTM_FINANCING_MODEL_OPTIONS,
				render: (row) => {
					const meta = GTM_FINANCING_MODEL_META[row.financing_model];
					return (
						<Badge variant="outline" color={meta.color} size="sm">
							{meta.label}
						</Badge>
					);
				},
				sortable: true,
				width: 185,
			},
			{
				accessor: (row) => row.default_commission_bps,
				align: "right",
				id: "default_commission_bps",
				kind: "number",
				label: t`Commission`,
				render: (row) => formatBpsAsPercent(row.default_commission_bps),
				sortable: true,
				width: 115,
			},
			{
				accessor: (row) => row.clients_reached,
				align: "right",
				id: "clients_reached",
				kind: "number",
				label: t`Clients reached`,
				sortable: true,
				width: 130,
			},
			{
				accessor: (row) => row.active_clients,
				align: "right",
				id: "active_clients",
				kind: "number",
				label: t`Active clients`,
				sortable: true,
				width: 120,
			},
			{
				accessor: (row) => row.activation_rate_pct,
				align: "right",
				id: "activation_rate_pct",
				kind: "number",
				label: t`Activation rate`,
				render: (row) => formatPercent(row.activation_rate_pct),
				sortable: true,
				width: 130,
			},
			{
				accessor: (row) => row.certified_practitioners,
				align: "right",
				id: "certified_practitioners",
				kind: "number",
				label: t`Certified`,
				sortable: true,
				width: 110,
			},
			{
				accessor: (row) => row.financing_model,
				id: "actions",
				kind: "text",
				label: t`Update financing`,
				minWidth: 184,
				render: (row) => (
					<NativeSelect
						disabled={!canWrite}
						aria-label={t`Financing model for ${row.org_name}`}
						data={FINANCING_MODEL_SELECT_DATA}
						size="xs"
						value={row.financing_model}
						onClick={(event) => event.stopPropagation()}
						onChange={(event) =>
							handlePartnerFinancingChange(
								row,
								event.currentTarget.value as GtmFinancingModel,
							)
						}
					/>
				),
				width: 184,
			},
		],
		[canWrite, handlePartnerFinancingChange, handlePartnerStageChange],
	);

	const partnerBoardConfig = useMemo<StaffBoardConfig<GtmPartnerPlaybookRow>>(
		() => ({
			defaultCardFields: [
				"financing_model",
				"activation_rate_pct",
				"clients_reached",
				"certified_practitioners",
			],
			getCardSubtitle: (row) =>
				`${row.tier} · ${formatBpsAsPercent(row.default_commission_bps)}`,
			getCardTitle: (row) => row.org_name,
			getStage: (row) => row.enablement_stage,
			onMoveStage: (row, newStage) =>
				handlePartnerStageChange(row, newStage as GtmEnablementStage),
			stages: GTM_ENABLEMENT_STAGE_LIST,
		}),
		[handlePartnerStageChange],
	);

	const handleEditorialStageChange = useCallback(
		(asset: GtmMediaAssetRow, nextStage: GtmEditorialStage) => {
			if (nextStage === asset.editorial_stage) return;
			mutateEditorial(
				{ editorial_stage: nextStage, id: asset.id },
				{
					onError: (error) => {
						void notifyError(error);
					},
					onSuccess: () => {
						toast.success(
							t`${asset.title} moved to ${GTM_EDITORIAL_STAGE_META[nextStage].label}.`,
						);
					},
				},
			);
		},
		[mutateEditorial],
	);

	const mediaColumns = useMemo<StaffColumnDef<GtmMediaAssetRow>[]>(
		() => [
			{
				accessor: (row) => row.title,
				id: "title",
				isPrimary: true,
				kind: "text",
				label: t`Title`,
				minWidth: 180,
				sortable: true,
				width: 230,
			},
			{
				accessor: (row) => row.asset_kind,
				groupable: true,
				id: "asset_kind",
				kind: "select",
				label: t`Asset kind`,
				options: GTM_ASSET_KIND_OPTIONS,
				render: (row) => {
					const meta = GTM_ASSET_KIND_META[row.asset_kind];
					return (
						<Badge variant="outline" color={meta.color} size="sm">
							{meta.label}
						</Badge>
					);
				},
				sortable: true,
				width: 140,
			},
			{
				accessor: (row) => row.editorial_stage,
				groupable: true,
				id: "editorial_stage",
				kind: "select",
				label: t`Editorial stage`,
				options: EDITORIAL_STAGE_COLUMN_OPTIONS,
				render: (row) => (
					<NativeSelect
						disabled={!canWrite}
						aria-label={t`Editorial stage for ${row.title}`}
						data={EDITORIAL_STAGE_SELECT_DATA}
						size="xs"
						value={row.editorial_stage}
						onClick={(event) => event.stopPropagation()}
						onChange={(event) =>
							handleEditorialStageChange(
								row,
								event.currentTarget.value as GtmEditorialStage,
							)
						}
					/>
				),
				sortable: true,
				width: 165,
			},
			{
				accessor: (row) => row.category,
				groupable: true,
				id: "category",
				kind: "text",
				label: t`Category`,
				sortable: true,
				width: 135,
			},
			{
				accessor: (row) => row.partner_kit_eligible,
				groupable: true,
				id: "partner_kit_eligible",
				kind: "boolean",
				label: t`Partner kit`,
				render: (row) =>
					row.partner_kit_eligible ? (
						<Badge variant="outline" color="green" size="sm">
							<Trans>Partner kit</Trans>
						</Badge>
					) : (
						<Text size="sm" c="dimmed">
							-
						</Text>
					),
				sortable: true,
				width: 125,
			},
			{
				accessor: (row) => row.audience ?? "",
				groupable: true,
				id: "audience",
				kind: "text",
				label: t`Audience`,
				sortable: true,
				width: 140,
			},
			{
				accessor: (row) => row.external_url ?? "",
				id: "external_url",
				kind: "url",
				label: t`Link`,
				render: (row) =>
					row.external_url ? (
						<Anchor
							href={row.external_url}
							target="_blank"
							rel="noopener noreferrer"
							size="sm"
							onClick={(event) => event.stopPropagation()}
						>
							<Group gap="xs" wrap="nowrap" display="inline-flex">
								<Trans>Open</Trans>
								<ArrowSquareOut size={16} weight="light" />
							</Group>
						</Anchor>
					) : (
						<Text size="sm" c="dimmed">
							-
						</Text>
					),
				width: 110,
			},
			{
				accessor: (row) => row.updated_at,
				id: "updated_at",
				kind: "date",
				label: t`Updated`,
				sortable: true,
				width: 130,
			},
		],
		[canWrite, handleEditorialStageChange],
	);

	const mediaBoardConfig = useMemo<StaffBoardConfig<GtmMediaAssetRow>>(
		() => ({
			defaultCardFields: ["asset_kind", "partner_kit_eligible", "audience"],
			getCardSubtitle: (row) => row.category,
			getCardTitle: (row) => row.title,
			getStage: (row) => row.editorial_stage,
			onMoveStage: (row, newStage) =>
				handleEditorialStageChange(row, newStage as GtmEditorialStage),
			stages: GTM_EDITORIAL_STAGE_LIST,
		}),
		[handleEditorialStageChange],
	);

	const channelEconomicsColumns = useMemo<
		StaffColumnDef<GtmChannelEconomicsRow>[]
	>(
		() => [
			{
				accessor: (row) => row.channel,
				id: "channel",
				isPrimary: true,
				kind: "text",
				label: t`Channel`,
				render: (row) => formatGtmChannelLabel(row.channel),
				sortable: true,
				width: 180,
			},
			{
				accessor: (row) => row.spend_eur,
				align: "right",
				id: "spend_eur",
				kind: "currency_eur",
				label: t`Spend`,
				sortable: true,
				width: 130,
			},
			{
				accessor: (row) => row.new_logos,
				align: "right",
				id: "new_logos",
				kind: "number",
				label: t`New logos`,
				sortable: true,
				width: 115,
			},
			{
				accessor: (row) => row.expansion_deals,
				align: "right",
				id: "expansion_deals",
				kind: "number",
				label: t`Expansion deals`,
				sortable: true,
				width: 135,
			},
			{
				accessor: (row) => row.new_arr_eur,
				align: "right",
				id: "new_arr_eur",
				kind: "currency_eur",
				label: t`New ARR`,
				render: (row) =>
					row.new_arr_eur == null ? t`Unknown` : formatEur(row.new_arr_eur),
				sortable: true,
				width: 130,
			},
			{
				accessor: (row) => row.cac_eur,
				align: "right",
				id: "cac_eur",
				kind: "currency_eur",
				label: t`CAC`,
				sortable: true,
				width: 120,
			},
			{
				accessor: (row) => row.payback_months,
				align: "right",
				id: "payback_months",
				kind: "number",
				label: t`Payback`,
				render: (row) => formatMonths(row.payback_months),
				sortable: true,
				width: 120,
			},
		],
		[],
	);

	const costColumns = useMemo<StaffColumnDef<GtmAcquisitionCostRow>[]>(
		() => [
			{
				accessor: (row) => row.period_month,
				groupable: true,
				id: "period_month",
				isPrimary: true,
				kind: "text",
				label: t`Period`,
				sortable: true,
				width: 115,
			},
			{
				accessor: (row) => row.cost_category,
				groupable: true,
				id: "cost_category",
				kind: "select",
				label: t`Category`,
				options: [...GTM_COST_CATEGORY_OPTIONS],
				render: (row) => formatGtmCostCategoryLabel(row.cost_category),
				sortable: true,
				width: 155,
			},
			{
				accessor: (row) => row.channel,
				groupable: true,
				id: "channel",
				kind: "select",
				label: t`Channel`,
				options: [...GTM_CHANNEL_OPTIONS],
				render: (row) => formatGtmChannelLabel(row.channel),
				sortable: true,
				width: 150,
			},
			{
				accessor: (row) => row.cluster ?? "",
				groupable: true,
				id: "cluster",
				kind: "text",
				label: t`Cluster`,
				sortable: true,
				width: 135,
			},
			{
				accessor: (row) => row.partner_org_name ?? row.partner_org_id ?? "",
				id: "partner_org",
				kind: "text",
				label: t`Partner`,
				render: (row) =>
					row.partner_org_id ? (
						linkCell(
							`/staff/partners/${row.partner_org_id}`,
							row.partner_org_name ?? row.partner_org_id,
						)
					) : (
						<Text size="sm" c="dimmed">
							-
						</Text>
					),
				sortable: true,
				width: 165,
			},
			{
				accessor: (row) =>
					`${row.currency} ${(row.amount_cents / 100).toFixed(2)}`,
				align: "right",
				id: "amount",
				kind: "text",

				label: t`Amount`,
				sortable: true,
				width: 120,
			},
			{
				accessor: (row) => row.hours_spent,
				align: "right",
				id: "hours_spent",
				kind: "number",
				label: t`Hours`,
				sortable: true,
				width: 96,
			},
			{
				accessor: (row) => row.notes ?? "",
				id: "notes",
				kind: "text",
				label: t`Notes`,
				width: 190,
			},
			{
				accessor: (row) => row.id,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 112,
				render: (row) => (
					<Button
						size="xs"
						variant="subtle"
						color="red"
						leftSection={<Trash size={16} weight="light" />}
						disabled={!canWrite}
						loading={deletingCost && deletingCostId === row.id}
						onClick={(event) => {
							event.stopPropagation();
							setDialog({ id: row.id, kind: "spend" });
						}}
					>
						<Trans>Delete</Trans>
					</Button>
				),
				width: 112,
			},
		],
		[canWrite, deletingCost, deletingCostId],
	);

	return (
		<Stack gap="md" data-testid="gtm-workflow-view">
			{overviewQuery.isError ? (
				<LoadFailure retry={() => void overviewQuery.refetch()} />
			) : overviewQuery.isLoading && !data ? (
				<Skeleton h={82} />
			) : (
				<StatStrip
					ariaLabel={t`Go-To-Market workflow summary`}
					items={statItems}
				/>
			)}

			<Tabs value={activeTab} onChange={handleTabChange} keepMounted={false}>
				<Tabs.List>
					<Tabs.Tab value="network">
						<Trans>Network &amp; clusters</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="partners">
						<Trans>Partner playbooks</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="media">
						<Trans>Resources &amp; media</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="economics">
						<Trans>CAC &amp; economics</Trans>
					</Tabs.Tab>
					{automations && (
						<Tabs.Tab value="automations">
							<Trans>Automations</Trans>
						</Tabs.Tab>
					)}
				</Tabs.List>

				<Tabs.Panel value="network" pt="md">
					<Stack gap="lg">
						{canReadSignals ? <GtmNetworkSection /> : <DomainReviewPanel />}

						<MeterList
							title={t`Top clusters by won peers`}
							items={topClusterMeterItems}
							emptyMessage={t`No clusters tracked yet.`}
						/>

						<Stack gap="xs">
							<Title order={5}>
								<Trans>Clusters</Trans>
							</Title>
							<StaffDataView
								objectKey="gtm_cluster"
								urlNamespace="gtm_clusters"
								enableRemoteViews={false}
								availableLayouts={["table"]}
								rows={clusters}
								columns={clusterColumns}
								getRowId={(row) => row.id}
								isLoading={overviewQuery.isLoading}
								searchPlaceholder={t`Search clusters...`}
								csvFilename="gtm-clusters.csv"
								emptyTitle={t`No clusters yet`}
								emptyDescription={t`Clusters appear once customer organisations have country, region, or sector tags.`}
							/>
						</Stack>

						<Stack gap="xs">
							<Group justify="space-between" align="center" gap="sm">
								<Title order={5}>
									<Trans>Peer &amp; partner relationships</Trans>
								</Title>
								<Button
									size="xs"
									variant="default"
									leftSection={<Plus size={16} weight="light" />}
									disabled={!canWrite}
									onClick={() => setDialog("relation")}
								>
									<Trans>Log relationship</Trans>
								</Button>
							</Group>
							<StaffDataView
								objectKey="gtm_relation"
								urlNamespace="gtm_relations"
								enableRemoteViews={false}
								availableLayouts={["table"]}
								rows={relations}
								columns={relationColumns}
								getRowId={(row) => row.id}
								isLoading={overviewQuery.isLoading}
								searchPlaceholder={t`Search relationships...`}
								csvFilename="gtm-relationships.csv"
								emptyTitle={t`No relationships logged yet`}
								emptyDescription={t`Log warm intros, peer references, and partner bridges between organisations.`}
							/>
						</Stack>
					</Stack>
				</Tabs.Panel>

				<Tabs.Panel value="partners" pt="md">
					<StaffDataView
						objectKey="gtm_partner_playbook"
						urlNamespace="gtm_partners"
						enableRemoteViews={false}
						availableLayouts={canWrite ? ["table", "board"] : ["table"]}
						board={canWrite ? partnerBoardConfig : undefined}
						rows={partners}
						columns={partnerColumns}
						getRowId={(row) => row.org_id}
						isLoading={overviewQuery.isLoading}
						searchPlaceholder={t`Search partner playbooks...`}
						csvFilename="gtm-partner-playbooks.csv"
						emptyTitle={t`No partner playbooks yet`}
						emptyDescription={t`Enrol partner organisations to track enablement stage, financing model, and client activation.`}
					/>
				</Tabs.Panel>

				<Tabs.Panel value="media" pt="md">
					<StaffDataView
						objectKey="gtm_media_asset"
						urlNamespace="gtm_media"
						enableRemoteViews={false}
						availableLayouts={canWrite ? ["table", "board"] : ["table"]}
						board={canWrite ? mediaBoardConfig : undefined}
						rows={mediaAssets}
						columns={mediaColumns}
						getRowId={(row) => row.id}
						isLoading={overviewQuery.isLoading}
						searchPlaceholder={t`Search resources & media...`}
						csvFilename="gtm-media-assets.csv"
						emptyTitle={t`No media assets yet`}
						emptyDescription={t`Resources tagged with editorial stage and asset kind appear here.`}
					/>
				</Tabs.Panel>

				<Tabs.Panel value="economics" pt="md">
					<Stack gap="lg">
						<Stack gap="xs">
							<Title order={5}>
								<Trans>Channel economics</Trans>
							</Title>
							<Text size="sm" c="dimmed">
								<Trans>
									Current month and the previous 11 months, in EUR. Only the
									first plan win per organisation counts as a new customer.
									Payback uses confirmed new recurring revenue and an 85% gross
									margin. Missing revenue leaves payback blank.
								</Trans>
							</Text>
							<StaffDataView
								objectKey="gtm_channel_economics"
								urlNamespace="gtm_channel_econ"
								enableRemoteViews={false}
								availableLayouts={["table"]}
								defaultState={{
									aggregations: {
										...(channelEconomics.every((r) => r.new_arr_eur !== null)
											? { new_arr_eur: "sum" as const }
											: {}),
										new_logos: "sum",
										spend_eur: "sum",
									},
								}}
								rows={channelEconomics}
								columns={channelEconomicsColumns}
								getRowId={(row) => row.channel}
								isLoading={overviewQuery.isLoading}
								searchPlaceholder={t`Search channels...`}
								csvFilename="gtm-channel-economics.csv"
								emptyTitle={t`No channel economics yet`}
								emptyDescription={t`Log acquisition spend and win deals to compute per-channel CAC and payback.`}
							/>
						</Stack>

						<Stack gap="xs">
							<Group justify="space-between" align="center" gap="sm">
								<Title order={5}>
									<Trans>Acquisition spend ledger</Trans>
								</Title>
								<Button
									size="xs"
									variant="default"
									leftSection={<Plus size={16} weight="light" />}
									disabled={!canWrite}
									onClick={() => setDialog("spend")}
								>
									<Trans>Log spend</Trans>
								</Button>
							</Group>
							<StaffDataView
								objectKey="gtm_acquisition_cost"
								urlNamespace="gtm_costs"
								enableRemoteViews={false}
								availableLayouts={["table"]}
								rows={costs}
								columns={costColumns}
								getRowId={(row) => row.id}
								isLoading={overviewQuery.isLoading}
								searchPlaceholder={t`Search spend entries...`}
								csvFilename="gtm-acquisition-spend.csv"
								emptyTitle={t`No spend entries logged yet`}
								emptyDescription={t`Log founder time, grants, events, or media spend to track CAC by channel.`}
							/>
						</Stack>
					</Stack>
				</Tabs.Panel>

				{automations && (
					<Tabs.Panel value="automations" pt="md">
						<WorkflowAutomationsSection domain="gtm" />
					</Tabs.Panel>
				)}
			</Tabs>

			{canWrite && dialog === "relation" && (
				<LogRelationModal onClose={() => setDialog(null)} />
			)}
			{canWrite && dialog === "spend" && (
				<LogSpendModal onClose={() => setDialog(null)} />
			)}
			{canWrite && (relation || cost) && (
				<ConfirmModal
					opened
					focusBody
					onClose={() => {
						if (!deleting) setDialog(null);
					}}
					onConfirm={confirmDelete}
					loading={deleting}
					confirmColor="red"
					confirmLabel={
						relation ? t`Delete relationship` : t`Delete spend entry`
					}
					title={
						relation
							? t`Delete this relationship?`
							: t`Delete this spend entry?`
					}
					message={
						relation
							? [
									relation.source_org_name ?? relation.source_org_id,
									formatGtmRelationKindLabel(relation.relation_kind),
									relation.target_org_name ?? relation.target_org_id,
								].join(" → ")
							: cost &&
								[
									cost.period_month,
									formatGtmCostCategoryLabel(cost.cost_category),
									cost.partner_org_name,
									`${cost.currency} ${(cost.amount_cents / 100).toFixed(2)}`,
									cost.external_ref,
								]
									.filter(Boolean)
									.join(" · ")
					}
				/>
			)}
		</Stack>
	);
}
