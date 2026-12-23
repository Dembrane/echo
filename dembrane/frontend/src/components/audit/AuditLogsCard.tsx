import { plural, t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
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
	CaretDownIcon,
	DownloadSimpleIcon,
	FileCsvIcon,
	FileJsIcon,
} from "@phosphor-icons/react";
import { type CSSProperties, Fragment, useState } from "react";
import { Section, sectionClasses } from "@/components/common/SectionLayout";
import { toast } from "@/components/common/Toaster";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import { RiskyDialog } from "@/components/risky/RiskyDialog";
import { useRisky } from "@/components/risky/useRisky";
import { useRolesCatalog } from "@/components/roles/i18n";
import {
	type AuditLogEntry,
	type AuditLogExportFormat,
	type AuditLogFilters,
	type AuditLogOption,
	useAuditLogMetadata,
	useAuditLogsExport,
	useAuditLogsQuery,
	useAuditRetention,
	useAuditRetentionPreview,
	useSetAuditRetention,
} from "@/components/settings/hooks";
import { useTimeoutsCatalog } from "@/components/timeouts/i18n";
import { formatDay, formatTimestamp } from "@/lib/formatDate";
import { Changes } from "./Changes";
import { DEFAULT_PAGE_SIZE, NO_FILTERS } from "./defaults";
import { actorLabel } from "./format";
import { holdNote } from "./hold";
import { useAuditCatalog } from "./i18n";
import { Result } from "./Result";

