import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	Group,
	Stack,
	Text,
} from "@mantine/core";
import {
	ArrowSquareOut,
	GearSix,
	Receipt,
	WarningCircle,
	X,
} from "@phosphor-icons/react";
import { type CSSProperties, type ReactNode, useMemo, useState } from "react";
import { Link } from "react-router";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { hasOwn } from "@/lib/hasOwn";
import { formatTrendValue } from "../charts";
import { WorkspaceAdminModal } from "../org360/WorkspaceAdminControls";
import { SplitDrawer } from "../shell";
import { useSelectedRecord } from "../shell/recordNavigation";
import {
	type QuickFilterDef,
	type SavedViewPreset,
	type StaffBadgeColor,
	type StaffColumnDef,
	StaffDataView,
} from "../views";
import {
	type AccountRow,
	type BillingRollup,
	type BillingRow,
	collectRollupAccounts,
	useBillingRollup,
} from "./api";
import type { SubscriptionStatFilter } from "./SubscriptionsAnalyticsHeader";

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

export interface SubscriptionAccountRecord {
	account: AccountRow;
	id: string;
	label: string;
	org_id: string | null;
	org_name: string;
	account_scope: "organisation" | "workspace" | null;
	tier: string;
	status: "free" | "paid" | "managed" | "trial" | "comped" | "inactive";
	audio_hours: number;
	audio_hours_included: number | null;
	peak_hours_pct: number | null;
	at_cap: boolean;
	approaching_cap: boolean;
	at_or_near_cap: boolean;
	seat_count: number;
	billable_seats: number;
	seats_included: number | null;
	external_count: number;
	observer_count: number;
	workspace_count: number;
	active_workspace_count: number;
	total_forecast_eur: number;
	overage_eur: number;
	is_trial: boolean;
	is_managed: boolean;
	is_comped: boolean;
	is_active: boolean;
	payment_mode: string;
	tier_expires_at: string | null;
	type_discount: string | null;
	percent_discount: number | null;
}

export interface SubscriptionsDataViewProps {
	rollup?: BillingRollup | null;
	monthOffset?: number;
	isLoading?: boolean;
	externalFilter?: SubscriptionStatFilter | null;
	externalTier?: string | null;
	onClearExternalFilter?: () => void;
	renderLegacyActions?: (
		account: AccountRow,
		closeDrawer: () => void,
	) => ReactNode;
	enableRemoteViews?: boolean;
	enableCustomFields?: boolean;
	locale?: string;
}

const TIER_LABELS: Readonly<Record<string, string>> = {
	changemaker: "Changemaker",
	free: "Free",
	guardian: "Guardian",
	innovator: "Innovator",
	pilot: "Pilot",
	pioneer: "Pioneer",
};

const TIER_BADGE_COLORS: Readonly<Record<string, StaffBadgeColor>> = {
	changemaker: "primary",
	free: "gray",
	guardian: "green",
	innovator: "gray",
	pilot: "gray",
	pioneer: "primary",
};

const STATUS_LABELS: Readonly<Record<string, string>> = {
	active: "Active",
	churned: "Churned",
	comped: "Comped",
	free: "Free",
	inactive: "Inactive",
	managed: "Managed",
	paid: "Paid",
	paused: "Paused",
	prospect: "Prospect",
	trial: "Trial",
};

const STATUS_COLORS: Readonly<Record<string, StaffBadgeColor>> = {
	active: "green",
	churned: "red",
	comped: "gray",
	inactive: "red",
	managed: "primary",
	paid: "green",
	paused: "gray",
	prospect: "primary",
	trial: "gray",
};

function formatSentenceLabel(raw: string): string {
	const cleaned = raw.trim().replace(/[_-]+/g, " ");
	if (!cleaned) return "-";
	return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
}

function subscriptionStatusLabel(status: string): string {
	return STATUS_LABELS[status] ?? formatSentenceLabel(status);
}

function subscriptionStatusColor(status: string): StaffBadgeColor {
	return STATUS_COLORS[status] ?? "gray";
}

function formatPaymentMode(mode: string): string {
	switch (mode) {
		case "mollie":
			return "Mollie";
		case "offline":
			return "Offline";
		case "none":
			return "None";
		default:
			return formatSentenceLabel(mode);
	}
}

function formatTier(tier: string): string {
	const key = tier.toLowerCase();
	if (hasOwn(TIER_LABELS, key)) return TIER_LABELS[key];
	return tier ? tier.charAt(0).toUpperCase() + tier.slice(1) : "Free";
}

