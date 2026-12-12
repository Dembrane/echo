import { describe, expect, it } from "vitest";
import {
	computeAggregation,
	computeFooterRollups,
	DEFAULT_VIEW_STATE,
	evaluateFilterClause,
	exportToCsv,
	groupRows,
	isQuickFilterActive,
	isViewDirty,
	normalizeSavedViewState,
	orderColumns,
	parseViewUrlState,
	pickChromeState,
	resolveAggregationFn,
	stateFromSavedView,
	toggleQuickFilter,
	writeViewUrlState,
} from "./evaluate";
import type { SavedViewRecord, StaffColumnDef } from "./types";

it("keeps supplied column IDs as data without inheriting widths or aggregation functions", () => {
	const view = pickChromeState(
		JSON.parse(
			'{"columnWidths":{"__proto__":120,"constructor":160,"nope":"x"},"aggregations":{"__proto__":"sum","toString":"count","bad":"all"}}',
		),
	);
	expect(Object.getPrototypeOf(view.columnWidths as object)).toBeNull();
	expect(Object.getPrototypeOf(view.aggregations as object)).toBeNull();
	expect(JSON.parse(JSON.stringify(view))).toEqual(
		JSON.parse(
			'{"columnWidths":{"__proto__":120,"constructor":160},"aggregations":{"__proto__":"sum","toString":"count"}}',
		),
	);
});

it("does not mistake an inherited function for a saved calculation", () => {
	const column: StaffColumnDef<number> = {
		accessor: (n) => n,
		aggregation: { kind: "sum" },
		id: "constructor",
		kind: "number",
		label: "Amount",
	};
	expect(resolveAggregationFn(column, {})).toBe("sum");
	expect(
		resolveAggregationFn(column, JSON.parse('{"constructor":"max"}')),
	).toBe("max");
});

it("keeps a footer result for a column named __proto__", () => {
	const result = computeFooterRollups(
		[1, 2],
		[
			{
				accessor: (n) => n,
				aggregation: { kind: "count" },
				id: "__proto__",
				kind: "number",
				label: "Count",
			},
		],
	);
	expect(Object.getPrototypeOf(result)).toBeNull();
	expect(result["__proto__"].value).toBe(2);
});

type Row = { name: string; stage: string | null; value: number | null };
const stage: StaffColumnDef<Row> = {
	accessor: (r) => r.stage,
	id: "stage",
	kind: "select",
	label: "Stage",
	options: [
		{ label: "Lead", value: "lead" },
		{ label: "Won", value: "won" },
	],
};
const value: StaffColumnDef<Row> = {
	accessor: (r) => r.value,
	id: "value",
	kind: "currency_eur",
	label: "Value",
};
const rows: Row[] = [
	{ name: "a", stage: "lead", value: 1000 },
	{ name: "b", stage: "lead", value: 27500 },
	{ name: "c", stage: null, value: null },
];
const isoDay = (offset: number) => {
	const d = new Date();
	d.setDate(d.getDate() + offset);
	const p = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

describe("views foundation", () => {
	it("evaluates rolling date operators", () => {
		const next = (v: string, n: number) =>
			evaluateFilterClause(v, {
				field: "d",
				operator: "in_next_days",
				value: n,
			});
		expect(next(isoDay(0), 30)).toBe(true);
		expect(next(isoDay(30), 30)).toBe(true);
		expect(next(isoDay(31), 30)).toBe(false);
		expect(next(isoDay(-1), 30)).toBe(false);
		const overdue = (v: string | null) =>
			evaluateFilterClause(v, { field: "d", operator: "is_overdue" });
		expect(overdue(isoDay(-1))).toBe(true);
		expect(overdue(isoDay(0))).toBe(false);
		expect(overdue(null)).toBe(false);
	});

	it("namespaces URL keys", () => {
		const params = writeViewUrlState(
			new URLSearchParams("other=1"),
			{ ...DEFAULT_VIEW_STATE, q: "acme" },
			undefined,
			"deals",
		);
		expect(params.get("deals.q")).toBe("acme");
		expect(params.get("q")).toBeNull();
		expect(params.get("other")).toBe("1");
		expect(parseViewUrlState(params, undefined, "deals").q).toBe("acme");
		expect(parseViewUrlState(params).q).toBe("");
	});

	it("normalises backend-shaped saved state", () => {
		const n = normalizeSavedViewState({
			filters: [
				{ field: "stage", op: "is", value: "won" },
				{ field: "value", op: "between", value: { from: 10, to: 20 } },
			],
			pinnedColumns: ["name", "stage"],
			sort: [{ dir: "desc", field: "value" }],
		});
		expect(n.filters).toEqual([
			{ field: "stage", id: undefined, operator: "eq", value: "won" },
			{ field: "value", operator: "gte", value: 10 },
			{ field: "value", operator: "lte", value: 20 },
		]);
		expect(n.sorts).toEqual([{ direction: "desc", field: "value" }]);
		expect(n.frozenColumns).toBe(2);
	});

	it("detects dirty state against a saved view, ignoring search", () => {
		const view: SavedViewRecord = {
			id: "v1",
			is_default: false,
			is_shared: false,
			layout: "table",
			name: "Big deals",
			object_key: "deal",
			position: 0,
			state: {
				density: "compact",
				sorts: [{ direction: "desc", field: "value" }],
			},
		};
		const base = stateFromSavedView(view, DEFAULT_VIEW_STATE);
		expect(isViewDirty({ ...base, q: "x" }, base)).toBe(false);
		expect(isViewDirty({ ...base, density: "comfortable" }, base)).toBe(true);
		expect(isViewDirty({ ...base, columnWidths: { value: 120 } }, base)).toBe(
			true,
		);
	});

	it("toggles quick filters", () => {
		const qf = {
			clauses: [{ field: "d", operator: "is_overdue" as const }],
			id: "overdue",
			label: "Overdue",
		};
		const on = toggleQuickFilter([], qf);
		expect(isQuickFilterActive(on, qf)).toBe(true);
		expect(toggleQuickFilter(on, qf)).toEqual([]);
		// The URL round trip keeps clause ids, so the pill stays active.
		const params = writeViewUrlState(new URLSearchParams(), {
			...DEFAULT_VIEW_STATE,
			filters: on,
		});
		expect(isQuickFilterActive(parseViewUrlState(params).filters, qf)).toBe(
			true,
		);
	});

	it("groups, orders and aggregates", () => {
		const groups = groupRows(rows, stage);
		expect(groups.map((g) => [g.key, g.rows.length])).toEqual([
			["lead", 2],
			["won", 0],
			["__empty", 1],
		]);
		expect(
			groupRows(rows, stage, { hideEmpty: true }).map((g) => g.key),
		).toEqual(["lead", "__empty"]);
		expect(orderColumns([stage, value], ["value"]).map((c) => c.id)).toEqual([
			"value",
			"stage",
		]);
		expect(computeAggregation(rows, value, "sum")?.display).toBe("€28,500");
		expect(computeAggregation(rows, value, "percent_empty")?.display).toBe(
			"33%",
		);
		expect(computeAggregation(rows, value, "none")).toBeNull();
	});

	it("neutralises formulas in CSV export but keeps negative numbers", () => {
		const name: StaffColumnDef<{ n: unknown }> = {
			accessor: (r) => r.n,
			id: "n",
			kind: "text",
			label: "N",
		};
		const csv = exportToCsv(
			[{ n: "=HYPERLINK(1)" }, { n: -5 }, { n: "@x" }],
			[name],
		);
		expect(csv.split("\n")).toEqual(["N", "'=HYPERLINK(1)", "-5", "'@x"]);
	});
});
