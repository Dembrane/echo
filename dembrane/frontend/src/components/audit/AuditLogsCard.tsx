import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Badge,
	Box,
	Button,
	Group,
	Menu,
	MultiSelect,
	Paper,
	ScrollArea,
	Select,
	Skeleton,
	Stack,
	Switch,
	Table,
	Text,
	TextInput,
	Title,
	Tooltip,
	UnstyledButton,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import {
	ArrowClockwiseIcon,
	ArrowDownIcon,
	ArrowUpIcon,
	DownloadSimpleIcon,
	FileCsvIcon,
	FileJsIcon,
	FunnelIcon,
} from "@phosphor-icons/react";
import { Fragment, useState } from "react";
import { ConfirmModal } from "@/components/common/ConfirmModal";
import { toast } from "@/components/common/Toaster";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import {
	type AuditLogEntry,
	type AuditLogExportFormat,
	type AuditLogFilters,
	type AuditLogOption,
	useAuditLogMetadata,
	useAuditLogsExport,
	useAuditLogsQuery,
	useAuditRetention,
	useSetAuditRetention,
} from "@/components/settings/hooks";
import { useAuditCatalog } from "./i18n";

const PAGE_SIZE_OPTIONS = ["10", "25", "50"];
const DEFAULT_PAGE_SIZE = 25;
/** The Select's value for your own actions; organisations use their id. */
const OWN = "own";

const NO_FILTERS = {
	actions: [] as string[],
	from: "",
	person: null,
	projectId: null,
	to: "",
	workspaceId: null,
} satisfies Omit<AuditLogFilters, "orgId">;

const RESULT_COLORS = { denied: "orange", failed: "red", ok: "gray" } as const;

/** Dates follow the interface language; English keeps the browser's own regional order. */
const dateLocale = () =>
	i18n.locale.startsWith("en") ? undefined : i18n.locale;

const formatTimestamp = (value: string) => {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	return new Intl.DateTimeFormat(dateLocale(), {
		dateStyle: "medium",
		timeStyle: "medium",
	}).format(date);
};

const resultLabel = (result: AuditLogEntry["result"]) =>
	result === "ok" ? t`Succeeded` : result === "denied" ? t`Refused` : t`Failed`;

/** Who acted: the address or name given, otherwise what kind of caller it was. */
const actorLabel = ({ actor }: AuditLogEntry) => {
	if (actor.email) return actor.email;
	if (actor.name) return actor.name;
	if (actor.kind === "participant") return t`Participant`;
	if (actor.kind === "system") return t`System`;
	return t`Unknown`;
};

/** Below Mantine's "sm", where six columns no longer fit the screen. */
const PHONE = "(max-width: 47.99em)";

/**
 * Text that wraps at its spaces: a word with a hyphen moves to the next line whole, and
 * breaks only where it is longer than the line.
 */
const WholeWords = ({ text }: { text: string }) =>
	text.split(" ").map((word, index) => (
		// biome-ignore lint/suspicious/noArrayIndexKey: the words never change places.
		<Fragment key={index}>
			{index > 0 ? " " : null}
			{word.includes("-") ? (
				<span className="inline-block max-w-full">{word}</span>
			) : (
				word
			)}
		</Fragment>
	));

/** An address on one line, cut with an ellipsis where it does not fit; hover or tap shows it whole. */
const Clipped = ({ value }: { value: string }) => {
	// Held here: the tooltip's own events do not open it on a tap.
	const [shown, setShown] = useState(false);
	return (
		<Tooltip
			label={value}
			opened={shown}
			multiline
			maw="min(20rem, 90vw)"
			classNames={{ tooltip: "break-all" }}
		>
			<Text
				size="sm"
				truncate
				className="max-w-[220px]"
				tabIndex={0}
				// A touch leaves as the finger lifts, so only a mouse leaving closes it.
				onPointerEnter={(e) => e.pointerType === "mouse" && setShown(true)}
				onPointerLeave={(e) => e.pointerType === "mouse" && setShown(false)}
				onFocus={() => setShown(true)}
				onBlur={() => setShown(false)}
				onClick={() => setShown(true)}
			>
				{value}
			</Text>
		</Tooltip>
	);
};

