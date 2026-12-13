import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Stack, Text } from "@mantine/core";
import { ArrowSquareOut, Kanban } from "@phosphor-icons/react";
import { type CSSProperties, useCallback, useMemo } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import { StaffPageHeader } from "@/features/staff/shell";
import { LoadFailure } from "@/features/staff/shell/LoadFailure";
import {
	EmptyCell,
	type QuickFilterDef,
	type SavedViewPreset,
	SelectPill,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import {
	type CrmQuote,
	centsToEur,
	formatEurCents,
	formatShortDate,
	quoteStatusColor,
	quoteStatusLabel,
	resolveQuoteStatusGroup,
	useCrmQuotes,
} from "./api";

export interface QuotesPanelProps {
	quotes?: readonly CrmQuote[];
	enableRemoteViews?: boolean;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };
const CODE: CSSProperties = {
	...TABULAR,
	fontFamily: "var(--mantine-font-family-monospace)",
	overflow: "hidden",
	textOverflow: "ellipsis",
	whiteSpace: "nowrap",
};

export function QuotesPanel({
	quotes: providedQuotes,
	enableRemoteViews = true,
}: QuotesPanelProps = {}) {
	const navigate = useI18nNavigate();
	const quotesQuery = useCrmQuotes(undefined, providedQuotes === undefined);
	const rows = providedQuotes ?? quotesQuery.data ?? [];

	const openQuote = useCallback(
		(quote: CrmQuote) =>
			navigate(`/staff/accounts/${quote.org_id}/documents/${quote.id}`),
		[navigate],
	);

	const stats = useMemo<StatStripItem[]>(() => {
		let draftCount = 0;
		let awaitingCount = 0;
		let awaitingCents = 0;
		let signedCount = 0;
		let signedCents = 0;
		let totalCents = 0;

		for (const quote of rows) {
			const group = resolveQuoteStatusGroup(quote);
			const cents = quote.total_cents ?? 0;
			if (group === "draft" || group === "awaiting" || group === "signed")
				totalCents += cents;
			if (group === "draft") {
				draftCount += 1;
			} else if (group === "awaiting") {
				awaitingCount += 1;
				awaitingCents += cents;
			} else if (group === "signed") {
				signedCount += 1;
				signedCents += cents;
			}
		}

		return [
			{
				id: "quotes-total",
				label: t`Total quotes`,
				value: rows.length.toLocaleString("en-GB"),
			},
			{
				id: "quotes-draft",
				label: t`Draft`,
				value: draftCount.toLocaleString("en-GB"),
			},
			{
				hint: awaitingCents > 0 ? formatEurCents(awaitingCents) : undefined,
				id: "quotes-awaiting",
				label: t`Awaiting signature`,
				tone: "primary",
				value: awaitingCount.toLocaleString("en-GB"),
			},
			{
				hint: t`${signedCount} signed`,
				id: "quotes-signed-value",
				label: t`Signed value`,
				tone: "positive",
				value: formatEurCents(signedCents),
			},
			{
				id: "quotes-active-value",
				label: t`Active quote value`,
				value: formatEurCents(totalCents),
			},
		];
	}, [rows]);

	const presets = useMemo<readonly SavedViewPreset[]>(() => {
		const draftCount = rows.filter(
			(q) => resolveQuoteStatusGroup(q) === "draft",
		).length;
		const awaitingCount = rows.filter(
			(q) => resolveQuoteStatusGroup(q) === "awaiting",
		).length;
		const signedCount = rows.filter(
			(q) => resolveQuoteStatusGroup(q) === "signed",
		).length;
		const voidCount = rows.filter(
			(q) => resolveQuoteStatusGroup(q) === "void",
		).length;

		return [
			{ badgeCount: rows.length, id: "all", name: t`All quotes` },
			{
				badgeCount: draftCount,
				filters: [{ field: "status_group", operator: "eq", value: "draft" }],
				id: "draft",
				name: t`Draft`,
			},
			{
				badgeCount: awaitingCount,
				filters: [{ field: "status_group", operator: "eq", value: "awaiting" }],
				id: "awaiting",
				name: t`Sent / awaiting signature`,
			},
			{
				badgeCount: signedCount,
				filters: [{ field: "status_group", operator: "eq", value: "signed" }],
				id: "signed",
				name: t`Signed`,
			},
			{
				badgeCount: voidCount,
				filters: [{ field: "status_group", operator: "eq", value: "void" }],
				id: "void",
				name: t`Void`,
			},
		];
	}, [rows]);

	const quickFilters = useMemo<readonly QuickFilterDef[]>(
		() => [
			{
				clauses: [{ field: "status_group", operator: "eq", value: "awaiting" }],
				id: "needs-signature",
				label: t`Needs signature`,
			},
			{
				clauses: [
					{ field: "valid_until", operator: "in_next_days", value: 14 },
					{ field: "status_group", operator: "eq", value: "awaiting" },
				],
				id: "expiring-14d",
				label: t`Expiring in 14 days`,
			},
			{
				clauses: [{ field: "status_group", operator: "eq", value: "expired" }],
				id: "expired",
				label: t`Expired`,
			},
		],
		[],
	);

	const columns = useMemo<readonly StaffColumnDef<CrmQuote>[]>(
		() => [
			{
				accessor: (quote) => quote.title,
				aggregation: { kind: "count" },
				id: "title",
				isPrimary: true,
				kind: "text",
				label: t`Quote`,
				minWidth: 200,
				width: 240,
			},
			{
				accessor: (quote) => quote.reference ?? "",
				id: "reference",
				kind: "text",
				label: t`Number`,
				minWidth: 108,
				render: (quote) =>
					quote.reference ? (
						<Text size="xs" title={quote.reference} style={CODE}>
							{quote.reference}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 128,
			},
			{
				accessor: (quote) => quote.org_name ?? quote.org_id,
				id: "org_name",
				kind: "text",
				label: t`Organisation`,
				minWidth: 140,
				render: (quote) => {
					const label = quote.org_name ?? quote.org_id;
					return (
						<I18nLink
							to={`/staff/accounts/${quote.org_id}`}
							title={label}
							className="block truncate hover:underline"
						>
							{label}
						</I18nLink>
					);
				},
				width: 176,
			},
			{
				accessor: (quote) => quote.deal_name ?? "",
				id: "deal_name",
				kind: "text",
				label: t`Deal`,
				minWidth: 140,
				render: (quote) => {
					if (!quote.deal_id) {
						return <EmptyCell />;
					}
					const label = quote.deal_name ?? quote.deal_id;
					return (
						<I18nLink
							to={`/staff/deals/${quote.deal_id}`}
							title={label}
							className="block truncate hover:underline"
						>
							{label}
						</I18nLink>
					);
				},
				width: 176,
			},
			{
				accessor: (quote) => resolveQuoteStatusGroup(quote),
				groupable: true,
				id: "status_group",
				kind: "select",
				label: t`Status`,
				minWidth: 120,
				options: [
					{ color: "gray", label: t`Draft`, value: "draft" },
					{
						color: "primary",
						label: t`Sent / awaiting signature`,
						value: "awaiting",
					},
					{ color: "green", label: t`Signed`, value: "signed" },
					{ color: "red", label: t`Void`, value: "void" },
					{ color: "gray", label: t`Expired`, value: "expired" },
					{ color: "gray", label: t`Other`, value: "other" },
				],
				render: (quote) => (
					<SelectPill
						color={
							resolveQuoteStatusGroup(quote) === "expired"
								? "gray"
								: quoteStatusColor(quote.status)
						}
						label={
							resolveQuoteStatusGroup(quote) === "expired"
								? t`Expired`
								: quoteStatusLabel(quote.status)
						}
					/>
				),
				width: 150,
			},
			{
				accessor: (quote) =>
					quote.total_cents != null ? centsToEur(quote.total_cents) : null,
				aggregation: { format: "currency", kind: "sum" },
				align: "right",
				id: "total_eur",
				kind: "currency_eur",
				label: t`Value`,
				minWidth: 104,
				width: 128,
			},
			{
				accessor: (quote) => quote.template ?? "",
				groupable: true,
				id: "template",
				kind: "select",
				label: t`Template`,
				minWidth: 96,
				options: [
					{ label: t`Subscription`, value: "subscription" },
					{ label: t`Event`, value: "event" },
					{ label: t`Custom`, value: "custom" },
				],
				width: 116,
			},
			{
				accessor: (quote) => quote.valid_until ?? null,
				deadline: true,
				id: "valid_until",
				kind: "date",
				label: t`Valid until`,
				minWidth: 120,
				width: 148,
			},
			{
				accessor: (quote) => quote.sent_at ?? quote.created_at ?? null,
				id: "sent_at",
				kind: "date",
				label: t`Sent`,
				minWidth: 100,
				render: (quote) => (
					<Text size="xs" c="dimmed" style={TABULAR}>
						{formatShortDate(quote.sent_at)}
					</Text>
				),
				width: 116,
			},
			{
				accessor: (quote) => quote.signed_at ?? null,
				id: "signed_at",
				kind: "date",
				label: t`Signed`,
				minWidth: 100,
				render: (quote) => (
					<Text size="xs" c="dimmed" style={TABULAR}>
						{formatShortDate(quote.signed_at)}
					</Text>
				),
				width: 116,
			},
			{
				accessor: () => "",
				filterable: false,
				hideable: false,
				id: "open_document",
				kind: "text",
				label: t`Document`,
				minWidth: 104,
				render: (quote) => (
					<Button
						component={I18nLink}
						to={`/staff/accounts/${quote.org_id}/documents/${quote.id}`}
						size="xs"
						variant="subtle"
						style={{ flexShrink: 0, whiteSpace: "nowrap" }}
						rightSection={<ArrowSquareOut size={16} weight="light" />}
					>
						<Trans>Open</Trans>
					</Button>
				),
				resizable: false,
				sortable: false,
				width: 104,
			},
		],
		[],
	);

	if (providedQuotes === undefined && quotesQuery.isError) {
		return <LoadFailure retry={() => void quotesQuery.refetch()} />;
	}
	return (
		<Stack
			gap="lg"
			data-testid="quotes-panel"
			style={{ maxWidth: "100%", minWidth: 0 }}
		>
			<StaffPageHeader
				navId="quotes"
				actions={
					<Button
						component={I18nLink}
						to="/staff/deals"
						size="xs"
						variant="outline"
						leftSection={<Kanban size={16} weight="light" />}
					>
						<Trans>Open deals</Trans>
					</Button>
				}
			/>

			<StatStrip items={stats} ariaLabel={t`Quotes summary metrics`} />

			<StaffDataView
				objectKey="quote"
				rows={rows}
				columns={columns}
				getRowId={(quote) => quote.id}
				presets={presets}
				quickFilters={quickFilters}
				enableRemoteViews={enableRemoteViews}
				enableCsvExport
				csvFilename="quotes"
				searchPlaceholder={t`Search quotes, references, deals, or organisations...`}
				isLoading={quotesQuery.isLoading && providedQuotes === undefined}
				emptyTitle={t`No quotes found`}
				emptyDescription={t`Commercial offers drafted for accounts will appear here.`}
				onOpenPeek={openQuote}
				onOpenFull={openQuote}
			/>
		</Stack>
	);
}
