import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Group,
	Loader,
	NativeSelect,
	SimpleGrid,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import {
	ArrowSquareOut,
	ArrowsLeftRight,
	Buildings,
	PencilSimple,
	Plus,
} from "@phosphor-icons/react";
import { useCallback, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { StatStrip, type StatStripItem } from "../charts";
import { RecordPage } from "../shell";
import sectionTabStyles from "../staffSectionTabs.module.css";
import {
	type BulkActionDef,
	CustomFieldsSection,
	type QuickFilterDef,
	type StaffColumnDef,
	StaffDataView,
} from "../views";
import {
	type CertifiedPractitionerRow,
	formatBpsPercent,
	formatDateShort,
	formatEurCents,
	isPendingHandoffStatus,
	type ManagedWorkspaceRow,
	type PartnerCommissionRow,
	type PartnerReferralRow,
	partnerStatusBadgeColor,
	partnerStatusLabel,
	type ReferralStatus,
	referralStatusBadgeColor,
	referralStatusLabel,
	tierBadgeColor,
	tierLabel,
	usePartner360,
	useUpdatePartnerReferral,
} from "./api";
import {
	AddCommissionModal,
	BulkPayoutModal,
	LogReferralModal,
	PartnerProfileModal,
	WorkspaceHandoffModal,
} from "./PartnerModals";

const TABULAR = { fontVariantNumeric: "tabular-nums" } as const;

const REFERRAL_STATUS_SELECT_OPTIONS = [
	{ label: "Submitted", value: "submitted" },
	{ label: "Accepted", value: "accepted" },
	{ label: "Won", value: "won" },
	{ label: "Lost", value: "lost" },
];

type Partner360TabKey =
	| "overview"
	| "workspaces"
	| "referrals"
	| "commissions"
	| "practitioners";

const VALID_P360_TABS: readonly Partner360TabKey[] = [
	"overview",
	"workspaces",
	"referrals",
	"commissions",
	"practitioners",
];

export interface Partner360PageProps {
	partnerOrgId?: string;
}

export function Partner360Page({
	partnerOrgId: propPartnerOrgId,
}: Partner360PageProps) {
	const navigate = useI18nNavigate();
	const params = useParams<{ partnerOrgId?: string }>();
	const partnerOrgId = propPartnerOrgId ?? params.partnerOrgId ?? "";
	const [searchParams, setSearchParams] = useSearchParams();
	const rawTab = searchParams.get("tab") as Partner360TabKey | null;
	const activeTab: Partner360TabKey =
		rawTab && VALID_P360_TABS.includes(rawTab) ? rawTab : "overview";

	const handleSelectTab = useCallback(
		(nextTab: Partner360TabKey) => {
			if (nextTab === activeTab) return;
			const nextParams = new URLSearchParams(searchParams);
			if (nextTab === "overview") {
				nextParams.delete("tab");
			} else {
				nextParams.set("tab", nextTab);
			}
			setSearchParams(nextParams, { replace: true });
		},
		[activeTab, searchParams, setSearchParams],
	);

	const detailQuery = usePartner360(partnerOrgId);
	const updateReferral = useUpdatePartnerReferral();

	const [editProfileOpen, setEditProfileOpen] = useState(false);
	const [handoffWorkspace, setHandoffWorkspace] =
		useState<ManagedWorkspaceRow | null>(null);
	const [logReferralOpen, setLogReferralOpen] = useState(false);
	const [addCommissionOpen, setAddCommissionOpen] = useState(false);
	const [bulkPayoutRows, setBulkPayoutRows] = useState<
		readonly PartnerCommissionRow[]
	>([]);
	const [bulkPayoutOpen, setBulkPayoutOpen] = useState(false);
	const clearSelectionRef = useRef<(() => void) | null>(null);

	const detail = detailQuery.data;
	const partner = detail?.partner;
	const workspaces = detail?.managed_workspaces ?? [];
	const referrals = detail?.referrals ?? [];
	const commissions = detail?.commissions ?? [];
	const practitioners = detail?.certified_practitioners ?? [];

	const accruedCommissionCents = useMemo(() => {
		if (partner && partner.accrued_commission_cents > 0) {
			return partner.accrued_commission_cents;
		}
		return commissions
			.filter((c) => c.status === "accrued" || c.status === "approved")
			.reduce((acc, c) => acc + c.commission_cents, 0);
	}, [partner, commissions]);

	const paidCommissionCents = useMemo(() => {
		if (partner && partner.paid_commission_cents > 0) {
			return partner.paid_commission_cents;
		}
		return commissions
			.filter((c) => c.status === "paid")
			.reduce((acc, c) => acc + c.commission_cents, 0);
	}, [partner, commissions]);

	const statItems = useMemo<StatStripItem[]>(() => {
		if (!partner) return [];
		const managedCount = Math.max(
			partner.managed_workspaces_count,
			workspaces.length,
		);
		const practitionerCount = partner.certified_practitioner_count;
		return [
			{
				id: "tier",
				label: t`Tier`,
				tone: partner.tier === "strategic" ? "primary" : "default",
				value: tierLabel(partner.tier),
			},
			{
				id: "commission-rate",
				label: t`Commission rate`,
				tone: "default",
				value: formatBpsPercent(partner.default_commission_bps),
			},
			{
				id: "managed-workspaces",
				label: t`Managed workspaces`,
				tone: "default",
				value: managedCount.toLocaleString("en-US"),
			},
			{
				id: "certified-practitioners",
				label: t`Certified practitioners`,
				tone: "default",
				value: practitionerCount.toLocaleString("en-US"),
			},
			{
				id: "accrued-eur",
				label: t`Accrued EUR`,
				tone: accruedCommissionCents > 0 ? "primary" : "default",
				value: formatEurCents(accruedCommissionCents),
			},
		];
	}, [partner, workspaces.length, accruedCommissionCents]);

	const workspaceQuickFilters = useMemo<QuickFilterDef[]>(
		() => [
			{
				clauses: [
					{
						field: "handoff_status",
						operator: "in",
						value: ["pending", "initiated", "in_progress"],
					},
				],
				id: "handoff-pending",
				label: t`Pending handoffs`,
			},
			{
				clauses: [{ field: "handoff_status", operator: "eq", value: "none" }],
				id: "partner-managed",
				label: t`Partner managed`,
			},
		],
		[],
	);

	const referralQuickFilters = useMemo<QuickFilterDef[]>(
		() => [
			{
				clauses: [
					{ field: "status", operator: "in", value: ["submitted", "accepted"] },
				],
				id: "open-referrals",
				label: t`Open`,
			},
			{
				clauses: [{ field: "created_at", operator: "in_last_days", value: 30 }],
				id: "referrals-last-30d",
				label: t`Last 30 days`,
			},
		],
		[],
	);

	const commissionQuickFilters = useMemo<QuickFilterDef[]>(
		() => [
			{
				clauses: [
					{ field: "status", operator: "in", value: ["accrued", "approved"] },
				],
				id: "unpaid-commissions",
				label: t`Unpaid`,
			},
			{
				clauses: [{ field: "paid_at", operator: "in_last_days", value: 30 }],
				id: "paid-last-30d",
				label: t`Paid last 30 days`,
			},
		],
		[],
	);

	const practitionerQuickFilters = useMemo<QuickFilterDef[]>(
		() => [
			{
				clauses: [{ field: "status", operator: "eq", value: "active" }],
				id: "active-practitioners",
				label: t`Active`,
			},
			{
				clauses: [{ field: "expires_at", operator: "in_next_days", value: 60 }],
				id: "expiring-60d",
				label: t`Expiring in 60 days`,
			},
		],
		[],
	);

	const workspaceColumns = useMemo<StaffColumnDef<ManagedWorkspaceRow>[]>(
		() => [
			{
				accessor: (row) => row.workspace_name,
				aggregation: { kind: "count" },
				id: "workspace_name",
				isPrimary: true,
				kind: "text",
				label: t`Workspace`,
			},
			{
				accessor: (row) =>
					row.client_owner_name ||
					row.client_org_name ||
					row.client_owner_email ||
					"",
				id: "client_owner",
				kind: "text",
				label: t`Client owner`,
			},
			{
				accessor: (row) => row.handoff_status,
				groupable: true,
				id: "handoff_status",
				kind: "select",
				label: t`Handoff status`,
				options: [
					{ color: "gray", label: t`Partner managed`, value: "none" },
					{ color: "primary", label: t`Pending handoff`, value: "pending" },
					{ color: "primary", label: t`Handoff initiated`, value: "initiated" },
					{ color: "primary", label: t`In progress`, value: "in_progress" },
					{ color: "green", label: t`Completed`, value: "completed" },
					{ color: "red", label: t`Cancelled`, value: "cancelled" },
				],
			},
			{
				accessor: (row) => row.handoff_status,
				filterable: false,
				hideable: false,
				id: "action",
				kind: "text",
				label: t`Action`,
				render: (row) => (
					<Button
						size="xs"
						variant="outline"
						style={{ whiteSpace: "nowrap" }}
						leftSection={<ArrowsLeftRight size={16} weight="light" />}
						onClick={(e) => {
							e.stopPropagation();
							setHandoffWorkspace(row);
						}}
					>
						{isPendingHandoffStatus(row.handoff_status)
							? t`Complete handoff`
							: t`Initiate handoff`}
					</Button>
				),
				sortable: false,
			},
		],
		[],
	);

	const referralColumns = useMemo<StaffColumnDef<PartnerReferralRow>[]>(
		() => [
			{
				accessor: (row) => row.client_org_name ?? "",
				aggregation: { kind: "count" },
				id: "client_org_name",
				isPrimary: true,
				kind: "text",
				label: t`Client organisation`,
			},
			{
				accessor: (row) => row.kind,
				groupable: true,
				id: "kind",
				kind: "select",
				label: t`Kind`,
				options: [
					{ color: "gray", label: t`Referral`, value: "referral" },
					{ color: "primary", label: t`Co-sell`, value: "co_sell" },
					{
						color: "green",
						label: t`Managed delivery`,
						value: "managed_delivery",
					},
				],
			},
			{
				accessor: (row) => row.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{ color: "gray", label: t`Submitted`, value: "submitted" },
					{ color: "primary", label: t`Accepted`, value: "accepted" },
					{ color: "green", label: t`Won`, value: "won" },
					{ color: "red", label: t`Lost`, value: "lost" },
				],
				render: (row) => (
					<Group gap="xs" wrap="nowrap" align="center">
						<Box
							aria-hidden="true"
							style={{
								backgroundColor: `var(--mantine-color-${referralStatusBadgeColor(row.status)}-filled)`,
								borderRadius: "50%",
								flexShrink: 0,
								height: 7,
								width: 7,
							}}
						/>
						<NativeSelect
							aria-label={t`Referral status for ${row.client_org_name || row.id}`}
							data={REFERRAL_STATUS_SELECT_OPTIONS}
							size="xs"
							styles={{ input: { minWidth: 112 } }}
							value={row.status}
							onClick={(e) => e.stopPropagation()}
							onChange={(e) => {
								const nextStatus = e.currentTarget.value as ReferralStatus;
								updateReferral.mutate(
									{ id: row.id, status: nextStatus },
									{
										onError: (err) => {
											void notifyError(err);
										},
										onSuccess: () => {
											toast.success(
												t`Referral status updated to ${referralStatusLabel(nextStatus)}.`,
											);
										},
									},
								);
							}}
						/>
					</Group>
				),
			},
			{
				accessor: (row) => row.notes ?? "",
				id: "notes",
				kind: "text",
				label: t`Notes`,
			},
			{
				accessor: (row) => row.created_at ?? "",
				id: "created_at",
				kind: "date",
				label: t`Logged`,
			},
		],
		[updateReferral],
	);

	const commissionColumns = useMemo<StaffColumnDef<PartnerCommissionRow>[]>(
		() => [
			{
				accessor: (row) => row.description,
				aggregation: { kind: "count" },
				id: "description",
				isPrimary: true,
				kind: "text",
				label: t`Description`,
			},
			{
				accessor: (row) => row.client_org_name ?? "",
				id: "client_org_name",
				kind: "text",
				label: t`Client`,
			},
			{
				accessor: (row) => (row.status === "void" ? 0 : row.gross_cents / 100),
				aggregation: { format: "currency", kind: "sum" },
				align: "right",
				id: "gross_eur",
				kind: "currency_eur",
				label: t`Gross EUR`,
				render: (row) => (
					<Text
						size="sm"
						c={row.status === "void" ? "dimmed" : undefined}
						td={row.status === "void" ? "line-through" : undefined}
						style={TABULAR}
					>
						{formatEurCents(row.gross_cents)}
					</Text>
				),
			},
			{
				accessor: (row) => row.rate_bps / 100,
				align: "right",
				id: "rate_bps",
				kind: "number",
				label: t`Rate`,
				render: (row) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatBpsPercent(row.rate_bps)}
					</Text>
				),
			},
			{
				accessor: (row) =>
					row.status === "void" ? 0 : row.commission_cents / 100,
				aggregation: { format: "currency", kind: "sum" },
				align: "right",
				id: "commission_eur",
				kind: "currency_eur",
				label: t`Commission EUR`,
				render: (row) => (
					<Text
						size="sm"
						c={row.status === "void" ? "dimmed" : undefined}
						td={row.status === "void" ? "line-through" : undefined}
						style={TABULAR}
					>
						{formatEurCents(row.commission_cents)}
					</Text>
				),
			},
			{
				accessor: (row) => row.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{ color: "gray", label: t`Accrued`, value: "accrued" },
					{ color: "primary", label: t`Approved`, value: "approved" },
					{ color: "green", label: t`Paid`, value: "paid" },
					{ color: "gray", label: t`Void`, value: "void" },
				],
			},
			{
				accessor: (row) => row.payout_reference ?? "",
				id: "payout_reference",
				kind: "text",
				label: t`Payout reference`,
			},
			{
				accessor: (row) => row.paid_at ?? "",
				id: "paid_at",
				kind: "date",
				label: t`Paid at`,
			},
		],
		[],
	);

	const commissionBulkActions = useMemo<BulkActionDef<PartnerCommissionRow>[]>(
		() => [
			{
				color: "primary",
				id: "mark-paid",
				label: t`Mark paid with payout reference`,
				onExecute: (rows, clearSelection) => {
					setBulkPayoutRows(rows);
					clearSelectionRef.current = clearSelection;
					setBulkPayoutOpen(true);
				},
			},
		],
		[],
	);

	const practitionerColumns = useMemo<
		StaffColumnDef<CertifiedPractitionerRow>[]
	>(
		() => [
			{
				accessor: (row) => row.display_name,
				aggregation: { kind: "count" },
				id: "display_name",
				isPrimary: true,
				kind: "text",
				label: t`Practitioner`,
			},
			{
				accessor: (row) => row.email ?? "",
				id: "email",
				kind: "email",
				label: t`Email`,
			},
			{
				accessor: (row) => row.training_name ?? "",
				id: "training_name",
				kind: "text",
				label: t`Training programme`,
			},
			{
				accessor: (row) => {
					if (
						row.status === "active" &&
						row.expires_at &&
						Date.parse(row.expires_at) <= Date.now()
					) {
						return "expired";
					}
					return row.status;
				},
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Licence status`,
				options: [
					{ color: "green", label: t`Active`, value: "active" },
					{ color: "gray", label: t`Expired`, value: "expired" },
					{ color: "red", label: t`Revoked`, value: "revoked" },
				],
			},
			{
				accessor: (row) => row.granted_at ?? "",
				id: "granted_at",
				kind: "date",
				label: t`Certified on`,
			},
			{
				accessor: (row) => row.expires_at ?? "",
				id: "expires_at",
				kind: "date",
				label: t`Expires`,
			},
		],
		[],
	);

	if (detailQuery.isLoading) {
		return (
			<Group justify="center" py="xl">
				<Loader size="sm" />
				<Text size="sm" c="dimmed">
					<Trans>Loading partner profile...</Trans>
				</Text>
			</Group>
		);
	}

	if (detailQuery.error || !partner) {
		return (
			<RecordPage
				title={t`Partner organisation`}
				breadcrumbs={[
					{ label: t`Partnerships`, to: "/staff/partners" },
					{ label: partnerOrgId || t`Unknown` },
				]}
			>
				<Alert color="red" title={t`Could not load partner profile`}>
					{detailQuery.error instanceof Error
						? detailQuery.error.message
						: t`Partner profile could not be found.`}
				</Alert>
			</RecordPage>
		);
	}

	const subtitleParts = [
		partner.referral_code ? t`Referral code ${partner.referral_code}` : null,
		partner.partner_manager_name
			? t`Manager: ${partner.partner_manager_name}`
			: null,
		partner.agreement_signed_at
			? t`Signed ${formatDateShort(partner.agreement_signed_at)}`
			: null,
	].filter(Boolean);

	const tabs: ReadonlyArray<{
		count?: number;
		label: string;
		value: Partner360TabKey;
	}> = [
		{ label: t`Overview & agreement`, value: "overview" },
		{
			count: workspaces.length,
			label: t`Managed client workspaces`,
			value: "workspaces",
		},
		{
			count: referrals.length,
			label: t`Referrals & co-sell deals`,
			value: "referrals",
		},
		{
			count: commissions.length,
			label: t`Commissions`,
			value: "commissions",
		},
		{
			count: practitioners.length,
			label: t`Certified practitioners`,
			value: "practitioners",
		},
	];

	const activePanel = (() => {
		switch (activeTab) {
			case "workspaces":
				return (
					<StaffDataView
						objectKey="partner_workspace"
						urlNamespace="p360-workspaces"
						rows={workspaces}
						columns={workspaceColumns}
						getRowId={(row) => row.workspace_id}
						quickFilters={workspaceQuickFilters}
						defaultState={{ aggregations: { workspace_name: "count" } }}
						enableRemoteViews={false}
						enableCustomFields={false}
						enableCsvExport
						csvFilename={`partner-${partner.org_id}-workspaces`}
						availableLayouts={["table"]}
						onOpenPeek={(row) => setHandoffWorkspace(row)}
						openLabel={t`Handoff`}
						searchPlaceholder={t`Search workspace or client owner...`}
						emptyTitle={t`No managed client workspaces`}
						emptyDescription={t`Client workspaces managed by this partner appear here.`}
					/>
				);
			case "referrals":
				return (
					<StaffDataView
						objectKey="partner_referral"
						urlNamespace="p360-referrals"
						rows={referrals}
						columns={referralColumns}
						getRowId={(row) => row.id}
						quickFilters={referralQuickFilters}
						defaultState={{ aggregations: { client_org_name: "count" } }}
						primaryAction={
							<Button
								variant="filled"
								size="xs"
								leftSection={<Plus size={16} weight="light" />}
								onClick={() => setLogReferralOpen(true)}
							>
								<Trans>Log referral</Trans>
							</Button>
						}
						enableRemoteViews={false}
						enableCustomFields={false}
						enableCsvExport
						csvFilename={`partner-${partner.org_id}-referrals`}
						availableLayouts={["table"]}
						searchPlaceholder={t`Search client organisation or notes...`}
						emptyTitle={t`No referrals recorded`}
						emptyDescription={t`Log a referral or co-sell opportunity for this partner.`}
					/>
				);
			case "commissions":
				return (
					<StaffDataView
						objectKey="commission"
						urlNamespace="p360-commissions"
						rows={commissions}
						columns={commissionColumns}
						getRowId={(row) => row.id}
						presets={[
							{ badgeCount: commissions.length, id: "all", name: t`All` },
							{
								badgeCount: commissions.filter((c) => c.status === "accrued")
									.length,
								filters: [
									{ field: "status", operator: "eq", value: "accrued" },
								],
								id: "accrued",
								name: t`Accrued`,
							},
							{
								badgeCount: commissions.filter((c) => c.status === "approved")
									.length,
								filters: [
									{ field: "status", operator: "eq", value: "approved" },
								],
								id: "approved",
								name: t`Approved`,
							},
							{
								badgeCount: commissions.filter((c) => c.status === "paid")
									.length,
								filters: [{ field: "status", operator: "eq", value: "paid" }],
								id: "paid",
								name: t`Paid`,
							},
						]}
						quickFilters={commissionQuickFilters}
						defaultState={{
							aggregations: {
								commission_eur: "sum",
								description: "count",
								gross_eur: "sum",
							},
						}}
						primaryAction={
							<Button
								variant="filled"
								size="xs"
								leftSection={<Plus size={16} weight="light" />}
								onClick={() => setAddCommissionOpen(true)}
							>
								<Trans>Add commission entry</Trans>
							</Button>
						}
						enableRemoteViews={false}
						enableCustomFields={false}
						enableCsvExport
						csvFilename={`partner-${partner.org_id}-commissions`}
						availableLayouts={["table"]}
						selectable
						bulkActions={commissionBulkActions}
						searchPlaceholder={t`Search description or payout reference...`}
						emptyTitle={t`No commissions recorded`}
						emptyDescription={t`Add a commission entry to track accruals and payouts for this partner.`}
					/>
				);
			case "practitioners":
				return (
					<StaffDataView
						objectKey="partner_practitioner"
						urlNamespace="p360-practitioners"
						rows={practitioners}
						columns={practitionerColumns}
						getRowId={(row) => row.id}
						quickFilters={practitionerQuickFilters}
						defaultState={{ aggregations: { display_name: "count" } }}
						enableRemoteViews={false}
						enableCustomFields={false}
						enableCsvExport
						csvFilename={`partner-${partner.org_id}-practitioners`}
						availableLayouts={["table"]}
						onOpenPeek={(row) => navigate(`/staff/people/${row.user_id}`)}
						onOpenFull={(row) => navigate(`/staff/people/${row.user_id}`)}
						openLabel={t`Person 360°`}
						searchPlaceholder={t`Search practitioner name, email, or training...`}
						emptyTitle={t`No certified practitioners yet`}
						emptyDescription={t`Users from this partner organisation who hold a training licence appear here.`}
					/>
				);
			default:
				return (
					<Stack gap="lg">
						<Box
							pb="md"
							style={{
								borderBottom: "1px solid var(--border-subtle)",
							}}
						>
							<Group justify="space-between" align="center" mb="sm">
								<Title order={5}>
									<Trans>Partner agreement</Trans>
								</Title>
								<Button
									size="xs"
									variant="outline"
									leftSection={<PencilSimple size={16} weight="light" />}
									onClick={() => setEditProfileOpen(true)}
								>
									<Trans>Edit profile</Trans>
								</Button>
							</Group>

							<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Partner tier</Trans>
									</Text>
									<Text size="sm">{tierLabel(partner.tier)}</Text>
								</Stack>
								<Stack gap="xs">
									<Text size="xs" c="dimmed">
										<Trans>Programme status</Trans>
									</Text>
									<Box>
										<Badge
											variant="light"
											color={partnerStatusBadgeColor(partner.status)}
											size="xs"
										>
											{partnerStatusLabel(partner.status)}
										</Badge>
									</Box>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Default commission rate</Trans>
									</Text>
									<Text size="sm" style={TABULAR}>
										{formatBpsPercent(partner.default_commission_bps)}
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Referral code</Trans>
									</Text>
									<Text size="sm">{partner.referral_code || t`Not set`}</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Agreement signed</Trans>
									</Text>
									<Text size="sm" style={TABULAR}>
										{formatDateShort(partner.agreement_signed_at)}
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Partner manager</Trans>
									</Text>
									<Text size="sm">
										{partner.partner_manager_name ||
											partner.partner_manager_email ||
											t`Unassigned`}
									</Text>
								</Stack>
							</SimpleGrid>
						</Box>

						<Box
							pb="md"
							style={{
								borderBottom: "1px solid var(--border-subtle)",
							}}
						>
							<Title order={5} mb="sm">
								<Trans>Commercial summary</Trans>
							</Title>
							<SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Paid commissions</Trans>
									</Text>
									<Text size="sm" style={TABULAR}>
										<b>{formatEurCents(paidCommissionCents)}</b>
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Pending handoffs</Trans>
									</Text>
									<Text size="sm" style={TABULAR}>
										{
											workspaces.filter((w) =>
												isPendingHandoffStatus(w.handoff_status),
											).length
										}
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Won referrals</Trans>
									</Text>
									<Text size="sm" style={TABULAR}>
										{t`${referrals.filter((r) => r.status === "won").length} of ${referrals.length}`}
									</Text>
								</Stack>
							</SimpleGrid>
						</Box>

						<Stack gap="xs">
							<Title order={5}>
								<Trans>Agreement notes</Trans>
							</Title>
							<Text size="sm" c={partner.notes ? undefined : "dimmed"}>
								{partner.notes || t`No agreement notes recorded yet.`}
							</Text>
						</Stack>
					</Stack>
				);
		}
	})();

	const rightRail = (
		<Stack gap="md">
			<Stack
				gap="xs"
				pb="md"
				style={{
					borderBottom: "1px solid var(--border-subtle)",
				}}
			>
				<Group gap="xs">
					<Buildings size={16} weight="light" />
					<Text size="sm">
						<b>
							<Trans>Organisation record</Trans>
						</b>
					</Text>
				</Group>
				<Text size="xs" c="dimmed">
					<Trans>
						View billing, workspaces, members, and deals on the full
						organisation profile.
					</Trans>
				</Text>
				<I18nLink
					to={`/staff/accounts/${partner.org_id}`}
					className="inline-flex items-center gap-1 text-sm hover:underline"
					style={{ color: "var(--mantine-color-primary-filled)" }}
				>
					<span>
						<Trans>Open Organisation 360</Trans>
					</span>
					<ArrowSquareOut size={16} weight="light" aria-hidden="true" />
				</I18nLink>
			</Stack>

			<CustomFieldsSection
				objectKey="partner"
				entityId={partner.org_id}
				title={t`Partner fields`}
			/>
		</Stack>
	);

	return (
		<>
			<RecordPage
				title={partner.org_name}
				subtitle={
					subtitleParts.length > 0 ? subtitleParts.join(" · ") : undefined
				}
				breadcrumbs={[
					{ label: t`Partnerships`, to: "/staff/partners" },
					{ label: partner.org_name },
				]}
				badges={
					<Group gap="xs">
						<Badge
							variant="light"
							color={tierBadgeColor(partner.tier)}
							size="xs"
						>
							{tierLabel(partner.tier)}
						</Badge>
						<Badge
							variant="light"
							color={partnerStatusBadgeColor(partner.status)}
							size="xs"
						>
							{partnerStatusLabel(partner.status)}
						</Badge>
					</Group>
				}
				primaryAction={
					<Button
						variant="filled"
						size="xs"
						leftSection={<PencilSimple size={16} weight="light" />}
						onClick={() => setEditProfileOpen(true)}
					>
						<Trans>Edit partner profile</Trans>
					</Button>
				}
				secondaryActions={
					<Button
						component={I18nLink}
						to={`/staff/accounts/${partner.org_id}`}
						variant="outline"
						size="xs"
						leftSection={<Buildings size={16} weight="light" />}
					>
						<Trans>Organisation 360</Trans>
					</Button>
				}
				healthStrip={
					<StatStrip items={statItems} ariaLabel={t`Partner summary metrics`} />
				}
				aside={rightRail}
				asideTitle={t`Partner context`}
			>
				<Stack gap="lg">
					<div
						role="tablist"
						aria-label={t`Partner sections`}
						className={sectionTabStyles.tabList}
						style={{
							flexWrap: "wrap",
							gap: "4px 8px",
							overflowX: "auto",
							rowGap: 4,
						}}
					>
						{tabs.map((tab) => {
							const isActive = tab.value === activeTab;
							return (
								<button
									key={tab.value}
									type="button"
									role="tab"
									aria-selected={isActive}
									onClick={() => handleSelectTab(tab.value)}
									className={sectionTabStyles.tab}
									style={{ flexShrink: 0, whiteSpace: "nowrap" }}
								>
									<span>{tab.label}</span>
									{tab.count !== undefined && (
										<span className={sectionTabStyles.count}>{tab.count}</span>
									)}
								</button>
							);
						})}
					</div>
					{activePanel}
				</Stack>
			</RecordPage>

			<PartnerProfileModal
				opened={editProfileOpen}
				onClose={() => setEditProfileOpen(false)}
				initialPartner={partner}
			/>

			<WorkspaceHandoffModal
				workspace={handoffWorkspace}
				opened={Boolean(handoffWorkspace)}
				onClose={() => setHandoffWorkspace(null)}
			/>

			<LogReferralModal
				opened={logReferralOpen}
				onClose={() => setLogReferralOpen(false)}
				fixedPartnerOrgId={partner.org_id}
				fixedPartnerOrgName={partner.org_name}
			/>

			<AddCommissionModal
				opened={addCommissionOpen}
				onClose={() => setAddCommissionOpen(false)}
				fixedPartnerOrgId={partner.org_id}
				fixedPartnerOrgName={partner.org_name}
				defaultRateBps={partner.default_commission_bps}
			/>

			<BulkPayoutModal
				opened={bulkPayoutOpen}
				onClose={() => setBulkPayoutOpen(false)}
				selectedRows={bulkPayoutRows}
				onCompleted={() => {
					clearSelectionRef.current?.();
					clearSelectionRef.current = null;
					setBulkPayoutRows([]);
				}}
			/>
		</>
	);
}
