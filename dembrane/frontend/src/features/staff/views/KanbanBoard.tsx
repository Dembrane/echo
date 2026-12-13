import {
	closestCorners,
	DndContext,
	type DragEndEvent,
	type DragOverEvent,
	DragOverlay,
	type DragStartEvent,
	KeyboardSensor,
	PointerSensor,
	useDroppable,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	SortableContext,
	useSortable,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Box } from "@mantine/core";
import { CaretDown, CaretRight, Plus } from "@phosphor-icons/react";
import { type KeyboardEvent, type ReactNode, useMemo, useState } from "react";
import { formatEur } from "./evaluate";
import styles from "./kanbanBoard.module.css";
import type { KanbanStageDef, KanbanViewProps, StaffColumnDef } from "./types";
import { isNumericKind } from "./types";

export interface KanbanBoardProps<T> extends KanbanViewProps<T> {
	rows: readonly T[];
	stages: readonly KanbanStageDef[];
	getItemId: (item: T) => string;
	getStage: (item: T) => string;
	getCardTitle: (item: T) => string;
	getCardSubtitle?: (item: T) => string | null | undefined;
	getValueEur?: (item: T) => number | null | undefined;
	renderCard?: (item: T) => ReactNode;
	onCardClick?: (item: T) => void;
	onMoveStage?: (item: T, newStage: string) => void;
}

const MAX_CARD_FIELDS = 4;

function isEmptyCardValue(value: unknown): boolean {
	if (value === null || value === undefined || value === "") return true;
	if (Array.isArray(value) && value.length === 0) return true;
	return false;
}

function formatCardValue<T>(value: unknown, col: StaffColumnDef<T>): string {
	if (col.kind === "boolean") {
		const truthy = value === true || value === "true" || value === 1;
		return truthy ? "Yes" : "No";
	}
	if (col.kind === "currency" || col.kind === "currency_eur") {
		const num = typeof value === "number" ? value : Number(value);
		if (Number.isFinite(num)) return formatEur(num);
	}
	if (col.kind === "number") {
		const num = typeof value === "number" ? value : Number(value);
		if (Number.isFinite(num)) return num.toLocaleString("en-GB");
	}
	if (col.kind === "date" && typeof value === "string") {
		return value.slice(0, 10);
	}
	if (Array.isArray(value)) {
		return value
			.map((entry) => {
				const key = String(entry);
				return col.options?.find((o) => o.value === key)?.label ?? key;
			})
			.join(", ");
	}
	if (col.options && col.options.length > 0) {
		const key = String(value);
		const match = col.options.find((o) => o.value === key);
		if (match) return match.label;
	}
	return String(value);
}

interface CardBodyProps<T> {
	item: T;
	getCardTitle: (item: T) => string;
	getCardSubtitle?: (item: T) => string | null | undefined;
	getValueEur?: (item: T) => number | null | undefined;
	cardColumns: readonly StaffColumnDef<T>[];
	renderCard?: (item: T) => ReactNode;
}

function CardBody<T>({
	item,
	getCardTitle,
	getCardSubtitle,
	getValueEur,
	cardColumns,
	renderCard,
}: CardBodyProps<T>) {
	const resolvedFields = useMemo(() => {
		if (renderCard || cardColumns.length === 0) return [];
		const out: { col: StaffColumnDef<T>; node: ReactNode }[] = [];
		for (const col of cardColumns) {
			if (out.length >= MAX_CARD_FIELDS) break;
			const raw = col.accessor(item);
			if (isEmptyCardValue(raw)) continue;
			const node = col.render
				? col.render(item, raw)
				: formatCardValue(raw, col);
			if (node === null || node === undefined || node === "") continue;
			out.push({ col, node });
		}
		return out;
	}, [renderCard, cardColumns, item]);

	if (renderCard) {
		return <>{renderCard(item)}</>;
	}

	const valueEur = getValueEur ? getValueEur(item) : null;
	const subtitle = getCardSubtitle ? getCardSubtitle(item) : null;
	const showHeaderValue =
		cardColumns.length === 0 &&
		valueEur !== null &&
		valueEur !== undefined &&
		Number.isFinite(valueEur);

	return (
		<>
			<div className={styles.cardHeader}>
				<span className={styles.cardTitle}>{getCardTitle(item)}</span>
				{showHeaderValue && (
					<span className={styles.cardValue}>{formatEur(valueEur)}</span>
				)}
			</div>
			{subtitle && <span className={styles.cardSubtitle}>{subtitle}</span>}
			{resolvedFields.length > 0 && (
				<div className={styles.cardFields}>
					{resolvedFields.map(({ col, node }) => (
						<div key={col.id} className={styles.fieldRow}>
							<span className={styles.fieldLabel}>{col.label}</span>
							<span
								className={styles.fieldValue}
								data-numeric={
									isNumericKind(col.kind) || col.kind === "date" || undefined
								}
							>
								{node}
							</span>
						</div>
					))}
				</div>
			)}
		</>
	);
}

