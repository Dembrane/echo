import { useCallback, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { hasOwn } from "@/lib/hasOwn";
import type {
	AggregationSpec,
	ColumnAggregationFn,
	FieldKind,
	FilterClause,
	FilterOperator,
	QuickFilterDef,
	SavedViewPreset,
	SavedViewRecord,
	SortRule,
	StaffBadgeColor,
	StaffColumnDef,
	ViewDensity,
	ViewLayout,
	ViewState,
	ViewStateUpdater,
} from "./types";
import { isNumericKind, isValuelessOperator } from "./types";

export const DEFAULT_VIEW_STATE: ViewState = {
	activeViewId: null,
	filters: [],
	groupBy: null,
	hiddenColumns: [],
	layout: "table",
	q: "",
	sorts: [],
};

const VALID_LAYOUTS = new Set<ViewLayout>(["table", "board", "summary"]);

const VALID_OPERATORS = new Set<FilterOperator>([
	"eq",
	"neq",
	"contains",
	"not_contains",
	"gt",
	"gte",
	"lt",
	"lte",
	"in",
	"is_empty",
	"is_not_empty",
	"before",
	"after",
	"in_next_days",
	"in_last_days",
	"is_overdue",
	"in_current_quarter",
]);

const EMPTY_URL_MARKER = "-";

function serializeFilters(filters: readonly FilterClause[]): string {
	return JSON.stringify(
		filters.map((f) => ({
			field: f.field,
			// Quick filter pills find their clauses by id, so ids survive the URL.
			...(f.id ? { id: f.id } : {}),
			operator: f.operator,
			...(isValuelessOperator(f.operator) ? {} : { value: f.value }),
		})),
	);
}

function serializeSorts(sorts: readonly SortRule[]): string {
	return sorts.map((s) => `${s.field}:${s.direction}`).join(",");
}

function serializeHiddenColumns(hiddenColumns: readonly string[]): string {
	return hiddenColumns
		.map((col) => col.trim())
		.filter(Boolean)
		.join(",");
}

function safeParseFilters(raw: string | null): FilterClause[] | null {
	if (raw === null) return null;
	const trimmed = raw.trim();
	if (trimmed === "" || trimmed === EMPTY_URL_MARKER) return [];
	try {
		const parsed: unknown = JSON.parse(trimmed);
		if (!Array.isArray(parsed)) return null;
		const out: FilterClause[] = [];
		for (const item of parsed) {
			if (
				item &&
				typeof item === "object" &&
				typeof (item as { field?: unknown }).field === "string" &&
				typeof (item as { operator?: unknown }).operator === "string" &&
				VALID_OPERATORS.has((item as { operator: FilterOperator }).operator)
			) {
				const clause = item as FilterClause;
				out.push({
					field: clause.field,
					id: typeof clause.id === "string" ? clause.id : undefined,
					operator: clause.operator,
					value: clause.value,
				});
			}
		}
		return out;
	} catch {
		return null;
	}
}

function safeParseSorts(raw: string | null): SortRule[] | null {
	if (raw === null) return null;
	const trimmed = raw.trim();
	if (trimmed === "" || trimmed === EMPTY_URL_MARKER) return [];
	const parts = trimmed
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	const out: SortRule[] = [];
	for (const part of parts) {
		const colonIndex = part.lastIndexOf(":");
		if (colonIndex <= 0) continue;
		const field = part.slice(0, colonIndex).trim();
		const dir = part.slice(colonIndex + 1).trim();
		if (field && (dir === "asc" || dir === "desc")) {
			out.push({ direction: dir, field });
		}
	}
	return out;
}

function urlKey(name: string, namespace?: string): string {
	return namespace ? `${namespace}.${name}` : name;
}

/** Reads the shareable keys from the URL. Chrome keys are not URL state. */
export function parseViewUrlState(
	searchParams: URLSearchParams,
	defaults?: Partial<ViewState>,
	namespace?: string,
): ViewState {
	const base: ViewState = { ...DEFAULT_VIEW_STATE, ...defaults };
	const get = (name: string) => searchParams.get(urlKey(name, namespace));
	const qParam = get("q");
	const viewParam = get("view");
	const layoutParam = get("layout") as ViewLayout | null;
	const groupParam = get("group");
	const filtersParam = safeParseFilters(get("filters"));
	const sortsParam = safeParseSorts(get("sorts"));
	const hideParam = get("hide");

	return {
		activeViewId:
			viewParam !== null
				? viewParam === "" || viewParam === EMPTY_URL_MARKER
					? null
					: viewParam
				: base.activeViewId,
		filters: filtersParam ?? base.filters,
		groupBy:
			groupParam !== null
				? groupParam === "" || groupParam === EMPTY_URL_MARKER
					? null
					: groupParam
				: base.groupBy,
		hiddenColumns:
			hideParam !== null
				? hideParam.trim() === "" || hideParam.trim() === EMPTY_URL_MARKER
					? []
					: hideParam
							.split(",")
							.map((s) => s.trim())
							.filter(Boolean)
				: base.hiddenColumns,
		layout:
			layoutParam && VALID_LAYOUTS.has(layoutParam) ? layoutParam : base.layout,
		q: qParam !== null ? qParam : base.q,
		sorts: sortsParam ?? base.sorts,
	};
}

const MANAGED_KEYS = [
	"q",
	"view",
	"layout",
	"group",
	"filters",
	"sorts",
	"hide",
] as const;

export function writeViewUrlState(
	prev: URLSearchParams,
	next: ViewState,
	defaults?: Partial<ViewState>,
	namespace?: string,
): URLSearchParams {
	const base: ViewState = { ...DEFAULT_VIEW_STATE, ...defaults };
	const out = new URLSearchParams(prev);
	for (const key of MANAGED_KEYS) {
		out.delete(urlKey(key, namespace));
	}
	const params = {
		set: (name: string, value: string) =>
			out.set(urlKey(name, namespace), value),
	};

	if (next.q.trim() !== base.q.trim()) {
		params.set("q", next.q);
	}
	const nextViewId = next.activeViewId || null;
	const baseViewId = base.activeViewId || null;
	if (nextViewId !== baseViewId) {
		params.set("view", nextViewId ?? EMPTY_URL_MARKER);
	}
	if (next.layout !== base.layout) {
		params.set("layout", next.layout);
	}
	const nextGroupBy = next.groupBy || null;
	const baseGroupBy = base.groupBy || null;
	if (nextGroupBy !== baseGroupBy) {
		params.set("group", nextGroupBy ?? EMPTY_URL_MARKER);
	}
	const nextFiltersJson = serializeFilters(next.filters);
	const baseFiltersJson = serializeFilters(base.filters);
	if (nextFiltersJson !== baseFiltersJson) {
		params.set(
			"filters",
			next.filters.length > 0 ? nextFiltersJson : EMPTY_URL_MARKER,
		);
	}
	const nextSortsStr = serializeSorts(next.sorts);
	const baseSortsStr = serializeSorts(base.sorts);
	if (nextSortsStr !== baseSortsStr) {
		params.set("sorts", nextSortsStr || EMPTY_URL_MARKER);
	}
	const nextHiddenStr = serializeHiddenColumns(next.hiddenColumns);
	const baseHiddenStr = serializeHiddenColumns(base.hiddenColumns);
	if (nextHiddenStr !== baseHiddenStr) {
		params.set("hide", nextHiddenStr || EMPTY_URL_MARKER);
	}

	return out;
}

export interface ViewUrlStateOptions {
	/** Prefixes every URL key (`deals.q`) so several views on one page do not collide. */
	namespace?: string;
	/** localStorage key for chrome state. Without it chrome lives in memory only. */
	storageKey?: string;
	/** Chrome a view starts with before any local edit, usually the saved view's state. */
	chromeBaseline?: (viewId: string | null) => Partial<ViewState> | undefined;
}

type ChromeByView = Record<string, Partial<ViewState>>;

const CHROME_STORAGE_PREFIX = "staff-view-chrome:";
const NO_VIEW_KEY = "_";

function loadChrome(storageKey: string | undefined): ChromeByView {
	if (!storageKey) return {};
	try {
		const raw = window.localStorage.getItem(CHROME_STORAGE_PREFIX + storageKey);
		if (!raw) return {};
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object") return {};
		const out: ChromeByView = Object.create(null);
		for (const [viewId, entry] of Object.entries(parsed)) {
			out[viewId] = pickChromeState(entry);
		}
		return out;
	} catch {
		return {};
	}
}

function saveChrome(storageKey: string | undefined, map: ChromeByView): void {
	if (!storageKey) return;
	try {
		window.localStorage.setItem(
			CHROME_STORAGE_PREFIX + storageKey,
			JSON.stringify(map),
		);
	} catch {
		// Storage full or blocked: chrome stays in memory for this session.
	}
}

export function useViewUrlState(
	defaults?: Partial<ViewState>,
	options: ViewUrlStateOptions = {},
) {
	const { namespace, storageKey, chromeBaseline } = options;
	const [searchParams, setSearchParams] = useSearchParams();

	// Stable reference for defaults across renders.
	const defaultLayout = defaults?.layout ?? DEFAULT_VIEW_STATE.layout;
	const defaultViewId =
		defaults?.activeViewId ?? DEFAULT_VIEW_STATE.activeViewId;
	const defaultGroupBy = defaults?.groupBy ?? DEFAULT_VIEW_STATE.groupBy;
	const defaultQ = defaults?.q ?? DEFAULT_VIEW_STATE.q;
	const defaultFilters = defaults?.filters ?? DEFAULT_VIEW_STATE.filters;
	const defaultSorts = defaults?.sorts ?? DEFAULT_VIEW_STATE.sorts;
	const defaultHidden =
		defaults?.hiddenColumns ?? DEFAULT_VIEW_STATE.hiddenColumns;
	const defaultChromeJson = JSON.stringify(pickChromeState(defaults));

	const resolvedDefaults = useMemo<ViewState>(
		() => ({
			activeViewId: defaultViewId,
			filters: defaultFilters,
			groupBy: defaultGroupBy,
			hiddenColumns: defaultHidden,
			layout: defaultLayout,
			q: defaultQ,
			sorts: defaultSorts,
		}),
		[
			defaultViewId,
			defaultFilters,
			defaultGroupBy,
			defaultHidden,
			defaultLayout,
			defaultQ,
			defaultSorts,
		],
	);
	const defaultChrome = useMemo<Partial<ViewState>>(
		() => JSON.parse(defaultChromeJson) as Partial<ViewState>,
		[defaultChromeJson],
	);

	const [chromeStore, setChromeStore] = useState(() => ({
		key: storageKey,
		map: loadChrome(storageKey),
	}));
	const chromeMap =
		chromeStore.key === storageKey ? chromeStore.map : loadChrome(storageKey);

	const urlState = useMemo(
		() => parseViewUrlState(searchParams, resolvedDefaults, namespace),
		[searchParams, resolvedDefaults, namespace],
	);

	const resolveChrome = useCallback(
		(viewId: string | null, map: ChromeByView): Partial<ViewState> => ({
			...defaultChrome,
			...pickChromeState(chromeBaseline?.(viewId)),
			...(hasOwn(map, viewId ?? NO_VIEW_KEY) ? map[viewId ?? NO_VIEW_KEY] : {}),
		}),
		[defaultChrome, chromeBaseline],
	);

	const state = useMemo<ViewState>(
		() => ({ ...urlState, ...resolveChrome(urlState.activeViewId, chromeMap) }),
		[urlState, resolveChrome, chromeMap],
	);

	const latest = useRef({ chromeMap, resolveChrome });
	latest.current = { chromeMap, resolveChrome };

	const setViewState = useCallback(
		(updater: ViewStateUpdater) => {
			setSearchParams(
				(prev) => {
					const { chromeMap: map, resolveChrome: resolve } = latest.current;
					const currentUrl = parseViewUrlState(
						prev,
						resolvedDefaults,
						namespace,
					);
					const current: ViewState = {
						...currentUrl,
						...resolve(currentUrl.activeViewId, map),
					};
					const patch =
						typeof updater === "function" ? updater(current) : updater;
					const merged: ViewState = { ...current, ...patch };
					const chromePatch = pickChromeState(patch);
					// A patch that names a view loads it: that view's local chrome is
					// replaced, not merged (select, reset, save as new).
					const switchedView = hasOwn(patch, "activeViewId");
					if (switchedView || Object.keys(chromePatch).length > 0) {
						const viewKey = merged.activeViewId ?? NO_VIEW_KEY;
						const nextMap: ChromeByView = {
							...map,
							[viewKey]: switchedView
								? chromePatch
								: {
										...(hasOwn(map, viewKey) ? map[viewKey] : {}),
										...chromePatch,
									},
						};
						latest.current = { ...latest.current, chromeMap: nextMap };
						setChromeStore({ key: storageKey, map: nextMap });
						saveChrome(storageKey, nextMap);
					}
					return writeViewUrlState(prev, merged, resolvedDefaults, namespace);
				},
				{ replace: true },
			);
		},
		[setSearchParams, resolvedDefaults, namespace, storageKey],
	);

	const resetViewState = useCallback(() => {
		setSearchParams(
			(prev) =>
				writeViewUrlState(prev, resolvedDefaults, resolvedDefaults, namespace),
			{ replace: true },
		);
	}, [setSearchParams, resolvedDefaults, namespace]);

	return { resetViewState, setViewState, state };
}

// ---------------------------------------------------------------------------
// Chrome state, saved-view normalisation and dirty detection
// ---------------------------------------------------------------------------

export const CHROME_STATE_KEYS = [
	"columnOrder",
	"columnWidths",
	"frozenColumns",
	"aggregations",
	"density",
	"wrapCells",
	"wrappedColumns",
	"boardCardFields",
	"collapsedGroups",
	"hideEmptyGroups",
] as const;

const VALID_DENSITIES = new Set<ViewDensity>([
	"compact",
	"default",
	"comfortable",
]);
const VALID_AGGREGATIONS = new Set<ColumnAggregationFn>([
	"none",
	"count",
	"count_values",
	"count_empty",
	"percent_filled",
	"percent_empty",
	"sum",
	"avg",
	"min",
	"max",
]);

function stringArray(value: unknown): string[] | undefined {
	return Array.isArray(value)
		? value.filter((v): v is string => typeof v === "string")
		: undefined;
}

/** Validated chrome keys from any object; unknown or malformed keys are dropped. */
export function pickChromeState(source: unknown): Partial<ViewState> {
	if (!source || typeof source !== "object") return {};
	const raw = source as Record<string, unknown>;
	const out: Partial<ViewState> = {};
	const order = stringArray(raw.columnOrder);
	if (order) out.columnOrder = order;
	if (raw.columnWidths && typeof raw.columnWidths === "object") {
		const widths: Record<string, number> = Object.create(null);
		for (const [id, w] of Object.entries(raw.columnWidths)) {
			if (typeof w === "number" && Number.isFinite(w) && w > 0) widths[id] = w;
		}
		out.columnWidths = widths;
	}
	if (typeof raw.frozenColumns === "number" && raw.frozenColumns >= 0) {
		out.frozenColumns = Math.floor(raw.frozenColumns);
	}
	if (raw.aggregations && typeof raw.aggregations === "object") {
		const aggs: Record<string, ColumnAggregationFn> = Object.create(null);
		for (const [id, fn] of Object.entries(raw.aggregations)) {
			if (VALID_AGGREGATIONS.has(fn as ColumnAggregationFn)) {
				aggs[id] = fn as ColumnAggregationFn;
			}
		}
		out.aggregations = aggs;
	}
	if (VALID_DENSITIES.has(raw.density as ViewDensity)) {
		out.density = raw.density as ViewDensity;
	}
	if (typeof raw.wrapCells === "boolean") out.wrapCells = raw.wrapCells;
	const wrapped = stringArray(raw.wrappedColumns);
	if (wrapped) out.wrappedColumns = wrapped;
	const cardFields = stringArray(raw.boardCardFields ?? raw.cardFields);
	if (cardFields) out.boardCardFields = cardFields;
	const collapsed = stringArray(raw.collapsedGroups);
	if (collapsed) out.collapsedGroups = collapsed;
	if (typeof raw.hideEmptyGroups === "boolean") {
		out.hideEmptyGroups = raw.hideEmptyGroups;
	}
	return out;
}

const LEGACY_OPERATORS: Record<string, FilterOperator> = {
	is: "eq",
	is_not: "neq",
};

function normalizeFilterList(raw: unknown): FilterClause[] {
	if (!Array.isArray(raw)) return [];
	const out: FilterClause[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const clause = item as Record<string, unknown>;
		if (typeof clause.field !== "string") continue;
		const rawOp = clause.operator ?? clause.op;
		if (typeof rawOp !== "string") continue;
		const id = typeof clause.id === "string" ? clause.id : undefined;
		if (rawOp === "between") {
			// Backend shape { from, to }: numbers become gte/lte, anything else a date range.
			const range = (clause.value ?? {}) as { from?: unknown; to?: unknown };
			const numeric =
				typeof range.from === "number" || typeof range.to === "number";
			if (range.from !== undefined && range.from !== "") {
				out.push({
					field: clause.field,
					operator: numeric ? "gte" : "after",
					value: range.from,
				});
			}
			if (range.to !== undefined && range.to !== "") {
				out.push({
					field: clause.field,
					operator: numeric ? "lte" : "before",
					value: range.to,
				});
			}
			continue;
		}
		const operator = (LEGACY_OPERATORS[rawOp] ?? rawOp) as FilterOperator;
		if (!VALID_OPERATORS.has(operator)) continue;
		out.push({ field: clause.field, id, operator, value: clause.value });
	}
	return out;
}

function normalizeSortList(raw: unknown): SortRule[] {
	if (!Array.isArray(raw)) return [];
	const out: SortRule[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const rule = item as Record<string, unknown>;
		const direction = rule.direction ?? rule.dir;
		if (
			typeof rule.field === "string" &&
			(direction === "asc" || direction === "desc")
		) {
			out.push({ direction, field: rule.field });
		}
	}
	return out;
}

/**
 * Reads a saved view's `state` in any shape we have written: the frontend
 * shape (`operator`, `sorts`, `direction`) and the @dembrane/views shape
 * (`op` with is/is_not/between, `sort`, `dir`, `pinnedColumns`).
 */
export function normalizeSavedViewState(raw: unknown): Partial<ViewState> {
	if (!raw || typeof raw !== "object") return {};
	const obj = raw as Record<string, unknown>;
	const out: Partial<ViewState> = { ...pickChromeState(obj) };
	if ("filters" in obj) out.filters = normalizeFilterList(obj.filters);
	if ("sorts" in obj || "sort" in obj) {
		out.sorts = normalizeSortList(obj.sorts ?? obj.sort);
	}
	const hidden = stringArray(obj.hiddenColumns);
	if (hidden) out.hiddenColumns = hidden;
	if (typeof obj.groupBy === "string" && obj.groupBy) out.groupBy = obj.groupBy;
	else if (obj.groupBy === null) out.groupBy = null;
	if (VALID_LAYOUTS.has(obj.layout as ViewLayout)) {
		out.layout = obj.layout as ViewLayout;
	}
	if (typeof obj.q === "string") out.q = obj.q;
	const pinned = stringArray(obj.pinnedColumns);
	if (out.frozenColumns === undefined && pinned) {
		out.frozenColumns = pinned.length;
	}
	return out;
}

/** The state a preset restores. Chrome comes from `defaults`. */
export function stateFromPreset(
	preset: SavedViewPreset,
	defaults: ViewState,
): ViewState {
	return {
		...defaults,
		activeViewId: preset.id,
		filters: preset.filters ? [...preset.filters] : [],
		groupBy: preset.groupBy ?? null,
		hiddenColumns: preset.hiddenColumns
			? [...preset.hiddenColumns]
			: [...defaults.hiddenColumns],
		layout: preset.layout ?? defaults.layout,
		q: "",
		sorts: preset.sorts ? [...preset.sorts] : [],
	};
}

/** The state a saved view restores, in either stored shape. */
export function stateFromSavedView(
	view: SavedViewRecord,
	defaults: ViewState,
): ViewState {
	const saved = normalizeSavedViewState(view.state);
	return {
		...defaults,
		filters: [],
		groupBy: null,
		sorts: [],
		...saved,
		activeViewId: view.id,
		layout: view.layout || saved.layout || "table",
		q: "",
	};
}

/** What goes into `staff_saved_view.state` on Save view: everything but search and the view id. */
export function serializeViewStateForSave(
	state: ViewState,
): Partial<ViewState> & Record<string, unknown> {
	const { q: _q, activeViewId: _id, ...rest } = state;
	const out: Record<string, unknown> = Object.create(null);
	for (const [key, value] of Object.entries(rest)) {
		if (value !== undefined) out[key] = value;
	}
	out.filters = state.filters.map((f) => ({
		field: f.field,
		operator: f.operator,
		...(f.id ? { id: f.id } : {}),
		...(isValuelessOperator(f.operator) ? {} : { value: f.value }),
	}));
	return out as Partial<ViewState> & Record<string, unknown>;
}

function comparableState(state: Partial<ViewState>) {
	return {
		aggregations: state.aggregations ?? {},
		boardCardFields: state.boardCardFields ?? null,
		collapsedGroups: [...(state.collapsedGroups ?? [])].sort(),
		columnOrder: state.columnOrder ?? [],
		columnWidths: state.columnWidths ?? {},
		density: state.density ?? "default",
		filters: (state.filters ?? []).map((f) => [
			f.field,
			f.operator,
			f.value ?? null,
		]),
		frozenColumns: state.frozenColumns ?? 1,
		groupBy: state.groupBy ?? null,
		hiddenColumns: [...(state.hiddenColumns ?? [])].sort(),
		hideEmptyGroups: state.hideEmptyGroups ?? false,
		layout: state.layout ?? "table",
		sorts: (state.sorts ?? []).map((s) => [s.field, s.direction]),
		wrapCells: state.wrapCells ?? false,
		wrappedColumns: [...(state.wrappedColumns ?? [])].sort(),
	};
}

function stableJson(value: unknown): string {
	return JSON.stringify(value, (_key, v) =>
		v && typeof v === "object" && !Array.isArray(v)
			? Object.fromEntries(
					Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
						a.localeCompare(b),
					),
				)
			: v,
	);
}

