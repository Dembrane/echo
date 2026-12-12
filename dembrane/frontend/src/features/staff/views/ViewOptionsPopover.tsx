import {
	closestCenter,
	DndContext,
	type DragEndEvent,
	KeyboardSensor,
	PointerSensor,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	arrayMove,
	SortableContext,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Group, Popover, Stack, Switch, Text, TextInput } from "@mantine/core";
import {
	ArrowLeft,
	CaretRight,
	Check,
	DotsSixVertical,
	DotsThree,
	DownloadSimple,
	Eye,
	EyeSlash,
	Kanban,
	List,
	Rows,
	UploadSimple,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { orderColumns } from "./evaluate";
import { ColumnKindIcon } from "./FilterBar";
import { LAYOUT_LABELS, LayoutIcon } from "./SavedViewTabs";
import type {
	StaffColumnDef,
	ViewDensity,
	ViewLayout,
	ViewState,
	ViewStateUpdater,
} from "./types";
import styles from "./viewToolbar.module.css";

type OptionsPanel =
	| "root"
	| "layout"
	| "properties"
	| "groupBy"
	| "cardFields"
	| "density";

const DENSITY_OPTIONS: readonly { label: string; value: ViewDensity }[] = [
	{ label: "Compact", value: "compact" },
	{ label: "Default", value: "default" },
	{ label: "Comfortable", value: "comfortable" },
];

const DENSITY_LABELS: Record<ViewDensity, string> = {
	comfortable: "Comfortable",
	compact: "Compact",
	default: "Default",
};

export interface ViewOptionsPopoverProps<T> {
	columns: readonly StaffColumnDef<T>[];
	state: ViewState;
	onChange: (updater: ViewStateUpdater) => void;
	availableLayouts: readonly ViewLayout[];
	hasBoard?: boolean;
	enableCustomFields?: boolean;
	onExportCsv?: () => void;
	onOpenImportCsv?: () => void;
}

interface SortablePropertyRowProps<T> {
	column: StaffColumnDef<T>;
	isVisible: boolean;
	canReorder: boolean;
	onToggleVisible: (columnId: string, nextVisible: boolean) => void;
}

function SortablePropertyRow<T>({
	column,
	isVisible,
	canReorder,
	onToggleVisible,
}: SortablePropertyRowProps<T>) {
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ disabled: !canReorder, id: column.id });

	return (
		<div
			ref={setNodeRef}
			className={styles.propertyRow}
			data-dragging={isDragging || undefined}
			style={{
				transform: CSS.Transform.toString(transform),
				transition,
			}}
		>
			<span className={styles.propertyRowLeft}>
				{canReorder && (
					<button
						type="button"
						className={styles.dragHandle}
						aria-label={`Reorder ${column.label}`}
						{...attributes}
						{...listeners}
					>
						<DotsSixVertical size={16} weight="light" />
					</button>
				)}
				<ColumnKindIcon kind={column.kind} />
				<span className={styles.menuRowLabel}>{column.label}</span>
			</span>
			{column.hideable !== false && (
				<button
					type="button"
					className={styles.eyeBtn}
					data-hidden={!isVisible || undefined}
					aria-label={
						isVisible ? `Hide ${column.label}` : `Show ${column.label}`
					}
					aria-pressed={isVisible}
					onClick={() => onToggleVisible(column.id, !isVisible)}
				>
					{isVisible ? (
						<Eye size={16} weight="light" />
					) : (
						<EyeSlash size={16} weight="light" />
					)}
				</button>
			)}
		</div>
	);
}

function SubPanelHeader({
	title,
	onBack,
}: {
	title: string;
	onBack: () => void;
}) {
	return (
		<div className={styles.subPanelHeader}>
			<button
				type="button"
				className={styles.backBtn}
				aria-label="Back to view options"
				onClick={onBack}
			>
				<ArrowLeft size={16} weight="light" />
			</button>
			<Text size="xs">
				<b>{title}</b>
			</Text>
		</div>
	);
}