interface SortableCardProps<T> {
	item: T;
	itemId: string;
	stageIndex: number;
	visibleStages: readonly KanbanStageDef[];
	showDropBefore: boolean;
	getCardTitle: (item: T) => string;
	getCardSubtitle?: (item: T) => string | null | undefined;
	getValueEur?: (item: T) => number | null | undefined;
	cardColumns: readonly StaffColumnDef<T>[];
	renderCard?: (item: T) => ReactNode;
	onCardClick?: (item: T) => void;
	onOpenPeek?: (item: T) => void;
	onOpenFull?: (item: T) => void;
	onMoveStage?: (item: T, newStage: string) => void;
}

function SortableKanbanCard<T>({
	item,
	itemId,
	stageIndex,
	visibleStages,
	showDropBefore,
	getCardTitle,
	getCardSubtitle,
	getValueEur,
	cardColumns,
	renderCard,
	onCardClick,
	onOpenPeek,
	onOpenFull,
	onMoveStage,
}: SortableCardProps<T>) {
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ disabled: !onMoveStage, id: itemId });

	const clickHandler = onCardClick ?? onOpenPeek;
	const peekHandler = onOpenPeek ?? onCardClick;
	const fullHandler = onOpenFull ?? peekHandler;

	const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (onMoveStage && event.shiftKey && event.key === "ArrowLeft") {
			event.preventDefault();
			event.stopPropagation();
			const prev = visibleStages[stageIndex - 1];
			if (prev) onMoveStage(item, prev.id);
			return;
		}
		if (onMoveStage && event.shiftKey && event.key === "ArrowRight") {
			event.preventDefault();
			event.stopPropagation();
			const next = visibleStages[stageIndex + 1];
			if (next) onMoveStage(item, next.id);
			return;
		}
		if (event.key === "Enter") {
			const handler = event.shiftKey ? fullHandler : peekHandler;
			if (handler) {
				event.preventDefault();
				event.stopPropagation();
				handler(item);
				return;
			}
		}
		if (
			(event.key === "o" || event.key === "O") &&
			!event.metaKey &&
			!event.ctrlKey &&
			!event.altKey &&
			fullHandler
		) {
			event.preventDefault();
			event.stopPropagation();
			fullHandler(item);
			return;
		}
		listeners?.onKeyDown?.(event);
	};

	return (
		<div className={styles.cardSlot}>
			{showDropBefore && <div className={styles.dropLine} aria-hidden="true" />}
			<Box
				ref={setNodeRef}
				className={styles.card}
				data-clickable={Boolean(clickHandler) || undefined}
				data-dragging={isDragging || undefined}
				style={{
					transform: CSS.Transform.toString(transform),
					transition,
				}}
				{...(onMoveStage ? attributes : { role: "button", tabIndex: 0 })}
				{...listeners}
				onClick={(event) => {
					if (!isDragging && !event.defaultPrevented) {
						clickHandler?.(item);
					}
				}}
				onKeyDown={handleKeyDown}
			>
				<CardBody
					item={item}
					getCardTitle={getCardTitle}
					getCardSubtitle={getCardSubtitle}
					getValueEur={getValueEur}
					cardColumns={cardColumns}
					renderCard={renderCard}
				/>
			</Box>
		</div>
	);
}

interface StageLaneProps<T> {
	stage: KanbanStageDef;
	stageIndex: number;
	visibleStages: readonly KanbanStageDef[];
	items: readonly T[];
	collapsed: boolean;
	onToggleCollapse: (stageId: string) => void;
	hasValueEur: boolean;
	totalEur: number;
	activeId: string | null;
	overId: string | null;
	overStageId: string | null;
	getItemId: (item: T) => string;
	getCardTitle: (item: T) => string;
	getCardSubtitle?: (item: T) => string | null | undefined;
	getValueEur?: (item: T) => number | null | undefined;
	cardColumns: readonly StaffColumnDef<T>[];
	renderCard?: (item: T) => ReactNode;
	onCardClick?: (item: T) => void;
	onOpenPeek?: (item: T) => void;
	onOpenFull?: (item: T) => void;
	onMoveStage?: (item: T, newStage: string) => void;
	onCreateInStage?: (stageId: string) => void;
}