/** True when `current` differs from `baseline` in anything a view saves. Search does not count. */
export function isViewDirty(
	current: Partial<ViewState>,
	baseline: Partial<ViewState>,
): boolean {
	return (
		stableJson(comparableState(current)) !==
		stableJson(comparableState(baseline))
	);
}

// ---------------------------------------------------------------------------
// Quick filters and column order
// ---------------------------------------------------------------------------

function quickFilterClauseId(qf: QuickFilterDef, index: number): string {
	return `qf:${qf.id}:${index}`;
}

export function isQuickFilterActive(
	filters: readonly FilterClause[],
	qf: QuickFilterDef,
): boolean {
	if (qf.clauses.length === 0) return false;
	const ids = new Set(filters.map((f) => f.id));
	return qf.clauses.every((_c, i) => ids.has(quickFilterClauseId(qf, i)));
}

/** Adds the quick filter's clauses, or removes them when it is already on. */
export function toggleQuickFilter(
	filters: readonly FilterClause[],
	qf: QuickFilterDef,
): FilterClause[] {
	const prefix = `qf:${qf.id}:`;
	const without = filters.filter((f) => !f.id?.startsWith(prefix));
	if (isQuickFilterActive(filters, qf)) return without;
	return [
		...without,
		...qf.clauses.map((c, i) => ({ ...c, id: quickFilterClauseId(qf, i) })),
	];
}

