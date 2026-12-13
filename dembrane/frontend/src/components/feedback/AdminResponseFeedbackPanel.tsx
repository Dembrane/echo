import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Anchor,
	Badge,
	Box,
	Button,
	Drawer,
	Group,
	Pagination,
	Stack,
	Text,
	Title,
	Tooltip,
} from "@mantine/core";
import { DatePickerInput } from "@mantine/dates";
import {
	ArrowSquareOut,
	ArrowsClockwise,
	CaretLeft,
	CaretRight,
	ThumbsDown,
	ThumbsUp,
} from "@phosphor-icons/react";
import { endOfDay, formatDate, formatDistanceToNow } from "date-fns";
import type React from "react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { roles } from "@/colors";
import { ChatMessage } from "@/components/chat/ChatMessage";
import { I18nLink } from "@/components/common/i18nLink";
import { Markdown } from "@/components/common/Markdown";
import { StaffI18n } from "@/features/staff/i18n";
import { useStaffGrant } from "@/features/staff/shell/useStaffGrant";
import {
	FeedbackFollowUpBar,
	type FeedbackTriageState,
	useFeedbackTriageStates,
} from "@/features/staff/support-enhancements";
import {
	EmptyCell,
	evaluateFiltersAndSort,
	groupRows,
	parseViewUrlState,
	type QuickFilterDef,
	type SavedViewPreset,
	type SelectOption,
	SelectPill,
	type StaffColumnDef,
	StaffDataView,
} from "@/features/staff/views";
import {
	type AdminResponseFeedbackRow,
	type FeedbackRating,
	useAdminResponseFeedback,
} from "./hooks";
import { REASON_KEYS, type ReasonKey, reasonLabel } from "./reasons";

// Matches the server maximum (`le: 200` on GET /api/v2/feedback/responses/admin).
const PAGE_SIZE = 200;

type ChatMode = "overview" | "deep_dive" | "agentic";

const REASON_KEY_SET: ReadonlySet<string> = new Set(REASON_KEYS);

const humanizeTag = (raw: string): string => {
	const cleaned = raw.trim().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
	if (!cleaned) return "";
	return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
};

const formatReasonLabel = (key: string): string => {
	if (REASON_KEY_SET.has(key)) {
		return reasonLabel(key as ReasonKey);
	}
	return humanizeTag(key);
};

const chatModeLabel = (mode: string | null | undefined): string => {
	switch (mode) {
		case "overview":
			return t`Overview`;
		case "deep_dive":
			return t`Deep dive`;
		case "agentic":
			return t`Agentic`;
		default:
			return mode ? humanizeTag(mode) : "";
	}
};

const RatingIcon = ({ rating }: { rating: FeedbackRating }) =>
	rating === "up" ? (
		<ThumbsUp
			size={16}
			weight="light"
			color={roles.action}
			aria-hidden="true"
		/>
	) : (
		<ThumbsDown
			size={16}
			weight="light"
			color={roles.action}
			aria-hidden="true"
		/>
	);

