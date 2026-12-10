import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Button, Group, Stack, Text } from "@mantine/core";
import { ArrowSquareOut } from "@phosphor-icons/react";
import { useMemo } from "react";
import { useNavigate } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { StaffPageHeader } from "@/features/staff/shell";
import {
	type TicketPriority,
	useTicketsMetaBatch,
} from "@/features/staff/support-enhancements/api";
import {
	DateCell,
	EmptyCell,
	type SavedViewPreset,
	SelectCell,
	type SelectOption,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import type { TicketCategory, TicketStatus } from "@/features/support/api";
import { type InboxListRow, useInbox } from "@/features/support/staff/api";
import { useLanguage } from "@/hooks/useLanguage";

export interface TicketsObjectPageProps {
	readonly embedded?: boolean;
}

interface TicketObjectRow extends InboxListRow {
	effective_category: TicketCategory | null;
	priority: TicketPriority;
	requester_display: string | null;
}

const PRIORITY_OPTIONS: SelectOption[] = [
	{ color: "red", label: "Urgent", value: "urgent" },
	{ color: "limeYellow", label: "High", value: "high" },
	{ color: "primary", label: "Normal", value: "normal" },
	{ color: "gray", label: "Low", value: "low" },
];

const STATUS_OPTIONS: SelectOption[] = [
	{
		color: "limeYellow",
		label: "Waiting on dembrane",
		value: "waiting_on_dembrane",
	},
	{
		color: "primary",
		label: "Waiting on customer",
		value: "waiting_on_customer",
	},
	{ color: "green", label: "Resolved", value: "resolved" },
];

const CATEGORY_OPTIONS: SelectOption[] = [
	{ color: "red", label: "Problem", value: "problem" },
	{ color: "primary", label: "Question", value: "question" },
	{ color: "limeYellow", label: "Billing", value: "billing" },
	{ color: "gray", label: "Account access", value: "account_access" },
	{ color: "green", label: "Idea", value: "idea" },
];

export function TicketsObjectPage({
	embedded = false,
}: TicketsObjectPageProps) {
	const navigate = useNavigate();
	const { language: currentLanguage } = useLanguage();
	const inboxQuery = useInbox({
		category: "",
		org: "",
		q: "",
		queue: "all",
	});

	const rawTickets = inboxQuery.data?.tickets ?? [];
	const ticketIds = useMemo(
		() => rawTickets.map((ticket) => ticket.id),
		[rawTickets],
	);
	const metaBatchQuery = useTicketsMetaBatch(ticketIds, ticketIds.length > 0);
	const metaById = metaBatchQuery.data ?? {};

	const rows = useMemo<TicketObjectRow[]>(
		() =>
			rawTickets.map((ticket) => ({
				...ticket,
				effective_category: ticket.category ?? ticket.suggested_category,
				priority: metaById[ticket.id]?.priority ?? "normal",
				requester_display: ticket.requester_name ?? ticket.requester_email,
			})),
		[rawTickets, metaById],
	);

	const presets = useMemo<SavedViewPreset[]>(
		() => [
			{ id: "all", name: t`All` },
			{
				filters: [
					{
						field: "status",
						operator: "eq",
						value: "waiting_on_dembrane",
					},
				],
				id: "waiting_on_dembrane",
				name: t`Waiting on dembrane`,
			},
			{
				filters: [{ field: "assignee", operator: "is_empty" }],
				id: "unassigned",
				name: t`Unassigned`,
			},
			{
				filters: [{ field: "status", operator: "eq", value: "resolved" }],
				id: "resolved",
				name: t`Resolved`,
			},
		],
		[],
	);

	const columns = useMemo<StaffColumnDef<TicketObjectRow>[]>(
		() => [
			{
				accessor: (row) => row.number,
				align: "right",
				id: "number",
				kind: "number",
				label: t`Number`,
				minWidth: 116,
				render: (row) => (
					<Text
						size="xs"
						ff="monospace"
						style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
					>
						#{row.number}
					</Text>
				),
				width: 116,
			},
			{
				accessor: (row) => row.subject,
				id: "subject",
				isPrimary: true,
				kind: "text",
				label: t`Subject`,
				minWidth: 220,
				render: (row) => (
					<Text size="sm" truncate>
						{row.subject}
					</Text>
				),
				width: 280,
			},
			{
				accessor: (row) => row.org_name,
				id: "org_name",
				kind: "text",
				label: t`Organisation`,
				render: (row) =>
					row.org_name ? (
						<Text size="sm" truncate>
							{row.org_name}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 180,
			},
			{
				accessor: (row) => row.requester_display,
				id: "requester",
				kind: "text",
				label: t`Requester`,
				render: (row) =>
					row.requester_display ? (
						<Text size="sm" truncate>
							{row.requester_display}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 180,
			},
			{
				accessor: (row) => row.effective_category,
				groupable: true,
				id: "category",
				kind: "select",
				label: t`Category`,
				options: CATEGORY_OPTIONS,
				render: (row) => (
					<SelectCell
						value={row.effective_category}
						options={CATEGORY_OPTIONS}
					/>
				),
				width: 130,
			},
			{
				accessor: (row) => row.priority,
				groupable: true,
				id: "priority",
				kind: "select",
				label: t`Priority`,
				options: PRIORITY_OPTIONS,
				render: (row) => (
					<SelectCell value={row.priority} options={PRIORITY_OPTIONS} />
				),
				width: 110,
			},
			{
				accessor: (row) => row.status,
				groupable: true,
				id: "status",
				kind: "select",
				label: t`Status`,
				options: STATUS_OPTIONS,
				render: (row) => (
					<SelectCell
						value={row.status as TicketStatus}
						options={STATUS_OPTIONS}
					/>
				),
				width: 184,
			},
			{
				accessor: (row) => row.assignee_name,
				groupable: true,
				id: "assignee",
				kind: "text",
				label: t`Assignee`,
				render: (row) =>
					row.assignee_name ? (
						<Text size="sm" truncate>
							{row.assignee_name}
						</Text>
					) : (
						<EmptyCell />
					),
				width: 150,
			},
			{
				accessor: (row) => row.created_at,
				id: "created_at",
				kind: "date",
				label: t`Created`,
				render: (row) => <DateCell value={row.created_at} />,
				width: 130,
			},
			{
				accessor: (row) => row.id,
				filterable: false,
				hideable: false,
				id: "actions",
				kind: "text",
				label: t`Actions`,
				render: (row) => (
					<Button
						component={I18nLink}
						to={`/staff/support?ticket=${encodeURIComponent(row.id)}`}
						size="compact-xs"
						variant="subtle"
						rightSection={<ArrowSquareOut size={16} weight="light" />}
						onClick={(event) => event.stopPropagation()}
					>
						<Trans>Open</Trans>
					</Button>
				),
				sortable: false,
				width: 100,
			},
		],
		[],
	);

	const openTicket = (row: TicketObjectRow) => {
		navigate(
			`/${currentLanguage}/staff/support?ticket=${encodeURIComponent(row.id)}`,
		);
	};

	return (
		<Stack gap="lg">
			{!embedded ? (
				<StaffPageHeader
					title={t`Tickets`}
					description={t`Every customer support request and internal follow-up ticket in one filterable register.`}
				/>
			) : null}

			{inboxQuery.isError ? (
				<Alert color="red" variant="outline">
					<Trans>Could not load support tickets.</Trans>
				</Alert>
			) : null}

			<StaffDataView
				objectKey="ticket"
				urlNamespace={embedded ? "tickets" : undefined}
				rows={rows}
				columns={columns}
				getRowId={(row) => row.id}
				presets={presets}
				enableRemoteViews
				enableCustomFields
				isLoading={inboxQuery.isLoading}
				onRowClick={openTicket}
				onOpenFull={openTicket}
				openLabel={t`Open`}
				searchPlaceholder={t`Search tickets by number, subject, organisation, or requester`}
				csvFilename="tickets.csv"
				emptyTitle={t`No tickets yet`}
				emptyDescription={t`Customer and internal support tickets will appear here once opened.`}
			/>

			{inboxQuery.hasNextPage ? (
				<Group>
					<Button
						size="xs"
						variant="default"
						loading={inboxQuery.isFetchingNextPage}
						onClick={() => inboxQuery.fetchNextPage()}
					>
						<Trans>Load more tickets</Trans>
					</Button>
				</Group>
			) : null}
		</Stack>
	);
}