/** Columns in `columnOrder` first, in that order; the rest keep their declared order. */
export function orderColumns<C extends { id: string }>(
	columns: readonly C[],
	columnOrder?: readonly string[],
): C[] {
	if (!columnOrder || columnOrder.length === 0) return [...columns];
	const byId = new Map(columns.map((c) => [c.id, c]));
	const out: C[] = [];
	const seen = new Set<string>();
	for (const id of columnOrder) {
		const col = byId.get(id);
		if (col && !seen.has(id)) {
			out.push(col);
			seen.add(id);
		}
	}
	for (const col of columns) {
		if (!seen.has(col.id)) out.push(col);
	}
	return out;
}

/** The default operator when a filter is added for a column of this kind. */
export function defaultOperatorForKind(kind: FieldKind): FilterOperator {
	if (isNumericKind(kind)) return "gte";
	if (kind === "date") return "after";
	if (kind === "select" || kind === "boolean") return "eq";
	return "contains";
}

// ---------------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------------

export const EMPTY_GROUP_KEY = "__empty";

export interface RowGroup<T> {
	key: string;
	label: string;
	color?: StaffBadgeColor;
	rows: T[];
}

/**
 * Splits rows into groups by a column's value, keeping row order inside each
 * group. Select columns list every option in option order (so empty groups
 * exist unless hidden), booleans list Yes then No, other values appear in
 * first-seen order. Multi-value cells put the row in each value's group.
 * Rows without a value go last under "No <label>".
 */