export const AdminResponseFeedbackPanel = () => {
	const [page, setPage] = useState(1);
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [dateRange, setDateRange] = useState<[Date | null, Date | null]>([
		null,
		null,
	]);
	const [searchParams] = useSearchParams();

	const query = useAdminResponseFeedback({
		dateFrom: dateRange[0]?.toISOString(),
		dateTo: dateRange[1] ? endOfDay(dateRange[1]).toISOString() : undefined,
		limit: PAGE_SIZE,
		page,
	});
	const items = query.data?.items ?? [];
	const itemIds = useMemo(() => items.map((row) => row.id), [items]);
	const { data: triage } = useFeedbackTriageStates(itemIds);

	const total = query.data?.total ?? 0;
	const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
	const rangeEnd = Math.min(page * PAGE_SIZE, total);

	const ratingOptions = useMemo<SelectOption[]>(
		() => [
			{ color: "green", label: t`Thumbs up`, value: "up" },
			{ color: "red", label: t`Thumbs down`, value: "down" },
		],
		[],
	);

	const reasonOptions = useMemo<SelectOption[]>(() => {
		const seen = new Set<string>(REASON_KEYS);
		const options: SelectOption[] = REASON_KEYS.map((key) => ({
			color: "primary" as const,
			label: reasonLabel(key),
			value: key,
		}));
		for (const row of items) {
			for (const key of row.reasons) {
				if (!seen.has(key)) {
					seen.add(key);
					options.push({
						color: "primary" as const,
						label: formatReasonLabel(key),
						value: key,
					});
				}
			}
		}
		return options;
	}, [items]);

	const chatModeOptions = useMemo<SelectOption[]>(
		() => [
			{ color: "gray", label: t`Overview`, value: "overview" },
			{ color: "primary", label: t`Deep dive`, value: "deep_dive" },
			{ color: "limeYellow", label: t`Agentic`, value: "agentic" },
		],
		[],
	);

	const triageOptions = useMemo<SelectOption[]>(
		() => [
			{ color: "gray", label: t`Untriaged`, value: "untriaged" },
			{ color: "green", label: t`Reviewed`, value: "reviewed" },
			{ color: "primary", label: t`Ticket opened`, value: "ticket_opened" },
			{ color: "gray", label: t`Dismissed`, value: "dismissed" },
		],
		[],
	);

	const columns = useMemo<StaffColumnDef<AdminResponseFeedbackRow>[]>(
		() => [
			{
				accessor: (row) =>
					row.context.prompt?.trim() || row.response_snapshot?.trim() || "",
				aggregation: { kind: "count" },
				filterable: true,
				id: "message",
				isPrimary: true,
				kind: "text",
				label: t`Message`,
				minWidth: 200,
				sortable: true,
				width: 240,
			},
			{
				accessor: (row) => row.rating,
				filterable: true,
				groupable: true,
				id: "rating",
				kind: "select",
				label: t`Rating`,
				minWidth: 148,
				options: ratingOptions,
				render: (row) => (
					<Group gap="xs" wrap="nowrap">
						<RatingIcon rating={row.rating} />
						<Text size="xs" truncate>
							{row.rating === "up" ? t`Thumbs up` : t`Thumbs down`}
						</Text>
					</Group>
				),
				sortable: true,
				width: 148,
			},
			{
				accessor: (row) => row.reasons,
				csvValue: (row) => row.reasons.map(formatReasonLabel).join("; "),
				filterable: true,
				groupable: true,
				id: "reason",
				kind: "select",
				label: t`Reason`,
				minWidth: 160,
				options: reasonOptions,
				render: (row) => {
					const label = row.reasons.map(formatReasonLabel).join(", ");
					return label ? (
						<Text size="xs" truncate title={label}>
							{label}
						</Text>
					) : (
						<EmptyCell />
					);
				},
				sortable: true,
				width: 200,
			},
			{
				accessor: (row) => asChatMode(row.context.chat_mode),
				filterable: true,
				groupable: true,
				id: "chat_mode",
				kind: "select",
				label: t`Mode`,
				minWidth: 120,
				options: chatModeOptions,
				sortable: true,
				width: 132,
			},
			{
				accessor: (row) => row.org_name ?? "",
				filterable: true,
				groupable: true,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				minWidth: 132,
				sortable: true,
				width: 148,
			},
			{
				accessor: (row) => row.workspace_name ?? "",
				filterable: true,
				groupable: true,
				id: "workspace",
				kind: "text",
				label: t`Workspace`,
				minWidth: 132,
				sortable: true,
				width: 148,
			},
			{
				accessor: (row) => row.project_name ?? "",
				filterable: true,
				groupable: true,
				id: "project",
				kind: "text",
				label: t`Project`,
				minWidth: 140,
				sortable: true,
				width: 160,
			},
			{
				accessor: (row) => triage?.[row.id]?.triage_status ?? "untriaged",
				filterable: true,
				groupable: true,
				id: "triage_status",
				kind: "select",
				label: t`Triage`,
				minWidth: 156,
				options: triageOptions,
				render: (row) => <TriageMark state={triage?.[row.id]} />,
				sortable: true,
				width: 172,
			},
			{
				accessor: (row) => row.comment?.trim() ?? "",
				defaultHidden: true,
				filterable: true,
				id: "note",
				kind: "text",
				label: t`Note`,
				minWidth: 180,
				render: (row) => {
					const note = row.comment?.trim();
					return note ? (
						<Text size="xs" truncate title={note}>
							{note}
						</Text>
					) : (
						<EmptyCell />
					);
				},
				sortable: true,
				width: 220,
			},
			{
				accessor: (row) => row.user_email ?? "",
				defaultHidden: true,
				filterable: true,
				id: "user_email",
				kind: "email",
				label: t`User`,
				minWidth: 180,
				sortable: true,
				width: 200,
			},
			{
				accessor: (row) => row.date_created ?? "",
				filterable: true,
				id: "date_created",
				kind: "date",
				label: t`Created`,
				minWidth: 132,
				render: (row) => {
					const created = row.date_created ? new Date(row.date_created) : null;
					if (!created || Number.isNaN(created.getTime())) {
						return <EmptyCell />;
					}
					return (
						<Tooltip label={formatDate(created, "MMM d yyyy, HH:mm")}>
							<Text size="xs" c="dimmed">
								{formatDistanceToNow(created, { addSuffix: true })}
							</Text>
						</Tooltip>
					);
				},
				sortable: true,
				width: 144,
			},
		],
		[ratingOptions, reasonOptions, chatModeOptions, triageOptions, triage],
	);

	const presets = useMemo<SavedViewPreset[]>(() => {
		const negativeCount = items.filter((row) => row.rating === "down").length;
		const positiveCount = items.filter((row) => row.rating === "up").length;
		const withNoteCount = items.filter((row) =>
			Boolean(row.comment?.trim()),
		).length;
		return [
			{ badgeCount: items.length, id: "all", name: t`All` },
			{
				badgeCount: negativeCount,
				filters: [{ field: "rating", operator: "eq", value: "down" }],
				id: "negative",
				name: t`Thumbs down`,
			},
			{
				badgeCount: positiveCount,
				filters: [{ field: "rating", operator: "eq", value: "up" }],
				id: "positive",
				name: t`Thumbs up`,
			},
			{
				badgeCount: withNoteCount,
				filters: [{ field: "note", operator: "is_not_empty" }],
				hiddenColumns: ["user_email"],
				id: "with_note",
				name: t`With note`,
			},
		];
	}, [items]);

	const quickFilters = useMemo<QuickFilterDef[]>(
		() => [
			{
				clauses: [
					{ field: "rating", operator: "eq", value: "down" },
					{ field: "triage_status", operator: "eq", value: "untriaged" },
				],
				id: "needs-follow-up",
				label: t`Needs follow-up`,
			},
			{
				clauses: [{ field: "chat_mode", operator: "eq", value: "deep_dive" }],
				id: "deep-dive",
				label: t`Deep dive`,
			},
			{
				clauses: [
					{ field: "date_created", operator: "in_last_days", value: 7 },
				],
				id: "last-7-days",
				label: t`Last 7 days`,
			},
		],
		[],
	);

	// Mirror StaffDataView's active filter/sort/group state so Drawer stepping
	// moves through the currently visible rows in display order.
	const visibleRows = useMemo(() => {
		const urlState = parseViewUrlState(searchParams, undefined, "feedback");
		const filtered = evaluateFiltersAndSort(items, columns, urlState);
		if (!urlState.groupBy) return filtered;
		const groupCol = columns.find((col) => col.id === urlState.groupBy);
		if (!groupCol) return filtered;
		const seen = new Set<string>();
		const ordered: AdminResponseFeedbackRow[] = [];
		for (const group of groupRows(filtered, groupCol)) {
			for (const row of group.rows) {
				if (!seen.has(row.id)) {
					seen.add(row.id);
					ordered.push(row);
				}
			}
		}
		return ordered;
	}, [items, columns, searchParams]);

	const selectedIndex = visibleRows.findIndex((row) => row.id === selectedId);
	const selected =
		selectedIndex >= 0
			? visibleRows[selectedIndex]
			: (items.find((row) => row.id === selectedId) ?? null);
	const step = (delta: number) => {
		if (selectedIndex < 0) return;
		const next = visibleRows[selectedIndex + delta];
		if (next) setSelectedId(next.id);
	};

	const primaryAction = (
		<Group gap="xs" wrap="nowrap">
			<DatePickerInput
				size="xs"
				clearable
				type="range"
				placeholder={t`Date range`}
				value={dateRange}
				onChange={(value) => {
					setDateRange(value);
					setPage(1);
				}}
			/>
			<Button
				size="xs"
				leftSection={<ArrowsClockwise size={16} weight="light" />}
				onClick={() => query.refetch()}
			>
				<Trans>Refresh</Trans>
			</Button>
		</Group>
	);

	return (
		<Stack gap="md">
			<StaffDataView
				objectKey="feedback"
				urlNamespace="feedback"
				rows={items}
				columns={columns}
				getRowId={(row) => row.id}
				presets={presets}
				quickFilters={quickFilters}
				enableRemoteViews
				enableCsvExport
				primaryAction={primaryAction}
				onOpenPeek={(row) => setSelectedId(row.id)}
				csvFilename="response-feedback"
				searchPlaceholder={t`Search messages, organisations, or projects...`}
				isLoading={query.isLoading}
				emptyTitle={t`No feedback yet.`}
				emptyDescription={t`Host ratings and comments on chat responses will appear here.`}
			/>
			{total > PAGE_SIZE ? (
				<Group justify="space-between" align="center">
					<Text size="xs" c="dimmed" data-testid="response-feedback-range">
						<Trans>
							Showing {rangeStart}-{rangeEnd} of {total}
						</Trans>
					</Text>
					<Pagination
						size="xs"
						value={page}
						onChange={setPage}
						total={Math.ceil(total / PAGE_SIZE)}
					/>
				</Group>
			) : null}
			<Drawer.Root
				opened={selected !== null}
				onClose={() => setSelectedId(null)}
				position="right"
				size="lg"
				padding="xl"
			>
				<Drawer.Overlay />
				<Drawer.Content data-testid="response-feedback-drawer">
					<Drawer.Header>
						<Drawer.Title>
							<Stack gap="xs">
								<Title order={4}>
									<Trans>Response feedback</Trans>
								</Title>
								{selected ? (
									<Group gap="xs" wrap="wrap">
										<RatingIcon rating={selected.rating} />
										{selected.reasons.map((key) => (
											<Badge key={key} size="sm" color="primary">
												{formatReasonLabel(key)}
											</Badge>
										))}
										<Text size="sm">
											{selected.date_created
												? formatDate(
														new Date(selected.date_created),
														"MMM d yyyy, HH:mm",
													)
												: ""}
										</Text>
									</Group>
								) : null}
							</Stack>
						</Drawer.Title>
						<Group gap="xs" wrap="nowrap">
							<ActionIcon
								variant="subtle"
								disabled={selectedIndex <= 0}
								onClick={() => step(-1)}
								aria-label={t`Previous`}
								data-testid="response-feedback-previous"
							>
								<CaretLeft size={20} weight="light" />
							</ActionIcon>
							<ActionIcon
								variant="subtle"
								disabled={
									selectedIndex < 0 || selectedIndex >= visibleRows.length - 1
								}
								onClick={() => step(1)}
								aria-label={t`Next`}
								data-testid="response-feedback-next"
							>
								<CaretRight size={20} weight="light" />
							</ActionIcon>
							<Drawer.CloseButton />
						</Group>
					</Drawer.Header>
					<Drawer.Body>
						{selected ? <FeedbackDetail row={selected} /> : null}
					</Drawer.Body>
				</Drawer.Content>
			</Drawer.Root>
		</Stack>
	);
};

