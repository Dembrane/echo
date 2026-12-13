import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Button,
	Group,
	Skeleton,
	Stack,
	Tabs,
	Text,
} from "@mantine/core";
import { ArrowSquareOut, Check } from "@phosphor-icons/react";
import { type ReactNode, useCallback, useMemo } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { WorkflowAutomationsSection } from "@/features/staff/automations";
import {
	type BillingInvoiceChannel,
	type BillingInvoiceRow,
	type BillingInvoiceStatus,
	type BillingMonthlySeriesPoint,
	formatInvoiceEur,
	useBillingInvoices,
	useBillingMetrics,
	useBillingRollup,
} from "@/features/staff/billing/api";
import {
	StageFunnelBar,
	type StageFunnelItem,
	StatStrip,
	type StatStripItem,
	TrendChart,
} from "@/features/staff/charts";
import overviewClasses from "@/features/staff/overview/overview.module.css";
import {
	type PartnerCommissionRow,
	usePartnerCommissions,
	useUpdateCommissionEntry,
} from "@/features/staff/partners/api";
import {
	billingRecordPath,
	useWorkflowTab,
} from "@/features/staff/shell/recordNavigation";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";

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

function capitalize(raw: string): string {
	return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw;
}

function collectionRate(pt: BillingMonthlySeriesPoint): number | null {
	return pt.invoiced_eur > 0
		? (pt.collected_eur / pt.invoiced_eur) * 100
		: null;
}

const INVOICE_CHANNEL_LABELS: Readonly<Record<BillingInvoiceChannel, string>> =
	{
		bank_transfer: "Bank transfer",
		managed: "Managed",
		mollie: "Mollie",
		other: "Other",
		peppol: "Peppol",
	};

const INVOICE_STATUS_LABELS: Readonly<Record<BillingInvoiceStatus, string>> = {
	draft: "Draft",
	open: "Open",
	overdue: "Overdue",
	paid: "Paid",
	void: "Void",
};

function formatCommissionStatus(status: string): string {
	switch (status.toLowerCase()) {
		case "accrued":
			return t`Accrued`;
		case "approved":
			return t`Approved`;
		case "paid":
			return t`Paid`;
		default:
			return status.charAt(0).toUpperCase() + status.slice(1);
	}
}

function formatEur(value: number | null | undefined): string {
	if (value == null) return "-";
	return new Intl.NumberFormat("en-GB", {
		currency: "EUR",
		maximumFractionDigits: 0,
		style: "currency",
	}).format(Math.round(value));
}

function formatEurFromCents(cents: number | null | undefined): string {
	if (cents == null) return "-";
	return new Intl.NumberFormat("en-GB", {
		currency: "EUR",
		maximumFractionDigits: 2,
		minimumFractionDigits: 2,
		style: "currency",
	}).format(cents / 100);
}

const MS_PER_DAY = 86_400_000;

type AgingBucketKey = "current" | "1-30" | "31-60" | "60+";

const AGING_BUCKET_ORDER: ReadonlyArray<AgingBucketKey> = [
	"current",
	"1-30",
	"31-60",
	"60+",
];

function formatAgingBucketLabel(key: AgingBucketKey): string {
	switch (key) {
		case "current":
			return t`Current`;
		case "1-30":
			return t`1-30d overdue`;
		case "31-60":
			return t`31-60d overdue`;
		case "60+":
			return t`60+d overdue`;
	}
}

function resolveInvoiceOverdueDays(inv: BillingInvoiceRow): number {
	if (inv.days_overdue > 0) return inv.days_overdue;
	if (inv.due_at) {
		const dueTs = Date.parse(inv.due_at);
		if (!Number.isNaN(dueTs)) {
			const elapsed = Math.floor((Date.now() - dueTs) / MS_PER_DAY);
			if (elapsed > 0) return elapsed;
		}
	}
	return inv.status === "overdue" ? 1 : 0;
}

function resolveAgingBucket(inv: BillingInvoiceRow): AgingBucketKey {
	const days = resolveInvoiceOverdueDays(inv);
	if (days <= 0) return "current";
	if (days <= 30) return "1-30";
	if (days <= 60) return "31-60";
	return "60+";
}

