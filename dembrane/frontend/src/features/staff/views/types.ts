import type { ReactNode } from "react";

export type FieldKind =
	| "text"
	| "number"
	| "currency"
	| "currency_eur"
	| "select"
	| "multiselect"
	| "multi_select"
	| "boolean"
	| "date"
	| "url"
	| "email";

export type FilterOperator =
	| "eq"
	| "neq"
	| "contains"
	| "not_contains"
	| "gt"
	| "gte"
	| "lt"
	| "lte"
	| "in"
	| "is_empty"
	| "is_not_empty"
	| "before"
	| "after"
	| "in_next_days"
	| "in_last_days"
	| "is_overdue"
	| "in_current_quarter";

export interface FilterClause {
	id?: string;
	field: string;
	operator: FilterOperator;
	value?: unknown;
}

export interface SortRule {
	field: string;
	direction: "asc" | "desc";
}

export type ViewLayout = "table" | "board" | "summary";

/** Row height: compact 30px, default 34px, comfortable 44px. */
export type ViewDensity = "compact" | "default" | "comfortable";

/** What the per-column Calculate footer cell shows. */
export type ColumnAggregationFn =
	| "none"
	| "count"
	| "count_values"
	| "count_empty"
	| "percent_filled"
	| "percent_empty"
	| "sum"
	| "avg"
	| "min"
	| "max";

export interface ViewState {
	// Shareable keys: these live in the URL.
	q: string;
	filters: FilterClause[];
	sorts: SortRule[];
	groupBy: string | null;
	hiddenColumns: string[];
	layout: ViewLayout;
	activeViewId: string | null;
	// Chrome keys: these live in localStorage per view (see CHROME_STATE_KEYS)
	// and in a saved view's `state`. All optional so old saved views load.
	/** Column ids in display order. Ids not listed keep their declared order after these. */
	columnOrder?: string[];
	/** User-resized pixel widths by column id. */
	columnWidths?: Record<string, number>;
	/** How many leading visible data columns stay pinned on horizontal scroll. Default 1. */
	frozenColumns?: number;
	/** Calculate footer choice per column id. Missing id falls back to the column's `aggregation`. */
	aggregations?: Record<string, ColumnAggregationFn>;
	/** Default "default". */
	density?: ViewDensity;
	/** Wrap every cell instead of one-line ellipsis. Default false. */
	wrapCells?: boolean;
	/** Column ids whose cells wrap even when wrapCells is false. */
	wrappedColumns?: string[];
	/** Column ids shown on board cards. Missing means the board's defaultCardFields. */
	boardCardFields?: string[];
	/** Collapsed table group keys and collapsed board lane ids. */
	collapsedGroups?: string[];
	/** Hide groups and board lanes with zero rows. Default false. */
	hideEmptyGroups?: boolean;
}

export type ViewStatePatch = Partial<ViewState>;

export type ViewStateUpdater =
	| ViewStatePatch
	| ((current: ViewState) => ViewStatePatch | ViewState);

/**
 * A one-click filter pill in the filter strip (for example "Overdue" or
 * "Closing < 30d"). Turning it on appends its clauses to `state.filters` with
 * ids `qf:<id>:<index>`; turning it off removes those clauses. It shows as
 * active when every one of its clause ids is present.
 */
export interface QuickFilterDef {
	id: string;
	label: string;
	clauses: readonly FilterClause[];
}

export interface SavedViewPreset {
	id: string;
	name: string;
	layout?: ViewLayout;
	filters?: FilterClause[];
	sorts?: SortRule[];
	groupBy?: string | null;
	hiddenColumns?: string[];
	badgeCount?: number;
}

export interface SavedViewRecord {
	id: string;
	object_key: string;
	name: string;
	owner_staff_user_id?: string;
	is_shared: boolean;
	is_default: boolean;
	position: number;
	layout: ViewLayout;
	state: Partial<ViewState> & Record<string, unknown>;
	created_at?: string;
	updated_at?: string;
}

export type StaffBadgeColor =
	| "primary"
	| "gray"
	| "green"
	| "red"
	| "limeYellow";

export interface SelectOption {
	label: string;
	value: string;
	color?: StaffBadgeColor;
}

export type AggregationKind = "sum" | "avg" | "count";

