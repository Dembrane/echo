import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Badge,
	Box,
	Button,
	Group,
	Select,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import {
	ArrowSquareOut,
	BellRinging,
	Check,
	CheckCircle,
	FileText,
	WarningCircle,
} from "@phosphor-icons/react";
import { type CSSProperties, useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "@/components/common/Toaster";
import { StatStrip, type StatStripItem } from "../charts";
import { SplitDrawer } from "../shell";
import {
	type BulkActionDef,
	type QuickFilterDef,
	type SavedViewPreset,
	type StaffBadgeColor,
	type StaffColumnDef,
	StaffDataView,
} from "../views";
import {
	type BillingInvoiceChannel,
	type BillingInvoiceRow,
	type BillingInvoiceStatus,
	type BillingInvoicesResponse,
	computeInvoicesSummary,
	formatInvoiceEur,
	isSafeHttpUrl,
	useBillingInvoices,
	useBillingRollup,
	useMarkInvoicePaid,
	useRemindInvoice,
} from "./api";

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

type InvoiceChannelGroup = "peppol_managed" | "mollie" | "other";

export interface LedgerInvoiceRecord extends BillingInvoiceRow {
	channel_group: InvoiceChannelGroup;
}

export interface InvoicesLedgerViewProps {
	data?: BillingInvoicesResponse | null;
	isLoading?: boolean;
	enableRemoteViews?: boolean;
	enableCustomFields?: boolean;
	locale?: string;
}

const STATUS_LABELS: Readonly<Record<BillingInvoiceStatus, string>> = {
	draft: "Draft",
	open: "Open",
	overdue: "Overdue",
	paid: "Paid",
	void: "Void",
};

const STATUS_COLORS: Readonly<Record<BillingInvoiceStatus, StaffBadgeColor>> = {
	draft: "gray",
	open: "primary",
	overdue: "red",
	paid: "green",
	void: "gray",
};

const CHANNEL_LABELS: Readonly<Record<BillingInvoiceChannel, string>> = {
	bank_transfer: "Bank transfer",
	managed: "Managed",
	mollie: "Mollie",
	other: "Other",
	peppol: "Peppol",
};

function resolveChannelGroup(
	channel: BillingInvoiceChannel,
): InvoiceChannelGroup {
	if (channel === "peppol" || channel === "managed") return "peppol_managed";
	if (channel === "mollie") return "mollie";
	return "other";
}

function formatDateCell(iso: string | null | undefined): string {
	if (!iso) return "-";
	return iso.slice(0, 10);
}

function resolveDocumentPath(invoice: BillingInvoiceRow): string | null {
	if (invoice.org_id && invoice.document_id) {
		return `/staff/accounts/${invoice.org_id}/documents/${invoice.document_id}`;
	}
	return null;
}

export function InvoicesLedgerView({
	data: externalData,
	isLoading: externalLoading,
	enableRemoteViews = true,
	enableCustomFields = false,
	locale = "en-GB",
}: InvoicesLedgerViewProps) {
	const shouldFetch = externalData === undefined;
	const [searchParams, setSearchParams] = useSearchParams();
	const channelParam = searchParams.get("channel") ?? undefined;
	const orgIdParam = searchParams.get("org_id") ?? undefined;
	const invoicesQuery = useBillingInvoices(
		channelParam || orgIdParam
			? {
					...(channelParam ? { channel: channelParam } : {}),
					...(orgIdParam ? { orgId: orgIdParam } : {}),
				}
			: undefined,
		{ enabled: shouldFetch },
	);
	const remindMutation = useRemindInvoice();
	const markPaidMutation = useMarkInvoicePaid();
	const rollupQuery = useBillingRollup(0, { enabled: shouldFetch });

	const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(
		null,
	);
	const [remindedIds, setRemindedIds] = useState<Set<string>>(() => new Set());
	const [remindedMeta, setRemindedMeta] = useState<
		ReadonlyMap<string, { reminded_at: string | null; reminder_count: number }>
	>(() => new Map());
	const [paidOverrides, setPaidOverrides] = useState<
		ReadonlyMap<string, string>
	>(() => new Map());
	const [remindingId, setRemindingId] = useState<string | null>(null);
	const [remindError, setRemindError] = useState<string | null>(null);
	const [remindNote, setRemindNote] = useState("");
	const [markPaidOpen, setMarkPaidOpen] = useState(false);
	const [paymentSource, setPaymentSource] = useState("bank-transfer");
	const [paymentReference, setPaymentReference] = useState("");
	const [markPaidError, setMarkPaidError] = useState<string | null>(null);

	const resolvedResponse = externalData ?? invoicesQuery.data ?? null;
	const isLoading = externalLoading ?? (shouldFetch && invoicesQuery.isLoading);

	const billingAccountByOrgId = useMemo(() => {
		const map = new Map<string, string>();
		for (const acc of rollupQuery.data?.accounts ?? []) {
			if (acc.org_id && acc.billing_account_id) {
				map.set(acc.org_id, acc.billing_account_id);
			}
		}
		return map;
	}, [rollupQuery.data?.accounts]);

	const rows = useMemo<LedgerInvoiceRecord[]>(
		() =>
			(resolvedResponse?.invoices ?? []).map((inv) => {
				const override = remindedMeta.get(inv.id);
				const paidAtOverride = paidOverrides.get(inv.id);
				return {
					...inv,
					...(override
						? {
								reminded_at: override.reminded_at ?? inv.reminded_at,
								reminder_count: Math.max(
									inv.reminder_count,
									override.reminder_count,
								),
							}
						: {}),
					...(paidAtOverride
						? {
								days_overdue: 0,
								paid_at: paidAtOverride,
								status: "paid" as const,
							}
						: {}),
					channel_group: resolveChannelGroup(inv.channel),
				};
			}),
		[resolvedResponse, remindedMeta, paidOverrides],
	);

	const summary = useMemo(
		() =>
			paidOverrides.size > 0
				? computeInvoicesSummary(rows)
				: (resolvedResponse?.summary ?? computeInvoicesSummary(rows)),
		[resolvedResponse, rows, paidOverrides],
	);

	const activeViewParam = searchParams.get("view") ?? "all";

	const applyPresetShortcut = useCallback(
		(presetId: "all" | "open" | "overdue" | "paid") => {
			const isSame = activeViewParam === presetId;
			const nextId = isSame ? "all" : presetId;
			setSearchParams(
				(prev) => {
					const next = new URLSearchParams(prev);
					next.delete("q");
					if (nextId === "all") {
						next.delete("view");
						next.delete("filters");
					} else {
						next.set("view", nextId);
						next.set(
							"filters",
							JSON.stringify([
								{ field: "status", operator: "eq", value: nextId },
							]),
						);
					}
					return next;
				},
				{ replace: true },
			);
		},
		[activeViewParam, setSearchParams],
	);

	const statItems = useMemo<StatStripItem[]>(
		() => [
			{
				active: activeViewParam === "open",
				hint: t`Unpaid receivables`,
				id: "open-eur",
				label: t`Open EUR`,
				onClick: () => applyPresetShortcut("open"),
				tone: "primary",
				value: formatInvoiceEur(summary.open_eur, locale),
			},
			{
				active: activeViewParam === "overdue",
				hint: t`Past payment terms`,
				id: "overdue-eur",
				label: t`Overdue EUR`,
				onClick: () => applyPresetShortcut("overdue"),
				tone: summary.overdue_eur > 0 ? "danger" : "default",
				value: formatInvoiceEur(summary.overdue_eur, locale),
			},
			{
				active: activeViewParam === "overdue",
				hint:
					summary.overdue_count > 0
						? t`Needs follow-up`
						: t`No overdue invoices`,
				id: "overdue-count",
				label: t`Overdue count`,
				onClick: () => applyPresetShortcut("overdue"),
				tone: summary.overdue_count > 0 ? "danger" : "default",
				value: summary.overdue_count.toLocaleString(locale),
			},
			{
				active: activeViewParam === "paid",
				hint: t`Settled last 30 days`,
				id: "paid-30d",
				label: t`Paid 30d`,
				onClick: () => applyPresetShortcut("paid"),
				tone: "positive",
				value: formatInvoiceEur(summary.paid_30d_eur, locale),
			},
		],
		[summary, activeViewParam, locale, applyPresetShortcut],
	);

	const presets = useMemo<SavedViewPreset[]>(() => {
		const openCount = rows.filter((r) => r.status === "open").length;
		const overdueCount = rows.filter((r) => r.status === "overdue").length;
		const paidCount = rows.filter((r) => r.status === "paid").length;
		const peppolManagedCount = rows.filter(
			(r) => r.channel_group === "peppol_managed",
		).length;
		const mollieCount = rows.filter((r) => r.channel_group === "mollie").length;

		return [
			{ badgeCount: rows.length, id: "all", name: t`All` },
			{
				badgeCount: openCount,
				filters: [{ field: "status", operator: "eq", value: "open" }],
				id: "open",
				name: t`Open`,
			},
			{
				badgeCount: overdueCount,
				filters: [{ field: "status", operator: "eq", value: "overdue" }],
				id: "overdue",
				name: t`Overdue`,
			},
			{
				badgeCount: paidCount,
				filters: [{ field: "status", operator: "eq", value: "paid" }],
				id: "paid",
				name: t`Paid`,
			},
			{
				badgeCount: peppolManagedCount,
				filters: [
					{
						field: "channel_group",
						operator: "eq",
						value: "peppol_managed",
					},
				],
				id: "peppol-managed",
				name: t`Peppol & managed`,
			},
			{
				badgeCount: mollieCount,
				filters: [{ field: "channel_group", operator: "eq", value: "mollie" }],
				id: "mollie",
				name: t`Mollie online`,
			},
		];
	}, [rows]);

	const handleSendReminder = useCallback(
		async (invoice: BillingInvoiceRow, note?: string) => {
			setRemindError(null);
			setRemindingId(invoice.id);
			try {
				const trimmedNote = note?.trim() || undefined;
				const res = await remindMutation.mutateAsync({
					invoiceId: invoice.id,
					...(trimmedNote ? { note: trimmedNote } : {}),
				});
				setRemindedIds((prev) => {
					const next = new Set(prev);
					next.add(invoice.id);
					return next;
				});
				setRemindedMeta((prev) => {
					const next = new Map(prev);
					next.set(invoice.id, {
						reminded_at: res.reminded_at ?? invoice.reminded_at,
						reminder_count: res.reminder_count ?? invoice.reminder_count + 1,
					});
					return next;
				});
				setRemindNote("");
			} catch (err) {
				setRemindError(
					err instanceof Error
						? err.message
						: t`Could not log invoice reminder.`,
				);
			} finally {
				setRemindingId(null);
			}
		},
		[remindMutation],
	);

	const handleMarkPaid = useCallback(
		async (invoice: LedgerInvoiceRecord) => {
			const billingAccountId =
				invoice.billing_account_id ??
				(invoice.org_id ? billingAccountByOrgId.get(invoice.org_id) : null) ??
				null;
			if (!billingAccountId) {
				setMarkPaidError(
					t`No linked billing account found for this invoice. Open the organisation card to reconcile payment.`,
				);
				return;
			}
			setMarkPaidError(null);
			try {
				await markPaidMutation.mutateAsync({
					amountEur: invoice.amount_eur > 0 ? invoice.amount_eur : undefined,
					billingAccountId,
					isEInvoice: invoice.channel === "peppol",
					paymentReference:
						paymentReference.trim() ||
						invoice.reference ||
						invoice.invoice_number ||
						undefined,
					paymentSource,
				});
				setPaidOverrides((prev) => {
					const next = new Map(prev);
					next.set(invoice.id, new Date().toISOString());
					return next;
				});
				setMarkPaidOpen(false);
				toast.success(t`Invoice marked as paid`);
			} catch (err) {
				setMarkPaidError(
					err instanceof Error
						? err.message
						: t`Could not mark invoice as paid.`,
				);
			}
		},
		[billingAccountByOrgId, markPaidMutation, paymentReference, paymentSource],
	);

	const handleBulkSendReminders = useCallback(
		async (selectedRows: LedgerInvoiceRecord[], clearSelection: () => void) => {
			const eligible = selectedRows.filter(
				(inv) => inv.status === "open" || inv.status === "overdue",
			);
			const skippedCount = selectedRows.length - eligible.length;

			if (eligible.length === 0) {
				toast.info(t`No open or overdue invoices selected.`);
				return;
			}

			setRemindError(null);
			const results = await Promise.allSettled(
				eligible.map((inv) =>
					remindMutation.mutateAsync({ invoiceId: inv.id }),
				),
			);

			const succeededIds: string[] = [];
			let failedCount = 0;

			results.forEach((result, index) => {
				if (result.status === "fulfilled") {
					succeededIds.push(eligible[index].id);
				} else {
					failedCount += 1;
				}
			});

			if (succeededIds.length > 0) {
				setRemindedIds((prev) => {
					const next = new Set(prev);
					for (const id of succeededIds) {
						next.add(id);
					}
					return next;
				});
			}

			const sentCount = succeededIds.length;
			if (failedCount === 0) {
				clearSelection();
				if (skippedCount > 0) {
					toast.success(
						sentCount === 1
							? t`Logged 1 reminder (${skippedCount} skipped).`
							: t`Logged ${sentCount} reminders (${skippedCount} skipped).`,
					);
				} else {
					toast.success(
						sentCount === 1
							? t`Logged 1 reminder.`
							: t`Logged ${sentCount} reminders.`,
					);
				}
			} else if (sentCount > 0) {
				clearSelection();
				toast.warning(
					skippedCount > 0
						? t`Logged ${sentCount} reminders, ${failedCount} failed (${skippedCount} skipped).`
						: t`Logged ${sentCount} reminders, ${failedCount} failed.`,
				);
			} else {
				const message =
					failedCount === 1
						? t`Failed to log 1 reminder.`
						: t`Failed to log ${failedCount} reminders.`;
				setRemindError(message);
				toast.error(message);
			}
		},
		[remindMutation],
	);

	const bulkActions = useMemo<BulkActionDef<LedgerInvoiceRecord>[]>(
		() => [
			{
				color: "primary",
				id: "log-reminders",
				label: t`Log reminders`,
				onExecute: (selectedRows, clearSelection) => {
					void handleBulkSendReminders(selectedRows, clearSelection);
				},
			},
		],
		[handleBulkSendReminders],
	);

	const columns = useMemo<StaffColumnDef<LedgerInvoiceRecord>[]>(
		() => [
			{
				accessor: (r) => r.invoice_number,
				aggregation: { kind: "count" },
				id: "invoice_number",
				isPrimary: true,
				kind: "text",
				label: t`Invoice`,
				render: (r) => (
					<Text size="sm" truncate style={TABULAR}>
						<b>{r.invoice_number}</b>
					</Text>
				),
				width: 160,
			},
			{
				accessor: (r) => r.reference || null,
				id: "reference",
				kind: "text",
				label: t`Reference`,
				width: 180,
			},
			{
				accessor: (r) => r.org_name,
				id: "org_name",
				kind: "text",
				label: t`Organisation`,
				render: (r) =>
					r.org_id ? (
						<Anchor
							component={Link}
							to={`/staff/accounts/${r.org_id}`}
							size="sm"
							c="primary"
							truncate
							display="block"
						>
							{r.org_name}
						</Anchor>
					) : (
						<Text size="sm" truncate>
							{r.org_name}
						</Text>
					),
				width: 220,
			},
			{
				accessor: (r) => r.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: Object.entries(STATUS_LABELS).map(([value, label]) => ({
					color: STATUS_COLORS[value as BillingInvoiceStatus],
					label,
					value,
				})),
			},
			{
				accessor: (r) => r.channel,
				groupable: true,
				id: "channel",
				kind: "select",
				label: t`Channel`,
				options: Object.entries(CHANNEL_LABELS).map(([value, label]) => ({
					label,
					value,
				})),
				width: 130,
			},
			{
				accessor: (r) => r.amount_eur,
				aggregation: { format: "currency", kind: "sum", label: t`Total` },
				align: "right",
				id: "amount_eur",
				kind: "currency_eur",
				label: t`Amount EUR`,
				render: (r) => (
					<Text size="sm" style={{ ...TABULAR, whiteSpace: "nowrap" }}>
						<b>{formatInvoiceEur(r.amount_eur, locale)}</b>
					</Text>
				),
				width: 148,
			},
			{
				accessor: (r) => r.issued_at,
				id: "issued_at",
				kind: "date",
				label: t`Issued`,
				render: (r) => (
					<Text
						size="xs"
						c="dimmed"
						style={{ ...TABULAR, whiteSpace: "nowrap" }}
					>
						{formatDateCell(r.issued_at)}
					</Text>
				),
				width: 120,
			},
			{
				accessor: (r) => r.due_at,
				id: "due_at",
				kind: "date",
				label: t`Due`,
				render: (r) => (
					<Text
						size="xs"
						c={r.days_overdue > 0 ? "red" : "dimmed"}
						style={{ ...TABULAR, whiteSpace: "nowrap" }}
					>
						{formatDateCell(r.due_at)}
					</Text>
				),
				width: 120,
			},
			{
				accessor: (r) => r.days_overdue,
				align: "right",
				id: "days_overdue",
				kind: "number",
				label: t`Days overdue`,
				render: (r) =>
					r.days_overdue > 0 ? (
						<Group gap={4} justify="flex-end" wrap="nowrap">
							<WarningCircle
								size={16}
								weight="light"
								color="var(--mantine-color-red-7)"
								aria-hidden
							/>
							<Badge variant="light" color="red" size="xs" style={TABULAR}>
								{t`${r.days_overdue}d overdue`}
							</Badge>
						</Group>
					) : (
						<Text size="xs" c="dimmed" style={TABULAR}>
							-
						</Text>
					),
				width: 135,
			},
			{
				accessor: (r) => r.id,
				align: "right",
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				minWidth: 240,
				render: (r) => {
					const canRemind = r.status === "open" || r.status === "overdue";
					const wasSent = remindedIds.has(r.id);
					const isPending = remindingId === r.id;
					const docPath = resolveDocumentPath(r);

					return (
						<Group
							gap="xs"
							justify="flex-end"
							wrap="nowrap"
							style={{ whiteSpace: "nowrap" }}
						>
							{canRemind && (
								<Button
									size="xs"
									radius={0}
									style={{ flexShrink: 0 }}
									color={wasSent ? "green" : undefined}
									loading={isPending}
									leftSection={
										wasSent ? (
											<Check size={16} weight="light" />
										) : (
											<BellRinging size={16} weight="light" />
										)
									}
									onClick={() => void handleSendReminder(r)}
								>
									{wasSent ? t`Reminder logged` : t`Log reminder`}
								</Button>
							)}
							{docPath ? (
								<Anchor component={Link} to={docPath} size="xs" c="primary">
									<Trans>Document</Trans>
								</Anchor>
							) : r.pdf_url ? (
								<Anchor
									href={r.pdf_url}
									target="_blank"
									rel="noreferrer"
									size="xs"
									c="primary"
								>
									<Trans>PDF</Trans>
								</Anchor>
							) : null}
						</Group>
					);
				},
				resizable: false,
				sortable: false,
				width: 240,
			},
			{
				accessor: (r) => r.channel_group,
				defaultHidden: true,
				id: "channel_group",
				kind: "select",
				label: t`Channel group`,
				options: [
					{ label: t`Peppol & managed`, value: "peppol_managed" },
					{ label: t`Mollie online`, value: "mollie" },
					{ label: t`Other`, value: "other" },
				],
			},
			{
				accessor: (r) => r.paid_at,
				defaultHidden: true,
				id: "paid_at",
				kind: "date",
				label: t`Paid at`,
			},
		],
		[remindedIds, remindingId, handleSendReminder, locale],
	);

	const quickFilters = useMemo<QuickFilterDef[]>(
		() => [
			{
				clauses: [
					{ field: "due_at", operator: "is_overdue" },
					{ field: "status", operator: "in", value: ["open", "overdue"] },
				],
				id: "overdue",
				label: t`Overdue`,
			},
			{
				clauses: [{ field: "due_at", operator: "in_next_days", value: 14 }],
				id: "due-14d",
				label: t`Due in 14 days`,
			},
			{
				clauses: [
					{ field: "status", operator: "in", value: ["open", "overdue"] },
				],
				id: "unpaid",
				label: t`Unpaid`,
			},
		],
		[],
	);

	const selectedIndex = useMemo(
		() =>
			selectedInvoiceId
				? rows.findIndex((r) => r.id === selectedInvoiceId)
				: -1,
		[rows, selectedInvoiceId],
	);
	const selectedInvoice = selectedIndex >= 0 ? rows[selectedIndex] : null;
	const selectedDocPath = selectedInvoice
		? resolveDocumentPath(selectedInvoice)
		: null;

	return (
		<Stack gap="lg">
			<StatStrip ariaLabel={t`Invoices ledger summary`} items={statItems} />

			{remindError && (
				<Box
					p="sm"
					style={{
						border: "1px solid var(--mantine-color-red-7)",
					}}
				>
					<Text size="xs" c="red">
						{remindError}
					</Text>
				</Box>
			)}

			<StaffDataView
				objectKey="invoice"
				rows={rows}
				columns={columns}
				getRowId={(r) => r.id}
				presets={presets}
				quickFilters={quickFilters}
				selectable
				bulkActions={bulkActions}
				enableRemoteViews={enableRemoteViews}
				enableCustomFields={enableCustomFields}
				enableCsvExport
				csvFilename="invoices-ledger.csv"
				searchPlaceholder={t`Search invoice number, organisation, or reference...`}
				isLoading={isLoading}
				emptyTitle={t`No invoices recorded`}
				emptyDescription={t`Invoices from managed billing, Peppol, and Mollie will appear here.`}
				onOpenPeek={(row) => {
					setSelectedInvoiceId(row.id);
					setMarkPaidOpen(false);
					setMarkPaidError(null);
					setRemindNote("");
					setPaymentReference(row.reference ?? row.invoice_number ?? "");
					setPaymentSource(
						row.channel === "peppol"
							? "peppol"
							: row.channel === "mollie"
								? "mollie"
								: "bank-transfer",
					);
				}}
			/>

			<SplitDrawer
				opened={Boolean(selectedInvoice)}
				onClose={() => {
					setSelectedInvoiceId(null);
					setMarkPaidOpen(false);
					setMarkPaidError(null);
				}}
				title={selectedInvoice?.invoice_number ?? ""}
				subtitle={
					selectedInvoice
						? `${selectedInvoice.org_name} · ${CHANNEL_LABELS[selectedInvoice.channel]}`
						: undefined
				}
				hasPrevious={selectedIndex > 0}
				hasNext={selectedIndex >= 0 && selectedIndex < rows.length - 1}
				onPrevious={
					selectedIndex > 0
						? () => {
								const prev = rows[selectedIndex - 1];
								setSelectedInvoiceId(prev.id);
								setMarkPaidOpen(false);
								setMarkPaidError(null);
								setRemindNote("");
								setPaymentReference(
									prev.reference ?? prev.invoice_number ?? "",
								);
							}
						: undefined
				}
				onNext={
					selectedIndex >= 0 && selectedIndex < rows.length - 1
						? () => {
								const next = rows[selectedIndex + 1];
								setSelectedInvoiceId(next.id);
								setMarkPaidOpen(false);
								setMarkPaidError(null);
								setRemindNote("");
								setPaymentReference(
									next.reference ?? next.invoice_number ?? "",
								);
							}
						: undefined
				}
				actions={
					selectedInvoice?.org_id ? (
						<Anchor
							component={Link}
							to={`/staff/accounts/${selectedInvoice.org_id}`}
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
				{selectedInvoice && (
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
										<Trans>Amount</Trans>
									</Text>
									<Text size="md" style={TABULAR}>
										<b>
											{formatInvoiceEur(selectedInvoice.amount_eur, locale)}
										</b>
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Status</Trans>
									</Text>
									<Badge
										variant="light"
										color={STATUS_COLORS[selectedInvoice.status] ?? "gray"}
										size="xs"
									>
										{STATUS_LABELS[selectedInvoice.status] ??
											selectedInvoice.status}
									</Badge>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Issued</Trans>
									</Text>
									<Text size="sm" style={TABULAR}>
										{formatDateCell(selectedInvoice.issued_at)}
									</Text>
								</Stack>
								<Stack gap={0}>
									<Text size="xs" c="dimmed">
										<Trans>Due</Trans>
									</Text>
									<Text
										size="sm"
										c={selectedInvoice.days_overdue > 0 ? "red" : undefined}
										style={TABULAR}
									>
										{formatDateCell(selectedInvoice.due_at)}
									</Text>
								</Stack>
								{selectedInvoice.paid_at && (
									<Stack gap={0}>
										<Text size="xs" c="dimmed">
											<Trans>Paid</Trans>
										</Text>
										<Text size="sm" style={TABULAR}>
											{formatDateCell(selectedInvoice.paid_at)}
										</Text>
									</Stack>
								)}
							</Group>
						</Box>

						{selectedInvoice.days_overdue > 0 && (
							<Box
								p="md"
								style={{
									border: "1px solid var(--mantine-color-red-7)",
								}}
							>
								<Group gap="xs" wrap="nowrap">
									<WarningCircle
										size={16}
										weight="light"
										color="var(--mantine-color-red-7)"
										aria-hidden
									/>
									<Text size="sm" c="red" style={TABULAR}>
										<b>
											<Trans>{selectedInvoice.days_overdue} days overdue</Trans>
										</b>
									</Text>
								</Group>
							</Box>
						)}

						<Stack gap="xs">
							<Text size="xs" c="dimmed">
								<Trans>Details</Trans>
							</Text>
							<Text size="sm">
								<Trans>
									Channel: <b>{CHANNEL_LABELS[selectedInvoice.channel]}</b>
								</Trans>
							</Text>
							{selectedInvoice.reference && (
								<Text size="sm">
									<Trans>
										Reference: <b>{selectedInvoice.reference}</b>
									</Trans>
								</Text>
							)}
							{selectedInvoice.exact_id && (
								<Text size="sm" style={TABULAR}>
									<Trans>
										Exact ID: <b>{selectedInvoice.exact_id}</b>
									</Trans>
								</Text>
							)}
							<Group gap="xs" align="center" wrap="wrap">
								<Text size="sm" c="dimmed" style={TABULAR}>
									{selectedInvoice.reminded_at
										? t`Reminders logged: ${selectedInvoice.reminder_count} (last on ${formatDateCell(selectedInvoice.reminded_at)})`
										: t`Reminders logged: ${selectedInvoice.reminder_count}`}
								</Text>
								{selectedInvoice.reminder_count > 0 && (
									<Badge variant="light" color="gray" size="xs" style={TABULAR}>
										{t`Reminded ${selectedInvoice.reminder_count}x`}
									</Badge>
								)}
							</Group>
						</Stack>

						{(selectedInvoice.status === "open" ||
							selectedInvoice.status === "overdue") && (
							<Stack gap="sm">
								<TextInput
									aria-label={t`Follow-up reminder note`}
									placeholder={t`Optional follow-up note for audit log...`}
									size="xs"
									value={remindNote}
									onChange={(e) => setRemindNote(e.currentTarget.value)}
								/>
								<Group gap="sm" wrap="wrap">
									<Button
										size="sm"
										variant="filled"
										loading={remindingId === selectedInvoice.id}
										leftSection={<BellRinging size={16} weight="light" />}
										onClick={() =>
											void handleSendReminder(selectedInvoice, remindNote)
										}
									>
										{remindedIds.has(selectedInvoice.id)
											? t`Reminder logged`
											: t`Log reminder`}
									</Button>
									<Button
										size="sm"
										variant="outline"
										color="green"
										leftSection={<CheckCircle size={16} weight="light" />}
										onClick={() => {
											setMarkPaidOpen((open) => !open);
											setMarkPaidError(null);
										}}
										data-testid="invoice-mark-paid-trigger"
									>
										<Trans>Mark paid</Trans>
									</Button>
								</Group>

								{markPaidOpen && (
									<Box
										p="sm"
										data-testid="invoice-mark-paid-panel"
										style={{ border: "1px solid var(--border-subtle)" }}
									>
										<Stack gap="sm">
											<Text size="sm">
												<b>
													<Trans>Record settled payment</Trans>
												</b>
											</Text>
											<Group gap="sm" grow wrap="wrap">
												<Select
													aria-label={t`Payment source`}
													label={t`Payment source`}
													size="xs"
													value={paymentSource}
													onChange={(v) => v && setPaymentSource(v)}
													allowDeselect={false}
													data={[
														{ label: t`Bank transfer`, value: "bank-transfer" },
														{ label: t`Peppol`, value: "peppol" },
														{ label: t`Mollie`, value: "mollie" },
														{ label: t`Other`, value: "other" },
													]}
												/>
												<TextInput
													aria-label={t`Payment reference`}
													label={t`Reference`}
													placeholder={t`Bank / Exact reference`}
													size="xs"
													value={paymentReference}
													onChange={(e) =>
														setPaymentReference(e.currentTarget.value)
													}
												/>
											</Group>
											{markPaidError && (
												<Alert color="red">
													<Text size="xs">{markPaidError}</Text>
												</Alert>
											)}
											<Group gap="xs">
												<Button
													size="xs"
													variant="filled"
													color="green"
													loading={markPaidMutation.isPending}
													onClick={() => void handleMarkPaid(selectedInvoice)}
													data-testid="invoice-mark-paid-confirm"
												>
													<Trans>Confirm mark paid</Trans>
												</Button>
												<Button
													size="xs"
													variant="subtle"
													color="gray"
													onClick={() => {
														setMarkPaidOpen(false);
														setMarkPaidError(null);
													}}
												>
													<Trans>Cancel</Trans>
												</Button>
											</Group>
										</Stack>
									</Box>
								)}
							</Stack>
						)}

						<Group gap="sm" wrap="wrap">
							{selectedDocPath && (
								<Button
									component={Link}
									to={selectedDocPath}
									size="sm"
									leftSection={<FileText size={16} weight="light" />}
								>
									<Trans>Open invoice document</Trans>
								</Button>
							)}
							{isSafeHttpUrl(selectedInvoice.pdf_url) && (
								<Button
									component="a"
									href={selectedInvoice.pdf_url.trim()}
									target="_blank"
									rel="noreferrer"
									size="sm"
									leftSection={<ArrowSquareOut size={16} weight="light" />}
								>
									<Trans>Download PDF</Trans>
								</Button>
							)}
							{isSafeHttpUrl(selectedInvoice.payment_url) && (
								<Button
									component="a"
									href={selectedInvoice.payment_url.trim()}
									target="_blank"
									rel="noreferrer"
									size="sm"
									leftSection={<ArrowSquareOut size={16} weight="light" />}
								>
									<Trans>Payment link</Trans>
								</Button>
							)}
						</Group>
					</Stack>
				)}
			</SplitDrawer>
		</Stack>
	);
}