function formatDateShort(iso: string | null | undefined): string {
	if (!iso) return "-";
	return iso.slice(0, 10);
}

export function buildSubscriptionRecords(
	accounts: readonly AccountRow[],
): SubscriptionAccountRecord[] {
	return accounts.map((account) => {
		const workspaces = account.workspaces ?? [];
		const audioHours =
			Math.round(
				workspaces.reduce((sum, w) => sum + (w.audio_hours ?? 0), 0) * 100,
			) / 100;

		const includedHoursValues = workspaces
			.map((w) => w.audio_hours_included)
			.filter((v): v is number => v !== null && v !== undefined && v > 0);
		const audioHoursIncluded =
			includedHoursValues.length > 0
				? includedHoursValues.reduce((sum, v) => sum + v, 0)
				: null;

		const includedSeatsValues = workspaces
			.map((w) => w.seats_included)
			.filter((v): v is number => v !== null && v !== undefined && v > 0);
		const seatsIncluded =
			includedSeatsValues.length > 0
				? includedSeatsValues.reduce((sum, v) => sum + v, 0)
				: null;

		const peakHoursPct = workspaces.reduce<number | null>((peak, w) => {
			if (w.hours_pct == null) return peak;
			return peak === null ? w.hours_pct : Math.max(peak, w.hours_pct);
		}, null);

		const atCap = workspaces.some((w) => w.at_cap || w.pilot_hard_block);
		const approachingCap = !atCap && workspaces.some((w) => w.approaching_cap);
		const overageEur =
			Math.round(
				workspaces.reduce(
					(sum, w) =>
						sum + (w.hour_overage_eur ?? 0) + (w.seat_overage_eur ?? 0),
					0,
				) * 100,
			) / 100;

		const status: SubscriptionAccountRecord["status"] = !account.is_active
			? "inactive"
			: account.is_trial
				? "trial"
				: account.is_managed
					? "managed"
					: account.is_comped
						? "comped"
						: account.tier === "free"
							? "free"
							: "paid";

		return {
			account,
			account_scope: account.account_scope,
			active_workspace_count: account.active_workspace_count,
			approaching_cap: approachingCap,
			at_cap: atCap,
			at_or_near_cap: atCap || approachingCap,
			audio_hours: audioHours,
			audio_hours_included: audioHoursIncluded,
			billable_seats: account.seat_count + account.external_count,
			external_count: account.external_count,
			id: account.billing_account_id,
			is_active: account.is_active,
			is_comped: account.is_comped,
			is_managed: account.is_managed,
			is_trial: account.is_trial,
			label: account.label || account.org_name || account.billing_account_id,
			observer_count: account.observer_count,
			org_id: account.org_id,
			org_name: account.org_name ?? account.label ?? "",
			overage_eur: overageEur,
			payment_mode: account.payment_mode ?? "none",
			peak_hours_pct: peakHoursPct,
			percent_discount: account.percent_discount,
			seat_count: account.seat_count,
			seats_included: seatsIncluded,
			status,
			tier: account.tier,
			tier_expires_at: account.tier_expires_at,
			total_forecast_eur: account.total_forecast_eur,
			type_discount: account.type_discount,
			workspace_count: account.workspace_count,
		};
	});
}

function formatUnit(unit: string, value: number): string {
	if (unit === "seats") {
		return value === 1 ? t`seat` : t`seats`;
	}
	return unit;
}

function UsageMeterCell({
	used,
	cap,
	unit,
	danger,
	hint,
	label,
}: {
	used: number;
	cap: number | null;
	unit: string;
	danger?: boolean;
	hint?: string;
	label: string;
}) {
	const formattedUsed = unit === "h" ? used.toFixed(1) : String(used);
	if (cap == null || cap <= 0) {
		return (
			<Stack gap={0} align="flex-end">
				<Text size="xs" style={TABULAR}>
					{formattedUsed} {formatUnit(unit, used)}
				</Text>
				{hint && (
					<Text size="xs" c="dimmed" style={TABULAR}>
						{hint}
					</Text>
				)}
			</Stack>
		);
	}

	const ratio = used / cap;
	const pct = Math.min(100, Math.max(0, ratio * 100));
	const isDanger = Boolean(danger) || ratio >= 0.9;
	const fillColor = isDanger
		? "var(--mantine-color-red-7)"
		: "var(--mantine-color-primary-7)";

	return (
		<Stack gap={0} align="flex-end">
			<Group gap="sm" justify="flex-end" wrap="nowrap">
				<Text
					size="xs"
					c={isDanger ? "red" : undefined}
					style={{ ...TABULAR, whiteSpace: "nowrap" }}
				>
					{formattedUsed} / {cap} {formatUnit(unit, cap)}
				</Text>
				<Box
					role="progressbar"
					aria-label={label}
					aria-valuemin={0}
					aria-valuemax={cap}
					aria-valuenow={used}
					style={{
						background: "var(--mantine-color-default-border)",
						flexShrink: 0,
						height: 4,
						width: 40,
					}}
				>
					<Box
						style={{
							backgroundColor: fillColor,
							height: "100%",
							width: `${pct}%`,
						}}
					/>
				</Box>
				<Text
					size="xs"
					c={isDanger ? "red" : "dimmed"}
					style={{ ...TABULAR, minWidth: 32, textAlign: "right" }}
				>
					{Math.round(ratio * 100)}%
				</Text>
			</Group>
			{hint && (
				<Text size="xs" c="dimmed" style={TABULAR}>
					{hint}
				</Text>
			)}
		</Stack>
	);
}