function StageLane<T>({
	stage,
	stageIndex,
	visibleStages,
	items,
	collapsed,
	onToggleCollapse,
	hasValueEur,
	totalEur,
	activeId,
	overId,
	overStageId,
	getItemId,
	getCardTitle,
	getCardSubtitle,
	getValueEur,
	cardColumns,
	renderCard,
	onCardClick,
	onOpenPeek,
	onOpenFull,
	onMoveStage,
	onCreateInStage,
}: StageLaneProps<T>) {
	const droppableId = `stage:${stage.id}`;
	const { setNodeRef, isOver } = useDroppable({ id: droppableId });

	const itemIds = useMemo(
		() => items.map((item) => getItemId(item)),
		[items, getItemId],
	);

	const isLaneOver = activeId !== null && (isOver || overStageId === stage.id);
	const showLaneEndDropLine = activeId !== null && overId === droppableId;
	const stageColor = stage.color ?? "gray";

	if (collapsed) {
		return (
			<button
				ref={setNodeRef}
				type="button"
				className={styles.collapsedRail}
				data-stage={stage.id}
				data-collapsed="true"
				data-over={isLaneOver || undefined}
				aria-label={`Expand ${stage.label} (${items.length})`}
				aria-expanded={false}
				onClick={() => onToggleCollapse(stage.id)}
			>
				<span className={styles.collapsedIcon} aria-hidden="true">
					<CaretRight size={16} weight="light" />
				</span>
				<span className={styles.collapsedCount}>{items.length}</span>
				<span className={styles.collapsedPill} data-color={stageColor}>
					{stage.label}
				</span>
			</button>
		);
	}

	return (
		<section
			ref={setNodeRef}
			className={styles.lane}
			data-stage={stage.id}
			data-over={isLaneOver || undefined}
			aria-label={stage.label}
		>
			<div className={styles.laneHeader}>
				<div className={styles.laneHeaderLeft}>
					<button
						type="button"
						className={styles.collapseButton}
						aria-label={`Collapse ${stage.label}`}
						aria-expanded={true}
						onClick={() => onToggleCollapse(stage.id)}
					>
						<CaretDown size={16} weight="light" />
					</button>
					<span className={styles.stagePill} data-color={stageColor}>
						{stage.label}
					</span>
					<span className={styles.laneCount}>{items.length}</span>
				</div>
				{hasValueEur && (
					<span className={styles.laneRollup}>{formatEur(totalEur)}</span>
				)}
			</div>

			<SortableContext items={itemIds} strategy={verticalListSortingStrategy}>
				<div className={styles.cardList}>
					{items.length === 0 ? (
						<>
							{showLaneEndDropLine && (
								<div className={styles.dropLine} aria-hidden="true" />
							)}
							<div className={styles.emptyLane}>
								No cards in {stage.label.toLowerCase()}
							</div>
						</>
					) : (
						<>
							{items.map((item) => {
								const id = getItemId(item);
								return (
									<SortableKanbanCard
										key={id}
										item={item}
										itemId={id}
										stageIndex={stageIndex}
										visibleStages={visibleStages}
										showDropBefore={
											activeId !== null && overId === id && activeId !== id
										}
										getCardTitle={getCardTitle}
										getCardSubtitle={getCardSubtitle}
										getValueEur={getValueEur}
										cardColumns={cardColumns}
										renderCard={renderCard}
										onCardClick={onCardClick}
										onOpenPeek={onOpenPeek}
										onOpenFull={onOpenFull}
										onMoveStage={onMoveStage}
									/>
								);
							})}
							{showLaneEndDropLine && (
								<div className={styles.dropLine} aria-hidden="true" />
							)}
						</>
					)}
				</div>
			</SortableContext>

			{onCreateInStage && (
				<button
					type="button"
					className={styles.newButton}
					onClick={() => onCreateInStage(stage.id)}
				>
					<Plus size={16} weight="light" aria-hidden="true" />
					<span>New</span>
				</button>
			)}
		</section>
	);
}

