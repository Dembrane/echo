import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Badge,
	Button,
	Code,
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
	Title,
} from "@mantine/core";
import {
	ArrowClockwiseIcon,
	ArrowDownIcon,
	ArrowsDownUpIcon,
	ArrowUpIcon,
	DatabaseIcon,
	DownloadSimpleIcon,
	FileCsvIcon,
	FileJsIcon,
} from "@phosphor-icons/react";
import {
	type ColumnDef,
	flexRender,
	getCoreRowModel,
	type SortingState,
	useReactTable,
} from "@tanstack/react-table";
import { Fragment, useCallback, useMemo, useState } from "react";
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
} from "./hooks";

const PAGE_SIZE_OPTIONS = ["10", "25", "50"];
const DEFAULT_PAGE_SIZE = 25;

const ACTION_BADGE_COLORS: Record<string, string> = {
	create: "green",
	delete: "red",
	login: "grape",
	update: "blue",
};

const extractDeltas = (entry: AuditLogEntry) => {
	return (entry.revisions ?? [])
		.map((revision) => revision?.delta)
		.filter((delta): delta is Record<string, unknown> => {
			return !!delta && Object.keys(delta).length > 0;
		});
};

const formatTimestamp = (value: string) => {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	return new Intl.DateTimeFormat(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(date);
};

const getActorLabel = (entry: AuditLogEntry) => {
	const name = [entry.user?.first_name, entry.user?.last_name]
		.filter(Boolean)
		.join(" ")
		.trim();

	if (name.length > 0) return name;
	if (entry.user?.email) return entry.user.email;
	return t`System`;
};

const toSelectData = (options: AuditLogOption[]) =>
	options.map((option) => ({
		label: `${option.label} (${option.count})`,
		value: option.value,
	}));

export const AuditLogsCard = () => {
	const [selectedActions, setSelectedActions] = useState<string[]>([]);
	const [selectedCollections, setSelectedCollections] = useState<string[]>([]);
	const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
	// One cursor per page visited, the first page has none; going back drops the last.
	const [cursors, setCursors] = useState<(number | null)[]>([null]);
	const pageIndex = cursors.length - 1;
	const [showIps, setShowIps] = useState(false);
	const [expandedRows, setExpandedRows] = useState<Set<number>>(
		() => new Set(),
	);
	const [sorting, setSorting] = useState<SortingState>([
		{
			desc: true,
			id: "timestamp",
		},
	]);

	const activeSort = sorting[0];
	const sortDirection: "asc" | "desc" =
		activeSort?.id === "timestamp" && activeSort?.desc === false
			? "asc"
			: "desc";

	const toggleRowExpansion = useCallback((id: number) => {
		setExpandedRows((prev) => {
			const next = new Set(prev);
			if (next.has(id)) {
				next.delete(id);
			} else {
				next.add(id);
			}
			return next;
		});
	}, []);

	const isRowExpanded = useCallback(
		(id: number) => {
			return expandedRows.has(id);
		},
		[expandedRows],
	);

	const filters: AuditLogFilters = useMemo(
		() => ({
			actions: selectedActions,
			collections: selectedCollections,
		}),
		[selectedActions, selectedCollections],
	);

	const { data, error, isError, isFetching, isLoading, refetch } =
		useAuditLogsQuery({
			cursor: cursors[pageIndex] ?? null,
			filters,
			pageSize,
			sortDirection,
		});

	const { data: metadata, isLoading: isMetadataLoading } =
		useAuditLogMetadata();

	const exportMutation = useAuditLogsExport();

	const hasMore = data?.has_more ?? false;
	const nextCursor = data?.next_cursor ?? null;
	const tableData = data?.items ?? [];
	const displayedRows = useMemo(() => {
		if (tableData.length <= 1) return tableData;
		return [...tableData].sort((a, b) => {
			const aTime = new Date(a.timestamp).getTime();
			const bTime = new Date(b.timestamp).getTime();
			return sortDirection === "asc" ? aTime - bTime : bTime - aTime;
		});
	}, [tableData, sortDirection]);
	const goToFirstPage = useCallback(() => setCursors([null]), []);

	const columns = useMemo<ColumnDef<AuditLogEntry>[]>(
		() => [
			{
				accessorKey: "action",
				cell: ({ row }) => (
					<Badge
						variant="light"
						color={
							ACTION_BADGE_COLORS[row.original.action?.toLowerCase() ?? ""] ??
							"gray"
						}
						size="sm"
						className="w-fit"
					>
						{row.original.action}
					</Badge>
				),
				header: () => t`Type`,
			},
			{
				accessorKey: "collection",
				cell: ({ row }) => <Text size="sm">{row.original.collection}</Text>,
				header: () => t`Collection`,
			},
			{
				accessorKey: "item",
				cell: ({ row }) => {
					const deltas = extractDeltas(row.original);
					const hasRevisions = deltas.length > 0;
					const expanded = isRowExpanded(row.original.id);

					return (
						<Stack gap={4}>
							<Group
								gap="sm"
								wrap="nowrap"
								align="center"
								justify="space-between"
							>
								<div className="min-w-0">
									<Text size="sm" className="truncate whitespace-nowrap">
										{row.original.item}
									</Text>
									<Text
										size="xs"
										c="dimmed"
										className="mt-0.5 whitespace-nowrap"
									>
										#{row.original.id}
									</Text>
								</div>
								{hasRevisions ? (
									<Button
										data-testid="audit-logs-card-hide-data-button"
										size="xs"
										onClick={() => toggleRowExpansion(row.original.id)}
										leftSection={<DatabaseIcon size={20} />}
										aria-label={
											expanded ? t`Hide revision data` : t`Show revision data`
										}
									>
										{expanded ? t`Hide data` : t`Show data`}
									</Button>
								) : null}
							</Group>
						</Stack>
					);
				},
				header: () => t`Action on`,
			},
			{
				accessorKey: "timestamp",
				cell: ({ row }) => (
					<Text size="sm" className="whitespace-nowrap">
						{formatTimestamp(row.original.timestamp)}
					</Text>
				),
				enableSorting: true,
				header: () => t`Timestamp`,
			},
			{
				accessorKey: "user",
				cell: ({ row }) => (
					<Text size="sm" className="max-w-[180px] truncate">
						{getActorLabel(row.original)}
					</Text>
				),
				header: () => t`Action by`,
			},
			{
				accessorKey: "ip",
				cell: ({ row }) => {
					if (!row.original.ip) {
						return <Text size="sm">{t`Unknown`}</Text>;
					}

					return (
						<Text size="sm" className="font-mono">
							{showIps ? row.original.ip : t`Hidden`}
						</Text>
					);
				},
				header: () => t`IP address`,
			},
		],
		[isRowExpanded, showIps, toggleRowExpansion],
	);

	const table = useReactTable({
		columns,
		data: displayedRows,
		getCoreRowModel: getCoreRowModel(),
		manualSorting: true,
		onSortingChange: (updater) => {
			setSorting((prev) => {
				const updated = typeof updater === "function" ? updater(prev) : updater;
				const next = updated.filter((entry) => entry.id === "timestamp");
				if (next.length === 0) {
					return [{ desc: true, id: "timestamp" }];
				}
				return next;
			});
			goToFirstPage();
		},
		state: {
			sorting,
		},
	});

	const handlePageSizeChange = useCallback(
		(value: string | null) => {
			if (!value) return;
			const next = Number(value);
			setPageSize(next);
			goToFirstPage();
		},
		[goToFirstPage],
	);

	const handleActionsChange = useCallback(
		(value: string[]) => {
			setSelectedActions(value);
			goToFirstPage();
		},
		[goToFirstPage],
	);

	const handleCollectionsChange = useCallback(
		(value: string[]) => {
			setSelectedCollections(value);
			goToFirstPage();
		},
		[goToFirstPage],
	);

	const handleExport = async (format: AuditLogExportFormat) => {
		try {
			const result = await exportMutation.mutateAsync({ filters, format });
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
					? t`Audit logs exported to CSV`
					: t`Audit logs exported to JSON`,
			);
		} catch (exportError) {
			void notifyError(exportError);
		}
	};

	const isEmpty = !isLoading && displayedRows.length === 0;
	const displayFrom = displayedRows.length === 0 ? 0 : pageIndex * pageSize + 1;
	const displayTo = pageIndex * pageSize + displayedRows.length;

	return (
		<Paper
			withBorder
			p="lg"
			style={{ backgroundColor: "var(--app-background)" }}
		>
			<Stack gap="xl">
				<Group justify="space-between" align="flex-start">
					<Stack gap={4}>
						<Title order={4}>
							<Trans>Audit logs</Trans>
						</Title>
						<Text size="sm" c="dimmed" className="max-w-[520px]">
							<Trans>
								Review activity for your workspace. Filter by collection or
								action, and export the current view for further investigation.
							</Trans>
						</Text>
					</Stack>
					<Group gap="xs">
						<ActionIcon
							data-testid="audit-logs-card-refresh-audit-logs-button"
							variant="subtle"
							aria-label={t`Refresh audit logs`}
							onClick={() => refetch()}
							loading={isFetching && !isLoading}
							disabled={isFetching && !isLoading}
						>
							<ArrowClockwiseIcon size={20} />
						</ActionIcon>

						<Menu withinPortal position="bottom-end">
							<Menu.Target>
								<Button
									data-testid="audit-logs-card-export-button"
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
									data-testid="audit-logs-card-csv-menu-item"
									leftSection={<FileCsvIcon size={16} />}
									onClick={() => handleExport("csv")}
								>
									CSV
								</Menu.Item>
								<Menu.Item
									data-testid="audit-logs-card-json-menu-item"
									leftSection={<FileJsIcon size={16} />}
									onClick={() => handleExport("json")}
								>
									JSON
								</Menu.Item>
							</Menu.Dropdown>
						</Menu>
					</Group>
				</Group>

				<Stack gap="sm">
					<Group align="flex-end" gap="md" wrap="wrap">
						<MultiSelect
							label={t`Filter by action`}
							placeholder={
								isMetadataLoading ? t`Loading actions...` : t`All actions`
							}
							data={toSelectData(metadata?.actions ?? [])}
							value={selectedActions}
							onChange={handleActionsChange}
							searchable
							clearable
							nothingFoundMessage={t`No actions found`}
							className="min-w-[220px]"
							aria-label={t`Filter audit logs by action`}
							disabled={isMetadataLoading}
						/>

						<MultiSelect
							label={t`Filter by collection`}
							placeholder={
								isMetadataLoading
									? t`Loading collections...`
									: t`All collections`
							}
							data={toSelectData(metadata?.collections ?? [])}
							value={selectedCollections}
							onChange={handleCollectionsChange}
							searchable
							clearable
							nothingFoundMessage={t`No collections found`}
							className="min-w-[220px]"
							aria-label={t`Filter audit logs by collection`}
							disabled={isMetadataLoading}
						/>

						<Switch
							data-testid="audit-logs-card-show-ip-addresses-switch"
							label={t`Show IP addresses`}
							checked={showIps}
							onChange={(event) => setShowIps(event.currentTarget.checked)}
							labelPosition="left"
							size="sm"
						/>
					</Group>
				</Stack>

				{isError ? <ErrorNotice error={error} /> : null}

				<ScrollArea>
					<Table striped highlightOnHover>
						<Table.Thead>
							{table.getHeaderGroups().map((headerGroup) => (
								<Table.Tr key={headerGroup.id}>
									{headerGroup.headers.map((header) => {
										const canSort = header.column.getCanSort();
										const sortState = header.column.getIsSorted();
										const sortIcon =
											sortState === "desc" ? (
												<ArrowDownIcon size={16} />
											) : sortState === "asc" ? (
												<ArrowUpIcon size={16} />
											) : canSort ? (
												<ArrowsDownUpIcon
													size={16}
													color="var(--mantine-color-dimmed)"
												/>
											) : null;

										return (
											<Table.Th
												key={header.id}
												onClick={
													canSort
														? header.column.getToggleSortingHandler()
														: undefined
												}
												className={
													canSort ? "cursor-pointer select-none" : undefined
												}
												style={
													header.column.id === "item"
														? { width: "1%" }
														: undefined
												}
											>
												{header.isPlaceholder ? null : (
													<Group gap="xs" wrap="nowrap" align="center">
														{flexRender(
															header.column.columnDef.header,
															header.getContext(),
														)}
														{sortIcon}
													</Group>
												)}
											</Table.Th>
										);
									})}
								</Table.Tr>
							))}
						</Table.Thead>

						<Table.Tbody>
							{isLoading ? (
								<Table.Tr>
									<Table.Td colSpan={columns.length}>
										<Stack gap="xs" py="xs">
											<Skeleton height={16} />
											<Skeleton height={16} />
											<Skeleton height={16} />
										</Stack>
									</Table.Td>
								</Table.Tr>
							) : null}

							{!isLoading &&
								table.getRowModel().rows.map((row) => {
									const deltas = extractDeltas(row.original);
									const showDelta =
										deltas.length > 0 && isRowExpanded(row.original.id);

									return (
										<Fragment key={row.id}>
											<Table.Tr>
												{row.getVisibleCells().map((cell) => (
													<Table.Td key={cell.id}>
														{flexRender(
															cell.column.columnDef.cell,
															cell.getContext(),
														)}
													</Table.Td>
												))}
											</Table.Tr>
											{showDelta ? (
												<Table.Tr>
													<Table.Td colSpan={columns.length}>
														<Stack gap="xs">
															{deltas.map((delta, index) => {
																const revisionNumber = index + 1;

																return (
																	<Stack key={revisionNumber} gap="xs">
																		<Text size="xs" c="dimmed">
																			<Trans>Revision #{revisionNumber}</Trans>
																		</Text>
																		<Code
																			block
																			style={{
																				whiteSpace: "pre-wrap",
																				wordBreak: "break-word",
																			}}
																		>
																			{JSON.stringify(delta, null, 2)}
																		</Code>
																	</Stack>
																);
															})}
														</Stack>
													</Table.Td>
												</Table.Tr>
											) : null}
										</Fragment>
									);
								})}

							{isEmpty ? (
								<Table.Tr>
									<Table.Td colSpan={columns.length}>
										<Text size="sm" c="dimmed" py="xs">
											<Trans>No audit logs match the current filters.</Trans>
										</Text>
									</Table.Td>
								</Table.Tr>
							) : null}
						</Table.Tbody>
					</Table>
				</ScrollArea>

				<Group justify="space-between" align="center">
					<Group gap="sm" align="center">
						<Select
							label={t`Rows per page`}
							data={PAGE_SIZE_OPTIONS}
							value={pageSize.toString()}
							onChange={handlePageSizeChange}
							allowDeselect={false}
							className="w-[140px]"
						/>

						<Text size="sm" c="dimmed">
							{displayedRows.length === 0 && pageIndex === 0 ? (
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
							data-testid="audit-logs-card-previous-button"
							variant="default"
							size="xs"
							disabled={pageIndex === 0}
							onClick={() => setCursors((prev) => prev.slice(0, -1))}
						>
							<Trans>Previous</Trans>
						</Button>
						<Button
							data-testid="audit-logs-card-next-button"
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

export default AuditLogsCard;