const Person = ({
	entry,
	phone = false,
}: {
	entry: AuditLogEntry;
	/** A phone's entry: the address wraps, and the person comes after the action. */
	phone?: boolean;
}) => {
	const label = actorLabel(entry);
	const [user, domain] = label.split("@");
	const { kind, name } = entry.actor;
	return (
		<Group gap="xs" wrap="nowrap">
			{/* A name given instead of an address wraps: cut, it would lose the name and
			    keep only who they are with. A phone shows all of either. */}
			{phone || name ? (
				<Text
					size={phone ? "xs" : "sm"}
					c={phone ? "dimmed" : undefined}
					className={
						name ? "min-w-[140px] sm:max-w-[220px]" : "min-w-0 break-words"
					}
					title={label}
				>
					{/* An address too long for the line breaks before its domain. */}
					{!phone ? (
						label
					) : domain ? (
						<>
							<WholeWords text={`${user}@`} />
							<wbr />
							<WholeWords text={domain} />
						</>
					) : (
						<WholeWords text={label} />
					)}
				</Text>
			) : (
				<Clipped value={label} />
			)}
			{kind === "staff" && !name ? (
				<Badge variant="light" size="sm" className="shrink-0">
					<Trans>dembrane staff</Trans>
				</Badge>
			) : null}
			{kind === "agent" ? (
				<Badge variant="light" size="sm" className="shrink-0">
					<Trans>Agent</Trans>
				</Badge>
			) : null}
		</Group>
	);
};

/**
 * What an entry acted on, by name, and below it what kind of thing that is and where. An
 * object without a name, or gone without leaving one, is told apart by its id.
 */
const ActedOn = ({
	entry,
	muted = false,
}: {
	entry: AuditLogEntry;
	muted?: boolean;
}) => {
	const { object_id: id, object_name: name, object_type: type } = entry;
	// A named workspace or project is not repeated as the place it is in.
	const itself = (kind: string) => Boolean(name) && type === kind;
	const where = [
		itself("workspace") ? null : entry.workspace_name,
		itself("project") ? null : entry.project_name,
	]
		.filter(Boolean)
		.join(" / ");
	const below = [id && name ? entry.object_label : null, where]
		.filter(Boolean)
		.join(" · ");
	// A name in a table may be one long word its column has to break, so only a phone
	// keeps these whole.
	const words = (text: string) => (muted ? <WholeWords text={text} /> : text);
	return (
		<>
			{id ? (
				<Text
					size={muted ? "xs" : "sm"}
					c={muted ? "dimmed" : undefined}
					className="break-words"
					title={id}
				>
					{/* The end of an id: items made close together share its start. */}
					{words(name ?? `${entry.object_label} ${id.slice(-8)}`)}
				</Text>
			) : null}
			{below ? (
				<Text size="xs" c="dimmed" className="break-words">
					{words(below)}
				</Text>
			) : null}
		</>
	);
};

const Result = ({ entry }: { entry: AuditLogEntry }) => (
	<Badge
		variant="light"
		color={RESULT_COLORS[entry.result]}
		size="sm"
		miw="max-content"
	>
		{resultLabel(entry.result)}
	</Badge>
);

const Loading = () => (
	<Stack gap="xs" py="xs">
		<Skeleton height={16} />
		<Skeleton height={16} />
		<Skeleton height={16} />
	</Stack>
);

const NoEntries = () => (
	<Text size="sm" c="dimmed" py="xs">
		<Trans>No entries match these filters.</Trans>
	</Text>
);

interface EntriesProps {
	rows: AuditLogEntry[];
	loading: boolean;
	empty: boolean;
	showIps: boolean;
	sortDirection: "asc" | "desc";
	onSort: () => void;
}

const SortByTime = ({
	sortDirection,
	onSort,
}: Pick<EntriesProps, "sortDirection" | "onSort">) => (
	<UnstyledButton onClick={onSort}>
		<Group gap="xs" wrap="nowrap">
			<Text size="sm">
				<Trans>Time</Trans>
			</Text>
			{sortDirection === "desc" ? (
				<ArrowDownIcon size={16} />
			) : (
				<ArrowUpIcon size={16} />
			)}
		</Group>
	</UnstyledButton>
);