function formatMonthShort(monthKey: string): string {
	const match = /^(\d{4})-(\d{2})/.exec(monthKey);
	if (!match) return monthKey;
	const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
	return date.toLocaleDateString("en-GB", {
		month: "short",
		timeZone: "UTC",
		year: "2-digit",
	});
}

interface TierSummaryRow {
	tier: string;
	accounts: number;
	seats: number;
	baseEur: number;
	forecastEur: number;
}

export function AccountingWorkflowView() {
	const { read, write, automations } = useStaffPermissions();
	const partners = read("staff:partners");
	const approve = write("staff:partners");
	const accounts = read("staff:accounts");
	const { activeTab, setActiveTab, params, change } = useWorkflowTab(
		"invoices",
		"mrr",
		"revenue",
		partners && "commissions",
		automations && "automations",
	);
	const agingFilter =
		AGING_BUCKET_ORDER.find((key) => key === params.get("age")) ?? null;
	const rollupQuery = useBillingRollup(0);
	const metricsQuery = useBillingMetrics({ months: 12 });
	const invoicesQuery = useBillingInvoices();
	const commissionsQuery = usePartnerCommissions(undefined, partners);
	const updateCommission = useUpdateCommissionEntry();
	const navigate = useI18nNavigate();

	const rollup = rollupQuery.data;
	const monthlySeries = metricsQuery.data?.monthly_series ?? [];

	const tierSummary = useMemo<TierSummaryRow[]>(() => {
		const accounts = rollup?.accounts ?? [];
		const map = new Map<string, TierSummaryRow>();
		for (const account of accounts) {
			const tier = account.tier || "free";
			const existing = map.get(tier) ?? {
				accounts: 0,
				baseEur: 0,
				forecastEur: 0,
				seats: 0,
				tier,
			};
			existing.accounts += 1;
			existing.seats += account.seat_count ?? 0;
			existing.baseEur += account.base_price_eur ?? 0;
			existing.forecastEur += account.total_forecast_eur ?? 0;
			map.set(tier, existing);
		}
		return Array.from(map.values()).sort(
			(a, b) => b.forecastEur - a.forecastEur,
		);
	}, [rollup]);

	const openOrOverdueInvoices = useMemo<BillingInvoiceRow[]>(() => {
		const invoices = invoicesQuery.data?.invoices ?? [];
		return invoices
			.filter((inv) => inv.status === "overdue" || inv.status === "open")
			.sort((a, b) => {
				if (a.status !== b.status) {
					return a.status === "overdue" ? -1 : 1;
				}
				return b.days_overdue - a.days_overdue;
			});
	}, [invoicesQuery.data]);

	const filteredOpenOrOverdueInvoices = useMemo<BillingInvoiceRow[]>(() => {
		if (!agingFilter) return openOrOverdueInvoices;
		return openOrOverdueInvoices.filter(
			(inv) => resolveAgingBucket(inv) === agingFilter,
		);
	}, [openOrOverdueInvoices, agingFilter]);

	const invoicedVsCollectedData = useMemo(() => {
		if (monthlySeries.length > 0) {
			return monthlySeries.map((pt) => ({
				collected: Math.round(pt.collected_eur),
				invoiced: Math.round(pt.invoiced_eur),
				label: formatMonthShort(pt.month),
				month: pt.month,
			}));
		}
		const invoices = invoicesQuery.data?.invoices ?? [];
		const byMonth = new Map<string, { invoiced: number; collected: number }>();
		for (const inv of invoices) {
			if (inv.status === "void" || inv.status === "draft") continue;
			const dateIso = inv.issued_at ?? inv.due_at;
			if (!dateIso) continue;
			const ts = Date.parse(dateIso);
			if (Number.isNaN(ts)) continue;
			const d = new Date(ts);
			const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
			const entry = byMonth.get(key) ?? { collected: 0, invoiced: 0 };
			entry.invoiced += inv.amount_eur;
			if (inv.status === "paid") entry.collected += inv.amount_eur;
			byMonth.set(key, entry);
		}
		return Array.from(byMonth.entries())
			.sort(([a], [b]) => a.localeCompare(b))
			.slice(-12)
			.map(([month, totals]) => ({
				collected: Math.round(totals.collected),
				invoiced: Math.round(totals.invoiced),
				label: formatMonthShort(month),
				month,
			}));
	}, [monthlySeries, invoicesQuery.data]);

	const collectionSubtitle = useMemo(() => {
		let totalInvoiced = 0;
		let totalCollected = 0;
		for (const pt of invoicedVsCollectedData) {
			totalInvoiced += pt.invoiced;
			totalCollected += pt.collected;
		}
		if (totalInvoiced <= 0) {
			return t`Monthly invoiced vs collected revenue`;
		}
		const pct = Math.round((totalCollected / totalInvoiced) * 100);
		return t`${pct}% collected (${formatEur(totalCollected)} of ${formatEur(totalInvoiced)})`;
	}, [invoicedVsCollectedData]);

	const agingFunnelItems = useMemo<StageFunnelItem[]>(() => {
		if (openOrOverdueInvoices.length === 0) return [];
		const buckets: Record<
			AgingBucketKey,
			{ count: number; amountEur: number }
		> = {
			"1-30": { amountEur: 0, count: 0 },
			"31-60": { amountEur: 0, count: 0 },
			"60+": { amountEur: 0, count: 0 },
			current: { amountEur: 0, count: 0 },
		};
		for (const inv of openOrOverdueInvoices) {
			const bucket = resolveAgingBucket(inv);
			buckets[bucket].count += 1;
			buckets[bucket].amountEur += inv.amount_eur;
		}
		return AGING_BUCKET_ORDER.map((key) => {
			const stats = buckets[key];
			const tone =
				key === "current" ? "primary" : key === "1-30" ? "default" : "danger";
			return {
				active: agingFilter === key,
				count: stats.count,
				key,
				label: formatAgingBucketLabel(key),
				onClick: () => {
					change({ age: agingFilter === key ? null : key, tab: null });
				},
				tone,
				valueLabel:
					stats.amountEur > 0 ? formatEur(stats.amountEur) : undefined,
			};
		});
	}, [openOrOverdueInvoices, agingFilter, change]);

	const overdueCount = useMemo(
		() => openOrOverdueInvoices.filter((i) => i.status === "overdue").length,
		[openOrOverdueInvoices],
	);

	const pendingCommissions = useMemo<PartnerCommissionRow[]>(() => {
		const list = partners ? (commissionsQuery.data ?? []) : [];
		return list
			.filter((c) => c.status === "accrued" || c.status === "approved")
			.sort((a, b) => b.commission_cents - a.commission_cents);
	}, [commissionsQuery.data, partners]);

	const pendingCommissionCents = useMemo(
		() => pendingCommissions.reduce((sum, c) => sum + c.commission_cents, 0),
		[pendingCommissions],
	);

	const invoicesSummary = invoicesQuery.data?.summary;

	const statItems: StatStripItem[] = [
		{
			active: activeTab === "mrr",
			hint: t`Forecast ${formatEur(rollup?.total_forecast_eur ?? 0)}`,
			id: "mrr",
			label: t`Monthly recurring revenue`,
			onClick: () => setActiveTab("mrr"),
			tone: "positive",
			value: formatEur(rollup?.mrr_eur ?? 0),
		},
		{
			active: activeTab === "invoices",
			hint: t`${overdueCount} overdue (${formatEur(invoicesSummary?.overdue_eur ?? 0)})`,
			id: "open-invoices",
			label: t`Open & overdue invoices`,
			onClick: () => setActiveTab("invoices"),
			tone: overdueCount > 0 ? "danger" : "default",
			value: openOrOverdueInvoices.length,
		},
		{
			active: activeTab === "commissions",
			hint:
				pendingCommissions.length === 1
					? t`1 partner entry`
					: t`${pendingCommissions.length} partner entries`,
			id: "pending-commissions",
			label: t`Commissions awaiting payout`,
			onClick: () => setActiveTab("commissions"),
			tone: pendingCommissions.length > 0 ? "primary" : "default",
			value: formatEurFromCents(pendingCommissionCents),
		},
	];

	const openInvoice = useCallback(
		(row: BillingInvoiceRow) =>
			navigate(
				billingRecordPath({ invoiceId: row.id, workflow: "accounting" }),
			),
		[navigate],
	);
	const openCommission = useCallback(
		(row: PartnerCommissionRow) =>
			navigate(`/staff/partners/${row.partner_org_id}?workflow=accounting`),
		[navigate],
	);

	const invoiceColumns = useMemo<StaffColumnDef<BillingInvoiceRow>[]>(
		() => [
			{
				accessor: (inv) => inv.invoice_number || inv.reference || inv.id,
				id: "invoice",
				isPrimary: true,
				kind: "text",
				label: t`Invoice`,
				minWidth: 140,
				sortable: true,
				width: 170,
			},
			{
				accessor: (inv) => inv.org_name,
				groupable: true,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				render: (inv) =>
					accounts && inv.org_id
						? linkCell(`/staff/accounts/${inv.org_id}`, inv.org_name)
						: inv.org_name,
				sortable: true,
				width: 220,
			},
			{
				accessor: (inv) => inv.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{
						color: "red",
						label: INVOICE_STATUS_LABELS.overdue,
						value: "overdue",
					},
					{
						color: "primary",
						label: INVOICE_STATUS_LABELS.open,
						value: "open",
					},
				],
				width: 120,
			},
			{
				accessor: (inv) => inv.days_overdue,
				align: "right",
				id: "days_overdue",
				kind: "number",
				label: t`Days overdue`,
				sortable: true,
				width: 130,
			},
			{
				accessor: (inv) => inv.channel,
				groupable: true,
				id: "channel",
				kind: "select",
				label: t`Channel`,
				options: Object.entries(INVOICE_CHANNEL_LABELS).map(
					([value, label]) => ({ label, value }),
				),
				width: 140,
			},
			{
				accessor: (inv) => inv.due_at,
				deadline: true,
				id: "due",
				kind: "date",
				label: t`Due date`,
				sortable: true,
				width: 140,
			},
			{
				accessor: (inv) => inv.amount_eur,
				align: "right",
				id: "amount",
				kind: "currency_eur",
				label: t`Amount`,
				render: (inv) => formatInvoiceEur(inv.amount_eur),
				sortable: true,
				width: 130,
			},
		],
		[accounts],
	);

	const tierColumns = useMemo<StaffColumnDef<TierSummaryRow>[]>(
		() => [
			{
				accessor: (row) => capitalize(row.tier),
				id: "tier",
				isPrimary: true,
				kind: "text",
				label: t`Tier`,
				sortable: true,
				width: 160,
			},
			{
				accessor: (row) => row.accounts,
				align: "right",
				id: "accounts",
				kind: "number",
				label: t`Accounts`,
				sortable: true,
				width: 120,
			},
			{
				accessor: (row) => row.seats,
				align: "right",
				id: "seats",
				kind: "number",
				label: t`Seats`,
				sortable: true,
				width: 110,
			},
			{
				accessor: (row) => row.baseEur,
				align: "right",
				id: "base",
				kind: "currency_eur",
				label: t`List base`,
				sortable: true,
				width: 140,
			},
			{
				accessor: (row) => row.forecastEur,
				align: "right",
				id: "forecast",
				kind: "currency_eur",
				label: t`Net forecast`,
				sortable: true,
				width: 150,
			},
		],
		[],
	);

	const revenueColumns = useMemo<StaffColumnDef<BillingMonthlySeriesPoint>[]>(
		() => [
			{
				accessor: (pt) => pt.month,
				id: "month",
				isPrimary: true,
				kind: "text",
				label: t`Month`,
				sortable: true,
				width: 140,
			},
			{
				accessor: (pt) => pt.invoiced_eur,
				align: "right",
				id: "invoiced",
				kind: "currency_eur",
				label: t`Invoiced`,
				render: (pt) => formatInvoiceEur(pt.invoiced_eur),
				sortable: true,
				width: 150,
			},
			{
				accessor: (pt) => pt.collected_eur,
				align: "right",
				id: "collected",
				kind: "currency_eur",
				label: t`Collected`,
				render: (pt) => formatInvoiceEur(pt.collected_eur),
				sortable: true,
				width: 150,
			},
			{
				accessor: (pt) => collectionRate(pt),
				align: "right",
				csvValue: (pt) => collectionRate(pt)?.toFixed(1),
				id: "rate",
				kind: "number",
				label: t`Collection rate`,
				render: (pt) => {
					const rate = collectionRate(pt);
					return rate === null ? "-" : `${rate.toFixed(1)}%`;
				},
				sortable: true,
				width: 150,
			},
		],
		[],
	);

	const commissionColumns = useMemo<StaffColumnDef<PartnerCommissionRow>[]>(
		() => [
			{
				accessor: (row) => row.partner_org_name,
				groupable: true,
				id: "partner",
				isPrimary: true,
				kind: "text",
				label: t`Partner`,
				minWidth: 140,
				sortable: true,
				width: 190,
			},
			{
				accessor: (row) => row.client_org_name ?? row.client_org_id ?? "",
				id: "client",
				kind: "text",
				label: t`Client`,
				render: (row) =>
					accounts && row.client_org_id
						? linkCell(
								`/staff/accounts/${row.client_org_id}`,
								row.client_org_name ?? row.client_org_id,
							)
						: (row.client_org_name ?? "-"),
				sortable: true,
				width: 190,
			},
			{
				accessor: (row) => row.description,
				id: "description",
				kind: "text",
				label: t`Description`,
				width: 220,
			},
			{
				accessor: (row) => row.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: [
					{
						color: "limeYellow",
						label: formatCommissionStatus("accrued"),
						value: "accrued",
					},
					{
						color: "green",
						label: formatCommissionStatus("approved"),
						value: "approved",
					},
				],
				width: 120,
			},
			{
				accessor: (row) => row.rate_bps / 100,
				align: "right",
				id: "rate",
				kind: "number",
				label: t`Rate`,
				render: (row) => `${(row.rate_bps / 100).toFixed(1)}%`,
				sortable: true,
				width: 100,
			},
			{
				accessor: (row) => row.commission_cents / 100,
				align: "right",
				id: "commission",
				kind: "currency_eur",
				label: t`Commission`,
				render: (row) => formatEurFromCents(row.commission_cents),
				sortable: true,
				width: 140,
			},
			{
				accessor: () => null,
				csvValue: () => null,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Action`,
				render: (row) =>
					row.status === "accrued" && approve ? (
						<Button
							size="compact-xs"
							variant="outline"
							leftSection={<Check size={16} />}
							style={{ flexShrink: 0, whiteSpace: "nowrap" }}
							loading={
								updateCommission.isPending &&
								updateCommission.variables?.id === row.id
							}
							onClick={(event) => {
								event.stopPropagation();
								updateCommission.mutate(
									{ id: row.id, status: "approved" },
									{
										onError: (error) => notifyError(error),
										onSuccess: () =>
											toast.success(t`Commission approved for payout.`),
									},
								);
							}}
						>
							<Trans>Approve</Trans>
						</Button>
					) : (
						<Button
							component={I18nLink}
							to={`/staff/partners/${row.partner_org_id}?workflow=accounting`}
							size="compact-xs"
							variant="subtle"
							style={{ flexShrink: 0, whiteSpace: "nowrap" }}
							onClick={(event) => event.stopPropagation()}
						>
							<Trans>Record payout</Trans>
						</Button>
					),
				resizable: false,
				width: 150,
			},
		],
		[updateCommission, approve, accounts],
	);

	return (
		<Stack gap="md" data-testid="accounting-workflow-view">
			{(invoicesQuery.isError ||
				rollupQuery.isError ||
				metricsQuery.isError ||
				(partners && commissionsQuery.isError)) && (
				<Alert color="red" role="alert">
					<Stack gap="xs" align="start">
						{invoicesQuery.isError && (
							<Trans>Invoices and receivables are unavailable.</Trans>
						)}
						{rollupQuery.isError && (
							<Trans>The billing summary is unavailable.</Trans>
						)}
						{metricsQuery.isError && (
							<Trans>Monthly revenue is unavailable.</Trans>
						)}
						{partners && commissionsQuery.isError && (
							<Trans>Could not load partner commissions.</Trans>
						)}
						<Button
							variant="default"
							size="xs"
							onClick={() => {
								for (const q of [
									invoicesQuery,
									rollupQuery,
									metricsQuery,
									partners ? commissionsQuery : null,
								])
									if (q?.isError) void q.refetch();
							}}
						>
							<Trans>Try again</Trans>
						</Button>
					</Stack>
				</Alert>
			)}
			<StatStrip
				items={statItems.filter((item) =>
					item.id === "mrr"
						? rollupQuery.isSuccess
						: item.id === "pending-commissions"
							? partners && commissionsQuery.isSuccess
							: invoicesQuery.isSuccess,
				)}
				ariaLabel={t`Accounting workflow summary`}
			/>

			<div className={overviewClasses.analyticsGrid}>
				<div className={overviewClasses.analyticsCell}>
					{metricsQuery.isError ||
					invoicesQuery.isError ? null : metricsQuery.isLoading ||
						invoicesQuery.isLoading ? (
						<Skeleton h={220} />
					) : (
						<TrendChart
							title={t`Invoiced vs. collected`}
							subtitle={collectionSubtitle}
							data={invoicedVsCollectedData}
							xKey="label"
							kind="bar"
							format="currency_eur"
							height={220}
							emptyMessage={t`No monthly billing history recorded yet`}
							series={[
								{ key: "invoiced", label: t`Invoiced`, tone: "primary" },
								{ key: "collected", label: t`Collected`, tone: "positive" },
							]}
						/>
					)}
				</div>

				<div className={overviewClasses.analyticsCell}>
					{invoicesQuery.isError ? null : invoicesQuery.isLoading ? (
						<Skeleton h={220} />
					) : (
						<StageFunnelBar
							title={t`Receivables aging`}
							items={agingFunnelItems}
							emptyMessage={t`No open or overdue receivables right now`}
						/>
					)}
				</div>
			</div>

			<Tabs
				value={activeTab}
				onChange={(val) => setActiveTab(val ?? "invoices")}
				keepMounted={false}
			>
				<Tabs.List style={{ flexWrap: "wrap", rowGap: 4 }}>
					<Tabs.Tab value="invoices" style={{ whiteSpace: "nowrap" }}>
						<Trans>Open & overdue invoices</Trans>{" "}
						{invoicesQuery.isSuccess && `(${openOrOverdueInvoices.length})`}
					</Tabs.Tab>
					<Tabs.Tab value="mrr" style={{ whiteSpace: "nowrap" }}>
						<Trans>MRR & usage summary</Trans>
					</Tabs.Tab>
					<Tabs.Tab value="revenue" style={{ whiteSpace: "nowrap" }}>
						<Trans>Monthly revenue</Trans>
					</Tabs.Tab>
					{partners && (
						<Tabs.Tab value="commissions" style={{ whiteSpace: "nowrap" }}>
							<Trans>Partner commissions</Trans>{" "}
							{commissionsQuery.isSuccess && `(${pendingCommissions.length})`}
						</Tabs.Tab>
					)}
					{automations && (
						<Tabs.Tab value="automations" style={{ whiteSpace: "nowrap" }}>
							<Trans>Automations</Trans>
						</Tabs.Tab>
					)}
				</Tabs.List>

				<Tabs.Panel value="invoices" pt="md">
					{!invoicesQuery.isError && (
						<Stack gap="sm">
							<Group justify="space-between" align="center" wrap="wrap">
								<Group gap="sm" align="center" wrap="wrap">
									<Text size="sm" c="dimmed">
										{agingFilter
											? t`Filtered by aging band: ${formatAgingBucketLabel(agingFilter)} (${filteredOpenOrOverdueInvoices.length})`
											: t`Unpaid invoices ordered by overdue status and age.`}
									</Text>
									{agingFilter && (
										<Button
											size="compact-xs"
											variant="subtle"
											onClick={() => change({ age: null })}
										>
											<Trans>Clear filter</Trans>
										</Button>
									)}
								</Group>
								<Button
									component={I18nLink}
									to="/staff/invoices?workflow=accounting"
									size="xs"
									variant="outline"
									rightSection={<ArrowSquareOut size={16} />}
								>
									<Trans>Full invoice ledger</Trans>
								</Button>
							</Group>

							<StaffDataView
								objectKey="accounting_invoice"
								urlNamespace="accounting_invoices"
								rows={filteredOpenOrOverdueInvoices}
								columns={invoiceColumns}
								getRowId={(inv) => inv.id}
								enableRemoteViews={false}
								availableLayouts={["table"]}
								defaultState={{ aggregations: { amount: "sum" } }}
								csvFilename="open-overdue-invoices"
								isLoading={invoicesQuery.isLoading}
								onRowClick={openInvoice}
								onOpenFull={openInvoice}
								searchPlaceholder={t`Search invoices or organisations`}
								emptyTitle={
									agingFilter
										? t`No open or overdue invoices in this aging band`
										: t`No open or overdue invoices right now`
								}
								emptyDescription={t`Unpaid invoices appear here until they are paid.`}
							/>
						</Stack>
					)}
				</Tabs.Panel>

				<Tabs.Panel value="mrr" pt="md">
					{!rollupQuery.isError && (
						<Stack gap="sm">
							<Group justify="space-between" align="center" wrap="wrap">
								<Text size="sm" c="dimmed">
									<Trans>
										Current billing cycle recurring revenue, seats, and usage
										overage forecast by tier.
									</Trans>
								</Text>
								<Button
									component={I18nLink}
									to="/staff/subscriptions?workflow=accounting"
									size="xs"
									variant="outline"
									rightSection={<ArrowSquareOut size={16} />}
								>
									<Trans>All subscriptions</Trans>
								</Button>
							</Group>

							<StaffDataView
								objectKey="accounting_tier"
								urlNamespace="accounting_tiers"
								rows={tierSummary}
								columns={tierColumns}
								getRowId={(row) => row.tier}
								enableRemoteViews={false}
								availableLayouts={["table"]}
								defaultState={{
									aggregations: {
										accounts: "sum",
										base: "sum",
										forecast: "sum",
										seats: "sum",
									},
								}}
								csvFilename="mrr-by-tier"
								isLoading={rollupQuery.isLoading}
								searchPlaceholder={t`Search tiers`}
								emptyTitle={t`No billing rollup data available for this cycle`}
								emptyDescription={t`Tiers appear here once accounts are billed.`}
							/>
						</Stack>
					)}
				</Tabs.Panel>

				<Tabs.Panel value="revenue" pt="md">
					{!metricsQuery.isError && (
						<Stack gap="sm">
							<Group justify="space-between" align="center" wrap="wrap">
								<Text size="sm" c="dimmed">
									<Trans>
										Monthly invoiced vs collected revenue for close-of-month
										reconciliation.
									</Trans>
								</Text>
							</Group>

							<StaffDataView
								objectKey="accounting_revenue"
								urlNamespace="accounting_revenue"
								rows={monthlySeries}
								columns={revenueColumns}
								getRowId={(pt) => pt.month}
								enableRemoteViews={false}
								availableLayouts={["table"]}
								defaultState={{
									aggregations: { collected: "sum", invoiced: "sum" },
								}}
								csvFilename="monthly-revenue-summary"
								isLoading={metricsQuery.isLoading}
								searchPlaceholder={t`Search months`}
								emptyTitle={t`No monthly billing history recorded yet`}
								emptyDescription={t`Months appear here once invoices are issued.`}
							/>
						</Stack>
					)}
				</Tabs.Panel>

				{partners && (
					<Tabs.Panel value="commissions" pt="md">
						{!commissionsQuery.isError && (
							<Stack gap="sm">
								<Group justify="space-between" align="center" wrap="wrap">
									<Text size="sm" c="dimmed">
										<Trans>
											Accrued and approved partner commissions awaiting
											settlement.
										</Trans>
									</Text>
									<Button
										component={I18nLink}
										to="/staff/partners?workflow=accounting"
										size="xs"
										variant="outline"
										rightSection={<ArrowSquareOut size={16} />}
									>
										<Trans>All partnerships</Trans>
									</Button>
								</Group>

								<StaffDataView
									objectKey="accounting_commission"
									urlNamespace="accounting_commissions"
									rows={pendingCommissions}
									columns={commissionColumns}
									getRowId={(row) => row.id}
									enableRemoteViews={false}
									availableLayouts={["table"]}
									defaultState={{ aggregations: { commission: "sum" } }}
									csvFilename="partner-commissions"
									isLoading={commissionsQuery.isLoading}
									onRowClick={openCommission}
									onOpenFull={openCommission}
									searchPlaceholder={t`Search partners, clients, or descriptions`}
									emptyTitle={t`No partner commissions awaiting approval or payout`}
									emptyDescription={t`Accrued and approved commissions appear here until they are paid.`}
								/>
							</Stack>
						)}
					</Tabs.Panel>
				)}
				{automations && (
					<Tabs.Panel value="automations" pt="md">
						<WorkflowAutomationsSection domain="accounting" />
					</Tabs.Panel>
				)}
			</Tabs>
		</Stack>
	);
}