function WorkspaceBreakdownItem({
	ws,
	onManage,
}: {
	ws: BillingRow;
	onManage: ((ws: BillingRow) => void) | null;
}) {
	const capStatus = ws.at_cap
		? t`At cap`
		: ws.approaching_cap
			? t`Near cap`
			: null;

	return (
		<Box
			py="sm"
			style={{
				borderTop: "1px solid var(--border-subtle)",
			}}
		>
			<Stack gap="xs">
				<Group justify="space-between" align="flex-start" wrap="nowrap">
					<Stack gap={0} style={{ minWidth: 0 }}>
						<Text size="sm" truncate>
							<b>{ws.workspace_name || ws.workspace_id}</b>
						</Text>
						<Text size="xs" c="dimmed">
							{ws.is_active ? t`Active` : t`Inactive`}
							{ws.is_partner_owned && ws.billed_to_team_name
								? t` · Billed to ${ws.billed_to_team_name}`
								: ""}
						</Text>
					</Stack>
					<Group gap="xs" wrap="nowrap">
						{capStatus && (
							<Badge variant="light" color="red" size="xs">
								{capStatus}
							</Badge>
						)}
						{onManage && (
							<Button
								size="compact-xs"
								variant="outline"
								leftSection={<GearSix size={16} weight="light" />}
								onClick={() => onManage(ws)}
								data-testid={`manage-workspace-${ws.workspace_id}`}
							>
								<Trans>Manage</Trans>
							</Button>
						)}
					</Group>
				</Group>

				<Group gap="lg" wrap="wrap">
					<UsageMeterCell
						label={t`${ws.workspace_name} audio hours`}
						used={ws.audio_hours}
						cap={ws.audio_hours_included}
						unit="h"
						danger={ws.at_cap || ws.approaching_cap}
					/>
					<UsageMeterCell
						label={t`${ws.workspace_name} seats`}
						used={ws.seat_count + ws.external_count}
						cap={ws.seats_included}
						unit="seats"
						hint={
							ws.external_count > 0 || ws.observer_count > 0
								? t`${ws.external_count} ext · ${ws.observer_count} obs`
								: undefined
						}
					/>
				</Group>

				{ws.workspace_admins.length > 0 && (
					<Text size="xs" c="dimmed">
						<Trans>Admins:</Trans>{" "}
						{ws.workspace_admins
							.map((a) => a.display_name || a.email)
							.filter(Boolean)
							.join(", ")}
					</Text>
				)}
			</Stack>
		</Box>
	);
}

function filterByExternalSelection(
	rows: readonly SubscriptionAccountRecord[],
	externalFilter: SubscriptionStatFilter | null,
	externalTier: string | null,
): SubscriptionAccountRecord[] {
	const normalizedTier = externalTier?.trim().toLowerCase() ?? null;
	return rows.filter((row) => {
		if (
			normalizedTier &&
			(row.tier || "free").trim().toLowerCase() !== normalizedTier
		) {
			return false;
		}
		switch (externalFilter) {
			case "paid":
				return !row.is_comped && !row.is_trial && row.total_forecast_eur > 0;
			case "trials":
				return row.is_trial;
			case "at_cap":
				return row.at_or_near_cap;
			case "overage":
				return row.overage_eur > 0;
			default:
				return true;
		}
	});
}

const EXTERNAL_FILTER_LABELS: Readonly<Record<SubscriptionStatFilter, string>> =
	{
		all: "All accounts",
		at_cap: "At or near cap",
		overage: "Forecast overage",
		paid: "Paid accounts",
		trials: "Trials",
	};