/** Empty marker while untriaged; otherwise the state pill and any linked ticket. */
const TriageMark = ({ state }: { state: FeedbackTriageState | undefined }) => {
	const { read: canReadTicket } = useStaffGrant("staff:support");
	if (!state || state.triage_status === "untriaged") return <EmptyCell />;
	const color =
		state.triage_status === "reviewed"
			? "green"
			: state.triage_status === "ticket_opened"
				? "primary"
				: "gray";
	const label =
		state.triage_status === "reviewed"
			? t`Reviewed`
			: state.triage_status === "dismissed"
				? t`Dismissed`
				: t`Ticket opened`;
	return (
		<Group gap="xs" wrap="nowrap" data-testid="response-feedback-triage">
			<SelectPill label={label} color={color} />
			{canReadTicket && state.linked_ticket_id && (
				<Anchor
					component={I18nLink}
					to={`/staff/support/${state.linked_ticket_id}`}
					size="xs"
				>
					<Trans>Ticket</Trans>
				</Anchor>
			)}
		</Group>
	);
};

const scopeOf = (row: AdminResponseFeedbackRow) =>
	[row.workspace_name, row.project_name].filter(Boolean).join(" / ");

const metaCellStyle = (index: number): React.CSSProperties => ({
	borderBottom:
		index < 4 ? "var(--app-stroke) solid var(--app-rule-color)" : "none",
	borderRight:
		index % 2 === 1 ? "none" : "var(--app-stroke) solid var(--app-rule-color)",
	padding: "var(--mantine-spacing-sm) var(--mantine-spacing-md)",
});