/** A phone's entries: one below the other, so nothing is read by scrolling sideways. */
const EntryList = ({
	rows,
	loading,
	empty,
	showIps,
	...sort
}: EntriesProps) => (
	<Stack gap={0}>
		{/* Nothing to order without entries, and no header row to keep in place. */}
		{loading || rows.length > 0 ? (
			<Box pb="xs" className="self-start">
				<SortByTime {...sort} />
			</Box>
		) : null}
		{loading ? <Loading /> : null}
		{!loading &&
			rows.map((entry) => (
				<Stack
					key={entry.id}
					component="article"
					gap={4}
					py="sm"
					style={{
						borderTop: "1px solid var(--mantine-color-default-border)",
					}}
				>
					<Group
						justify="space-between"
						align="flex-start"
						wrap="nowrap"
						gap="xs"
					>
						<Text
							size="sm"
							className="min-w-0 break-words"
							title={entry.action}
						>
							<WholeWords text={entry.action_label} />
						</Text>
						<Result entry={entry} />
					</Group>
					<Person entry={entry} phone />
					{entry.object_id || entry.workspace_name || entry.project_name ? (
						<div>
							<ActedOn entry={entry} muted />
						</div>
					) : null}
					<Text size="xs" c="dimmed">
						{formatTimestamp(entry.timestamp)}
					</Text>
					{showIps && entry.ip ? (
						<Text size="xs" c="dimmed" className="break-all font-mono">
							{entry.ip}
						</Text>
					) : null}
				</Stack>
			))}
		{empty ? <NoEntries /> : null}
	</Stack>
);

const EntryTable = ({
	rows,
	loading,
	empty,
	showIps,
	...sort
}: EntriesProps) => (
	<ScrollArea>
		<Table striped highlightOnHover>
			<Table.Thead>
				<Table.Tr>
					<Table.Th>
						<SortByTime {...sort} />
					</Table.Th>
					<Table.Th>
						<Trans>Person</Trans>
					</Table.Th>
					<Table.Th>
						<Trans>Action</Trans>
					</Table.Th>
					<Table.Th>
						<Trans>Object</Trans>
					</Table.Th>
					<Table.Th>
						<Trans>Result</Trans>
					</Table.Th>
					{showIps ? (
						<Table.Th className="whitespace-nowrap">
							<Trans>IP address</Trans>
						</Table.Th>
					) : null}
				</Table.Tr>
			</Table.Thead>

			<Table.Tbody>
				{loading ? (
					<Table.Tr>
						<Table.Td colSpan={showIps ? 6 : 5}>
							<Loading />
						</Table.Td>
					</Table.Tr>
				) : null}

				{!loading &&
					rows.map((entry) => (
						<Table.Tr key={entry.id}>
							<Table.Td>
								<Text size="sm" className="whitespace-nowrap">
									{formatTimestamp(entry.timestamp)}
								</Text>
							</Table.Td>
							<Table.Td>
								<Person entry={entry} />
							</Table.Td>
							<Table.Td>
								<Text size="sm" title={entry.action}>
									<WholeWords text={entry.action_label} />
								</Text>
							</Table.Td>
							<Table.Td className="min-w-[180px] max-w-[280px]">
								<ActedOn entry={entry} />
							</Table.Td>
							<Table.Td>
								<Result entry={entry} />
							</Table.Td>
							{showIps ? (
								<Table.Td>
									<Text size="sm" className="font-mono">
										{entry.ip}
									</Text>
								</Table.Td>
							) : null}
						</Table.Tr>
					))}

				{empty ? (
					<Table.Tr>
						<Table.Td colSpan={showIps ? 6 : 5}>
							<NoEntries />
						</Table.Td>
					</Table.Tr>
				) : null}
			</Table.Tbody>
		</Table>
	</ScrollArea>
);