export function groupRows<T>(
	rows: readonly T[],
	column: StaffColumnDef<T>,
	options: { hideEmpty?: boolean } = {},
): RowGroup<T>[] {
	const groups = new Map<string, RowGroup<T>>();
	const ensure = (key: string, label: string, color?: StaffBadgeColor) => {
		let group = groups.get(key);
		if (!group) {
			group = { color, key, label, rows: [] };
			groups.set(key, group);
		}
		return group;
	};
	if (column.options && column.options.length > 0) {
		for (const opt of column.options) ensure(opt.value, opt.label, opt.color);
	} else if (column.kind === "boolean") {
		ensure("true", "Yes");
		ensure("false", "No");
	}
	const empty: RowGroup<T> = {
		key: EMPTY_GROUP_KEY,
		label: `No ${column.label.toLowerCase()}`,
		rows: [],
	};
	for (const row of rows) {
		const value = column.accessor(row);
		if (isEmptyValue(value)) {
			empty.rows.push(row);
			continue;
		}
		const values = Array.isArray(value) ? value : [value];
		for (const v of values) {
			const key = toText(v);
			const opt = column.options?.find((o) => o.value === key);
			const label =
				column.kind === "boolean"
					? toBoolean(v)
						? "Yes"
						: "No"
					: (opt?.label ?? key);
			const groupKey =
				column.kind === "boolean" ? String(toBoolean(v) ?? key) : key;
			ensure(groupKey, label, opt?.color).rows.push(row);
		}
	}
	const out = [...groups.values(), empty];
	return out.filter((g) =>
		g.key === EMPTY_GROUP_KEY || options.hideEmpty ? g.rows.length > 0 : true,
	);
}