export function KanbanBoard<T>({
	rows,
	stages,
	getItemId,
	getStage,
	getCardTitle,
	getCardSubtitle,
	getValueEur,
	renderCard,
	onCardClick,
	onOpenPeek,
	onOpenFull,
	onMoveStage,
	columns,
	cardFields,
	collapsedStages,
	onCollapsedStagesChange,
	hideEmptyGroups = false,
	onCreateInStage,
}: KanbanBoardProps<T>) {
	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
		useSensor(KeyboardSensor),
	);

	const [internalCollapsed, setInternalCollapsed] = useState<string[]>(() =>
		stages.filter((stage) => stage.terminal).map((stage) => stage.id),
	);
	const [activeId, setActiveId] = useState<string | null>(null);
	const [overId, setOverId] = useState<string | null>(null);

	const effectiveCollapsed = collapsedStages ?? internalCollapsed;
	const collapsedSet = useMemo(
		() => new Set(effectiveCollapsed),
		[effectiveCollapsed],
	);

	const handleToggleCollapse = (stageId: string) => {
		const next = collapsedSet.has(stageId)
			? effectiveCollapsed.filter((id) => id !== stageId)
			: [...effectiveCollapsed, stageId];
		if (collapsedStages === undefined) {
			setInternalCollapsed(next);
		}
		onCollapsedStagesChange?.(next);
	};

	const cardColumns = useMemo(() => {
		if (!columns || !cardFields || cardFields.length === 0) return [];
		const byId = new Map(columns.map((c) => [c.id, c]));
		const out: StaffColumnDef<T>[] = [];
		for (const id of cardFields) {
			const col = byId.get(id);
			if (col) out.push(col);
		}
		return out;
	}, [columns, cardFields]);

	const itemById = useMemo(() => {
		const map = new Map<string, T>();
		for (const item of rows) {
			map.set(getItemId(item), item);
		}
		return map;
	}, [rows, getItemId]);

	const stageBuckets = useMemo(() => {
		const buckets = new Map<string, T[]>();
		for (const stage of stages) {
			buckets.set(stage.id, []);
		}
		const fallbackStageId = stages[0]?.id;
		for (const item of rows) {
			const stageId = getStage(item);
			const target =
				buckets.get(stageId) ??
				(fallbackStageId ? buckets.get(fallbackStageId) : undefined);
			if (target) target.push(item);
		}
		return buckets;
	}, [rows, stages, getStage]);

	const visibleStages = useMemo(() => {
		if (!hideEmptyGroups) return stages;
		return stages.filter(
			(stage) => (stageBuckets.get(stage.id)?.length ?? 0) > 0,
		);
	}, [hideEmptyGroups, stages, stageBuckets]);

	const overStageId = useMemo(() => {
		if (!overId) return null;
		if (overId.startsWith("stage:")) return overId.slice("stage:".length);
		const overItem = itemById.get(overId);
		return overItem ? getStage(overItem) : null;
	}, [overId, itemById, getStage]);

	const activeItem = activeId ? (itemById.get(activeId) ?? null) : null;

	const handleDragStart = (event: DragStartEvent) => {
		setActiveId(String(event.active.id));
	};

	const handleDragOver = (event: DragOverEvent) => {
		setOverId(event.over ? String(event.over.id) : null);
	};

	const handleDragCancel = () => {
		setActiveId(null);
		setOverId(null);
	};

	const handleDragEnd = (event: DragEndEvent) => {
		const { active, over } = event;
		setActiveId(null);
		setOverId(null);
		if (!over) return;

		const draggedItem = itemById.get(String(active.id));
		if (!draggedItem) return;

		const targetId = String(over.id);
		let destinationStage: string | null = null;

		if (targetId.startsWith("stage:")) {
			destinationStage = targetId.slice("stage:".length);
		} else {
			const overItem = itemById.get(targetId);
			if (overItem) {
				destinationStage = getStage(overItem);
			}
		}

		if (destinationStage && destinationStage !== getStage(draggedItem)) {
			onMoveStage?.(draggedItem, destinationStage);
		}
	};

	return (
		<DndContext
			collisionDetection={closestCorners}
			sensors={sensors}
			onDragStart={handleDragStart}
			onDragOver={handleDragOver}
			onDragCancel={handleDragCancel}
			onDragEnd={handleDragEnd}
		>
			<div className={styles.board}>
				{visibleStages.map((stage, stageIndex) => {
					const items = stageBuckets.get(stage.id) ?? [];
					let sumEur = 0;
					if (getValueEur) {
						for (const item of items) {
							const v = getValueEur(item);
							if (typeof v === "number" && Number.isFinite(v)) {
								sumEur += v;
							}
						}
					}
					return (
						<StageLane
							key={stage.id}
							stage={stage}
							stageIndex={stageIndex}
							visibleStages={visibleStages}
							items={items}
							collapsed={collapsedSet.has(stage.id)}
							onToggleCollapse={handleToggleCollapse}
							hasValueEur={Boolean(getValueEur)}
							totalEur={sumEur}
							activeId={activeId}
							overId={overId}
							overStageId={overStageId}
							getItemId={getItemId}
							getCardTitle={getCardTitle}
							getCardSubtitle={getCardSubtitle}
							getValueEur={getValueEur}
							cardColumns={cardColumns}
							renderCard={renderCard}
							onCardClick={onCardClick}
							onOpenPeek={onOpenPeek}
							onOpenFull={onOpenFull}
							onMoveStage={onMoveStage}
							onCreateInStage={onCreateInStage}
						/>
					);
				})}
			</div>

			<DragOverlay>
				{activeItem ? (
					<div className={styles.cardOverlay}>
						<CardBody
							item={activeItem}
							getCardTitle={getCardTitle}
							getCardSubtitle={getCardSubtitle}
							getValueEur={getValueEur}
							cardColumns={cardColumns}
							renderCard={renderCard}
						/>
					</div>
				) : null}
			</DragOverlay>
		</DndContext>
	);
}