const MetaGrid = ({ row }: { row: AdminResponseFeedbackRow }) => {
	const cells: { label: string; value: React.ReactNode }[] = [
		{ label: t`Mode`, value: chatModeLabel(row.context.chat_mode) },
		{ label: t`Organisation`, value: row.org_name },
		{ label: t`Workspace / Project`, value: scopeOf(row) },
		{ label: t`Host`, value: row.user_name },
		{ label: t`Email`, value: row.user_email },
		{
			label: t`Replay`,
			value: row.context.session_replay_url ? (
				<Anchor
					href={row.context.session_replay_url}
					target="_blank"
					rel="noreferrer"
					size="xs"
				>
					<Group gap="xs" wrap="nowrap" component="span">
						<Trans>Open replay</Trans>
						<ArrowSquareOut size={16} weight="light" />
					</Group>
				</Anchor>
			) : null,
		},
	];
	return (
		<Box
			style={{
				borderBottom: "var(--app-stroke) solid var(--app-rule-color)",
				borderTop: "var(--app-stroke) solid var(--app-rule-color)",
				display: "grid",
				gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
			}}
			data-testid="response-feedback-metadata"
		>
			{cells.map((cell, index) => (
				<Box key={cell.label} style={metaCellStyle(index)}>
					<Title order={5}>{cell.label}</Title>
					{typeof cell.value === "string" || cell.value == null ? (
						<Text size="xs" style={{ overflowWrap: "anywhere" }}>
							{cell.value ?? ""}
						</Text>
					) : (
						cell.value
					)}
				</Box>
			))}
		</Box>
	);
};