// ---------------------------------------------------------------------------
// Calculate footer
// ---------------------------------------------------------------------------

export const AGGREGATION_LABELS: Record<ColumnAggregationFn, string> = {
	avg: "Average",
	count: "Count",
	count_empty: "Empty",
	count_values: "Values",
	max: "Max",
	min: "Min",
	none: "None",
	percent_empty: "Empty %",
	percent_filled: "Filled %",
	sum: "Sum",
};

/** The Calculate choices that make sense for a column kind. */
export function aggregationOptionsForKind(
	kind: FieldKind,
): ColumnAggregationFn[] {
	const common: ColumnAggregationFn[] = [
		"none",
		"count",
		"count_values",
		"count_empty",
		"percent_filled",
		"percent_empty",
	];
	return isNumericKind(kind) ? [...common, "sum", "avg", "min", "max"] : common;
}

/** The active Calculate choice: the view's pick, else the column's code default, else none. */
export function resolveAggregationFn<T>(
	column: StaffColumnDef<T>,
	aggregations?: Readonly<Record<string, ColumnAggregationFn>>,
): ColumnAggregationFn {
	const choice =
		aggregations && hasOwn(aggregations, column.id)
			? aggregations[column.id]
			: undefined;
	return choice ?? column.aggregation?.kind ?? "none";
}

