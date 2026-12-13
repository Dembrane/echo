import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Group,
	NativeSelect,
	Stack,
	Text,
} from "@mantine/core";
import { ArrowsLeftRight, Plus } from "@phosphor-icons/react";
import { useCallback, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { StatStrip, type StatStripItem } from "../charts";
import { StaffPageHeader } from "../shell";
import sectionTabStyles from "../staffSectionTabs.module.css";
import {
	type BulkActionDef,
	EmptyCell,
	type QuickFilterDef,
	type SavedViewPreset,
	type StaffColumnDef,
	StaffDataView,
} from "../views";
import {
	formatBpsPercent,
	formatEurCents,
	isPendingHandoffStatus,
	type ManagedWorkspaceRow,
	type PartnerCommissionRow,
	type PartnerDirectoryRow,
	type PartnerReferralRow,
	type ReferralStatus,
	referralStatusBadgeColor,
	referralStatusLabel,
	useManagedWorkspaces,
	usePartnerCommissions,
	usePartnerReferrals,
	usePartnersDirectory,
	useUpdatePartnerReferral,
} from "./api";
import {
	AddCommissionModal,
	BulkPayoutModal,
	LogReferralModal,
	PartnerProfileModal,
	WorkspaceHandoffModal,
} from "./PartnerModals";

type HubTabKey = "directory" | "workspaces" | "referrals" | "commissions";

const VALID_TABS: readonly HubTabKey[] = [
	"directory",
	"workspaces",
	"referrals",
	"commissions",
];

const TABULAR = { fontVariantNumeric: "tabular-nums" } as const;
const CODE = {
	...TABULAR,
	fontFamily: "var(--mantine-font-family-monospace)",
	overflow: "hidden",
	textOverflow: "ellipsis",
	whiteSpace: "nowrap",
} as const;

const REFERRAL_STATUS_SELECT_OPTIONS = [
	{ label: "Submitted", value: "submitted" },
	{ label: "Accepted", value: "accepted" },
	{ label: "Won", value: "won" },
	{ label: "Lost", value: "lost" },
];

export interface PartnersHubPanelProps {
	defaultTab?: HubTabKey;
}

export function PartnersHubPanel({
	defaultTab = "directory",
}: PartnersHubPanelProps) {
	const navigate = useI18nNavigate();
	const [searchParams, setSearchParams] = useSearchParams();

	const rawSection = searchParams.get("section") as HubTabKey | null;
	const activeTab: HubTabKey =
		rawSection && VALID_TABS.includes(rawSection) ? rawSection : defaultTab;

	const [enrollOpen, setEnrollOpen] = useState(false);
	const [handoffWorkspace, setHandoffWorkspace] =
		useState<ManagedWorkspaceRow | null>(null);
	const [logReferralOpen, setLogReferralOpen] = useState(false);
	const [addCommissionOpen, setAddCommissionOpen] = useState(false);
	const [bulkPayoutRows, setBulkPayoutRows] = useState<
		readonly PartnerCommissionRow[]
	>([]);
	const [bulkPayoutOpen, setBulkPayoutOpen] = useState(false);
	const clearSelectionRef = useRef<(() => void) | null>(null);

	const directoryQuery = usePartnersDirectory();
	const workspacesQuery = useManagedWorkspaces();
	const referralsQuery = usePartnerReferrals();
	const commissionsQuery = usePartnerCommissions();
	const updateReferral = useUpdatePartnerReferral();

	const partners = directoryQuery.data?.partners ?? [];
	const workspaces = workspacesQuery.data ?? [];
	const referrals = referralsQuery.data ?? [];
	const commissions = commissionsQuery.data ?? [];

	const handleTabChange = useCallback(
		(nextTab: HubTabKey) => {
			if (nextTab === activeTab) return;
			const nextParams = new URLSearchParams(searchParams);
			if (nextTab === "directory") {
				nextParams.delete("section");
			} else {
				nextParams.set("section", nextTab);
			}
			setSearchParams(nextParams, { replace: true });
		},
		[activeTab, searchParams, setSearchParams],
	);

	const statItems = useMemo<StatStripItem[]>(() => {
		const summary = directoryQuery.data?.summary;
		const activePartnersCount =
			summary?.active_partners_count ??
			partners.filter((p) => p.status === "active").length;
		const managedWorkspacesCount =
			summary?.managed_workspaces_count ?? workspaces.length;
		const pendingHandoffsCount =
			summary?.pending_handoffs_count ??
			workspaces.filter((w) => isPendingHandoffStatus(w.handoff_status)).length;
		const accruedCents =
			summary?.accrued_commission_cents ??
			commissions
				.filter((c) => c.status === "accrued" || c.status === "approved")
				.reduce((acc, c) => acc + c.commission_cents, 0);
		const paidCents =
			summary?.paid_commission_cents ??
			commissions
				.filter((c) => c.status === "paid")
				.reduce((acc, c) => acc + c.commission_cents, 0);

		return [
			{
				id: "active-partners",
				label: t`Active partners`,
				onClick: () => handleTabChange("directory"),
				tone: "default",
				value: activePartnersCount.toLocaleString("en-US"),
			},
			{
				id: "managed-workspaces",
				label: t`Managed client workspaces`,
				onClick: () => handleTabChange("workspaces"),
				tone: "default",
				value: managedWorkspacesCount.toLocaleString("en-US"),
			},
			{
				id: "pending-handoffs",
				label: t`Pending handoffs`,
				onClick: () => handleTabChange("workspaces"),
				tone: pendingHandoffsCount > 0 ? "primary" : "default",
				value: pendingHandoffsCount.toLocaleString("en-US"),
			},
			{
				id: "accrued-commissions",
				label: t`Accrued commissions`,
				onClick: () => handleTabChange("commissions"),
				tone: accruedCents > 0 ? "primary" : "default",
				value: formatEurCents(accruedCents),
			},
			{
				id: "paid-commissions",
				label: t`Paid commissions`,
				onClick: () => handleTabChange("commissions"),
				tone: "positive",
				value: formatEurCents(paidCents),
			},
		];
	}, [directoryQuery.data, partners, workspaces, commissions, handleTabChange]);

	const directoryPresets = useMemo<SavedViewPreset[]>(
		() => [
			{ badgeCount: partners.length, id: "all", name: t`All` },
			{
				badgeCount: partners.filter(
					(p) => p.tier === "strategic" || p.tier === "certified",
				).length,
				filters: [
					{
						field: "tier",
						operator: "in",
						value: ["strategic", "certified"],
					},
				],
				id: "strategic-certified",
				name: t`Strategic & certified`,
			},
			{
				badgeCount: partners.filter((p) => p.tier === "registered").length,
				filters: [
					{
						field: "tier",
						operator: "eq",
						value: "registered",
					},
				],
				id: "registered",
				name: t`Registered`,
			},
			{
				badgeCount: partners.filter((p) => p.pending_handoffs_count > 0).length,
				filters: [
					{
						field: "pending_handoffs_count",
						operator: "gt",
						value: 0,
					},
				],
				id: "pending-handoffs",
				name: t`With pending handoffs`,
			},
		],
		[partners],
	);

	const directoryQuickFilters = useMemo<QuickFilterDef[]>(
		() => [
			{
				clauses: [{ field: "status", operator: "eq", value: "active" }],
				id: "active-partners",
				label: t`Active`,
			},
			{
				clauses: [
					{ field: "pending_handoffs_count", operator: "gt", value: 0 },
				],
				id: "has-pending-handoffs",
				label: t`Pending handoffs`,
			},
		],
		[],
	);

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
				label: t`Needs handoff`,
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
				clauses: [{ field: "status", operator: "eq", value: "submitted" }],
				id: "submitted-referrals",
				label: t`Submitted`,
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

	const directoryColumns = useMemo<StaffColumnDef<PartnerDirectoryRow>[]>(
		() => [
			{
				accessor: (row) => row.org_name,
				aggregation: { kind: "count" },
				id: "org_name",
				isPrimary: true,
				kind: "text",
				label: t`Partner organisation`,
			},
			{
				accessor: (row) => row.referral_code ?? "",
				id: "referral_code",
				kind: "text",
				label: t`Code`,
				minWidth: 112,
				render: (row) =>
					row.referral_code ? (
						<Text size="xs" title={row.referral_code} style={CODE}>
							{row.referral_code}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 136,
			},
			{
				accessor: (row) => row.tier,
				groupable: true,
				id: "tier",
				kind: "select",
				label: t`Tier`,
				options: [
					{ color: "primary", label: t`Strategic`, value: "strategic" },
					{ color: "green", label: t`Certified`, value: "certified" },
					{ color: "gray", label: t`Registered`, value: "registered" },
				],
			},
			{
				accessor: (row) => row.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{ color: "green", label: t`Active`, value: "active" },
					{ color: "primary", label: t`Prospect`, value: "prospect" },
					{ color: "gray", label: t`Paused`, value: "paused" },
					{ color: "red", label: t`Churned`, value: "churned" },
				],
			},
			{
				accessor: (row) => row.default_commission_bps / 100,
				align: "right",
				id: "commission_rate",
				kind: "number",
				label: t`Commission rate`,
				render: (row) => (
					<Text size="xs" style={TABULAR}>
						{formatBpsPercent(row.default_commission_bps)}
					</Text>
				),
			},
			{
				accessor: (row) => row.certified_practitioner_count,
				aggregation: { kind: "sum" },
				align: "right",
				id: "certified_practitioner_count",
				kind: "number",
				label: t`Certified practitioners`,
			},
			{
				accessor: (row) => row.managed_workspaces_count,
				aggregation: { kind: "sum" },
				align: "right",
				id: "managed_workspaces_count",
				kind: "number",
				label: t`Managed workspaces`,
			},
			{
				accessor: (row) => row.pending_handoffs_count,
				aggregation: { kind: "sum" },
				align: "right",
				id: "pending_handoffs_count",
				kind: "number",
				label: t`Pending handoffs`,
				render: (row) =>
					row.pending_handoffs_count > 0 ? (
						<Badge color="primary" size="xs">
							{row.pending_handoffs_count}
						</Badge>
					) : (
						<Text size="xs" c="dimmed" style={TABULAR}>
							0
						</Text>
					),
			},
			{
				accessor: (row) => row.accrued_commission_cents / 100,
				aggregation: { format: "currency", kind: "sum" },
				align: "right",
				id: "accrued_eur",
				kind: "currency_eur",
				label: t`Accrued EUR`,
			},
			{
				accessor: (row) => row.paid_commission_cents / 100,
				aggregation: { format: "currency", kind: "sum" },
				align: "right",
				defaultHidden: true,
				id: "paid_eur",
				kind: "currency_eur",
				label: t`Paid EUR`,
			},
		],
		[],
	);

	const workspaceColumns = useMemo<StaffColumnDef<ManagedWorkspaceRow>[]>(
		() => [
			{
				accessor: (row) => row.partner_org_name,
				aggregation: { kind: "count" },
				groupable: true,
				id: "partner_org_name",
				kind: "text",
				label: t`Partner org`,
				render: (row) =>
					row.partner_org_id ? (
						<I18nLink
							to={`/staff/partners/${row.partner_org_id}`}
							className="hover:underline"
							onClick={(e) => e.stopPropagation()}
						>
							<Text size="xs" component="span">
								{row.partner_org_name || row.partner_org_id}
							</Text>
						</I18nLink>
					) : (
						<Text size="xs" c="dimmed">
							-
						</Text>
					),
			},
			{
				accessor: (row) => row.workspace_name,
				id: "workspace_name",
				isPrimary: true,
				kind: "text",
				label: t`Workspace`,
			},
			{
				accessor: (row) => row.client_owner_name || row.client_org_name || "",
				id: "client_owner",
				kind: "text",
				label: t`Client owner`,
			},
			{
				accessor: (row) => row.client_owner_email ?? "",
				id: "client_owner_email",
				kind: "email",
				label: t`Owner email`,
			},
			{
				accessor: (row) => row.handoff_target_org_name ?? "",
				id: "handoff_target_org_name",
				kind: "text",
				label: t`Handoff target`,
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
				id: "handoff_action",
				kind: "text",
				label: t`Action`,
				minWidth: 184,
				render: (row) => {
					const pending = isPendingHandoffStatus(row.handoff_status);
					return (
						<Button
							size="xs"
							variant="outline"
							style={{ flexShrink: 0, whiteSpace: "nowrap" }}
							leftSection={<ArrowsLeftRight size={16} weight="light" />}
							onClick={(e) => {
								e.stopPropagation();
								setHandoffWorkspace(row);
							}}
						>
							{pending ? t`Complete handoff` : t`Initiate handoff`}
						</Button>
					);
				},
				resizable: false,
				sortable: false,
				width: 184,
			},
		],
		[],
	);

	const referralColumns = useMemo<StaffColumnDef<PartnerReferralRow>[]>(
		() => [
			{
				accessor: (row) => row.partner_org_name,
				aggregation: { kind: "count" },
				groupable: true,
				id: "partner_org_name",
				kind: "text",
				label: t`Partner org`,
				render: (row) => (
					<I18nLink
						to={`/staff/partners/${row.partner_org_id}`}
						className="hover:underline"
						onClick={(e) => e.stopPropagation()}
					>
						<Text size="xs" component="span">
							{row.partner_org_name || row.partner_org_id}
						</Text>
					</I18nLink>
				),
			},
			{
				accessor: (row) => row.client_org_name ?? "",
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

	const commissionPresets = useMemo<SavedViewPreset[]>(
		() => [
			{ badgeCount: commissions.length, id: "all", name: t`All` },
			{
				badgeCount: commissions.filter((c) => c.status === "accrued").length,
				filters: [{ field: "status", operator: "eq", value: "accrued" }],
				id: "accrued",
				name: t`Accrued`,
			},
			{
				badgeCount: commissions.filter((c) => c.status === "approved").length,
				filters: [{ field: "status", operator: "eq", value: "approved" }],
				id: "approved",
				name: t`Approved`,
			},
			{
				badgeCount: commissions.filter((c) => c.status === "paid").length,
				filters: [{ field: "status", operator: "eq", value: "paid" }],
				id: "paid",
				name: t`Paid`,
			},
		],
		[commissions],
	);

	const commissionColumns = useMemo<StaffColumnDef<PartnerCommissionRow>[]>(
		() => [
			{
				accessor: (row) => row.partner_org_name,
				aggregation: { kind: "count" },
				groupable: true,
				id: "partner_org_name",
				kind: "text",
				label: t`Partner org`,
				render: (row) => (
					<I18nLink
						to={`/staff/partners/${row.partner_org_id}`}
						className="hover:underline"
						onClick={(e) => e.stopPropagation()}
					>
						<Text size="xs" component="span">
							{row.partner_org_name || row.partner_org_id}
						</Text>
					</I18nLink>
				),
			},
			{
				accessor: (row) => row.description,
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
						size="xs"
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
					<Text size="xs" c="dimmed" style={TABULAR}>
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
						size="xs"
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

	const tabs: { key: HubTabKey; label: string; count: number }[] = [
		{ count: partners.length, key: "directory", label: t`Partner directory` },
		{
			count: workspaces.length,
			key: "workspaces",
			label: t`Managed workspaces & handoffs`,
		},
		{
			count: referrals.length,
			key: "referrals",
			label: t`Referrals & co-sell`,
		},
		{
			count: commissions.length,
			key: "commissions",
			label: t`Commission ledger`,
		},
	];

	const activeError =
		activeTab === "directory"
			? directoryQuery.error
			: activeTab === "workspaces"
				? workspacesQuery.error
				: activeTab === "referrals"
					? referralsQuery.error
					: commissionsQuery.error;

	return (
		<Stack gap="lg">
			<StaffPageHeader
				title={t`Partnerships`}
				description={t`Partner organisations, managed client workspace handoffs, referrals, and commission ledger.`}
				primaryAction={
					<Button
						variant="filled"
						size="xs"
						style={{ whiteSpace: "nowrap" }}
						leftSection={<Plus size={16} weight="light" />}
						onClick={() => setEnrollOpen(true)}
					>
						<Trans>Enroll partner</Trans>
					</Button>
				}
			/>

			<StatStrip items={statItems} ariaLabel={t`Partnership metrics`} />

			<div
				role="tablist"
				aria-label={t`Partnerships sections`}
				className={sectionTabStyles.tabList}
			>
				{tabs.map((tab) => {
					const isActive = tab.key === activeTab;
					return (
						<button
							key={tab.key}
							type="button"
							role="tab"
							aria-selected={isActive}
							onClick={() => handleTabChange(tab.key)}
							className={sectionTabStyles.tab}
						>
							<span>{tab.label}</span>
							<span className={sectionTabStyles.count}>{tab.count}</span>
						</button>
					);
				})}
			</div>

			{activeError ? (
				<Alert color="red" title={t`Could not load partner data`}>
					{activeError instanceof Error
						? activeError.message
						: t`Unexpected error loading partnership records.`}
				</Alert>
			) : null}

			{activeTab === "directory" && (
				<StaffDataView
					key="partner-directory"
					objectKey="partner"
					urlNamespace="partners"
					rows={partners}
					columns={directoryColumns}
					getRowId={(row) => row.org_id}
					presets={directoryPresets}
					quickFilters={directoryQuickFilters}
					defaultState={{
						aggregations: {
							accrued_eur: "sum",
							managed_workspaces_count: "sum",
							org_name: "count",
						},
					}}
					enableRemoteViews
					enableCustomFields
					enableCsvExport
					csvFilename="partner-directory"
					availableLayouts={["table"]}
					isLoading={directoryQuery.isLoading}
					searchPlaceholder={t`Search partners, referral codes...`}
					emptyTitle={t`No partner organisations yet`}
					emptyDescription={t`Enroll a partner organisation to manage agreements, client workspaces, and commissions.`}
					onOpenPeek={(row) => navigate(`/staff/partners/${row.org_id}`)}
					onOpenFull={(row) => navigate(`/staff/partners/${row.org_id}`)}
					openLabel={t`Open`}
				/>
			)}

			{activeTab === "workspaces" && (
				<StaffDataView
					key="partner-workspaces"
					objectKey="partner_workspace"
					urlNamespace="partner-workspaces"
					rows={workspaces}
					columns={workspaceColumns}
					getRowId={(row) => row.workspace_id}
					presets={[
						{ badgeCount: workspaces.length, id: "all", name: t`All` },
						{
							badgeCount: workspaces.filter((w) =>
								isPendingHandoffStatus(w.handoff_status),
							).length,
							filters: [
								{
									field: "handoff_status",
									operator: "in",
									value: ["pending", "initiated", "in_progress"],
								},
							],
							id: "pending",
							name: t`Pending handoffs`,
						},
						{
							badgeCount: workspaces.filter(
								(w) => w.handoff_status === "completed",
							).length,
							filters: [
								{
									field: "handoff_status",
									operator: "eq",
									value: "completed",
								},
							],
							id: "completed",
							name: t`Completed`,
						},
					]}
					quickFilters={workspaceQuickFilters}
					defaultState={{ aggregations: { partner_org_name: "count" } }}
					enableRemoteViews={false}
					enableCustomFields={false}
					enableCsvExport
					csvFilename="partner-managed-workspaces"
					availableLayouts={["table"]}
					isLoading={workspacesQuery.isLoading}
					onOpenPeek={(row) => setHandoffWorkspace(row)}
					onOpenFull={(row) => {
						if (row.partner_org_id) {
							navigate(`/staff/partners/${row.partner_org_id}`);
						}
					}}
					openLabel={t`Handoff`}
					searchPlaceholder={t`Search partner org, workspace, client owner...`}
					emptyTitle={t`No managed client workspaces`}
					emptyDescription={t`Partner-managed client workspaces appear here once partners run external engagements.`}
				/>
			)}

			{activeTab === "referrals" && (
				<StaffDataView
					key="partner-referrals"
					objectKey="partner_referral"
					urlNamespace="partner-referrals"
					rows={referrals}
					columns={referralColumns}
					getRowId={(row) => row.id}
					presets={[
						{ badgeCount: referrals.length, id: "all", name: t`All` },
						{
							badgeCount: referrals.filter(
								(r) => r.status === "submitted" || r.status === "accepted",
							).length,
							filters: [
								{
									field: "status",
									operator: "in",
									value: ["submitted", "accepted"],
								},
							],
							id: "open",
							name: t`Open`,
						},
						{
							badgeCount: referrals.filter((r) => r.status === "won").length,
							filters: [{ field: "status", operator: "eq", value: "won" }],
							id: "won",
							name: t`Won`,
						},
					]}
					quickFilters={referralQuickFilters}
					defaultState={{ aggregations: { partner_org_name: "count" } }}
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
					csvFilename="partner-referrals"
					availableLayouts={["table"]}
					isLoading={referralsQuery.isLoading}
					onOpenPeek={(row) =>
						navigate(`/staff/partners/${row.partner_org_id}`)
					}
					onOpenFull={(row) =>
						navigate(`/staff/partners/${row.partner_org_id}`)
					}
					openLabel={t`Open partner`}
					searchPlaceholder={t`Search partner, client, notes...`}
					emptyTitle={t`No referrals logged yet`}
					emptyDescription={t`Log a partner referral or co-sell opportunity to track attribution.`}
				/>
			)}

			{activeTab === "commissions" && (
				<StaffDataView
					key="partner-commissions"
					objectKey="commission"
					urlNamespace="commissions"
					rows={commissions}
					columns={commissionColumns}
					getRowId={(row) => row.id}
					presets={commissionPresets}
					quickFilters={commissionQuickFilters}
					defaultState={{
						aggregations: {
							commission_eur: "sum",
							gross_eur: "sum",
							partner_org_name: "count",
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
					enableRemoteViews
					enableCustomFields={false}
					enableCsvExport
					csvFilename="partner-commissions"
					availableLayouts={["table"]}
					selectable
					bulkActions={commissionBulkActions}
					isLoading={commissionsQuery.isLoading}
					onOpenPeek={(row) =>
						navigate(`/staff/partners/${row.partner_org_id}`)
					}
					onOpenFull={(row) =>
						navigate(`/staff/partners/${row.partner_org_id}`)
					}
					openLabel={t`Open partner`}
					searchPlaceholder={t`Search partner, description, payout reference...`}
					emptyTitle={t`No commission entries yet`}
					emptyDescription={t`Add a commission entry to start tracking partner accruals and payouts.`}
				/>
			)}

			<PartnerProfileModal
				opened={enrollOpen}
				onClose={() => setEnrollOpen(false)}
			/>

			<WorkspaceHandoffModal
				workspace={handoffWorkspace}
				opened={Boolean(handoffWorkspace)}
				onClose={() => setHandoffWorkspace(null)}
			/>

			<LogReferralModal
				opened={logReferralOpen}
				onClose={() => setLogReferralOpen(false)}
				partners={partners}
			/>

			<AddCommissionModal
				opened={addCommissionOpen}
				onClose={() => setAddCommissionOpen(false)}
				partners={partners}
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
		</Stack>
	);
}
