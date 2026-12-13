import { Menu } from "@mantine/core";
import {
	EyeSlash,
	Funnel,
	PushPin,
	Rows,
	SortAscending,
	SortDescending,
	TextAlignLeft,
	X,
} from "@phosphor-icons/react";
import styles from "./recordTable.module.css";
import { FieldKindIcon } from "./TypedCells";
import type { SortRule, StaffColumnDef, ViewStatePatch } from "./types";

export interface ColumnHeaderMenuProps<T> {
	column: StaffColumnDef<T>;
	visibleIndex: number;
	visibleCount: number;
	align: "left" | "right";
	sorts: readonly SortRule[];
	onSortsChange: (nextSorts: SortRule[]) => void;
	groupBy: string | null;
	frozenCount: number;
	hiddenColumns: readonly string[];
	wrappedColumns: readonly string[];
	onViewChange?: (patch: ViewStatePatch) => void;
	onAddFilter?: (field: string) => void;
}

export function ColumnHeaderMenu<T>({
	column,
	visibleIndex,
	visibleCount,
	align,
	sorts,
	onSortsChange,
	groupBy,
	frozenCount,
	hiddenColumns,
	wrappedColumns,
	onViewChange,
	onAddFilter,
}: ColumnHeaderMenuProps<T>) {
	const activeSort = sorts.find((rule) => rule.field === column.id) ?? null;
	const canSort = column.sortable !== false;
	const canFilter = column.filterable !== false && Boolean(onAddFilter);
	const canGroup = Boolean(column.groupable && onViewChange);
	const canHide =
		column.hideable !== false && visibleCount > 1 && Boolean(onViewChange);
	const isGroupedBy = groupBy === column.id;
	const targetFreezeCount = visibleIndex + 1;
	const isInWrappedColumns = wrappedColumns.includes(column.id);

	const handleSort = (direction: "asc" | "desc") => {
		onSortsChange([{ direction, field: column.id }]);
	};

	const handleClearSort = () => {
		onSortsChange(sorts.filter((rule) => rule.field !== column.id));
	};

	const handleToggleWrap = () => {
		if (!onViewChange) return;
		const exists = wrappedColumns.includes(column.id);
		const next = exists
			? wrappedColumns.filter((id) => id !== column.id)
			: [...wrappedColumns, column.id];
		onViewChange({ wrappedColumns: next });
	};

	const handleHide = () => {
		if (!onViewChange) return;
		if (hiddenColumns.includes(column.id)) return;
		onViewChange({ hiddenColumns: [...hiddenColumns, column.id] });
	};

	const hasViewSection = Boolean(canFilter || canGroup || onViewChange);

	return (
		<Menu
			position={align === "right" ? "bottom-end" : "bottom-start"}
			withinPortal
		>
			<Menu.Target>
				<button
					type="button"
					className={styles.headerButton}
					data-align={align}
					data-header-col={visibleIndex}
					aria-label={column.label}
				>
					<span className={styles.headerIcon}>
						<FieldKindIcon kind={column.kind} />
					</span>
					<span className={styles.headerLabel}>{column.label}</span>
					{activeSort ? (
						<span className={styles.sortIndicator}>
							{activeSort.direction === "asc" ? (
								<SortAscending size={16} weight="light" aria-hidden="true" />
							) : (
								<SortDescending size={16} weight="light" aria-hidden="true" />
							)}
						</span>
					) : canSort ? (
						<span className={styles.sortIndicatorHover}>
							<SortAscending size={16} weight="light" aria-hidden="true" />
						</span>
					) : null}
				</button>
			</Menu.Target>

			<Menu.Dropdown>
				{canSort && (
					<>
						<Menu.Item
							leftSection={
								<SortAscending size={16} weight="light" aria-hidden="true" />
							}
							onClick={() => handleSort("asc")}
						>
							Sort ascending
						</Menu.Item>
						<Menu.Item
							leftSection={
								<SortDescending size={16} weight="light" aria-hidden="true" />
							}
							onClick={() => handleSort("desc")}
						>
							Sort descending
						</Menu.Item>
						{activeSort && (
							<Menu.Item
								leftSection={<X size={16} weight="light" aria-hidden="true" />}
								onClick={handleClearSort}
							>
								Clear sort
							</Menu.Item>
						)}
					</>
				)}

				{canSort && hasViewSection && <Menu.Divider />}

				{canFilter && onAddFilter && (
					<Menu.Item
						leftSection={<Funnel size={16} weight="light" aria-hidden="true" />}
						onClick={() => onAddFilter(column.id)}
					>
						Filter by column
					</Menu.Item>
				)}

				{canGroup && onViewChange && (
					<Menu.Item
						leftSection={<Rows size={16} weight="light" aria-hidden="true" />}
						onClick={() =>
							onViewChange({ groupBy: isGroupedBy ? null : column.id })
						}
					>
						{isGroupedBy ? "Ungroup" : "Group by"}
					</Menu.Item>
				)}

				{onViewChange && frozenCount !== targetFreezeCount && (
					<Menu.Item
						leftSection={
							<PushPin size={16} weight="light" aria-hidden="true" />
						}
						onClick={() => onViewChange({ frozenColumns: targetFreezeCount })}
					>
						Freeze up to this column
					</Menu.Item>
				)}

				{onViewChange && frozenCount > 0 && (
					<Menu.Item
						leftSection={
							<PushPin size={16} weight="light" aria-hidden="true" />
						}
						onClick={() => onViewChange({ frozenColumns: 0 })}
					>
						Unfreeze
					</Menu.Item>
				)}

				{onViewChange && (
					<Menu.Item
						leftSection={
							<TextAlignLeft size={16} weight="light" aria-hidden="true" />
						}
						onClick={handleToggleWrap}
					>
						{isInWrappedColumns ? "Unwrap column" : "Wrap column"}
					</Menu.Item>
				)}

				{canHide && (
					<Menu.Item
						leftSection={
							<EyeSlash size={16} weight="light" aria-hidden="true" />
						}
						onClick={handleHide}
					>
						Hide in view
					</Menu.Item>
				)}
			</Menu.Dropdown>
		</Menu>
	);
}