const EUR = new Intl.NumberFormat("en-GB", {
	currency: "EUR",
	maximumFractionDigits: 0,
	style: "currency",
});

/** "€28,500". */
export function formatEur(value: number): string {
	return EUR.format(value);
}

export interface AggregationResult {
	/** "Sum", "Count", ... */
	label: string;
	value: number | null;
	/** The formatted value without the label, "€28,500" or "42%". */
	display: string;
}

/** Computes one Calculate cell. Returns null for "none". */
export function computeAggregation<T>(
	rows: readonly T[],
	column: StaffColumnDef<T>,
	fn: ColumnAggregationFn,
): AggregationResult | null {
	if (fn === "none") return null;
	const label = AGGREGATION_LABELS[fn];
	const count = (n: number): AggregationResult => ({
		display: n.toLocaleString("en-GB"),
		label,
		value: n,
	});
	if (fn === "count") return count(rows.length);
	let filled = 0;
	const nums: number[] = [];
	for (const row of rows) {
		const value = column.accessor(row);
		if (!isEmptyValue(value)) filled += 1;
		const n = toNumber(value);
		if (n !== null) nums.push(n);
	}
	if (fn === "count_values") return count(filled);
	if (fn === "count_empty") return count(rows.length - filled);
	if (fn === "percent_filled" || fn === "percent_empty") {
		const share = rows.length === 0 ? 0 : filled / rows.length;
		const pct = Math.round((fn === "percent_filled" ? share : 1 - share) * 100);
		return { display: `${pct}%`, label, value: pct };
	}
	if (nums.length === 0) return { display: "-", label, value: null };
	let value: number;
	if (fn === "sum") value = nums.reduce((a, b) => a + b, 0);
	else if (fn === "avg") value = nums.reduce((a, b) => a + b, 0) / nums.length;
	else if (fn === "min") value = Math.min(...nums);
	else value = Math.max(...nums);
	const format =
		column.aggregation?.format ??
		(column.kind === "currency" || column.kind === "currency_eur"
			? "currency"
			: "number");
	let display: string;
	if (format === "currency") display = formatEur(value);
	else if (format === "hours") display = `${value.toFixed(1)}h`;
	else if (format === "percent") display = `${value.toFixed(1)}%`;
	else
		display = Number.isInteger(value)
			? value.toLocaleString("en-GB")
			: value.toLocaleString("en-GB", { maximumFractionDigits: 1 });
	return { display, label, value };
}

function isEmptyValue(value: unknown): boolean {
	if (value === null || value === undefined) return true;
	if (typeof value === "string") return value.trim().length === 0;
	if (Array.isArray(value)) return value.length === 0;
	return false;
}

function toText(value: unknown): string {
	if (value === null || value === undefined) return "";
	if (Array.isArray(value)) return value.map(toText).join(", ");
	if (typeof value === "boolean") return value ? "true" : "false";
	return String(value);
}

function toNumber(value: unknown): number | null {
	if (typeof value === "number") return Number.isFinite(value) ? value : null;
	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

function toTimestamp(value: unknown): number | null {
	if (value instanceof Date) {
		const ms = value.getTime();
		return Number.isNaN(ms) ? null : ms;
	}
	if (typeof value === "string" && value.trim().length > 0) {
		// Compare calendar day strings consistently when given YYYY-MM-DD.
		const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value.trim())
			? `${value.trim()}T00:00:00.000Z`
			: value.trim();
		const ms = Date.parse(normalized);
		return Number.isNaN(ms) ? null : ms;
	}
	if (typeof value === "number" && Number.isFinite(value)) return value;
	return null;
}

/** Like toTimestamp, but a bare YYYY-MM-DD is local midnight, for day-relative filters. */
function toLocalTimestamp(value: unknown): number | null {
	if (typeof value === "string") {
		const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
		if (m) {
			return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
		}
	}
	return toTimestamp(value);
}

function toBoolean(value: unknown): boolean | null {
	if (typeof value === "boolean") return value;
	if (value === "true" || value === 1 || value === "1") return true;
	if (value === "false" || value === 0 || value === "0") return false;
	return null;
}