const toSelectData = (options: AuditLogOption[] | undefined) =>
	(options ?? []).map((option) => ({
		label: `${option.label ?? option.value} (${option.count})`,
		value: option.value,
	}));

const RetentionSetting = ({ orgId }: { orgId: string }) => {
	const { data, error, isError } = useAuditRetention(orgId);
	const save = useSetAuditRetention();
	// A shorter period deletes entries at the next purge, so it waits for a yes.
	const [shorterTo, setShorterTo] = useState<number | null>(null);

	if (isError) return <ErrorNotice error={error} />;
	if (!data) return <Skeleton height={36} width={240} />;

	const months = Array.from(
		{ length: data.max_months - data.min_months + 1 },
		(_, i) => data.min_months + i,
	);
	const today = new Date().toISOString().slice(0, 10);
	const held = data.hold_until !== null && data.hold_until >= today;
	// A calendar day, read as one in the reader's own time zone.
	const holdUntil = data.hold_until
		? new Intl.DateTimeFormat(dateLocale(), { dateStyle: "medium" }).format(
				new Date(`${data.hold_until}T00:00:00`),
			)
		: null;
	const holdMonths = data.hold_months;
	const current = data.months;
	const shorter = shorterTo ?? current;
	const holdEnd = holdUntil ?? "";

	const apply = (next: number) =>
		save.mutate(
			{ months: next, orgId },
			{
				onError: (saveError) => void notifyError(saveError),
				onSuccess: () => {
					setShorterTo(null);
					toast.success(t`Saved`);
				},
			},
		);

	return (
		<Stack gap={4} className="max-w-full">
			<Select
				label={t`Keep entries for`}
				data={months.map((n) => ({ label: t`${n} months`, value: String(n) }))}
				value={String(current)}
				onChange={(value) => {
					const next = Number(value);
					if (!value || next === current) return;
					if (next < current) setShorterTo(next);
					else apply(next);
				}}
				allowDeselect={false}
				disabled={save.isPending}
				className="w-[260px] max-w-full"
				data-testid="audit-retention-select"
			/>
			{held ? (
				<Text size="sm">
					<Trans>
						On hold until {holdUntil}: entries are kept for {holdMonths} months.
					</Trans>
				</Text>
			) : null}
			<ConfirmModal
				opened={shorterTo !== null}
				onClose={() => setShorterTo(null)}
				onConfirm={() => shorterTo !== null && apply(shorterTo)}
				title={t`Keep entries for less time?`}
				message={
					held
						? t`Entries older than ${shorter} months will be deleted for good once the hold ends on ${holdEnd}. This cannot be undone.`
						: t`Entries older than ${shorter} months will be deleted for good tonight. This cannot be undone.`
				}
				confirmLabel={<Trans>Delete older entries</Trans>}
				confirmColor="red"
				loading={save.isPending}
				data-testid="audit-retention-confirm"
			/>
		</Stack>
	);
};