export function ViewOptionsPopover<T>({
	columns,
	state,
	onChange,
	availableLayouts,
	hasBoard = false,
	enableCustomFields = false,
	onExportCsv,
	onOpenImportCsv,
}: ViewOptionsPopoverProps<T>) {
	const [opened, setOpened] = useState(false);
	const [panel, setPanel] = useState<OptionsPanel>("root");
	const [propertySearch, setPropertySearch] = useState("");

	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
		useSensor(KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		}),
	);

	const orderedColumns = useMemo(
		() => orderColumns(columns, state.columnOrder),
		[columns, state.columnOrder],
	);

	const groupableColumns = useMemo(
		() => columns.filter((col) => col.groupable === true),
		[columns],
	);

	const visibleCount = useMemo(
		() => columns.filter((col) => !state.hiddenColumns.includes(col.id)).length,
		[columns, state.hiddenColumns],
	);

	const effectiveCardFields = useMemo(() => {
		if (state.boardCardFields !== undefined) {
			return state.boardCardFields;
		}
		return orderedColumns
			.filter((col) => !col.isPrimary && !state.hiddenColumns.includes(col.id))
			.slice(0, 3)
			.map((col) => col.id);
	}, [orderedColumns, state.boardCardFields, state.hiddenColumns]);

	const filteredColumns = useMemo(() => {
		const q = propertySearch.trim().toLowerCase();
		if (!q) return orderedColumns;
		return orderedColumns.filter((col) => col.label.toLowerCase().includes(q));
	}, [orderedColumns, propertySearch]);

	const activeDensity: ViewDensity = state.density ?? "default";
	const activeGroupCol = state.groupBy
		? groupableColumns.find((col) => col.id === state.groupBy)
		: undefined;

	const handleOpenChange = (nextOpen: boolean) => {
		setOpened(nextOpen);
		if (!nextOpen) {
			setPanel("root");
			setPropertySearch("");
		}
	};

	const handleToggleVisible = (columnId: string, nextVisible: boolean) => {
		onChange((curr) => {
			const nextHidden = new Set(curr.hiddenColumns);
			if (nextVisible) {
				nextHidden.delete(columnId);
			} else {
				nextHidden.add(columnId);
			}
			return { hiddenColumns: [...nextHidden] };
		});
	};

	const handlePropertyDragEnd = (event: DragEndEvent) => {
		const { active, over } = event;
		if (!over || active.id === over.id) return;
		const ids = orderedColumns.map((col) => col.id);
		const oldIndex = ids.indexOf(String(active.id));
		const newIndex = ids.indexOf(String(over.id));
		if (oldIndex === -1 || newIndex === -1) return;
		onChange({ columnOrder: arrayMove(ids, oldIndex, newIndex) });
	};

	const handleToggleCardField = (columnId: string) => {
		const currentSet = new Set(effectiveCardFields);
		if (currentSet.has(columnId)) {
			currentSet.delete(columnId);
		} else {
			currentSet.add(columnId);
		}
		const orderedNext = orderedColumns
			.map((col) => col.id)
			.filter((id) => currentSet.has(id));
		onChange({ boardCardFields: orderedNext });
	};

	const canReorderProperties = propertySearch.trim().length === 0;
	const showDataSection = Boolean(onExportCsv) || enableCustomFields;

	return (
		<Popover
			opened={opened}
			onChange={handleOpenChange}
			position="bottom-end"
			width={272}
			withinPortal
		>
			<Popover.Target>
				<button
					type="button"
					className={styles.toolIconBtn}
					data-active={opened || undefined}
					aria-label="View options"
					title="View options"
					onClick={() => handleOpenChange(!opened)}
				>
					<DotsThree size={16} weight="light" />
				</button>
			</Popover.Target>

			<Popover.Dropdown p="sm">
				{panel === "root" && (
					<div className={styles.popoverList}>
						{availableLayouts.length > 0 && (
							<button
								type="button"
								className={styles.menuRow}
								onClick={() => setPanel("layout")}
							>
								<span className={styles.menuRowLeft}>
									<LayoutIcon layout={state.layout} />
									<span className={styles.menuRowLabel}>Layout</span>
								</span>
								<span className={styles.menuRowRight}>
									<span>{LAYOUT_LABELS[state.layout]}</span>
									<CaretRight size={16} weight="light" />
								</span>
							</button>
						)}

						<button
							type="button"
							className={styles.menuRow}
							onClick={() => setPanel("properties")}
						>
							<span className={styles.menuRowLeft}>
								<Eye size={16} weight="light" />
								<span className={styles.menuRowLabel}>Properties</span>
							</span>
							<span className={styles.menuRowRight}>
								<span>{`${visibleCount} shown`}</span>
								<CaretRight size={16} weight="light" />
							</span>
						</button>

						{groupableColumns.length > 0 && (
							<button
								type="button"
								className={styles.menuRow}
								onClick={() => setPanel("groupBy")}
							>
								<span className={styles.menuRowLeft}>
									<Rows size={16} weight="light" />
									<span className={styles.menuRowLabel}>Group by</span>
								</span>
								<span className={styles.menuRowRight}>
									<span>{activeGroupCol?.label ?? "None"}</span>
									<CaretRight size={16} weight="light" />
								</span>
							</button>
						)}

						{hasBoard && (
							<button
								type="button"
								className={styles.menuRow}
								onClick={() => setPanel("cardFields")}
							>
								<span className={styles.menuRowLeft}>
									<Kanban size={16} weight="light" />
									<span className={styles.menuRowLabel}>Card fields</span>
								</span>
								<span className={styles.menuRowRight}>
									<span>{`${effectiveCardFields.length} shown`}</span>
									<CaretRight size={16} weight="light" />
								</span>
							</button>
						)}

						<button
							type="button"
							className={styles.menuRow}
							onClick={() => setPanel("density")}
						>
							<span className={styles.menuRowLeft}>
								<List size={16} weight="light" />
								<span className={styles.menuRowLabel}>Density</span>
							</span>
							<span className={styles.menuRowRight}>
								<span>{DENSITY_LABELS[activeDensity]}</span>
								<CaretRight size={16} weight="light" />
							</span>
						</button>

						<hr className={styles.divider} />

						<div className={styles.switchRow}>
							<span>Wrap cells</span>
							<Switch
								aria-label="Wrap cells"
								checked={Boolean(state.wrapCells)}
								size="xs"
								onChange={(e) =>
									onChange({ wrapCells: e.currentTarget.checked })
								}
							/>
						</div>

						<div className={styles.switchRow}>
							<span>Hide empty groups</span>
							<Switch
								aria-label="Hide empty groups"
								checked={Boolean(state.hideEmptyGroups)}
								size="xs"
								onChange={(e) =>
									onChange({ hideEmptyGroups: e.currentTarget.checked })
								}
							/>
						</div>

						{showDataSection && (
							<>
								<hr className={styles.divider} />

								{onExportCsv && (
									<button
										type="button"
										className={styles.menuRow}
										onClick={() => {
											handleOpenChange(false);
											onExportCsv();
										}}
									>
										<span className={styles.menuRowLeft}>
											<DownloadSimple size={16} weight="light" />
											<span className={styles.menuRowLabel}>Export CSV</span>
										</span>
									</button>
								)}

								{enableCustomFields && onOpenImportCsv && (
									<button
										type="button"
										className={styles.menuRow}
										onClick={() => {
											handleOpenChange(false);
											onOpenImportCsv();
										}}
									>
										<span className={styles.menuRowLeft}>
											<UploadSimple size={16} weight="light" />
											<span className={styles.menuRowLabel}>Import CSV</span>
										</span>
									</button>
								)}
							</>
						)}
					</div>
				)}

				{panel === "layout" && (
					<Stack gap="sm">
						<SubPanelHeader title="Layout" onBack={() => setPanel("root")} />
						<Group
							gap={0}
							className="app-joined"
							data-joined
							role="group"
							aria-label="View layout"
						>
							{availableLayouts.map((layout) => {
								const isActive = state.layout === layout;
								return (
									<button
										key={layout}
										type="button"
										className={styles.layoutChoiceBtn}
										aria-pressed={isActive}
										data-active={isActive || undefined}
										onClick={() => onChange({ layout })}
									>
										<LayoutIcon layout={layout} />
										<span>{LAYOUT_LABELS[layout]}</span>
									</button>
								);
							})}
						</Group>
					</Stack>
				)}

				{panel === "properties" && (
					<Stack gap="xs">
						<SubPanelHeader
							title="Properties"
							onBack={() => setPanel("root")}
						/>
						<TextInput
							aria-label="Search properties"
							placeholder="Search properties..."
							size="xs"
							value={propertySearch}
							onChange={(e) => setPropertySearch(e.currentTarget.value)}
						/>
						<div className={styles.popoverList}>
							<DndContext
								sensors={sensors}
								collisionDetection={closestCenter}
								onDragEnd={handlePropertyDragEnd}
							>
								<SortableContext
									items={filteredColumns.map((col) => col.id)}
									strategy={verticalListSortingStrategy}
								>
									{filteredColumns.map((col) => (
										<SortablePropertyRow
											key={col.id}
											column={col}
											isVisible={!state.hiddenColumns.includes(col.id)}
											canReorder={canReorderProperties}
											onToggleVisible={handleToggleVisible}
										/>
									))}
								</SortableContext>
							</DndContext>
							{filteredColumns.length === 0 && (
								<Text size="xs" c="dimmed" p="xs">
									No matching properties.
								</Text>
							)}
						</div>
					</Stack>
				)}

				{panel === "groupBy" && (
					<Stack gap="xs">
						<SubPanelHeader title="Group by" onBack={() => setPanel("root")} />
						<div className={styles.popoverList}>
							<button
								type="button"
								className={styles.menuRow}
								data-active={state.groupBy === null || undefined}
								onClick={() => onChange({ groupBy: null })}
							>
								<span className={styles.menuRowLabel}>None</span>
								{state.groupBy === null && <Check size={16} weight="light" />}
							</button>
							{groupableColumns.map((col) => {
								const isActive = state.groupBy === col.id;
								return (
									<button
										key={col.id}
										type="button"
										className={styles.menuRow}
										data-active={isActive || undefined}
										onClick={() => onChange({ groupBy: col.id })}
									>
										<span className={styles.menuRowLeft}>
											<ColumnKindIcon kind={col.kind} />
											<span className={styles.menuRowLabel}>{col.label}</span>
										</span>
										{isActive && <Check size={16} weight="light" />}
									</button>
								);
							})}
						</div>
					</Stack>
				)}

				{panel === "cardFields" && hasBoard && (
					<Stack gap="xs">
						<SubPanelHeader
							title="Card fields"
							onBack={() => setPanel("root")}
						/>
						<div className={styles.popoverList}>
							{orderedColumns.map((col) => {
								const isShown = effectiveCardFields.includes(col.id);
								return (
									<div key={col.id} className={styles.propertyRow}>
										<span className={styles.propertyRowLeft}>
											<ColumnKindIcon kind={col.kind} />
											<span className={styles.menuRowLabel}>{col.label}</span>
										</span>
										<button
											type="button"
											className={styles.eyeBtn}
											data-hidden={!isShown || undefined}
											aria-label={
												isShown
													? `Hide card field ${col.label}`
													: `Show card field ${col.label}`
											}
											aria-pressed={isShown}
											onClick={() => handleToggleCardField(col.id)}
										>
											{isShown ? (
												<Eye size={16} weight="light" />
											) : (
												<EyeSlash size={16} weight="light" />
											)}
										</button>
									</div>
								);
							})}
						</div>
					</Stack>
				)}

				{panel === "density" && (
					<Stack gap="xs">
						<SubPanelHeader title="Density" onBack={() => setPanel("root")} />
						<div className={styles.popoverList}>
							{DENSITY_OPTIONS.map((opt) => {
								const isActive = activeDensity === opt.value;
								return (
									<button
										key={opt.value}
										type="button"
										className={styles.menuRow}
										data-active={isActive || undefined}
										onClick={() => onChange({ density: opt.value })}
									>
										<span>{opt.label}</span>
										{isActive && <Check size={16} weight="light" />}
									</button>
								);
							})}
						</div>
					</Stack>
				)}
			</Popover.Dropdown>
		</Popover>
	);
}