export function evaluateFilterClause(
	rawValue: unknown,
	clause: FilterClause,
): boolean {
	const { operator, value: target } = clause;

	if (operator === "is_empty") return isEmptyValue(rawValue);
	if (operator === "is_not_empty") return !isEmptyValue(rawValue);

	if (isEmptyValue(rawValue)) {
		return operator === "neq" || operator === "not_contains";
	}

	switch (operator) {
		case "eq": {
			const boolA = toBoolean(rawValue);
			const boolB = toBoolean(target);
			if (
				boolA !== null &&
				boolB !== null &&
				(typeof rawValue === "boolean" || typeof target === "boolean")
			) {
				return boolA === boolB;
			}
			const numA = toNumber(rawValue);
			const numB = toNumber(target);
			if (numA !== null && numB !== null) return numA === numB;
			if (Array.isArray(rawValue)) {
				const targetStr = toText(target).trim().toLowerCase();
				return rawValue.some(
					(item) => toText(item).trim().toLowerCase() === targetStr,
				);
			}
			// Date day equality when comparing YYYY-MM-DD against ISO timestamp.
			if (
				typeof target === "string" &&
				/^\d{4}-\d{2}-\d{2}$/.test(target.trim()) &&
				typeof rawValue === "string"
			) {
				return rawValue.slice(0, 10) === target.trim();
			}
			return (
				toText(rawValue).trim().toLowerCase() ===
				toText(target).trim().toLowerCase()
			);
		}
		case "neq":
			return !evaluateFilterClause(rawValue, { ...clause, operator: "eq" });
		case "contains": {
			const needle = toText(target).trim().toLowerCase();
			if (!needle) return true;
			if (Array.isArray(rawValue)) {
				return rawValue.some((item) =>
					toText(item).toLowerCase().includes(needle),
				);
			}
			return toText(rawValue).toLowerCase().includes(needle);
		}
		case "not_contains":
			return !evaluateFilterClause(rawValue, {
				...clause,
				operator: "contains",
			});
		case "gt":
		case "gte":
		case "lt":
		case "lte": {
			const a = toNumber(rawValue);
			const b = toNumber(target);
			if (a === null || b === null) return false;
			if (operator === "gt") return a > b;
			if (operator === "gte") return a >= b;
			if (operator === "lt") return a < b;
			return a <= b;
		}
		case "before":
		case "after": {
			const a = toTimestamp(rawValue);
			const b = toTimestamp(target);
			if (a === null || b === null) return false;
			return operator === "before" ? a < b : a > b;
		}
		case "in_next_days":
		case "in_last_days":
		case "is_overdue":
		case "in_current_quarter": {
			const at = toLocalTimestamp(rawValue);
			if (at === null) return false;
			const now = new Date();
			const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
			const dayMs = 86_400_000;
			if (operator === "is_overdue") return at < today.getTime();
			if (operator === "in_current_quarter") {
				const q = Math.floor(now.getMonth() / 3);
				const from = new Date(now.getFullYear(), q * 3, 1).getTime();
				const to = new Date(now.getFullYear(), q * 3 + 3, 1).getTime();
				return at >= from && at < to;
			}
			const days = toNumber(target);
			if (days === null || days < 0) return true;
			const tomorrow = today.getTime() + dayMs;
			if (operator === "in_next_days") {
				return at >= today.getTime() && at < tomorrow + days * dayMs;
			}
			return at >= today.getTime() - days * dayMs && at < tomorrow;
		}
		case "in": {
			const allowed = Array.isArray(target)
				? target.map((v) => toText(v).trim().toLowerCase()).filter(Boolean)
				: toText(target)
						.split(",")
						.map((v) => v.trim().toLowerCase())
						.filter(Boolean);
			if (allowed.length === 0) return true;
			if (Array.isArray(rawValue)) {
				return rawValue.some((item) =>
					allowed.includes(toText(item).trim().toLowerCase()),
				);
			}
			return allowed.includes(toText(rawValue).trim().toLowerCase());
		}
		default:
			return true;
	}
}

function compareValues(
	a: unknown,
	b: unknown,
	direction: "asc" | "desc",
): number {
	const emptyA = isEmptyValue(a);
	const emptyB = isEmptyValue(b);
	if (emptyA && emptyB) return 0;
	// Empty values always sink to the bottom regardless of sort direction.
	if (emptyA) return 1;
	if (emptyB) return -1;

	const factor = direction === "asc" ? 1 : -1;

	if (typeof a === "boolean" && typeof b === "boolean") {
		return a === b ? 0 : (a ? 1 : -1) * factor;
	}

	const numA = toNumber(a);
	const numB = toNumber(b);
	if (numA !== null && numB !== null) {
		if (numA === numB) return 0;
		return (numA < numB ? -1 : 1) * factor;
	}

	const strA = toText(a);
	const strB = toText(b);
	const cmp = strA.localeCompare(strB, undefined, {
		numeric: true,
		sensitivity: "base",
	});
	return cmp * factor;
}