export interface AggregationSpec {
	kind: AggregationKind;
	format?: "number" | "currency" | "hours" | "percent";
	label?: string;
}

export interface StaffColumnDef<T> {
	id: string;
	label: string;
	kind: FieldKind;
	accessor: (row: T) => unknown;
	render?: (row: T, value: unknown) => ReactNode;
	sortable?: boolean;
	filterable?: boolean;
	groupable?: boolean;
	hideable?: boolean;
	defaultHidden?: boolean;
	align?: "left" | "right";
	width?: number | string;
	options?: SelectOption[];
	aggregation?: AggregationSpec;
	csvValue?: (
		row: T,
		value: unknown,
	) => string | number | boolean | null | undefined;
	isCustomField?: boolean;
	/** The title column that hosts the hover Open pill. Defaults to the first visible column. */
	isPrimary?: boolean;
	/** Lower bound for drag resize, in px. Default 64. */
	minWidth?: number;
	/** Default true. */
	resizable?: boolean;
	/** Date columns only: a due, expiry or renewal date, so past values read as overdue. */
	deadline?: boolean;
}

export interface CustomFieldDef {
	id: string;
	object_key: string;
	slug: string;
	label: string;
	field_type: FieldKind;
	options: unknown;
	legacy_source: string | null;
	legacy_property_name: string | null;
	position: number;
	archived_at: string | null;
	created_at?: string;
}

export interface CustomFieldValueRecord {
	field_id: string;
	entity_id: string;
	slug?: string;
	field_type?: FieldKind;
	value: unknown;
	external_ref: string | null;
	updated_by?: string | null;
	updated_at?: string;
}

export interface KanbanStageDef {
	id: string;
	label: string;
	color?: StaffBadgeColor;
	/** Terminal lanes (won, lost) start collapsed to a 40px rail. */
	terminal?: boolean;
}

export interface BulkActionDef<T> {
	id: string;
	label: string;
	color?: "primary" | "gray" | "red";
	onExecute: (selectedRows: T[], clearSelection: () => void) => void;
}

export const OPERATORS_BY_KIND: Record<FieldKind, readonly FilterOperator[]> = {
	boolean: ["eq", "is_empty", "is_not_empty"],
	currency: ["eq", "neq", "gt", "gte", "lt", "lte", "is_empty", "is_not_empty"],
	currency_eur: [
		"eq",
		"neq",
		"gt",
		"gte",
		"lt",
		"lte",
		"is_empty",
		"is_not_empty",
	],
	date: [
		"eq",
		"before",
		"after",
		"in_next_days",
		"in_last_days",
		"is_overdue",
		"in_current_quarter",
		"is_empty",
		"is_not_empty",
	],
	email: ["contains", "not_contains", "eq", "neq", "is_empty", "is_not_empty"],
	multi_select: ["contains", "in", "is_empty", "is_not_empty"],
	multiselect: ["contains", "in", "is_empty", "is_not_empty"],
	number: ["eq", "neq", "gt", "gte", "lt", "lte", "is_empty", "is_not_empty"],
	select: ["eq", "neq", "in", "is_empty", "is_not_empty"],
	text: ["contains", "not_contains", "eq", "neq", "is_empty", "is_not_empty"],
	url: ["contains", "not_contains", "eq", "is_empty", "is_not_empty"],
};

export const OPERATOR_LABELS: Record<FilterOperator, string> = {
	after: "after",
	before: "before",
	contains: "contains",
	eq: "is",
	gt: ">",
	gte: ">=",
	in: "in",
	in_current_quarter: "is this quarter",
	in_last_days: "in the last N days",
	in_next_days: "in the next N days",
	is_empty: "is empty",
	is_not_empty: "is not empty",
	is_overdue: "is overdue",
	lt: "<",
	lte: "<=",
	neq: "is not",
	not_contains: "does not contain",
};

export function isValuelessOperator(operator: FilterOperator): boolean {
	return (
		operator === "is_empty" ||
		operator === "is_not_empty" ||
		operator === "is_overdue" ||
		operator === "in_current_quarter"
	);
}

export function isNumericKind(kind: FieldKind): boolean {
	return kind === "number" || kind === "currency" || kind === "currency_eur";
}