const PAGE_SIZE_OPTIONS = ["10", "25", "50"];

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
					size="sm"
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
/** What an entry acted on, and what that is: its name, or the end of its id. */
const objectText = (entry: AuditLogEntry) => {
	const { object_id: id, object_name: name } = entry;
	if (!id) return null;
	// The end of an id: items made close together share its start. A setting the
	// organisation has one of carries its id and needs no telling apart.
	return (
		name ??
		(id === entry.org_id
			? entry.object_label
			: `${entry.object_label} ${id.slice(-8)}`)
	);
};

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
	const words = (text: string | null) =>
		muted && text ? <WholeWords text={text} /> : text;
	return (
		<>
			{id ? (
				<Text
					size={muted ? "xs" : "sm"}
					c={muted ? "dimmed" : undefined}
					className="break-words"
					title={id}
				>
					{words(objectText(entry))}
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
			rows.map((entry) => {
				const object = objectText(entry);
				return (
					<Stack
						key={entry.id}
						component="article"
						gap={2}
						py="sm"
						style={{ borderTop: "1px solid var(--app-quiet)" }}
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
						<Changes entry={entry} />
						<Person entry={entry} phone />
						<Text size="sm" c="dimmed" className="break-words">
							{formatTimestamp(entry.timestamp)}
							{object ? (
								<>
									{" · "}
									<span title={entry.object_id ?? undefined}>
										<WholeWords text={object} />
									</span>
								</>
							) : null}
						</Text>
						{showIps && entry.ip ? (
							<Text size="sm" c="dimmed" className="break-all font-mono">
								{entry.ip}
							</Text>
						) : null}
					</Stack>
				);
			})}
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
		<Table
			className={sectionClasses.flush}
			verticalSpacing={10}
			horizontalSpacing={12}
			highlightOnHover
			highlightOnHoverColor="var(--app-surface)"
		>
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
								<Changes entry={entry} />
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

/**
 * How long entries are kept. Keeping them longer saves at once; keeping them shorter
 * removes entries for good, so it waits behind the guard.
 */
const RetentionSetting = ({ orgId }: { orgId: string }) => {
	const { t } = useLingui();
	const { data, error, isError } = useAuditRetention(orgId);
	const save = useSetAuditRetention();
	const risky = useRisky(`retention:${orgId}`);
	const shortening = risky.risk ? Number(risky.risk.id) : null;
	const preview = useAuditRetentionPreview(orgId, shortening);

	if (isError) return <ErrorNotice error={error} />;
	if (!data) return <Skeleton height={36} width={240} />;

	const months = Array.from(
		{ length: data.max_months - data.min_months + 1 },
		(_, i) => data.min_months + i,
	);
	const hold = holdNote(data);
	const saved = () => toast.success(t`Saved`);
	const date = preview.data ? formatDay(preview.data.before) : "";
	const entries = preview.data?.entries ?? 0;

	return (
		<Stack gap={4} className="max-w-full">
			<Select
				label={t`Keep entries for`}
				data={months.map((n) => ({ label: t`${n} months`, value: String(n) }))}
				value={String(shortening ?? data.months)}
				onChange={(value) => {
					if (!value || Number(value) === data.months) return;
					save.reset();
					if (Number(value) < data.months) return risky.ask("shorten", value);
					save.mutate(
						{ months: Number(value), orgId },
						{
							onError: (saveError) => void notifyError(saveError),
							onSuccess: saved,
						},
					);
				}}
				allowDeselect={false}
				disabled={save.isPending}
				w={{ base: "100%", sm: 280 }}
			/>
			{hold ? <Text size="sm">{hold}</Text> : null}
			{shortening !== null && (
				<RiskyDialog
					risky={risky}
					title={t`Shorten to ${shortening} months?`}
					word={preview.data?.confirm_word ?? null}
					confirmLabel={<Trans>Shorten to {shortening} months</Trans>}
					onConfirm={(confirm) =>
						save.mutate(
							{ confirm, months: shortening, orgId },
							{
								onSuccess: () => {
									risky.close();
									saved();
								},
							},
						)
					}
					pending={save.isPending}
					error={preview.error ?? save.error}
				>
					{preview.data ? (
						<>
							<Text size="sm">
								{plural(entries, {
									one: `# entry from before ${date} will be deleted for good.`,
									other: `# entries from before ${date} will be deleted for good.`,
								})}
							</Text>
							{hold ? <Text size="sm">{hold}</Text> : null}
						</>
					) : (
						<Skeleton height={20} />
					)}
				</RiskyDialog>
			)}
		</Stack>
	);
};

const AuditLog = ({ orgId }: { orgId: string | null }) => {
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

	const metadata = useAuditLogMetadata(orgId);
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
			enabled: true,
			filters: current,
			pageSize,
			sortDirection,
		});
	const exportMutation = useAuditLogsExport();

	const rows = data?.items ?? [];
	const hasMore = data?.has_more ?? false;
	const nextCursor = data?.next_cursor ?? null;
	const loading = isLoading;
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

	const actions = (
		<Group gap="xs" wrap="nowrap">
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
	);

	const log = (
		<>
			<Button
				variant="default"
				hiddenFrom="sm"
				className="self-start"
				rightSection={
					<Group gap="xs" wrap="nowrap">
						{activeFilters > 0 ? (
							<Badge size="sm" circle>
								{activeFilters}
							</Badge>
						) : null}
						<CaretDownIcon size={16} />
					</Group>
				}
				aria-expanded={filtersOpen}
				onClick={() => setFiltersOpen((open) => !open)}
			>
				<Trans>Filters</Trans>
			</Button>

			<Box
				className={sectionClasses.joined}
				style={{ "--joined-columns": orgId ? 6 : 5 } as CSSProperties}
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
						// Six to a row: the words get the room.
						rightSectionWidth={28}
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
					rightSectionWidth={28}
					nothingFoundMessage={t`No actions found`}
					// Set like the selects it sits between.
					rightSection={<CaretDownIcon size={16} />}
					styles={{
						input: { alignItems: "center", display: "flex", minHeight: 40 },
					}}
				/>
				<Select
					label={t`Workspace`}
					placeholder={t`All workspaces`}
					data={toSelectData(metadata.data?.workspaces)}
					value={filters.workspaceId}
					onChange={(workspaceId) => filter({ workspaceId })}
					searchable
					clearable
					rightSectionWidth={28}
				/>
				<Select
					label={t`Project`}
					placeholder={t`All projects`}
					data={toSelectData(metadata.data?.projects)}
					value={filters.projectId}
					onChange={(projectId) => filter({ projectId })}
					searchable
					clearable
					rightSectionWidth={28}
				/>
			</Box>
			{/* A phone folds it away with the filters. */}
			<Box visibleFrom={filtersOpen ? undefined : "sm"}>
				<Switch
					label={t`Show IP addresses`}
					checked={showIps}
					onChange={(event) => setShowIps(event.currentTarget.checked)}
					size="sm"
				/>
			</Box>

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

			<Group justify="space-between" align="flex-end">
				<Group gap="sm" align="flex-end">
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

					{/* Level with the middle of the field beside it. */}
					<Text size="xs" c="dimmed" lh="40px">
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
						disabled={pageIndex === 0}
						onClick={() => setCursors((prev) => prev.slice(0, -1))}
					>
						<Trans>Previous</Trans>
					</Button>
					<Button
						variant="default"
						disabled={!hasMore || nextCursor === null || isFetching}
						onClick={() => setCursors((prev) => [...prev, nextCursor])}
					>
						<Trans>Next</Trans>
					</Button>
				</Group>
			</Group>
		</>
	);

	// In an organisation's Security and privacy area, which names the page and the log.
	if (orgId)
		return (
			<>
				<Section
					wide
					head={
						<Text size="md">
							<Trans>What people in this organisation did in dembrane.</Trans>
						</Text>
					}
					action={actions}
				>
					<RetentionSetting key={orgId} orgId={orgId} />
				</Section>
				<Section wide>{log}</Section>
			</>
		);

	// In a person's own settings: what they did themselves.
	return (
		<Paper
			withBorder
			p={{ base: "sm", sm: "lg" }}
			style={{
				backgroundColor: "var(--app-background)",
				// The filter row folds by the room this card has.
				container: "area / inline-size",
			}}
		>
			<Stack gap="xl">
				<Group justify="space-between" align="flex-start">
					<Title order={4}>
						<Trans>Audit log</Trans>
					</Title>
					{actions}
				</Group>
				{log}
			</Stack>
		</Paper>
	);
};

/**
 * The log of an organisation, for its owners and admins, or without one what the signed-in
 * person did. Its strings are its own catalog, so it waits for them before it draws.
 */
export const AuditLogsCard = ({ orgId }: { orgId?: string }) => {
	// The permission names a change lists are the roles screens' own strings.
	const roles = useRolesCatalog();
	const audit = useAuditCatalog();
	// The lengths of a session time-out are the time-out screens' own strings.
	const timeouts = useTimeoutsCatalog();
	return roles && audit && timeouts ? (
		<AuditLog key={orgId ?? "own"} orgId={orgId ?? null} />
	) : (
		<Skeleton height={120} />
	);
};

export default AuditLogsCard;
