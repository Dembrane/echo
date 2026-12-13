import { Box, Button, Group, Loader, Stack, Text } from "@mantine/core";
import { type ReactNode, useCallback, useEffect, useMemo } from "react";
import { useStaffTableAccess } from "@/features/staff/shell/useStaffGrant";
import {
	filterUuidEntityIds,
	useCustomFields,
	useCustomFieldValues,
	useSavedViews,
} from "./api";
import {
	computeFooterRollups,
	DEFAULT_VIEW_STATE,
	defaultOperatorForKind,
	downloadCsv,
	evaluateFiltersAndSort,
	exportToCsv,
	formatEur,
	isViewDirty,
	normalizeSavedViewState,
	orderColumns,
	stateFromPreset,
	stateFromSavedView,
	useViewUrlState,
} from "./evaluate";
import { canDownloadRows } from "./exportPolicy";
import { KanbanBoard } from "./KanbanBoard";
import { buildCustomFieldColumns, RecordTable } from "./RecordTable";
import type {
	BulkActionDef,
	CustomFieldDef,
	CustomFieldValueRecord,
	KanbanStageDef,
	QuickFilterDef,
	RecordOpenHandlers,
	SavedViewPreset,
	SavedViewRecord,
	StaffColumnDef,
	ViewLayout,
	ViewState,
} from "./types";
import { ViewToolbar } from "./ViewToolbar";

export interface StaffBoardConfig<T> {
	stages: readonly KanbanStageDef[];
	getStage: (item: T) => string;
	getCardTitle: (item: T) => string;
	getCardSubtitle?: (item: T) => string | null | undefined;
	getValueEur?: (item: T) => number | null | undefined;
	defaultCardFields?: readonly string[];
	onCreateInStage?: (stageId: string) => void;
	renderCard?: (item: T) => ReactNode;
	onMoveStage?: (item: T, newStage: string) => void;
}

export interface StaffDataViewProps<T> extends RecordOpenHandlers<T> {
	objectKey: string;
	rows: readonly T[];
	columns: readonly StaffColumnDef<T>[];
	getRowId: (row: T) => string;
	presets?: readonly SavedViewPreset[];
	savedViews?: readonly SavedViewRecord[];
	enableRemoteViews?: boolean;
	enableCustomFields?: boolean;
	customFields?: readonly CustomFieldDef[];
	customFieldValues?: readonly CustomFieldValueRecord[];
	defaultState?: Partial<ViewState>;
	urlNamespace?: string;
	primaryAction?: ReactNode;
	quickFilters?: readonly QuickFilterDef[];
	onCreateRow?: () => void;
	createRowLabel?: string;
	selectable?: boolean;
	bulkActions?: readonly BulkActionDef<T>[];
	searchPlaceholder?: string;
	csvFilename?: string;
	enableCsvExport?: boolean;
	board?: StaffBoardConfig<T>;
	renderSummary?: (
		filteredRows: readonly T[],
		allRows: readonly T[],
	) => ReactNode;
	availableLayouts?: readonly ViewLayout[];
	isLoading?: boolean;
	emptyTitle?: string;
	emptyDescription?: string;
}

const DEFAULT_PRESETS: readonly SavedViewPreset[] = [
	{ id: "all", name: "All" },
];

const HAIRLINE_BOX_STYLE = {
	borderBottom: "var(--app-stroke) solid var(--app-quiet)",
	borderTop: "var(--app-stroke) solid var(--app-quiet)",
} as const;