export function normalizeSelectOptions(raw: unknown): SelectOption[] {
	if (!raw) return [];
	const list = Array.isArray(raw)
		? raw
		: typeof raw === "object" &&
				raw !== null &&
				Array.isArray((raw as { choices?: unknown }).choices)
			? ((raw as { choices: unknown[] }).choices ?? [])
			: [];
	const out: SelectOption[] = [];
	for (const item of list) {
		if (typeof item === "string") {
			out.push({ label: item, value: item });
		} else if (
			item &&
			typeof item === "object" &&
			typeof (item as { value?: unknown }).value === "string"
		) {
			const opt = item as {
				label?: unknown;
				value: string;
				color?: StaffBadgeColor;
			};
			out.push({
				color: opt.color,
				label: typeof opt.label === "string" ? opt.label : opt.value,
				value: opt.value,
			});
		}
	}
	return out;
}

// ---------------------------------------------------------------------------
// Component contracts. StaffDataView wires these; each component owns its file.
// ---------------------------------------------------------------------------

/**
 * Open behaviour shared by the table and the board. Row click calls
 * `onRowClick`, falling back to `onOpenPeek`. The hover Open pill and Enter call
 * `onOpenPeek`, falling back to `onRowClick`. Shift+Enter and O call
 * `onOpenFull`, falling back to the Open pill's handler. No handler, no pill.
 */
export interface RecordOpenHandlers<T> {
	onRowClick?: (row: T) => void;
	onOpenPeek?: (row: T) => void;
	onOpenFull?: (row: T) => void;
	/** Text on the hover pill. Default "Open". */
	openLabel?: string;
}

/** The single-row view bar plus the conditional filter and sort pill strip. */
export interface ViewToolbarProps<T> {
	objectKey: string;
	presets: readonly SavedViewPreset[];
	savedViews?: readonly SavedViewRecord[];
	enableRemoteViews?: boolean;
	enableCustomFields?: boolean;
	/** Columns including custom field columns, in declared order. */
	columns: readonly StaffColumnDef<T>[];
	state: ViewState;
	onChange: (updater: ViewStateUpdater) => void;
	availableLayouts: readonly ViewLayout[];
	onSelectPreset: (preset: SavedViewPreset) => void;
	onSelectSavedView: (view: SavedViewRecord) => void;
	/** True when state differs from the active preset or saved view. Shows the 6px dot and the Save and Reset pills. */
	isDirty: boolean;
	/** Restore the active preset or saved view. */
	onReset: () => void;
	quickFilters?: readonly QuickFilterDef[];
	onExportCsv?: () => void;
	/** Right-most slot, for example a "New deal" button. */
	primaryAction?: ReactNode;
	searchPlaceholder?: string;
	/** True when the board layout is available, so View options shows Card fields. */
	hasBoard?: boolean;
}

/** View-state driven props RecordTable accepts on top of its legacy props. */
export interface RecordTableViewProps<T> extends RecordOpenHandlers<T> {
	columnOrder?: readonly string[];
	columnWidths?: Readonly<Record<string, number>>;
	frozenColumns?: number;
	aggregations?: Readonly<Record<string, ColumnAggregationFn>>;
	density?: ViewDensity;
	wrapCells?: boolean;
	wrappedColumns?: readonly string[];
	collapsedGroups?: readonly string[];
	hideEmptyGroups?: boolean;
	/** Persist a chrome change (widths, aggregations, freeze, wrap, hide, group, collapse). */
	onViewChange?: (patch: ViewStatePatch) => void;
	/** Column menu "Filter by column". */
	onAddFilter?: (field: string) => void;
	/** Subtle "+ New" row under the table. */
	onCreateRow?: () => void;
	createRowLabel?: string;
}

/** View-state driven props KanbanBoard accepts on top of its legacy props. */
export interface KanbanViewProps<T> {
	/** Columns to render card fields from. */
	columns?: readonly StaffColumnDef<T>[];
	/** Column ids shown on each card under the title. Empty values are omitted. */
	cardFields?: readonly string[];
	/** Collapsed lane ids. Missing means terminal stages start collapsed. */
	collapsedStages?: readonly string[];
	onCollapsedStagesChange?: (next: string[]) => void;
	hideEmptyGroups?: boolean;
	/** "+ New" at the bottom of a lane. */
	onCreateInStage?: (stageId: string) => void;
	onOpenPeek?: (row: T) => void;
	onOpenFull?: (row: T) => void;
}