export function evaluateFiltersAndSort<T>(
	rows: readonly T[],
	columns: readonly StaffColumnDef<T>[],
	state: Pick<ViewState, "q" | "filters" | "sorts">,
	extraSearchText?: (row: T) => string,
): T[] {
	const colById = new Map<string, StaffColumnDef<T>>();
	for (const col of columns) {
		colById.set(col.id, col);
	}

	const query = state.q.trim().toLowerCase();
	const activeFilters = state.filters.filter((clause) => {
		if (!colById.has(clause.field)) return false;
		if (isValuelessOperator(clause.operator)) return true;
		return !isEmptyValue(clause.value);
	});

	const filtered: { index: number; row: T }[] = [];

	for (let i = 0; i < rows.length; i++) {
		const row = rows[i];

		if (query.length > 0) {
			let matchedQuery = false;
			for (const col of columns) {
				const text = toText(col.accessor(row)).toLowerCase();
				if (text.includes(query)) {
					matchedQuery = true;
					break;
				}
			}
			if (!matchedQuery && extraSearchText) {
				matchedQuery = extraSearchText(row).toLowerCase().includes(query);
			}
			if (!matchedQuery) continue;
		}

		let matchedAllClauses = true;
		for (const clause of activeFilters) {
			const col = colById.get(clause.field);
			if (!col) continue;
			if (!evaluateFilterClause(col.accessor(row), clause)) {
				matchedAllClauses = false;
				break;
			}
		}

		if (matchedAllClauses) {
			filtered.push({ index: i, row });
		}
	}

	if (state.sorts.length === 0) {
		return filtered.map((item) => item.row);
	}

	filtered.sort((left, right) => {
		for (const rule of state.sorts) {
			const col = colById.get(rule.field);
			if (!col) continue;
			const cmp = compareValues(
				col.accessor(left.row),
				col.accessor(right.row),
				rule.direction,
			);
			if (cmp !== 0) return cmp;
		}
		return left.index - right.index;
	});

	return filtered.map((item) => item.row);
}

export interface FooterRollupResult {
	spec: AggregationSpec;
	value: number;
	formatted: string;
}

export function formatRollupNumber(
	value: number,
	spec: AggregationSpec,
): string {
	const prefix =
		spec.label ??
		(spec.kind === "sum" ? "Sum" : spec.kind === "avg" ? "Avg" : "Count");

	if (spec.kind === "count") {
		return `${prefix} ${Math.round(value).toLocaleString()}`;
	}

	let formattedValue: string;
	switch (spec.format) {
		case "currency":
			formattedValue = `€${Math.round(value).toLocaleString()}`;
			break;
		case "hours":
			formattedValue = `${value.toFixed(1)}h`;
			break;
		case "percent":
			formattedValue = `${value.toFixed(1)}%`;
			break;
		default:
			formattedValue = Number.isInteger(value)
				? value.toLocaleString()
				: value.toFixed(1);
			break;
	}

	return `${prefix} ${formattedValue}`;
}

export function computeFooterRollups<T>(
	rows: readonly T[],
	columns: readonly StaffColumnDef<T>[],
): Record<string, FooterRollupResult> {
	const out: Record<string, FooterRollupResult> = Object.create(null);

	for (const col of columns) {
		const spec = col.aggregation;
		if (!spec) continue;

		if (spec.kind === "count") {
			const count = rows.length;
			out[col.id] = {
				formatted: formatRollupNumber(count, spec),
				spec,
				value: count,
			};
			continue;
		}

		let sum = 0;
		let numericCount = 0;
		for (const row of rows) {
			const num = toNumber(col.accessor(row));
			if (num !== null) {
				sum += num;
				numericCount += 1;
			}
		}

		const computed =
			spec.kind === "sum" ? sum : numericCount > 0 ? sum / numericCount : 0;

		const inferredFormat =
			spec.format ??
			(col.kind === "currency" || col.kind === "currency_eur"
				? "currency"
				: "number");

		const resolvedSpec: AggregationSpec = { ...spec, format: inferredFormat };
		out[col.id] = {
			formatted: formatRollupNumber(computed, resolvedSpec),
			spec: resolvedSpec,
			value: computed,
		};
	}

	return out;
}

const CSV_CR = String.fromCharCode(13);
const CSV_LF = String.fromCharCode(10);

// Spreadsheet apps run a cell starting with one of these as a formula.
const CSV_FORMULA_START = /^[=+\-@\t\r]/;

function escapeCsvCell(value: unknown): string {
	if (value === null || value === undefined) return "";
	let raw = Array.isArray(value)
		? value.map((v) => String(v ?? "")).join("; ")
		: String(value);
	// Numbers stay numbers (-5 is not a formula); text gets a leading quote.
	if (typeof value !== "number" && CSV_FORMULA_START.test(raw)) {
		raw = `'${raw}`;
	}
	if (
		raw.includes('"') ||
		raw.includes(",") ||
		raw.includes(CSV_LF) ||
		raw.includes(CSV_CR)
	) {
		return `"${raw.replace(/"/g, '""')}"`;
	}
	return raw;
}

export function exportToCsv<T>(
	rows: readonly T[],
	columns: readonly StaffColumnDef<T>[],
): string {
	const headerLine = columns.map((col) => escapeCsvCell(col.label)).join(",");
	const bodyLines = rows.map((row) =>
		columns
			.map((col) => {
				const raw = col.accessor(row);
				const cell = col.csvValue ? col.csvValue(row, raw) : raw;
				return escapeCsvCell(cell);
			})
			.join(","),
	);
	return [headerLine, ...bodyLines].join(CSV_LF);
}

export function downloadCsv(filename: string, csv: string): void {
	const safeName = filename.toLowerCase().endsWith(".csv")
		? filename
		: `${filename}.csv`;
	const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = safeName;
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	URL.revokeObjectURL(url);
}