export function StaffDataView<T>({
	objectKey,
	rows,
	columns,
	getRowId,
	presets = DEFAULT_PRESETS,
	savedViews: externalSavedViews,
	enableRemoteViews: requestSavedViews = true,
	enableCustomFields: requestFields = false,
	customFields: externalCustomFields,
	customFieldValues: externalCustomFieldValues,
	defaultState,
	urlNamespace,
	primaryAction,
	quickFilters,
	onCreateRow,
	createRowLabel,
	selectable = false,
	bulkActions,
	onRowClick,
	onOpenPeek,
	onOpenFull,
	openLabel,
	searchPlaceholder,
	csvFilename,
	enableCsvExport = true,
	board,
	renderSummary,
	availableLayouts: explicitLayouts,
	isLoading = false,
	emptyTitle = "No records yet",
	emptyDescription = "Records will appear here once created.",
}: StaffDataViewProps<T>) {
	const { read: canRead, write: canChange } = useStaffTableAccess(
		objectKey,
		requestSavedViews || requestFields,
	);
	const enableRemoteViews = requestSavedViews && canRead;
	const enableCustomFields = requestFields && canRead;
	const defaultHiddenColumns = useMemo(
		() => columns.filter((col) => col.defaultHidden).map((col) => col.id),
		[columns],
	);

	const firstPreset = presets[0];

	const initialViewDefaults = useMemo<Partial<ViewState>>(
		() => ({
			activeViewId: firstPreset?.id ?? null,
			filters: firstPreset?.filters ?? [],
			groupBy: firstPreset?.groupBy ?? null,
			hiddenColumns: firstPreset?.hiddenColumns ?? defaultHiddenColumns,
			layout: firstPreset?.layout ?? "table",
			q: "",
			sorts: firstPreset?.sorts ?? [],
			...defaultState,
		}),
		[firstPreset, defaultHiddenColumns, defaultState],
	);

	const fullDefaults = useMemo<ViewState>(
		() => ({
			...DEFAULT_VIEW_STATE,
			...initialViewDefaults,
		}),
		[initialViewDefaults],
	);

	const shouldFetchSavedViews =
		enableRemoteViews && externalSavedViews === undefined;
	const savedViewsQuery = useSavedViews(objectKey, shouldFetchSavedViews);
	const resolvedSavedViews = useMemo(
		() =>
			externalSavedViews ??
			(enableRemoteViews ? (savedViewsQuery.data ?? []) : []),
		[externalSavedViews, enableRemoteViews, savedViewsQuery.data],
	);

	const chromeBaseline = useCallback(
		(viewId: string | null) => {
			if (!viewId) return undefined;
			const match = resolvedSavedViews.find((view) => view.id === viewId);
			return match ? normalizeSavedViewState(match.state) : undefined;
		},
		[resolvedSavedViews],
	);

	const { state, setViewState } = useViewUrlState(initialViewDefaults, {
		chromeBaseline,
		namespace: urlNamespace,
		storageKey: `${objectKey}:${urlNamespace ?? "main"}`,
	});

	const rowIds = useMemo(
		() => rows.map((row) => getRowId(row)),
		[rows, getRowId],
	);
	const validUuidRowIds = useMemo(() => filterUuidEntityIds(rowIds), [rowIds]);

	const shouldFetchFields =
		enableCustomFields && externalCustomFields === undefined;
	const fieldsQuery = useCustomFields(objectKey, {
		enabled: shouldFetchFields,
	});
	const resolvedCustomFields = useMemo(
		() =>
			externalCustomFields ??
			(enableCustomFields ? (fieldsQuery.data ?? []) : []),
		[externalCustomFields, enableCustomFields, fieldsQuery.data],
	);

	const shouldFetchValues =
		(enableCustomFields || resolvedCustomFields.length > 0) &&
		externalCustomFieldValues === undefined &&
		validUuidRowIds.length > 0;
	const valuesQuery = useCustomFieldValues(
		objectKey,
		validUuidRowIds,
		shouldFetchValues,
	);
	const resolvedFieldValues =
		externalCustomFieldValues ?? valuesQuery.data ?? [];

	const customValuesByEntity = useMemo(() => {
		const outer = new Map<string, Map<string, CustomFieldValueRecord>>();
		for (const record of resolvedFieldValues) {
			let inner = outer.get(record.entity_id);
			if (!inner) {
				inner = new Map<string, CustomFieldValueRecord>();
				outer.set(record.entity_id, inner);
			}
			inner.set(record.field_id, record);
			if (record.slug) inner.set(record.slug, record);
		}
		return outer;
	}, [resolvedFieldValues]);

	const allColumns = useMemo(() => {
		if (resolvedCustomFields.length === 0) return columns;
		const existing = new Set(columns.map((c) => c.id));
		const customCols = buildCustomFieldColumns(
			resolvedCustomFields,
			getRowId,
			customValuesByEntity,
		).filter((c) => !existing.has(c.id));
		return [...columns, ...customCols];
	}, [columns, resolvedCustomFields, getRowId, customValuesByEntity]);

	const visibleColumns = useMemo(() => {
		const hidden = new Set(state.hiddenColumns);
		return orderColumns(allColumns, state.columnOrder).filter(
			(col) => !hidden.has(col.id),
		);
	}, [allColumns, state.columnOrder, state.hiddenColumns]);

	const filteredRows = useMemo(
		() => evaluateFiltersAndSort(rows, allColumns, state),
		[rows, allColumns, state],
	);

	const availableLayouts = useMemo<readonly ViewLayout[]>(() => {
		if (explicitLayouts && explicitLayouts.length > 0) return explicitLayouts;
		const list: ViewLayout[] = ["table"];
		if (board) list.push("board");
		if (renderSummary) list.push("summary");
		return list;
	}, [explicitLayouts, board, renderSummary]);

	const activeId = state.activeViewId ?? firstPreset?.id ?? null;

	const activeSavedView = useMemo(
		() => resolvedSavedViews.find((view) => view.id === activeId) ?? null,
		[resolvedSavedViews, activeId],
	);

	const activePreset = useMemo(
		() =>
			presets.find((preset) => preset.id === activeId) ?? firstPreset ?? null,
		[presets, activeId, firstPreset],
	);

	const baseline = useMemo<ViewState>(() => {
		if (activeSavedView) {
			return stateFromSavedView(activeSavedView, fullDefaults);
		}
		if (activePreset) {
			// Presets without a layout keep whatever layout is showing.
			return {
				...stateFromPreset(activePreset, fullDefaults),
				layout: activePreset.layout ?? state.layout,
			};
		}
		return fullDefaults;
	}, [activeSavedView, activePreset, fullDefaults, state.layout]);

	const isDirty = useMemo(
		() => isViewDirty(state, baseline),
		[state, baseline],
	);

	// A link that names a preset (`?view=expiring_60d`) without its filters
	// applies them, so the rows match the highlighted tab.
	const linkedPresetId = activeSavedView ? null : (activePreset?.id ?? null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when the linked preset changes, not on every state edit
	useEffect(() => {
		if (!activePreset || activeSavedView) return;
		// Only a view the URL picked, not the caller's own default view.
		if (state.activeViewId === fullDefaults.activeViewId) return;
		const target = stateFromPreset(activePreset, fullDefaults);
		const shape = (s: ViewState) =>
			JSON.stringify([
				s.filters.map((f) => [f.field, f.operator, f.value ?? null]),
				s.sorts,
				s.groupBy,
			]);
		if (
			shape(state) === shape(fullDefaults) &&
			shape(target) !== shape(fullDefaults)
		) {
			setViewState({
				filters: target.filters,
				groupBy: target.groupBy,
				hiddenColumns: target.hiddenColumns,
				sorts: target.sorts,
			});
		}
	}, [linkedPresetId]);

	const handleSelectPreset = useCallback(
		(preset: SavedViewPreset) => {
			setViewState((current) => ({
				...stateFromPreset(preset, fullDefaults),
				layout: preset.layout ?? current.layout,
			}));
		},
		[fullDefaults, setViewState],
	);

	const handleSelectSavedView = useCallback(
		(view: SavedViewRecord) => {
			setViewState(stateFromSavedView(view, fullDefaults));
		},
		[fullDefaults, setViewState],
	);

	const handleReset = useCallback(() => {
		setViewState(baseline);
	}, [baseline, setViewState]);

	const handleAddFilter = useCallback(
		(field: string) => {
			const col = allColumns.find((c) => c.id === field);
			const operator = defaultOperatorForKind(col?.kind ?? "text");
			const id =
				typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
					? crypto.randomUUID()
					: undefined;
			setViewState((current) => ({
				filters: [...current.filters, { field, id, operator }],
			}));
		},
		[allColumns, setViewState],
	);

	const handleExportCsv = useCallback(() => {
		const csv = exportToCsv(
			filteredRows,
			visibleColumns.length > 0 ? visibleColumns : allColumns,
		);
		downloadCsv(csvFilename ?? `${objectKey}-export.csv`, csv);
	}, [filteredRows, visibleColumns, allColumns, csvFilename, objectKey]);

	const hasActiveFilters =
		state.q.trim().length > 0 || state.filters.length > 0;

	const summaryRollups = useMemo(
		() => computeFooterRollups(filteredRows, allColumns),
		[filteredRows, allColumns],
	);

	return (
		<Stack gap="md">
			<ViewToolbar
				objectKey={objectKey}
				presets={presets}
				savedViews={resolvedSavedViews}
				enableRemoteViews={enableRemoteViews && canChange}
				enableCustomFields={enableCustomFields && canChange}
				columns={allColumns}
				state={state}
				onChange={setViewState}
				availableLayouts={availableLayouts}
				onSelectPreset={handleSelectPreset}
				onSelectSavedView={handleSelectSavedView}
				isDirty={isDirty}
				onReset={handleReset}
				quickFilters={quickFilters}
				onExportCsv={
					enableCsvExport && canDownloadRows(objectKey)
						? handleExportCsv
						: undefined
				}
				primaryAction={primaryAction}
				searchPlaceholder={searchPlaceholder}
				hasBoard={Boolean(board)}
			/>

			{isLoading ? (
				<Box py="xl" style={HAIRLINE_BOX_STYLE}>
					<Group justify="center" gap="sm">
						<Loader size="sm" />
						<Text size="sm" c="dimmed">
							Loading records...
						</Text>
					</Group>
				</Box>
			) : rows.length === 0 ? (
				<Box p="xl" style={HAIRLINE_BOX_STYLE}>
					<Stack gap="xs" align="center">
						<Text size="sm">
							<b>{emptyTitle}</b>
						</Text>
						<Text size="xs" c="dimmed">
							{emptyDescription}
						</Text>
					</Stack>
				</Box>
			) : filteredRows.length === 0 && hasActiveFilters ? (
				<Box p="xl" style={HAIRLINE_BOX_STYLE}>
					<Stack gap="sm" align="center">
						<Text size="sm">
							<b>No matching records</b>
						</Text>
						<Text size="xs" c="dimmed">
							No records matched the active search or filter criteria.
						</Text>
						<Button
							size="xs"
							onClick={() => setViewState({ filters: [], q: "" })}
						>
							Clear filters
						</Button>
					</Stack>
				</Box>
			) : state.layout === "board" && board ? (
				<KanbanBoard
					rows={filteredRows}
					stages={board.stages}
					getItemId={getRowId}
					getStage={board.getStage}
					getCardTitle={board.getCardTitle}
					getCardSubtitle={board.getCardSubtitle}
					getValueEur={board.getValueEur}
					renderCard={board.renderCard}
					onCardClick={onRowClick}
					onOpenPeek={onOpenPeek}
					onOpenFull={onOpenFull}
					onMoveStage={board.onMoveStage}
					columns={allColumns}
					cardFields={state.boardCardFields ?? board.defaultCardFields}
					collapsedStages={state.collapsedGroups}
					onCollapsedStagesChange={(ids) =>
						setViewState({ collapsedGroups: ids })
					}
					hideEmptyGroups={state.hideEmptyGroups}
					onCreateInStage={board.onCreateInStage}
				/>
			) : state.layout === "summary" ? (
				renderSummary ? (
					<Box>{renderSummary(filteredRows, rows)}</Box>
				) : (
					<Box p="md" style={HAIRLINE_BOX_STYLE}>
						<Group gap="lg" wrap="wrap">
							<Stack gap={4}>
								<Text size="xs" c="dimmed">
									Matching records
								</Text>
								<Text size="lg" style={{ fontVariantNumeric: "tabular-nums" }}>
									<b>{filteredRows.length.toLocaleString()}</b>
								</Text>
							</Stack>
							{Object.entries(summaryRollups).map(([colId, rollup]) => {
								const col = allColumns.find((c) => c.id === colId);
								const formatted =
									rollup.spec.format === "currency" &&
									rollup.spec.kind !== "count"
										? `${rollup.spec.label ?? (rollup.spec.kind === "sum" ? "Sum" : "Avg")} ${formatEur(rollup.value)}`
										: rollup.formatted;
								return (
									<Stack key={colId} gap={4}>
										<Text size="xs" c="dimmed">
											{col?.label ?? colId}
										</Text>
										<Text
											size="lg"
											style={{ fontVariantNumeric: "tabular-nums" }}
										>
											<b>{formatted}</b>
										</Text>
									</Stack>
								);
							})}
						</Group>
					</Box>
				)
			) : (
				<RecordTable
					rows={filteredRows}
					columns={allColumns}
					getRowId={getRowId}
					sorts={state.sorts}
					onSortsChange={(sorts) => setViewState({ sorts })}
					hiddenColumns={state.hiddenColumns}
					groupBy={state.groupBy}
					selectable={selectable}
					bulkActions={bulkActions}
					onRowClick={onRowClick}
					onOpenPeek={onOpenPeek}
					onOpenFull={onOpenFull}
					openLabel={openLabel}
					columnOrder={state.columnOrder}
					columnWidths={state.columnWidths}
					frozenColumns={state.frozenColumns}
					aggregations={state.aggregations}
					density={state.density}
					wrapCells={state.wrapCells}
					wrappedColumns={state.wrappedColumns}
					collapsedGroups={state.collapsedGroups}
					hideEmptyGroups={state.hideEmptyGroups}
					onViewChange={setViewState}
					onAddFilter={handleAddFilter}
					onCreateRow={onCreateRow}
					createRowLabel={createRowLabel}
				/>
			)}
		</Stack>
	);
}
