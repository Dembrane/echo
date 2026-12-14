import { Box, Button, Checkbox, Group, Menu, Text } from "@mantine/core";
import {
	ArrowSquareOut,
	CaretDown,
	CaretRight,
	Check,
	Plus,
} from "@phosphor-icons/react";
import {
	type CSSProperties,
	Fragment,
	type KeyboardEvent,
	type MouseEvent as ReactMouseEvent,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { ColumnHeaderMenu } from "./ColumnHeaderMenu";
import {
	AGGREGATION_LABELS,
	aggregationOptionsForKind,
	computeAggregation,
	groupRows,
	orderColumns,
	resolveAggregationFn,
} from "./evaluate";
import styles from "./recordTable.module.css";
import { SelectPill, TypedCell } from "./TypedCells";
import type {
	BulkActionDef,
	ColumnAggregationFn,
	ColumnDef,
	CustomFieldDef,
	CustomFieldValueRecord,
	FieldKind,
	RecordTableViewProps,
	SortRule,
} from "./types";
import { isNumericKind, normalizeSelectOptions } from "./types";

const CHECKBOX_GUTTER_WIDTH = 32;
const DEFAULT_MIN_WIDTH = 96;
const AUTO_FIT_MAX_WIDTH = 520;
const HEADER_ICON_AND_PADDING_PX = 56;
const HEADER_CHAR_PX = 8;

export function buildCustomFieldColumns<T>(
	customFields: readonly CustomFieldDef[],
	getRowId: (row: T) => string,
	valuesByEntity?: ReadonlyMap<
		string,
		ReadonlyMap<string, CustomFieldValueRecord>
	>,
): ColumnDef<T>[] {
	return customFields
		.filter((field) => !field.archived_at)
		.map((field): ColumnDef<T> => {
			const colId = `cf:${field.slug}`;
			const options = normalizeSelectOptions(field.options);
			return {
				accessor: (row) => {
					const entityValues = valuesByEntity?.get(getRowId(row));
					return (
						entityValues?.get(field.id)?.value ??
						entityValues?.get(field.slug)?.value ??
						null
					);
				},
				align: isNumericKind(field.field_type) ? "right" : "left",
				filterable: true,
				groupable:
					field.field_type === "select" || field.field_type === "boolean",
				hideable: true,
				id: colId,
				isCustomField: true,
				kind: field.field_type,
				label: field.label,
				options,
				render: (_row, value) => (
					<TypedCell kind={field.field_type} value={value} options={options} />
				),
				sortable: true,
			};
		});
}

function headerMinWidthForColumn<T>(col: ColumnDef<T>): number {
	const labelLen = col.label.trim().length;
	const labelFloor =
		labelLen > 0
			? Math.min(
					240,
					Math.ceil(labelLen * HEADER_CHAR_PX) + HEADER_ICON_AND_PADDING_PX,
				)
			: DEFAULT_MIN_WIDTH;
	const kindFloor =
		col.kind === "date"
			? 144
			: col.kind === "currency" || col.kind === "currency_eur"
				? 124
				: 0;
	const actionFloor =
		col.id === "actions" ||
		col.id.endsWith("_action") ||
		col.id.endsWith("Action")
			? 112
			: 0;
	return Math.max(
		col.minWidth ?? DEFAULT_MIN_WIDTH,
		labelFloor,
		kindFloor,
		actionFloor,
	);
}

function defaultWidthForColumn<T>(col: ColumnDef<T>, index: number): number {
	const minWidth = headerMinWidthForColumn(col);
	if (typeof col.width === "number" && Number.isFinite(col.width)) {
		return Math.max(minWidth, col.width);
	}
	if (typeof col.width === "string") {
		const pxMatch = /^(\d+)px$/i.exec(col.width.trim());
		if (pxMatch) {
			return Math.max(minWidth, Number(pxMatch[1]));
		}
	}
	if (col.isPrimary || index === 0) return Math.max(minWidth, 240);
	const byKind: Record<FieldKind, number> = {
		boolean: 108,
		currency: 136,
		currency_eur: 136,
		date: 160,
		email: 210,
		multi_select: 200,
		multiselect: 200,
		number: 116,
		select: 152,
		text: 180,
		url: 200,
	};
	return Math.max(minWidth, byKind[col.kind] ?? 160);
}

function resolveCellTitle(value: unknown): string | undefined {
	if (value === null || value === undefined) return undefined;
	if (typeof value === "string") {
		const trimmed = value.trim();
		return trimmed.length > 0 ? trimmed : undefined;
	}
	if (typeof value === "number") return String(value);
	if (Array.isArray(value)) {
		const joined = value.map(String).filter(Boolean).join(", ");
		return joined.length > 0 ? joined : undefined;
	}
	return undefined;
}

export interface RecordTableProps<T> extends RecordTableViewProps<T> {
	rows: readonly T[];
	columns: readonly ColumnDef<T>[];
	getRowId: (row: T) => string;
	sorts: readonly SortRule[];
	onSortsChange: (nextSorts: SortRule[]) => void;
	hiddenColumns?: readonly string[];
	groupBy?: string | null;
	selectable?: boolean;
	bulkActions?: readonly BulkActionDef<T>[];
	customFields?: readonly CustomFieldDef[];
	customFieldValues?: readonly CustomFieldValueRecord[];
	emptyTitle?: string;
	emptyDescription?: string;
}

export function RecordTable<T>({
	rows,
	columns,
	getRowId,
	sorts,
	onSortsChange,
	hiddenColumns = [],
	groupBy = null,
	selectable = false,
	bulkActions = [],
	onRowClick,
	onOpenPeek,
	onOpenFull,
	openLabel = "Open",
	columnOrder,
	columnWidths,
	frozenColumns,
	aggregations,
	density = "default",
	wrapCells = false,
	wrappedColumns = [],
	collapsedGroups,
	hideEmptyGroups = false,
	onViewChange,
	onAddFilter,
	onCreateRow,
	createRowLabel = "New",
	customFields,
	customFieldValues,
	emptyTitle = "No records found",
	emptyDescription = "Adjust your search or filters to see matching records.",
}: RecordTableProps<T>) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const scrollContainerRef = useRef<HTMLDivElement | null>(null);
	const tableRef = useRef<HTMLTableElement | null>(null);
	const rowRefs = useRef(new Map<string, HTMLTableRowElement>());
	const lastSelectedIndexRef = useRef<number | null>(null);
	const pendingShiftRef = useRef(false);

	const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
	const [focusedRowId, setFocusedRowId] = useState<string | null>(null);
	const [resizingColId, setResizingColId] = useState<string | null>(null);

	// Local fallbacks when RecordTable is used standalone without onViewChange.
	const [localWidths, setLocalWidths] = useState<Record<string, number>>({});
	const [localCollapsedGroups, setLocalCollapsedGroups] = useState<string[]>(
		[],
	);
	const [localAggregations, setLocalAggregations] = useState<
		Record<string, ColumnAggregationFn>
	>({});

	const effectiveWidths = useMemo(
		() => ({ ...localWidths, ...columnWidths }),
		[localWidths, columnWidths],
	);
	const effectiveCollapsed = collapsedGroups ?? localCollapsedGroups;
	const collapsedSet = useMemo(
		() => new Set(effectiveCollapsed),
		[effectiveCollapsed],
	);
	const effectiveAggregations = useMemo(
		() => ({ ...localAggregations, ...aggregations }),
		[localAggregations, aggregations],
	);
	const wrappedSet = useMemo(() => new Set(wrappedColumns), [wrappedColumns]);

	// Open behaviour contract from types.ts
	const handleRowActivate = onRowClick ?? onOpenPeek;
	const handleOpenPeek = onOpenPeek ?? onRowClick;
	const handleOpenFull = onOpenFull ?? handleOpenPeek;
	const canOpen = Boolean(handleOpenPeek);

	const showSelection = selectable || bulkActions.length > 0;

	const valuesByEntity = useMemo(() => {
		if (!customFieldValues || customFieldValues.length === 0) return undefined;
		const outer = new Map<string, Map<string, CustomFieldValueRecord>>();
		for (const record of customFieldValues) {
			let inner = outer.get(record.entity_id);
			if (!inner) {
				inner = new Map<string, CustomFieldValueRecord>();
				outer.set(record.entity_id, inner);
			}
			inner.set(record.field_id, record);
			if (record.slug) inner.set(record.slug, record);
		}
		return outer;
	}, [customFieldValues]);

	// Keep customFields working if passed, without duplicating columns already merged by the parent view.
	const allColumns = useMemo(() => {
		if (!customFields || customFields.length === 0) return columns;
		const existingIds = new Set(columns.map((c) => c.id));
		const customCols = buildCustomFieldColumns(
			customFields,
			getRowId,
			valuesByEntity,
		).filter((c) => !existingIds.has(c.id));
		return customCols.length > 0 ? [...columns, ...customCols] : columns;
	}, [columns, customFields, getRowId, valuesByEntity]);

	const visibleColumns = useMemo(() => {
		const ordered = orderColumns(allColumns, columnOrder);
		const hidden = new Set(hiddenColumns);
		const filtered = ordered.filter((col) => !hidden.has(col.id));
		return filtered.length > 0 ? filtered : ordered.slice(0, 1);
	}, [allColumns, columnOrder, hiddenColumns]);

	const columnLayout = useMemo(() => {
		const widths = visibleColumns.map((col, idx) => {
			const override = effectiveWidths[col.id];
			const minWidth = col.minWidth ?? DEFAULT_MIN_WIDTH;
			if (typeof override === "number" && Number.isFinite(override)) {
				return Math.max(minWidth, Math.round(override));
			}
			return defaultWidthForColumn(col, idx);
		});

		const frozenCount = Math.min(
			Math.max(0, frozenColumns ?? 1),
			visibleColumns.length,
		);

		const leftOffsets: number[] = [];
		let cursor = showSelection ? CHECKBOX_GUTTER_WIDTH : 0;
		for (let i = 0; i < widths.length; i += 1) {
			leftOffsets.push(cursor);
			cursor += widths[i];
		}

		const primaryColId =
			visibleColumns.find((c) => c.isPrimary)?.id ??
			visibleColumns[0]?.id ??
			null;

		const cssVars: Record<string, string> = {};
		for (let i = 0; i < widths.length; i += 1) {
			cssVars[`--rt-col-w-${i}`] = `${widths[i]}px`;
			if (i < frozenCount) {
				cssVars[`--rt-col-left-${i}`] = `${leftOffsets[i]}px`;
			}
		}

		return {
			cssVars: cssVars as CSSProperties,
			frozenCount,
			leftOffsets,
			primaryColId,
			totalWidth: cursor,
			widths,
		};
	}, [visibleColumns, effectiveWidths, frozenColumns, showSelection]);

	const groupColumn = useMemo(() => {
		if (!groupBy) return null;
		return allColumns.find((col) => col.id === groupBy) ?? null;
	}, [allColumns, groupBy]);

	const groupedSections = useMemo(() => {
		if (!groupColumn) return null;
		return groupRows(rows, groupColumn, { hideEmpty: hideEmptyGroups });
	}, [rows, groupColumn, hideEmptyGroups]);

	const navigableRows = useMemo(() => {
		if (!groupedSections) return [...rows];
		const out: T[] = [];
		for (const section of groupedSections) {
			if (collapsedSet.has(section.key)) continue;
			out.push(...section.rows);
		}
		return out;
	}, [groupedSections, rows, collapsedSet]);

	const navigableRowIds = useMemo(
		() => navigableRows.map((row) => getRowId(row)),
		[navigableRows, getRowId],
	);

	const visibleRowIds = useMemo(
		() => new Set(rows.map((row) => getRowId(row))),
		[rows, getRowId],
	);

	const selectedVisibleRows = useMemo(
		() => rows.filter((row) => selectedIds.has(getRowId(row))),
		[rows, selectedIds, getRowId],
	);

	const allSelected =
		rows.length > 0 && selectedVisibleRows.length === rows.length;
	const someSelected =
		selectedVisibleRows.length > 0 && selectedVisibleRows.length < rows.length;

	const clearSelection = useCallback(() => {
		setSelectedIds(new Set());
		lastSelectedIndexRef.current = null;
	}, []);

	// Horizontal scroll listener toggles data-scrolled-x without React re-renders.
	useEffect(() => {
		const el = scrollContainerRef.current;
		if (!el) return;
		let wasScrolled = el.scrollLeft > 0;
		el.dataset.scrolledX = wasScrolled ? "true" : "false";
		const onScroll = () => {
			const isScrolled = el.scrollLeft > 0;
			if (isScrolled !== wasScrolled) {
				wasScrolled = isScrolled;
				el.dataset.scrolledX = isScrolled ? "true" : "false";
			}
		};
		el.addEventListener("scroll", onScroll, { passive: true });
		return () => el.removeEventListener("scroll", onScroll);
	}, []);

	const toggleSelectAll = useCallback(() => {
		if (allSelected) {
			clearSelection();
		} else {
			setSelectedIds(new Set(visibleRowIds));
		}
	}, [allSelected, clearSelection, visibleRowIds]);

	const toggleRowSelection = useCallback(
		(rowId: string, navIndex: number, shiftKey: boolean) => {
			setSelectedIds((prev) => {
				const next = new Set(prev);
				const anchor = lastSelectedIndexRef.current;
				if (shiftKey && anchor !== null && navIndex >= 0) {
					const start = Math.min(anchor, navIndex);
					const end = Math.max(anchor, navIndex);
					const shouldSelect = !prev.has(rowId);
					for (let i = start; i <= end; i += 1) {
						const id = navigableRowIds[i];
						if (!id) continue;
						if (shouldSelect) next.add(id);
						else next.delete(id);
					}
					return next;
				}
				if (next.has(rowId)) next.delete(rowId);
				else next.add(rowId);
				return next;
			});
			lastSelectedIndexRef.current = navIndex;
		},
		[navigableRowIds],
	);

	const toggleGroupSelection = useCallback(
		(groupRowsList: readonly T[]) => {
			const ids = groupRowsList.map((row) => getRowId(row));
			if (ids.length === 0) return;
			setSelectedIds((prev) => {
				const allInGroup = ids.every((id) => prev.has(id));
				const next = new Set(prev);
				for (const id of ids) {
					if (allInGroup) next.delete(id);
					else next.add(id);
				}
				return next;
			});
		},
		[getRowId],
	);

	const toggleGroupCollapse = useCallback(
		(groupKey: string) => {
			const next = collapsedSet.has(groupKey)
				? effectiveCollapsed.filter((k) => k !== groupKey)
				: [...effectiveCollapsed, groupKey];
			if (onViewChange) {
				onViewChange({ collapsedGroups: next });
			} else {
				setLocalCollapsedGroups(next);
			}
		},
		[collapsedSet, effectiveCollapsed, onViewChange],
	);

	const commitColumnWidth = useCallback(
		(colId: string, width: number) => {
			const rounded = Math.round(width);
			if (onViewChange) {
				onViewChange({
					columnWidths: {
						...columnWidths,
						[colId]: rounded,
					},
				});
			} else {
				setLocalWidths((prev) => ({ ...prev, [colId]: rounded }));
			}
		},
		[columnWidths, onViewChange],
	);

	const handleResizePointerDown = useCallback(
		(
			event: ReactPointerEvent<HTMLButtonElement>,
			col: ColumnDef<T>,
			colIndex: number,
		) => {
			event.preventDefault();
			event.stopPropagation();

			const tableEl = tableRef.current;
			if (!tableEl) return;

			const startX = event.clientX;
			const startWidth = columnLayout.widths[colIndex];
			const minWidth = col.minWidth ?? DEFAULT_MIN_WIDTH;
			const baseTotalWidth = columnLayout.totalWidth;
			const baseLeftOffsets = columnLayout.leftOffsets;
			const frozenCount = columnLayout.frozenCount;
			let currentWidth = startWidth;

			setResizingColId(col.id);

			const handlePointerMove = (moveEvent: PointerEvent) => {
				const delta = moveEvent.clientX - startX;
				currentWidth = Math.max(minWidth, Math.round(startWidth + delta));
				const widthDiff = currentWidth - startWidth;
				tableEl.style.setProperty(
					`--rt-col-w-${colIndex}`,
					`${currentWidth}px`,
				);
				tableEl.style.width = `${baseTotalWidth + widthDiff}px`;
				if (colIndex < frozenCount) {
					for (let j = colIndex + 1; j < frozenCount; j += 1) {
						tableEl.style.setProperty(
							`--rt-col-left-${j}`,
							`${baseLeftOffsets[j] + widthDiff}px`,
						);
					}
				}
			};

			const handlePointerUp = () => {
				window.removeEventListener("pointermove", handlePointerMove);
				window.removeEventListener("pointerup", handlePointerUp);
				window.removeEventListener("pointercancel", handlePointerUp);
				setResizingColId(null);
				if (currentWidth !== startWidth) {
					commitColumnWidth(col.id, currentWidth);
				}
			};

			window.addEventListener("pointermove", handlePointerMove);
			window.addEventListener("pointerup", handlePointerUp);
			window.addEventListener("pointercancel", handlePointerUp);
		},
		[columnLayout, commitColumnWidth],
	);

	const handleResizeAutoFit = useCallback(
		(
			event: ReactMouseEvent<HTMLButtonElement>,
			col: ColumnDef<T>,
			colIndex: number,
		) => {
			event.preventDefault();
			event.stopPropagation();
			const tableEl = tableRef.current;
			if (!tableEl) return;
			const minWidth = col.minWidth ?? DEFAULT_MIN_WIDTH;
			let measured = minWidth;

			const headerBtn = tableEl.querySelector<HTMLElement>(
				`[data-header-col="${colIndex}"]`,
			);
			const headerLabel = headerBtn?.querySelector<HTMLElement>(
				`.${styles.headerLabel}`,
			);
			if (headerLabel) {
				measured = Math.max(measured, headerLabel.scrollWidth + 56);
			}

			const bodyCells = tableEl.querySelectorAll<HTMLElement>(
				`[data-body-col="${colIndex}"]`,
			);
			const extraPrimary =
				col.id === columnLayout.primaryColId && canOpen ? 72 : 0;
			for (const cell of bodyCells) {
				const inner = cell.querySelector<HTMLElement>(`.${styles.cellContent}`);
				const contentWidth = inner ? inner.scrollWidth : cell.scrollWidth;
				measured = Math.max(measured, contentWidth + 20 + extraPrimary);
			}

			const clamped = Math.min(
				AUTO_FIT_MAX_WIDTH,
				Math.max(minWidth, Math.ceil(measured)),
			);
			commitColumnWidth(col.id, clamped);
		},
		[columnLayout.primaryColId, canOpen, commitColumnWidth],
	);

	const handleResizeKeyDown = useCallback(
		(
			event: KeyboardEvent<HTMLButtonElement>,
			col: ColumnDef<T>,
			colIndex: number,
		) => {
			const minWidth = col.minWidth ?? DEFAULT_MIN_WIDTH;
			const current = columnLayout.widths[colIndex];
			if (event.key === "ArrowLeft") {
				event.preventDefault();
				event.stopPropagation();
				commitColumnWidth(col.id, Math.max(minWidth, current - 16));
			} else if (event.key === "ArrowRight") {
				event.preventDefault();
				event.stopPropagation();
				commitColumnWidth(col.id, current + 16);
			}
		},
		[columnLayout.widths, commitColumnWidth],
	);

	const handleAggregationSelect = useCallback(
		(colId: string, fn: ColumnAggregationFn) => {
			if (onViewChange) {
				onViewChange({
					aggregations: {
						...aggregations,
						[colId]: fn,
					},
				});
			} else {
				setLocalAggregations((prev) => ({ ...prev, [colId]: fn }));
			}
		},
		[aggregations, onViewChange],
	);

	const focusRowAtIndex = useCallback(
		(nextIndex: number) => {
			const targetRow = navigableRows[nextIndex];
			if (!targetRow) return;
			const nextId = getRowId(targetRow);
			setFocusedRowId(nextId);
			const tr = rowRefs.current.get(nextId);
			tr?.scrollIntoView?.({ block: "nearest" });
		},
		[navigableRows, getRowId],
	);

	const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const target = event.target as HTMLElement | null;
		const isEditable =
			target &&
			(target.tagName === "INPUT" ||
				target.tagName === "TEXTAREA" ||
				target.tagName === "SELECT" ||
				target.isContentEditable);

		if (event.key === "Escape") {
			if (selectedVisibleRows.length > 0) {
				event.preventDefault();
				clearSelection();
			} else if (focusedRowId !== null) {
				event.preventDefault();
				setFocusedRowId(null);
			}
			return;
		}

		if (
			isEditable ||
			target?.closest("button,a,[role=checkbox]") ||
			navigableRows.length === 0
		)
			return;

		const currentIndex = focusedRowId
			? navigableRowIds.indexOf(focusedRowId)
			: -1;

		if (event.key === "ArrowDown" || event.key === "j" || event.key === "J") {
			event.preventDefault();
			const nextIdx =
				currentIndex < 0
					? 0
					: Math.min(navigableRows.length - 1, currentIndex + 1);
			focusRowAtIndex(nextIdx);
			return;
		}

		if (event.key === "ArrowUp" || event.key === "k" || event.key === "K") {
			event.preventDefault();
			const nextIdx =
				currentIndex < 0
					? navigableRows.length - 1
					: Math.max(0, currentIndex - 1);
			focusRowAtIndex(nextIdx);
			return;
		}

		const focusedRow =
			currentIndex >= 0 ? navigableRows[currentIndex] : undefined;
		if (!focusedRow || !focusedRowId) return;

		if (event.key === "Enter") {
			event.preventDefault();
			if (event.shiftKey) {
				handleOpenFull?.(focusedRow);
			} else {
				handleOpenPeek?.(focusedRow);
			}
			return;
		}

		if (
			(event.key === "o" || event.key === "O") &&
			!event.ctrlKey &&
			!event.metaKey &&
			!event.altKey
		) {
			event.preventDefault();
			handleOpenFull?.(focusedRow);
			return;
		}

		if (
			showSelection &&
			(event.key === " " ||
				((event.key === "x" || event.key === "X") &&
					!event.ctrlKey &&
					!event.metaKey &&
					!event.altKey))
		) {
			event.preventDefault();
			toggleRowSelection(focusedRowId, currentIndex, event.shiftKey);
		}
	};

	useEffect(() => {
		if (selectedVisibleRows.length === 0) return;
		const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "Escape") return;
			const active = document.activeElement;
			if (active && rootRef.current?.contains(active)) {
				event.preventDefault();
				clearSelection();
			}
		};
		window.addEventListener("keydown", onWindowKeyDown);
		return () => window.removeEventListener("keydown", onWindowKeyDown);
	}, [selectedVisibleRows.length, clearSelection]);

	const handleRowClick = (
		event: ReactMouseEvent<HTMLTableRowElement>,
		row: T,
		rowId: string,
	) => {
		const target = event.target as HTMLElement | null;
		if (target?.closest("a,button,input,[role=checkbox],[data-no-row-click]")) {
			return;
		}
		setFocusedRowId(rowId);
		scrollContainerRef.current?.focus({ preventScroll: true });
		handleRowActivate?.(row);
	};

	const footerAggregations = useMemo(() => {
		if (rows.length === 0) return new Map();
		const map = new Map<
			string,
			{
				fn: ColumnAggregationFn;
				result: ReturnType<typeof computeAggregation>;
			}
		>();
		for (const col of visibleColumns) {
			const fn = resolveAggregationFn(col, effectiveAggregations);
			map.set(col.id, {
				fn,
				result: computeAggregation(rows, col, fn),
			});
		}
		return map;
	}, [rows, visibleColumns, effectiveAggregations]);

	const totalColSpan = visibleColumns.length + (showSelection ? 1 : 0);

	const renderDataRow = (row: T, navIndex: number) => {
		const rowId = getRowId(row);
		const isSelected = selectedIds.has(rowId);
		const isFocused = focusedRowId === rowId;

		return (
			<tr
				key={rowId}
				ref={(node) => {
					if (node) rowRefs.current.set(rowId, node);
					else rowRefs.current.delete(rowId);
				}}
				className={styles.row}
				data-selected={isSelected ? "true" : undefined}
				data-focused={isFocused ? "true" : undefined}
				data-clickable={handleRowActivate ? "true" : undefined}
				onClick={(e) => handleRowClick(e, row, rowId)}
			>
				{showSelection && (
					<td
						className={`${styles.checkboxCell} ${styles.firstCell}`}
						data-last-frozen={
							columnLayout.frozenCount === 0 ? "true" : undefined
						}
					>
						<span className={styles.checkboxWrap}>
							<Checkbox
								size="xs"
								checked={isSelected}
								onMouseDown={(e) => {
									pendingShiftRef.current = e.shiftKey;
								}}
								onClick={(e) => {
									pendingShiftRef.current = e.shiftKey;
								}}
								onChange={() => {
									const shift = pendingShiftRef.current;
									pendingShiftRef.current = false;
									toggleRowSelection(rowId, navIndex, shift);
								}}
								aria-label={`Select row ${rowId}`}
							/>
						</span>
					</td>
				)}

				{visibleColumns.map((col, colIndex) => {
					const rawValue = col.accessor(row);
					const align =
						col.align ?? (isNumericKind(col.kind) ? "right" : "left");
					const isFrozen = colIndex < columnLayout.frozenCount;
					const isLastFrozen =
						columnLayout.frozenCount > 0 &&
						colIndex === columnLayout.frozenCount - 1;
					const isPrimary = col.id === columnLayout.primaryColId;
					const isWrapped = wrapCells || wrappedSet.has(col.id);
					const isFirstCell = !showSelection && colIndex === 0;
					const cellTitle = isWrapped ? undefined : resolveCellTitle(rawValue);

					return (
						<td
							key={col.id}
							className={`${styles.cell}${isPrimary ? ` ${styles.primaryCell}` : ""}${isFirstCell ? ` ${styles.firstCell}` : ""}`}
							data-align={align}
							data-frozen={isFrozen ? "true" : undefined}
							data-last-frozen={isLastFrozen ? "true" : undefined}
							data-wrapped={isWrapped ? "true" : undefined}
							data-body-col={colIndex}
							style={
								isFrozen
									? { left: `var(--rt-col-left-${colIndex})` }
									: undefined
							}
						>
							<span className={styles.cellContent} title={cellTitle}>
								{col.render ? (
									col.render(row, rawValue)
								) : (
									<TypedCell
										kind={col.kind}
										value={rawValue}
										options={col.options}
										wrap={isWrapped}
										deadline={col.deadline}
									/>
								)}
							</span>

							{isPrimary && canOpen && (
								<button
									type="button"
									className={styles.openPill}
									onClick={() => handleOpenPeek?.(row)}
								>
									<ArrowSquareOut size={16} weight="light" aria-hidden="true" />
									<span>{openLabel}</span>
								</button>
							)}
						</td>
					);
				})}
			</tr>
		);
	};

	const renderBody = () => {
		if (rows.length === 0) {
			return (
				<tr>
					<td colSpan={totalColSpan} className={styles.emptyCellRow}>
						<Text size="sm">
							<b>{emptyTitle}</b>
						</Text>
						<Text size="xs" c="dimmed">
							{emptyDescription}
						</Text>
					</td>
				</tr>
			);
		}

		if (groupedSections && groupColumn) {
			let navCursor = 0;
			return groupedSections.map((section) => {
				const isCollapsed = collapsedSet.has(section.key);
				const groupIds = section.rows.map((r) => getRowId(r));
				const selectedInGroup = groupIds.filter((id) =>
					selectedIds.has(id),
				).length;
				const allGroupSelected =
					groupIds.length > 0 && selectedInGroup === groupIds.length;
				const someGroupSelected =
					selectedInGroup > 0 && selectedInGroup < groupIds.length;

				return (
					<Fragment key={section.key}>
						<tr className={styles.groupRow}>
							{showSelection && (
								<td
									className={styles.groupCheckboxCell}
									data-last-frozen={
										columnLayout.frozenCount === 0 ? "true" : undefined
									}
								>
									<span className={styles.checkboxWrap}>
										<Checkbox
											size="xs"
											checked={allGroupSelected}
											indeterminate={someGroupSelected}
											onChange={() => toggleGroupSelection(section.rows)}
											aria-label={`Select group ${section.label}`}
										/>
									</span>
								</td>
							)}

							{visibleColumns.map((col, colIndex) => {
								const align =
									col.align ?? (isNumericKind(col.kind) ? "right" : "left");
								const isFrozen = colIndex < columnLayout.frozenCount;
								const isLastFrozen =
									columnLayout.frozenCount > 0 &&
									colIndex === columnLayout.frozenCount - 1;

								if (colIndex === 0) {
									return (
										<td
											key={col.id}
											className={styles.groupCell}
											data-frozen={isFrozen ? "true" : undefined}
											data-last-frozen={isLastFrozen ? "true" : undefined}
											style={
												isFrozen
													? { left: `var(--rt-col-left-${colIndex})` }
													: undefined
											}
										>
											<button
												type="button"
												className={styles.groupToggle}
												aria-expanded={!isCollapsed}
												onClick={() => toggleGroupCollapse(section.key)}
											>
												{isCollapsed ? (
													<CaretRight
														size={16}
														weight="light"
														aria-hidden="true"
													/>
												) : (
													<CaretDown
														size={16}
														weight="light"
														aria-hidden="true"
													/>
												)}
												<SelectPill
													label={section.label}
													color={section.color}
												/>
												<span className={styles.groupCount}>
													{section.rows.length}
												</span>
											</button>
										</td>
									);
								}

								const fn = resolveAggregationFn(col, effectiveAggregations);
								const subtotal = computeAggregation(section.rows, col, fn);

								return (
									<td
										key={col.id}
										className={styles.groupCell}
										data-align={align}
										data-frozen={isFrozen ? "true" : undefined}
										data-last-frozen={isLastFrozen ? "true" : undefined}
										style={
											isFrozen
												? { left: `var(--rt-col-left-${colIndex})` }
												: undefined
										}
									>
										{subtotal ? (
											<span className={styles.groupSubtotal}>
												{`${subtotal.label} ${subtotal.display}`}
											</span>
										) : null}
									</td>
								);
							})}
						</tr>

						{!isCollapsed &&
							section.rows.map((row) => {
								const idx = navCursor;
								navCursor += 1;
								return renderDataRow(row, idx);
							})}
					</Fragment>
				);
			});
		}

		return rows.map((row, idx) => renderDataRow(row, idx));
	};

	return (
		<div ref={rootRef} className={styles.tableRoot} data-density={density}>
			<Box
				ref={scrollContainerRef}
				className={styles.scrollContainer}
				tabIndex={0}
				aria-label="Records table"
				data-has-selection={selectedVisibleRows.length > 0 ? "true" : undefined}
				onKeyDown={handleKeyDown}
			>
				<table
					ref={tableRef}
					className={styles.table}
					style={{
						...columnLayout.cssVars,
						width: columnLayout.totalWidth,
					}}
				>
					<colgroup>
						{showSelection && <col style={{ width: CHECKBOX_GUTTER_WIDTH }} />}
						{visibleColumns.map((col, idx) => (
							<col key={col.id} style={{ width: `var(--rt-col-w-${idx})` }} />
						))}
					</colgroup>

					<thead className={styles.thead}>
						<tr>
							{showSelection && (
								<th
									className={styles.headerCheckboxCell}
									data-last-frozen={
										columnLayout.frozenCount === 0 ? "true" : undefined
									}
								>
									<span className={styles.checkboxWrap}>
										<Checkbox
											size="xs"
											checked={allSelected}
											indeterminate={someSelected}
											onChange={toggleSelectAll}
											aria-label="Select all rows"
										/>
									</span>
								</th>
							)}

							{visibleColumns.map((col, colIndex) => {
								const align =
									col.align ?? (isNumericKind(col.kind) ? "right" : "left");
								const isFrozen = colIndex < columnLayout.frozenCount;
								const isLastFrozen =
									columnLayout.frozenCount > 0 &&
									colIndex === columnLayout.frozenCount - 1;

								return (
									<th
										key={col.id}
										className={styles.headerCell}
										data-frozen={isFrozen ? "true" : undefined}
										data-last-frozen={isLastFrozen ? "true" : undefined}
										style={
											isFrozen
												? { left: `var(--rt-col-left-${colIndex})` }
												: undefined
										}
									>
										<ColumnHeaderMenu
											column={col}
											visibleIndex={colIndex}
											visibleCount={visibleColumns.length}
											align={align}
											sorts={sorts}
											onSortsChange={onSortsChange}
											groupBy={groupBy}
											frozenCount={columnLayout.frozenCount}
											hiddenColumns={hiddenColumns}
											wrappedColumns={wrappedColumns}
											onViewChange={onViewChange}
											onAddFilter={onAddFilter}
										/>

										{col.resizable !== false && (
											<button
												type="button"
												aria-label={`Resize ${col.label}`}
												className={styles.resizeHandle}
												data-resizing={
													resizingColId === col.id ? "true" : undefined
												}
												onPointerDown={(e) =>
													handleResizePointerDown(e, col, colIndex)
												}
												onDoubleClick={(e) =>
													handleResizeAutoFit(e, col, colIndex)
												}
												onKeyDown={(e) => handleResizeKeyDown(e, col, colIndex)}
												onClick={(e) => e.stopPropagation()}
											/>
										)}
									</th>
								);
							})}
						</tr>
					</thead>

					<tbody>
						{renderBody()}

						{onCreateRow && (
							<tr className={styles.createRow}>
								<td colSpan={totalColSpan} className={styles.createRowCell}>
									<button
										type="button"
										className={styles.createRowButton}
										onClick={onCreateRow}
									>
										<span className={styles.createRowLabel}>
											<Plus size={16} weight="light" aria-hidden="true" />
											<span>{createRowLabel}</span>
										</span>
									</button>
								</td>
							</tr>
						)}
					</tbody>

					{rows.length > 0 && (
						<tfoot className={styles.tfoot}>
							<tr>
								{showSelection && (
									<td
										className={styles.footerCheckboxCell}
										data-last-frozen={
											columnLayout.frozenCount === 0 ? "true" : undefined
										}
									/>
								)}

								{visibleColumns.map((col, colIndex) => {
									const align =
										col.align ?? (isNumericKind(col.kind) ? "right" : "left");
									const isFrozen = colIndex < columnLayout.frozenCount;
									const isLastFrozen =
										columnLayout.frozenCount > 0 &&
										colIndex === columnLayout.frozenCount - 1;
									const entry = footerAggregations.get(col.id);
									const activeFn: ColumnAggregationFn = entry?.fn ?? "none";
									const agg = entry?.result ?? null;
									const options = aggregationOptionsForKind(col.kind);

									return (
										<td
											key={col.id}
											className={styles.footerCell}
											data-frozen={isFrozen ? "true" : undefined}
											data-last-frozen={isLastFrozen ? "true" : undefined}
											style={
												isFrozen
													? { left: `var(--rt-col-left-${colIndex})` }
													: undefined
											}
										>
											<Menu
												position={align === "right" ? "top-end" : "top-start"}
												withinPortal
											>
												<Menu.Target>
													<button
														type="button"
														className={styles.footerTrigger}
														data-align={align}
														aria-label={`Calculate ${col.label}`}
													>
														{agg ? (
															<span className={styles.footerValue}>
																{`${agg.label} ${agg.display}`}
															</span>
														) : (
															<span className={styles.footerHint}>
																Calculate
															</span>
														)}
													</button>
												</Menu.Target>

												<Menu.Dropdown>
													{options.map((opt) => (
														<Menu.Item
															key={opt}
															rightSection={
																activeFn === opt ? (
																	<Check
																		size={16}
																		weight="light"
																		aria-hidden="true"
																	/>
																) : null
															}
															onClick={() =>
																handleAggregationSelect(col.id, opt)
															}
														>
															{AGGREGATION_LABELS[opt]}
														</Menu.Item>
													))}
												</Menu.Dropdown>
											</Menu>
										</td>
									);
								})}
							</tr>
						</tfoot>
					)}
				</table>
			</Box>

			{showSelection && selectedVisibleRows.length > 0 && (
				<section className={styles.bulkBar} aria-label="Bulk actions">
					<Text size="xs">
						<b>{selectedVisibleRows.length}</b> selected
					</Text>
					{bulkActions.length > 0 && (
						<Group gap={0} className="app-joined" data-joined>
							{bulkActions.map((action) => (
								<Button
									key={action.id}
									color={action.color}
									size="xs"
									onClick={() =>
										action.onExecute(selectedVisibleRows, clearSelection)
									}
								>
									{action.label}
								</Button>
							))}
						</Group>
					)}
					<Button
						color="gray"
						size="xs"
						variant="subtle"
						onClick={clearSelection}
					>
						Clear
					</Button>
				</section>
			)}
		</div>
	);
}