const AuditLog = () => {
	// Null until chosen: someone who runs an organisation starts on its trail.
	const [chosen, setChosen] = useState<string | null>(null);
	const [filters, setFilters] =
		useState<Omit<AuditLogFilters, "orgId">>(NO_FILTERS);
	const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
	// One cursor per page visited, the first page has none; going back drops the last.
	const [cursors, setCursors] = useState<(number | null)[]>([null]);
	const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
	const [showIps, setShowIps] = useState(false);
	// A phone folds the filters away, so the entries start on the first screen.
	const [filtersOpen, setFiltersOpen] = useState(false);
	const pageIndex = cursors.length - 1;
	const phone = useMediaQuery(PHONE) ?? false;
	const Entries = phone ? EntryList : EntryTable;

	const own = useAuditLogMetadata(null);
	const organisations = own.data?.organisations ?? [];
	const view = chosen ?? organisations[0]?.id ?? OWN;
	const orgId = view === OWN ? null : view;
	// Which view to open on is known once the organisations are.
	const ready = chosen !== null || !own.isLoading;
	const metadata = useAuditLogMetadata(orgId, ready);
	const current: AuditLogFilters = { ...filters, orgId };
	const activeFilters = [
		filters.from,
		filters.to,
		filters.person,
		filters.actions.length,
		filters.workspaceId,
		filters.projectId,
	].filter(Boolean).length;

	const { data, error, isError, isFetching, isLoading, refetch } =
		useAuditLogsQuery({
			cursor: cursors[pageIndex] ?? null,
			enabled: ready,
			filters: current,
			pageSize,
			sortDirection,
		});
	const exportMutation = useAuditLogsExport();

	const rows = data?.items ?? [];
	const hasMore = data?.has_more ?? false;
	const nextCursor = data?.next_cursor ?? null;
	const loading = !ready || isLoading;
	const displayFrom = rows.length === 0 ? 0 : pageIndex * pageSize + 1;
	const displayTo = pageIndex * pageSize + rows.length;

	const goToFirstPage = () => setCursors([null]);
	const filter = (patch: Partial<typeof filters>) => {
		setFilters((prev) => ({ ...prev, ...patch }));
		goToFirstPage();
	};

	const handleExport = async (format: AuditLogExportFormat) => {
		try {
			const result = await exportMutation.mutateAsync({
				filters: current,
				format,
			});
			const blobUrl = URL.createObjectURL(result.blob);
			const link = document.createElement("a");
			link.href = blobUrl;
			link.download = result.filename;
			document.body.appendChild(link);
			link.click();
			link.remove();
			URL.revokeObjectURL(blobUrl);
			toast.success(
				format === "csv"
					? t`Audit log exported to CSV`
					: t`Audit log exported to JSON`,
			);
		} catch (exportError) {
			void notifyError(exportError);
		}
	};

	return (
		<Paper
			withBorder
			p={{ base: "sm", sm: "lg" }}
			style={{ backgroundColor: "var(--app-background)" }}
		>
			<Stack gap="xl">
				<Group justify="space-between" align="flex-start">
					<Stack gap={4}>
						<Title order={4}>
							<Trans>Audit log</Trans>
						</Title>
						{orgId ? (
							<Text size="sm" c="dimmed" className="max-w-[520px]">
								<Trans>What people in this organisation did in dembrane.</Trans>
							</Text>
						) : null}
					</Stack>
					<Group gap="xs">
						<ActionIcon
							variant="subtle"
							aria-label={t`Refresh audit log`}
							onClick={() => refetch()}
							loading={isFetching && !isLoading}
							disabled={isFetching && !isLoading}
						>
							<ArrowClockwiseIcon size={20} />
						</ActionIcon>

						<Menu withinPortal position="bottom-end">
							<Menu.Target>
								<Button
									leftSection={<DownloadSimpleIcon size={20} />}
									loading={exportMutation.isPending}
								>
									<Trans>Export</Trans>
								</Button>
							</Menu.Target>
							<Menu.Dropdown>
								<Menu.Label>
									<Trans>Download as</Trans>
								</Menu.Label>
								<Menu.Item
									leftSection={<FileCsvIcon size={16} />}
									onClick={() => handleExport("csv")}
								>
									CSV
								</Menu.Item>
								<Menu.Item
									leftSection={<FileJsIcon size={16} />}
									onClick={() => handleExport("json")}
								>
									JSON
								</Menu.Item>
							</Menu.Dropdown>
						</Menu>
					</Group>
				</Group>

				{organisations.length > 0 ? (
					<Group align="flex-start" gap="md" wrap="wrap">
						<Select
							label={t`Activity of`}
							data={[
								...organisations.map((o) => ({ label: o.name, value: o.id })),
								{ label: t`Only me`, value: OWN },
							]}
							value={view}
							onChange={(value) => {
								if (!value) return;
								setChosen(value);
								setFilters(NO_FILTERS);
								goToFirstPage();
							}}
							allowDeselect={false}
							className="w-[260px] max-w-full"
						/>
						{orgId ? <RetentionSetting key={orgId} orgId={orgId} /> : null}
					</Group>
				) : null}

				<Button
					variant="default"
					hiddenFrom="sm"
					className="self-start"
					leftSection={<FunnelIcon size={16} />}
					rightSection={
						activeFilters > 0 ? <Badge size="sm">{activeFilters}</Badge> : null
					}
					aria-expanded={filtersOpen}
					onClick={() => setFiltersOpen((open) => !open)}
				>
					<Trans>Filters</Trans>
				</Button>

				<Group
					align="flex-end"
					gap="md"
					wrap="wrap"
					visibleFrom={filtersOpen ? undefined : "sm"}
				>
					<TextInput
						type="date"
						label={t`First day`}
						value={filters.from}
						onChange={(event) => filter({ from: event.currentTarget.value })}
					/>
					<TextInput
						type="date"
						label={t`Last day`}
						value={filters.to}
						onChange={(event) => filter({ to: event.currentTarget.value })}
					/>
					{orgId ? (
						<Select
							label={t`Person`}
							placeholder={t`Everyone`}
							data={toSelectData(metadata.data?.people)}
							value={filters.person}
							onChange={(person) => filter({ person })}
							searchable
							clearable
							className="min-w-[220px]"
						/>
					) : null}
					<MultiSelect
						label={t`Action`}
						placeholder={filters.actions.length ? undefined : t`All actions`}
						data={toSelectData(metadata.data?.actions).sort((a, b) =>
							a.label.localeCompare(b.label),
						)}
						value={filters.actions}
						onChange={(actions) => filter({ actions })}
						searchable
						clearable
						nothingFoundMessage={t`No actions found`}
						className="min-w-[220px]"
					/>
					<Select
						label={t`Workspace`}
						placeholder={t`All workspaces`}
						data={toSelectData(metadata.data?.workspaces)}
						value={filters.workspaceId}
						onChange={(workspaceId) => filter({ workspaceId })}
						searchable
						clearable
						className="min-w-[220px]"
					/>
					<Select
						label={t`Project`}
						placeholder={t`All projects`}
						data={toSelectData(metadata.data?.projects)}
						value={filters.projectId}
						onChange={(projectId) => filter({ projectId })}
						searchable
						clearable
						className="min-w-[220px]"
					/>
					<Switch
						label={t`Show IP addresses`}
						checked={showIps}
						onChange={(event) => setShowIps(event.currentTarget.checked)}
						labelPosition="left"
						size="sm"
					/>
				</Group>

				{isError ? <ErrorNotice error={error} /> : null}

				<Entries
					rows={rows}
					loading={loading}
					empty={!loading && !isError && rows.length === 0}
					showIps={showIps}
					sortDirection={sortDirection}
					onSort={() => {
						setSortDirection((d) => (d === "desc" ? "asc" : "desc"));
						goToFirstPage();
					}}
				/>

				<Group justify="space-between" align="center">
					<Group gap="sm" align="center">
						<Select
							label={t`Rows per page`}
							data={PAGE_SIZE_OPTIONS}
							value={pageSize.toString()}
							onChange={(value) => {
								if (!value) return;
								setPageSize(Number(value));
								goToFirstPage();
							}}
							allowDeselect={false}
							className="w-[140px]"
						/>

						<Text size="sm" c="dimmed">
							{rows.length === 0 && pageIndex === 0 ? (
								<Trans>No results</Trans>
							) : (
								<Trans>
									Showing {displayFrom}–{displayTo}
								</Trans>
							)}
						</Text>
					</Group>

					<Group gap="xs">
						<Button
							variant="default"
							size="xs"
							disabled={pageIndex === 0}
							onClick={() => setCursors((prev) => prev.slice(0, -1))}
						>
							<Trans>Previous</Trans>
						</Button>
						<Button
							variant="default"
							size="xs"
							disabled={!hasMore || nextCursor === null || isFetching}
							onClick={() => setCursors((prev) => [...prev, nextCursor])}
						>
							<Trans>Next</Trans>
						</Button>
					</Group>
				</Group>
			</Stack>
		</Paper>
	);
};

/** The log's strings are its own catalog, so it waits for them before it draws. */
export const AuditLogsCard = () =>
	useAuditCatalog() ? <AuditLog /> : <Skeleton height={120} />;

export default AuditLogsCard;