export function SubscriptionsDataView({
	rollup: externalRollup,
	monthOffset = 0,
	isLoading: externalLoading,
	externalFilter = null,
	externalTier = null,
	onClearExternalFilter,
	renderLegacyActions,
	enableRemoteViews = true,
	enableCustomFields = false,
	locale = "en-GB",
}: SubscriptionsDataViewProps) {
	const navigate = useI18nNavigate();
	const workspaceAccess = useStaffGrant("staff:workspaces");
	const canOpenOrg = useStaffGrant("staff:accounts").read;
	const canChange = useStaffGrant("staff:billing").write;
	const shouldFetch = externalRollup === undefined;
	const rollupQuery = useBillingRollup(monthOffset, { enabled: shouldFetch });
	const resolvedRollup = externalRollup ?? rollupQuery.data ?? null;
	const isLoading = externalLoading ?? (shouldFetch && rollupQuery.isLoading);

	const allRecords = useMemo(
		() => buildSubscriptionRecords(collectRollupAccounts(resolvedRollup)),
		[resolvedRollup],
	);

	const scopedRecords = useMemo(
		() => filterByExternalSelection(allRecords, externalFilter, externalTier),
		[allRecords, externalFilter, externalTier],
	);

	const [managedWorkspace, setManagedWorkspace] = useState<BillingRow | null>(
		null,
	);

	const {
		selectedIndex,
		selected: selectedRecord,
		missing,
		select: setSelectedAccountId,
	} = useSelectedRecord("billing_account_id", scopedRecords);
	const presets = useMemo<SavedViewPreset[]>(() => {
		const atCapCount = scopedRecords.filter((r) => r.at_or_near_cap).length;
		const freeCount = scopedRecords.filter((r) => r.tier === "free").length;
		const trialCount = scopedRecords.filter((r) => r.is_trial).length;
		const managedCount = scopedRecords.filter((r) => r.is_managed).length;
		const compedCount = scopedRecords.filter((r) => r.is_comped).length;
		const inactiveCount = scopedRecords.filter((r) => !r.is_active).length;

		return [
			{
				badgeCount: scopedRecords.length,
				id: "all",
				name: t`All accounts`,
			},
			{
				badgeCount: atCapCount,
				filters: [{ field: "at_or_near_cap", operator: "eq", value: true }],
				id: "at-cap",
				name: t`Approaching or at cap`,
			},
			{
				badgeCount: freeCount,
				filters: [{ field: "tier", operator: "eq", value: "free" }],
				id: "free",
				name: t`Free tier`,
			},
			{
				badgeCount: trialCount,
				filters: [{ field: "is_trial", operator: "eq", value: true }],
				id: "trials",
				name: t`Trials`,
			},
			{
				badgeCount: managedCount,
				filters: [{ field: "is_managed", operator: "eq", value: true }],
				id: "managed",
				name: t`Managed enterprise`,
			},
			{
				badgeCount: compedCount,
				filters: [{ field: "is_comped", operator: "eq", value: true }],
				id: "comped",
				name: t`Scholarships & comped`,
			},
			{
				badgeCount: inactiveCount,
				filters: [{ field: "is_active", operator: "eq", value: false }],
				id: "inactive",
				name: t`Overdue / inactive`,
			},
		];
	}, [scopedRecords]);

	const columns = useMemo<StaffColumnDef<SubscriptionAccountRecord>[]>(
		() => [
			{
				accessor: (r) => r.label,
				aggregation: { kind: "count" },
				id: "label",
				isPrimary: true,
				kind: "text",
				label: t`Account`,
				render: (r) => (
					<Group gap="xs" wrap="nowrap">
						<Text size="sm" truncate>
							<b>{r.label}</b>
						</Text>
						{r.at_cap && (
							<WarningCircle
								size={16}
								weight="light"
								color="var(--mantine-color-red-7)"
								aria-label={t`At cap`}
								style={{ flexShrink: 0 }}
							/>
						)}
					</Group>
				),
			},
			{
				accessor: (r) => r.org_name || null,
				id: "org_name",
				kind: "text",
				label: t`Organisation`,
				width: 220,
			},
			{
				accessor: (r) => r.account_scope ?? "billing",
				groupable: true,
				id: "account_scope",
				kind: "select",
				label: t`Scope`,
				options: [
					{ color: "gray", label: t`Organisation`, value: "organisation" },
					{ color: "gray", label: t`Workspace`, value: "workspace" },
					{ color: "gray", label: t`Billing`, value: "billing" },
				],
				width: 140,
			},
			{
				accessor: (r) => r.tier,
				groupable: true,
				id: "tier",
				kind: "select",
				label: t`Tier`,
				options: Object.entries(TIER_LABELS).map(([value, label]) => ({
					color: TIER_BADGE_COLORS[value] ?? "gray",
					label,
					value,
				})),
			},
			{
				accessor: (r) => r.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{ color: "green", label: t`Paid`, value: "paid" },
					{ color: "gray", label: t`Free`, value: "free" },
					{ color: "primary", label: t`Managed`, value: "managed" },
					{ color: "gray", label: t`Trial`, value: "trial" },
					{ color: "gray", label: t`Comped`, value: "comped" },
					{ color: "red", label: t`Inactive`, value: "inactive" },
				],
			},
			{
				accessor: (r) => r.audio_hours,
				aggregation: { format: "hours", kind: "sum" },
				align: "right",
				csvValue: (r) =>
					r.audio_hours_included != null
						? `${r.audio_hours.toFixed(1)} / ${r.audio_hours_included}h`
						: `${r.audio_hours.toFixed(1)}h`,
				id: "audio_hours",
				kind: "number",
				label: t`Audio hours`,
				render: (r) => (
					<UsageMeterCell
						label={t`${r.label} audio hours`}
						used={r.audio_hours}
						cap={r.audio_hours_included}
						unit="h"
						danger={r.at_or_near_cap}
					/>
				),
			},
			{
				accessor: (r) => r.billable_seats,
				aggregation: { kind: "sum" },
				align: "right",
				csvValue: (r) =>
					r.seats_included != null
						? `${r.billable_seats} / ${r.seats_included}`
						: r.billable_seats,
				id: "seats",
				kind: "number",
				label: t`Seats`,
				render: (r) => (
					<UsageMeterCell
						label={t`${r.label} seats`}
						used={r.billable_seats}
						cap={r.seats_included}
						unit="seats"
					/>
				),
			},
			{
				accessor: (r) => r.external_count,
				aggregation: { kind: "sum" },
				align: "right",
				id: "external_count",
				kind: "number",
				label: t`External`,
				width: 112,
			},
			{
				accessor: (r) => r.observer_count,
				aggregation: { kind: "sum" },
				align: "right",
				defaultHidden: true,
				id: "observer_count",
				kind: "number",
				label: t`Observers`,
				width: 112,
			},
			{
				accessor: (r) => r.workspace_count,
				align: "right",
				id: "workspaces",
				kind: "number",
				label: t`Workspaces`,
				render: (r) => (
					<Text size="xs" style={TABULAR}>
						{r.active_workspace_count} / {r.workspace_count}
					</Text>
				),
				width: 140,
			},
			{
				accessor: (r) => r.total_forecast_eur,
				aggregation: { format: "currency", kind: "sum", label: t`Forecast` },
				align: "right",
				id: "total_forecast_eur",
				kind: "currency_eur",
				label: t`Monthly forecast`,
				render: (r) => (
					<Text size="sm" style={TABULAR}>
						<b>
							{formatTrendValue(r.total_forecast_eur, "currency_eur", locale)}
						</b>
					</Text>
				),
			},
			{
				accessor: (r) =>
					r.percent_discount != null && r.percent_discount > 0
						? r.percent_discount
						: null,
				align: "right",
				csvValue: (r) => r.percent_discount ?? "",
				id: "percent_discount",
				kind: "number",
				label: t`Discount`,
				render: (r) =>
					r.percent_discount != null && r.percent_discount > 0 ? (
						<Text size="xs" style={TABULAR}>
							{r.percent_discount}%
						</Text>
					) : null,
				width: 112,
			},
			{
				accessor: (r) => r.overage_eur,
				aggregation: { format: "currency", kind: "sum" },
				align: "right",
				defaultHidden: true,
				id: "overage_eur",
				kind: "currency_eur",
				label: t`Overage EUR`,
			},
			{
				accessor: (r) => r.payment_mode,
				defaultHidden: true,
				groupable: true,
				id: "payment_mode",
				kind: "select",
				label: t`Payment mode`,
				options: [
					{ label: t`Mollie`, value: "mollie" },
					{ label: t`Offline`, value: "offline" },
					{ label: t`None`, value: "none" },
				],
			},
			{
				accessor: (r) => r.tier_expires_at,
				deadline: true,
				defaultHidden: true,
				id: "tier_expires_at",
				kind: "date",
				label: t`Tier expires`,
			},
			{
				accessor: (r) => r.at_or_near_cap,
				defaultHidden: true,
				id: "at_or_near_cap",
				kind: "boolean",
				label: t`At or near cap`,
			},
			{
				accessor: (r) => r.is_trial,
				defaultHidden: true,
				id: "is_trial",
				kind: "boolean",
				label: t`Trial`,
			},
			{
				accessor: (r) => r.is_managed,
				defaultHidden: true,
				id: "is_managed",
				kind: "boolean",
				label: t`Managed`,
			},
			{
				accessor: (r) => r.is_comped,
				defaultHidden: true,
				id: "is_comped",
				kind: "boolean",
				label: t`Comped`,
			},
			{
				accessor: (r) => r.is_active,
				defaultHidden: true,
				id: "is_active",
				kind: "boolean",
				label: t`Active`,
			},
		],
		[locale],
	);

	const quickFilters = useMemo<QuickFilterDef[]>(
		() => [
			{
				clauses: [
					{ field: "tier_expires_at", operator: "in_next_days", value: 60 },
				],
				id: "renewing-60d",
				label: t`Renewing in 60 days`,
			},
			{
				clauses: [{ field: "at_or_near_cap", operator: "eq", value: true }],
				id: "at-cap",
				label: t`At or near cap`,
			},
			{
				clauses: [{ field: "overage_eur", operator: "gt", value: 0 }],
				id: "has-overage",
				label: t`Has overage`,
			},
			{
				clauses: [{ field: "status", operator: "eq", value: "inactive" }],
				id: "inactive",
				label: t`Inactive`,
			},
		],
		[],
	);

	const hasExternalChip = Boolean(externalFilter || externalTier);

	const externalFilterAction = hasExternalChip ? (
		<Group gap="xs" wrap="nowrap">
			{externalFilter &&
				(onClearExternalFilter ? (
					<Button
						size="xs"
						variant="subtle"
						color="primary"
						rightSection={<X size={16} weight="light" />}
						onClick={onClearExternalFilter}
						aria-label={t`Clear ${EXTERNAL_FILTER_LABELS[externalFilter]} filter`}
					>
						{EXTERNAL_FILTER_LABELS[externalFilter]}
					</Button>
				) : (
					<Badge variant="light" color="primary" size="xs">
						{EXTERNAL_FILTER_LABELS[externalFilter]}
					</Badge>
				))}
			{externalTier &&
				(onClearExternalFilter ? (
					<Button
						size="xs"
						variant="subtle"
						color="primary"
						rightSection={<X size={16} weight="light" />}
						onClick={onClearExternalFilter}
						aria-label={t`Clear Tier: ${formatTier(externalTier)} filter`}
					>
						<Trans>Tier: {formatTier(externalTier)}</Trans>
					</Button>
				) : (
					<Badge variant="light" color="primary" size="xs">
						<Trans>Tier: {formatTier(externalTier)}</Trans>
					</Badge>
				))}
		</Group>
	) : undefined;

	if (shouldFetch && rollupQuery.isError)
		return (
			<ErrorNotice
				inSupport
				error={rollupQuery.error}
				onRetry={() => void rollupQuery.refetch()}
			/>
		);
	return (
		<Stack gap="md">
			{missing && !isLoading && (
				<Alert
					role="status"
					withCloseButton
					onClose={() => setSelectedAccountId(null)}
				>
					<Trans>This account is unavailable in the current list.</Trans>
				</Alert>
			)}
			<StaffDataView
				objectKey="subscription"
				urlNamespace="subscriptions"
				rows={scopedRecords}
				columns={columns}
				getRowId={(r) => r.id}
				presets={presets}
				quickFilters={quickFilters}
				primaryAction={externalFilterAction}
				enableRemoteViews={enableRemoteViews}
				enableCustomFields={enableCustomFields}
				enableCsvExport
				csvFilename="subscriptions-billing.csv"
				searchPlaceholder={t`Search accounts, organisations, or tiers...`}
				isLoading={isLoading}
				emptyTitle={t`No billing accounts found`}
				emptyDescription={t`Billing accounts will appear here once workspaces are created.`}
				onOpenPeek={(row) => setSelectedAccountId(row.id)}
				onOpenFull={(row) => {
					if (canOpenOrg && row.org_id) {
						navigate(`/staff/accounts/${row.org_id}`);
					} else {
						setSelectedAccountId(row.id);
					}
				}}
			/>

			<SplitDrawer
				opened={Boolean(selectedRecord)}
				onClose={() => setSelectedAccountId(null)}
				title={selectedRecord?.label ?? ""}
				subtitle={
					selectedRecord
						? `${formatTier(selectedRecord.tier)} · ${subscriptionStatusLabel(selectedRecord.status)}`
						: undefined
				}
				hasPrevious={selectedIndex > 0}
				hasNext={selectedIndex >= 0 && selectedIndex < scopedRecords.length - 1}
				onPrevious={
					selectedIndex > 0
						? () => setSelectedAccountId(scopedRecords[selectedIndex - 1].id)
						: undefined
				}
				onNext={
					selectedIndex >= 0 && selectedIndex < scopedRecords.length - 1
						? () => setSelectedAccountId(scopedRecords[selectedIndex + 1].id)
						: undefined
				}
				actions={
					canOpenOrg && selectedRecord?.org_id ? (
						<Anchor
							component={Link}
							to={`/staff/accounts/${selectedRecord.org_id}`}
							size="xs"
							c="primary"
						>
							<Group gap={4} wrap="nowrap">
								<span>
									<Trans>Organisation 360°</Trans>
								</span>
								<ArrowSquareOut size={16} weight="light" />
							</Group>
						</Anchor>
					) : undefined
				}
			>
				{selectedRecord && (
					<Stack gap="lg">
						<Box
							py="sm"
							style={{
								borderBottom: "1px solid var(--border-subtle)",
								borderTop: "1px solid var(--border-subtle)",
							}}
						>
							<Group gap="lg" wrap="wrap">
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Monthly forecast</Trans>
									</Text>
									<Text size="md" style={TABULAR}>
										<b>
											{formatTrendValue(
												selectedRecord.total_forecast_eur,
												"currency_eur",
												locale,
											)}
										</b>
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Audio hours</Trans>
									</Text>
									<Text size="md" style={TABULAR}>
										<b>
											{selectedRecord.audio_hours.toFixed(1)}
											{selectedRecord.audio_hours_included != null
												? ` / ${selectedRecord.audio_hours_included} h`
												: " h"}
										</b>
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Billable seats</Trans>
									</Text>
									<Text size="md" style={TABULAR}>
										<b>
											{selectedRecord.billable_seats}
											{selectedRecord.seats_included != null
												? ` / ${selectedRecord.seats_included}`
												: ""}
										</b>
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Status</Trans>
									</Text>
									<Badge
										variant="light"
										color={subscriptionStatusColor(selectedRecord.status)}
										size="xs"
									>
										{subscriptionStatusLabel(selectedRecord.status)}
									</Badge>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Payment mode</Trans>
									</Text>
									<Text size="md">
										<b>{formatPaymentMode(selectedRecord.payment_mode)}</b>
									</Text>
								</Stack>
								{selectedRecord.tier_expires_at && (
									<Stack gap={0}>
										<Text size="xs" c="dimmed">
											<Trans>Expires</Trans>
										</Text>
										<Text size="md" style={TABULAR}>
											<b>{formatDateShort(selectedRecord.tier_expires_at)}</b>
										</Text>
									</Stack>
								)}
								{resolvedRollup?.cycle_start &&
									resolvedRollup?.cycle_end_exclusive && (
										<Stack gap={0}>
											<Text size="xs" c="dimmed">
												<Trans>Billing cycle (UTC)</Trans>
											</Text>
											<Text size="sm" style={TABULAR}>
												<b>
													{formatDateShort(resolvedRollup.cycle_start)} -{" "}
													{formatDateShort(
														new Date(
															Date.parse(resolvedRollup.cycle_end_exclusive) -
																86_400_000,
														).toISOString(),
													)}
												</b>
											</Text>
										</Stack>
									)}
							</Group>
						</Box>

						<Stack gap="sm">
							<Group justify="space-between" align="center" wrap="nowrap">
								<Text size="xs" c="dimmed">
									<Trans>Cap utilization</Trans>
								</Text>
								{selectedRecord.at_cap ? (
									<Badge variant="light" color="red" size="xs">
										<Trans>At cap</Trans>
									</Badge>
								) : selectedRecord.approaching_cap ? (
									<Badge variant="light" color="red" size="xs">
										<Trans>Near cap</Trans>
									</Badge>
								) : (
									<Badge variant="light" color="green" size="xs">
										<Trans>Within cap</Trans>
									</Badge>
								)}
							</Group>

							<Stack gap="sm">
								<Group
									justify="space-between"
									align="flex-start"
									wrap="nowrap"
									gap="md"
								>
									<Stack gap={0}>
										<Text size="sm">
											<b>
												<Trans>Audio hours</Trans>
											</b>
										</Text>
										<Text size="xs" c="dimmed" style={TABULAR}>
											{selectedRecord.overage_eur > 0
												? t`${formatTrendValue(selectedRecord.overage_eur, "currency_eur", locale)} forecast overage`
												: selectedRecord.audio_hours_included != null
													? t`Pooled across ${selectedRecord.workspace_count} workspaces`
													: t`No included hour cap`}
										</Text>
									</Stack>
									<UsageMeterCell
										label={t`${selectedRecord.label} account audio hours`}
										used={selectedRecord.audio_hours}
										cap={selectedRecord.audio_hours_included}
										unit="h"
										danger={selectedRecord.at_or_near_cap}
									/>
								</Group>

								<Group
									justify="space-between"
									align="flex-start"
									wrap="nowrap"
									gap="md"
								>
									<Stack gap={0}>
										<Text size="sm">
											<b>
												<Trans>Seats</Trans>
											</b>
										</Text>
										<Text size="xs" c="dimmed" style={TABULAR}>
											{t`${selectedRecord.seat_count} members, ${selectedRecord.external_count} external`}
										</Text>
									</Stack>
									<UsageMeterCell
										label={t`${selectedRecord.label} account seats`}
										used={selectedRecord.billable_seats}
										cap={selectedRecord.seats_included}
										unit="seats"
									/>
								</Group>

								<Group
									justify="space-between"
									align="flex-start"
									wrap="nowrap"
									gap="md"
								>
									<Stack gap={0}>
										<Text size="sm">
											<b>
												<Trans>Observers (seat-free)</Trans>
											</b>
										</Text>
										<Text size="xs" c="dimmed">
											<Trans>Do not count toward seat cap</Trans>
										</Text>
									</Stack>
									<Text size="sm" style={TABULAR}>
										<b>{selectedRecord.observer_count}</b>
									</Text>
								</Group>
							</Stack>
						</Stack>

						<Group gap="sm" wrap="wrap">
							{selectedRecord.org_id && (
								<Button
									component={Link}
									to={`/staff/invoices?org_id=${encodeURIComponent(selectedRecord.org_id)}`}
									size="xs"
									leftSection={<Receipt size={16} weight="light" />}
								>
									<Trans>View invoices for this organisation</Trans>
								</Button>
							)}
							{canOpenOrg && selectedRecord.org_id && (
								<Button
									component={Link}
									to={`/staff/accounts/${selectedRecord.org_id}`}
									size="xs"
									leftSection={<ArrowSquareOut size={16} weight="light" />}
								>
									<Trans>Open Organisation 360°</Trans>
								</Button>
							)}
						</Group>

						{canChange && renderLegacyActions && (
							<Stack gap="xs">
								<Text size="xs" c="dimmed">
									<Trans>Account controls</Trans>
								</Text>
								<Box>
									{renderLegacyActions(selectedRecord.account, () =>
										setSelectedAccountId(null),
									)}
								</Box>
							</Stack>
						)}

						<Stack gap="xs">
							<Group justify="space-between" align="center">
								<Text size="xs" c="dimmed">
									<Trans>
										Workspaces ({selectedRecord.account.workspaces.length})
									</Trans>
								</Text>
							</Group>
							{selectedRecord.account.workspaces.length === 0 ? (
								<Text size="sm" c="dimmed">
									<Trans>No workspaces attached to this billing account.</Trans>
								</Text>
							) : (
								<Stack gap={0}>
									{selectedRecord.account.workspaces.map((ws) => (
										<WorkspaceBreakdownItem
											key={ws.workspace_id}
											ws={ws}
											onManage={
												workspaceAccess.read ? setManagedWorkspace : null
											}
										/>
									))}
								</Stack>
							)}
						</Stack>
					</Stack>
				)}
			</SplitDrawer>

			<WorkspaceAdminModal
				canManage={workspaceAccess.write}
				opened={workspaceAccess.read && Boolean(managedWorkspace)}
				onClose={() => setManagedWorkspace(null)}
				workspaceId={managedWorkspace?.workspace_id ?? null}
				workspaceName={
					managedWorkspace?.workspace_name ||
					managedWorkspace?.workspace_id ||
					""
				}
				audioHours={managedWorkspace?.audio_hours ?? null}
				audioHoursIncluded={managedWorkspace?.audio_hours_included ?? null}
				seatCount={
					managedWorkspace
						? managedWorkspace.seat_count + managedWorkspace.external_count
						: null
				}
				seatsIncluded={managedWorkspace?.seats_included ?? null}
				cycleStart={resolvedRollup?.cycle_start ?? null}
				cycleEndExclusive={resolvedRollup?.cycle_end_exclusive ?? null}
			/>
		</Stack>
	);
}