const SectionLabel = ({ children }: { children: React.ReactNode }) => (
	<Title order={5}>{children}</Title>
);

const quoteStyle: React.CSSProperties = {
	borderBottom: "var(--app-stroke) solid var(--app-rule-color)",
	borderTop: "var(--app-stroke) solid var(--app-rule-color)",
	padding: "var(--mantine-spacing-sm) var(--mantine-spacing-md)",
	whiteSpace: "pre-wrap",
};

const asChatMode = (mode: string | null | undefined): ChatMode | null =>
	mode === "overview" || mode === "deep_dive" || mode === "agentic"
		? mode
		: null;

// `role` here is the speaker; a const keeps Biome's ARIA rule quiet.
const SPEAKER = { assistant: "assistant", host: "user" } as const;

const FeedbackDetail = ({ row }: { row: AdminResponseFeedbackRow }) => {
	const chatMode = asChatMode(row.context.chat_mode);
	return (
		<Stack gap="xl" pt="sm">
			<StaffI18n fallback={null}>
				<FeedbackFollowUpBar
					feedbackId={row.id}
					userEmail={row.user_email}
					workspaceId={row.workspace_id}
					comment={row.comment}
				/>
			</StaffI18n>
			<MetaGrid row={row} />
			{row.comment ? (
				<Stack gap="xs" data-testid={`response-feedback-comment-${row.id}`}>
					<SectionLabel>
						<Trans>Host's feedback</Trans>
					</SectionLabel>
					<Text size="sm" style={quoteStyle}>
						{row.comment}
					</Text>
				</Stack>
			) : null}
			<Stack gap="xs">
				<SectionLabel>
					<Trans>Conversation</Trans>
				</SectionLabel>
				<Stack gap="md" data-testid="response-feedback-exchange">
					{row.context.prompt ? (
						<ChatMessage role={SPEAKER.host} chatMode={chatMode}>
							<Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
								{row.context.prompt}
							</Text>
						</ChatMessage>
					) : null}
					<ChatMessage role={SPEAKER.assistant} chatMode={chatMode}>
						<Markdown
							className="prose-sm"
							content={row.response_snapshot ?? ""}
						/>
					</ChatMessage>
				</Stack>
			</Stack>
		</Stack>
	);
};
