import { describe, expect, test } from "bun:test";
import {
  type CustomFieldDef,
  CustomFieldDefSchema,
  computeAggregations,
  decodeViewStateFromParams,
  EMPTY_VIEW_STATE,
  ExternalRefSchema,
  encodeViewStateToParams,
  evaluateView,
  exportRowsToCsv,
  FIELD_TYPES,
  FILTER_OPERATORS,
  LEGACY_MOULD_FIELD_DEFS,
  legacyMouldFieldsFor,
  STAFF_OBJECT_KEYS,
  VIEW_LAYOUTS,
  type ViewState,
  ViewStateSchema,
  validateCustomFieldValue,
} from "../src/index";

interface DealRow extends Record<string, unknown> {
  id: string;
  name: string;
  stage: string | null;
  arrEur: number | null;
  closeDate: string | null;
  confirmed: boolean;
  tags: string[];
  notes: string | null;
  custom: {
    sector?: string | null;
    leadSource?: string | null;
  };
}

const SAMPLE_DEALS: readonly DealRow[] = [
  {
    id: "d1",
    name: "Gemeente Amsterdam",
    stage: "proposal",
    arrEur: 24000,
    closeDate: "2026-04-15",
    confirmed: true,
    tags: ["NL", "public_sector"],
    notes: "Needs GIBIT review",
    custom: { sector: "municipality", leadSource: "inbound_calculator" },
  },
  {
    id: "d2",
    name: "Waterschap Rivierenland",
    stage: "won",
    arrEur: 18500,
    closeDate: "2026-03-01",
    confirmed: true,
    tags: ["NL", "water"],
    notes: "",
    custom: { sector: "water_board", leadSource: "partner_referral" },
  },
  {
    id: "d3",
    name: "Stichting Zorgpunt",
    stage: "proposal",
    arrEur: 12000,
    closeDate: "2026-05-10",
    confirmed: false,
    tags: ["NL", "healthcare"],
    notes: null,
    custom: { sector: "healthcare", leadSource: "outbound" },
  },
  {
    id: "d4",
    name: "Stad Antwerpen",
    stage: "discovery",
    arrEur: null,
    closeDate: null,
    confirmed: false,
    tags: ["BE", "public_sector"],
    notes: "Early scoping call",
    custom: { sector: "municipality", leadSource: "event" },
  },
  {
    id: "d5",
    name: "Ministerie van BZK",
    stage: null,
    arrEur: 48000,
    closeDate: "2026-02-20",
    confirmed: true,
    tags: [],
    notes: "Framework agreement",
    custom: { sector: "ministry", leadSource: "tender" },
  },
];

describe("model & schemas", () => {
  test("exposes expected object keys, field types, operators, and layouts", () => {
    expect(STAFF_OBJECT_KEYS).toHaveLength(17);
    expect(FIELD_TYPES).toHaveLength(9);
    expect(FILTER_OPERATORS).toHaveLength(12);
    expect(VIEW_LAYOUTS).toEqual(["table", "board", "summary"]);
  });

  test("ViewStateSchema keeps table and board chrome", () => {
    const parsed = ViewStateSchema.parse({
      density: "compact",
      columnWidths: { name: 240 },
      aggregations: { value: "sum" },
      boardCardFields: ["value"],
    });
    expect(parsed.density).toBe("compact");
    expect(parsed.aggregations).toEqual({ value: "sum" });
    expect(() => ViewStateSchema.parse({ density: "spacious" })).toThrow();
  });

  test("validates ViewState and ExternalRef schemas", () => {
    const parsed = ViewStateSchema.parse({});
    expect(parsed).toEqual({ filters: [], sort: [] });

    const ref = ExternalRefSchema.parse({
      system: "attio",
      externalId: "rec_123",
      databaseId: "db_companies",
      importedAt: "2026-10-01T12:00:00Z",
    });
    expect(ref.system).toBe("attio");
  });

  test("every LEGACY_MOULD_FIELD_DEFS entry satisfies CustomFieldDefSchema", () => {
    expect(LEGACY_MOULD_FIELD_DEFS.length).toBeGreaterThanOrEqual(20);
    for (const def of LEGACY_MOULD_FIELD_DEFS) {
      expect(CustomFieldDefSchema.safeParse(def).success).toBe(true);
    }
    expect(legacyMouldFieldsFor("organisation").map((f) => f.key)).toEqual([
      "sector",
      "kvk_number",
      "procurement_framework",
      "renewal_notice_days",
      "attio_record_id",
      "notion_page_id",
    ]);
    expect(legacyMouldFieldsFor("person").map((f) => f.key)).toContain("stakeholder_role");
    expect(legacyMouldFieldsFor("deal").map((f) => f.key)).toContain("budget_confirmed");
    expect(legacyMouldFieldsFor("partner").map((f) => f.key)).toEqual([
      "regions",
      "specialisations",
      "website_url",
    ]);
    expect(legacyMouldFieldsFor("training").length).toBeGreaterThan(0);
    expect(legacyMouldFieldsFor("invoice").length).toBeGreaterThan(0);
  });
});

describe("URLSearchParams codec", () => {
  test("round-trips a full ViewState deterministically through URLSearchParams and plain record", () => {
    const state: ViewState = {
      q: "amsterdam",
      filters: [
        { field: "stage", op: "is", value: "proposal" },
        { field: "arrEur", op: "between", value: [10000, 30000] },
        { field: "confirmed", op: "is", value: true },
        { field: "notes", op: "is_not_empty" },
        { field: "custom.sector", op: "in", value: ["municipality", "water_board"] },
      ],
      sort: [
        { field: "arrEur", dir: "desc" },
        { field: "name", dir: "asc" },
      ],
      hiddenColumns: ["notes", "tags"],
      pinnedColumns: ["name"],
      groupBy: "stage",
      layout: "board",
    };

    const params1 = encodeViewStateToParams(state);
    const params2 = encodeViewStateToParams(state);
    expect(params1.toString()).toBe(params2.toString());

    expect(decodeViewStateFromParams(params1)).toEqual(state);

    const record = Object.fromEntries(params1.entries());
    expect(decodeViewStateFromParams(record)).toEqual(state);
  });

  test("handles empty state cleanly", () => {
    const params = encodeViewStateToParams(EMPTY_VIEW_STATE);
    expect(params.toString()).toBe("");
    expect(decodeViewStateFromParams(params)).toEqual({ filters: [], sort: [] });
  });

  test("is safe against malformed params and drops only invalid pieces", () => {
    const decoded = decodeViewStateFromParams({
      q: "   ",
      f: "not-valid-json{{{",
      s: "badtoken,:asc,arrEur:sideways,name:desc",
      hide: ",,a,b,a,",
      pin: "   ",
      group: "",
      layout: "kanban",
    });

    expect(decoded).toEqual({
      filters: [],
      sort: [{ field: "name", dir: "desc" }],
      hiddenColumns: ["a", "b"],
    });

    const partialFilters = decodeViewStateFromParams({
      f: JSON.stringify([
        ["stage", "unknown_op", "won"],
        ["", "is", "won"],
        123,
        ["stage", "is", "won"],
        { field: "notes", op: "is_empty" },
      ]),
    });
    expect(partialFilters.filters).toEqual([
      { field: "stage", op: "is", value: "won" },
      { field: "notes", op: "is_empty" },
    ]);
  });
});

describe("evaluateView: all 12 filter operators", () => {
  const idsFor = (state: ViewState) => evaluateView(SAMPLE_DEALS, state).rows.map((r) => r.id);

  test("is and is_not (case-insensitive strings, booleans, numbers, nulls)", () => {
    expect(
      idsFor({ filters: [{ field: "stage", op: "is", value: "PROPOSAL" }], sort: [] }),
    ).toEqual(["d1", "d3"]);

    expect(
      idsFor({ filters: [{ field: "stage", op: "is_not", value: "proposal" }], sort: [] }),
    ).toEqual(["d2", "d4", "d5"]);

    expect(idsFor({ filters: [{ field: "confirmed", op: "is", value: true }], sort: [] })).toEqual([
      "d1",
      "d2",
      "d5",
    ]);

    expect(idsFor({ filters: [{ field: "arrEur", op: "is", value: 18500 }], sort: [] })).toEqual([
      "d2",
    ]);
  });

  test("contains and not_contains (strings and arrays)", () => {
    expect(
      idsFor({ filters: [{ field: "name", op: "contains", value: "stad" }], sort: [] }),
    ).toEqual(["d4"]);

    expect(
      idsFor({ filters: [{ field: "notes", op: "contains", value: "gibit" }], sort: [] }),
    ).toEqual(["d1"]);

    expect(
      idsFor({ filters: [{ field: "notes", op: "not_contains", value: "gibit" }], sort: [] }),
    ).toEqual(["d2", "d3", "d4", "d5"]);

    expect(
      idsFor({ filters: [{ field: "tags", op: "contains", value: "public_sector" }], sort: [] }),
    ).toEqual(["d1", "d4"]);

    expect(
      idsFor({
        filters: [{ field: "tags", op: "not_contains", value: "public_sector" }],
        sort: [],
      }),
    ).toEqual(["d2", "d3", "d5"]);
  });

  test("gt, gte, lt, lte on numbers and ISO dates", () => {
    expect(idsFor({ filters: [{ field: "arrEur", op: "gt", value: 18500 }], sort: [] })).toEqual([
      "d1",
      "d5",
    ]);

    expect(idsFor({ filters: [{ field: "arrEur", op: "gte", value: 18500 }], sort: [] })).toEqual([
      "d1",
      "d2",
      "d5",
    ]);

    expect(idsFor({ filters: [{ field: "arrEur", op: "lt", value: 18500 }], sort: [] })).toEqual([
      "d3",
    ]);

    expect(idsFor({ filters: [{ field: "arrEur", op: "lte", value: 18500 }], sort: [] })).toEqual([
      "d2",
      "d3",
    ]);

    expect(
      idsFor({ filters: [{ field: "closeDate", op: "gte", value: "2026-04-01" }], sort: [] }),
    ).toEqual(["d1", "d3"]);

    expect(
      idsFor({ filters: [{ field: "closeDate", op: "lt", value: "2026-03-01" }], sort: [] }),
    ).toEqual(["d5"]);
  });

  test("between on numbers and ISO dates (tuple and object forms)", () => {
    expect(
      idsFor({ filters: [{ field: "arrEur", op: "between", value: [12000, 24000] }], sort: [] }),
    ).toEqual(["d1", "d2", "d3"]);

    expect(
      idsFor({
        filters: [
          { field: "closeDate", op: "between", value: { from: "2026-03-01", to: "2026-04-30" } },
        ],
        sort: [],
      }),
    ).toEqual(["d1", "d2"]);
  });

  test("in on scalar fields and multiselect arrays", () => {
    expect(
      idsFor({
        filters: [{ field: "custom.sector", op: "in", value: ["municipality", "ministry"] }],
        sort: [],
      }),
    ).toEqual(["d1", "d4", "d5"]);

    expect(
      idsFor({ filters: [{ field: "tags", op: "in", value: ["BE", "healthcare"] }], sort: [] }),
    ).toEqual(["d3", "d4"]);
  });

  test("is_empty and is_not_empty across null, empty string, and empty array", () => {
    expect(idsFor({ filters: [{ field: "notes", op: "is_empty" }], sort: [] })).toEqual([
      "d2",
      "d3",
    ]);

    expect(idsFor({ filters: [{ field: "notes", op: "is_not_empty" }], sort: [] })).toEqual([
      "d1",
      "d4",
      "d5",
    ]);

    expect(idsFor({ filters: [{ field: "tags", op: "is_empty" }], sort: [] })).toEqual(["d5"]);
    expect(idsFor({ filters: [{ field: "arrEur", op: "is_empty" }], sort: [] })).toEqual(["d4"]);
  });

  test("free-text search q with default and scoped searchFields", () => {
    const res = evaluateView(SAMPLE_DEALS, {
      q: "municipality antwerpen",
      filters: [],
      sort: [],
    });
    expect(res.totalBeforeFilter).toBe(5);
    expect(res.rows.map((r) => r.id)).toEqual(["d4"]);

    const scoped = evaluateView(
      SAMPLE_DEALS,
      { q: "gibit", filters: [], sort: [] },
      { searchFields: ["name"] },
    );
    expect(scoped.rows).toHaveLength(0);

    const scopedMatch = evaluateView(
      SAMPLE_DEALS,
      { q: "gibit", filters: [], sort: [] },
      { searchFields: ["name", "notes"] },
    );
    expect(scopedMatch.rows.map((r) => r.id)).toEqual(["d1"]);
  });
});

describe("evaluateView: multi-column sort & groupBy", () => {
  test("sorts by numbers, ISO dates, and strings with nulls always last", () => {
    const byArrAsc = evaluateView(SAMPLE_DEALS, {
      filters: [],
      sort: [{ field: "arrEur", dir: "asc" }],
    });
    expect(byArrAsc.rows.map((r) => r.id)).toEqual(["d3", "d2", "d1", "d5", "d4"]);

    const byArrDesc = evaluateView(SAMPLE_DEALS, {
      filters: [],
      sort: [{ field: "arrEur", dir: "desc" }],
    });
    expect(byArrDesc.rows.map((r) => r.id)).toEqual(["d5", "d1", "d2", "d3", "d4"]);

    const byDateAsc = evaluateView(SAMPLE_DEALS, {
      filters: [],
      sort: [{ field: "closeDate", dir: "asc" }],
    });
    expect(byDateAsc.rows.map((r) => r.id)).toEqual(["d5", "d2", "d1", "d3", "d4"]);

    const byDateDesc = evaluateView(SAMPLE_DEALS, {
      filters: [],
      sort: [{ field: "closeDate", dir: "desc" }],
    });
    expect(byDateDesc.rows.map((r) => r.id)).toEqual(["d3", "d1", "d2", "d5", "d4"]);

    // Multi-column sort: stage asc (nulls last), then arrEur desc
    const multi = evaluateView(SAMPLE_DEALS, {
      filters: [],
      sort: [
        { field: "stage", dir: "asc" },
        { field: "arrEur", dir: "desc" },
      ],
    });
    expect(multi.rows.map((r) => r.id)).toEqual(["d4", "d1", "d3", "d2", "d5"]);
  });

  test("groups rows and places empty group last", () => {
    const res = evaluateView(SAMPLE_DEALS, {
      filters: [],
      sort: [{ field: "name", dir: "asc" }],
      groupBy: "stage",
    });

    expect(res.groups).toBeDefined();
    expect(res.groups!.map((g) => [g.key, g.count])).toEqual([
      ["proposal", 2],
      ["discovery", 1],
      ["won", 1],
      ["__empty__", 1],
    ]);
    expect(res.groups![3]!.label).toBe("Empty");
    expect(res.groups![0]!.rows.map((r) => r.id)).toEqual(["d1", "d3"]);
  });

  test("supports custom getFieldValue accessor", () => {
    const res = evaluateView(
      SAMPLE_DEALS,
      {
        filters: [{ field: "arr_in_k", op: "gte", value: 20 }],
        sort: [{ field: "arr_in_k", dir: "desc" }],
      },
      {
        getFieldValue: (row, field) => {
          if (field === "arr_in_k") return row.arrEur !== null ? row.arrEur / 1000 : null;
          return row[field];
        },
      },
    );
    expect(res.rows.map((r) => r.id)).toEqual(["d5", "d1"]);
  });
});

describe("computeAggregations", () => {
  test("nested reads and rollup labels use only the supplied data", () => {
    const person = Object.assign(Object.create({ team: "inherited" }), { name: "Ada" });
    const row = { person, "person.name": "flat" };
    const aggregates = computeAggregations(
      [row],
      [
        { key: "__proto__", field: "person.name", fn: "count_non_empty" },
        { key: "constructor", field: "person.team", fn: "count_non_empty" },
        { key: "nested", field: "person.constructor.name", fn: "count_non_empty" },
      ],
    );
    expect(Object.getPrototypeOf(aggregates)).toBeNull();
    expect(aggregates["__proto__"]).toBe(1);
    expect(aggregates["constructor"]).toBe(0);
    expect(aggregates.nested).toBe(0);
  });

  test("literal dotted fields take precedence over nested fields", () => {
    const result = computeAggregations(
      [{ custom: { score: 2 }, "custom.score": 5 }, { custom: { score: 3 } }],
      [{ field: "custom.score", fn: "sum" }],
    );
    expect(result["custom.score"]).toBe(8);
  });

  test("computes count, count_non_empty, sum, avg, min, max", () => {
    const aggs = computeAggregations(SAMPLE_DEALS, [
      { key: "total", field: "id", fn: "count" },
      { key: "withNotes", field: "notes", fn: "count_non_empty" },
      { key: "sumArr", field: "arrEur", fn: "sum" },
      { key: "avgArr", field: "arrEur", fn: "avg" },
      { key: "minArr", field: "arrEur", fn: "min" },
      { key: "maxArr", field: "arrEur", fn: "max" },
      { field: "custom.sector", fn: "count_non_empty" },
    ]);

    expect(aggs).toEqual({
      total: 5,
      withNotes: 3,
      sumArr: 102500,
      avgArr: 25625,
      minArr: 12000,
      maxArr: 48000,
      "custom.sector": 5,
    });
  });

  test("returns null for numeric rollups when no numeric values exist", () => {
    const aggs = computeAggregations(
      [{ id: "1", arrEur: null }],
      [
        { key: "count", field: "id", fn: "count" },
        { key: "sum", field: "arrEur", fn: "sum" },
        { key: "avg", field: "arrEur", fn: "avg" },
        { key: "min", field: "arrEur", fn: "min" },
        { key: "max", field: "arrEur", fn: "max" },
      ],
    );
    expect(aggs).toEqual({
      count: 1,
      sum: null,
      avg: null,
      min: null,
      max: null,
    });
  });
});

describe("exportRowsToCsv", () => {
  test("produces RFC 4180 CSV escaping commas, quotes, and newlines", () => {
    const rows = [
      { name: 'Gemeente "Test", NL', notes: "Line 1\nLine 2", arr: 12500 },
      { name: "Plain Org", notes: null, arr: -50 },
    ];

    const csv = exportRowsToCsv(rows, [
      { key: "name", label: "Organisation" },
      { key: "notes", label: "Notes" },
      { key: "arr", label: "ARR (EUR)", format: (r) => (r.arr !== null ? r.arr : "") },
    ]);

    expect(csv).toBe(
      [
        "Organisation,Notes,ARR (EUR)",
        '"Gemeente ""Test"", NL","Line 1\nLine 2",12500',
        "Plain Org,,-50",
      ].join("\r\n"),
    );
  });

  test("optionally neutralizes spreadsheet formula prefixes on strings", () => {
    const csv = exportRowsToCsv(
      [{ name: '=HYPERLINK("http://bad")', amount: -100 }],
      [
        { key: "name", label: "Name" },
        { key: "amount", label: "Amount" },
      ],
      { neutralizeFormula: true },
    );

    expect(csv).toBe('Name,Amount\r\n"\'=HYPERLINK(""http://bad"")",-100');
  });
});

describe("validateCustomFieldValue (Notion & Attio coercion)", () => {
  const fieldByKey = (key: string): CustomFieldDef => {
    const found = LEGACY_MOULD_FIELD_DEFS.find((d) => d.key === key);
    if (!found) throw new Error(`missing field ${key}`);
    return found;
  };

  test("coerces select options from exact value, label, slug, and Notion object shape", () => {
    const sector = fieldByKey("sector");
    expect(validateCustomFieldValue(sector, "municipality")).toEqual({
      ok: true,
      value: "municipality",
    });
    expect(validateCustomFieldValue(sector, "Water board")).toEqual({
      ok: true,
      value: "water_board",
    });
    expect(validateCustomFieldValue(sector, "water-board")).toEqual({
      ok: true,
      value: "water_board",
    });
    expect(validateCustomFieldValue(sector, { name: "Healthcare" })).toEqual({
      ok: true,
      value: "healthcare",
    });
    expect(validateCustomFieldValue(sector, "spaceship").ok).toBe(false);
  });

  test("coerces multiselect from arrays, Notion objects, and comma/semicolon strings", () => {
    const regions = fieldByKey("regions");
    expect(validateCustomFieldValue(regions, "nl, BE; de, NL")).toEqual({
      ok: true,
      value: ["NL", "BE", "DE"],
    });
    expect(validateCustomFieldValue(regions, [{ name: "EU" }, { value: "global" }])).toEqual({
      ok: true,
      value: ["EU", "Global"],
    });
    expect(validateCustomFieldValue(regions, [])).toEqual({ ok: true, value: [] });
    expect(validateCustomFieldValue(regions, ["NL", "Mars"]).ok).toBe(false);
  });

  test("coerces numbers and currency_eur across US and European formats", () => {
    const days = fieldByKey("renewal_notice_days");
    expect(validateCustomFieldValue(days, "90")).toEqual({ ok: true, value: 90 });
    expect(validateCustomFieldValue(days, 30)).toEqual({ ok: true, value: 30 });
    expect(validateCustomFieldValue(days, "abc").ok).toBe(false);

    const budgetDef: CustomFieldDef = {
      objectKey: "deal",
      key: "estimated_arr",
      label: "Estimated ARR",
      type: "currency_eur",
    };
    expect(validateCustomFieldValue(budgetDef, "€ 12.500,50")).toEqual({
      ok: true,
      value: 12500.5,
    });
    expect(validateCustomFieldValue(budgetDef, "EUR 1,250.75")).toEqual({
      ok: true,
      value: 1250.75,
    });
    expect(validateCustomFieldValue(budgetDef, "99,5")).toEqual({
      ok: true,
      value: 99.5,
    });
  });

  test("coerces booleans including English and Dutch strings and checkboxes", () => {
    const confirmed = fieldByKey("budget_confirmed");
    expect(validateCustomFieldValue(confirmed, true)).toEqual({ ok: true, value: true });
    expect(validateCustomFieldValue(confirmed, "Yes")).toEqual({ ok: true, value: true });
    expect(validateCustomFieldValue(confirmed, "ja")).toEqual({ ok: true, value: true });
    expect(validateCustomFieldValue(confirmed, "✓")).toEqual({ ok: true, value: true });
    expect(validateCustomFieldValue(confirmed, 1)).toEqual({ ok: true, value: true });
    expect(validateCustomFieldValue(confirmed, "nee")).toEqual({ ok: true, value: false });
    expect(validateCustomFieldValue(confirmed, 0)).toEqual({ ok: true, value: false });
    expect(validateCustomFieldValue(confirmed, "maybe").ok).toBe(false);
  });

  test("coerces dates from ISO, European DD-MM-YYYY, Date, and rejects impossible dates", () => {
    const dateDef: CustomFieldDef = {
      objectKey: "deal",
      key: "signed_at",
      label: "Signed at",
      type: "date",
    };
    expect(validateCustomFieldValue(dateDef, "2026-06-15")).toEqual({
      ok: true,
      value: "2026-06-15",
    });
    expect(validateCustomFieldValue(dateDef, "15-06-2026")).toEqual({
      ok: true,
      value: "2026-06-15",
    });
    expect(validateCustomFieldValue(dateDef, "2026-06-15T09:30:00Z")).toEqual({
      ok: true,
      value: "2026-06-15T09:30:00.000Z",
    });
    expect(validateCustomFieldValue(dateDef, "2026-02-30").ok).toBe(false);
    expect(validateCustomFieldValue(dateDef, "not-a-date").ok).toBe(false);
  });

  test("coerces URLs safely and rejects unsafe schemes", () => {
    const linkedin = fieldByKey("linkedin_url");
    expect(validateCustomFieldValue(linkedin, "www.linkedin.com/in/dembrane")).toEqual({
      ok: true,
      value: "https://www.linkedin.com/in/dembrane",
    });
    expect(validateCustomFieldValue(linkedin, "https://dembrane.com")).toEqual({
      ok: true,
      value: "https://dembrane.com",
    });
    expect(validateCustomFieldValue(linkedin, "javascript:alert(1)").ok).toBe(false);
    expect(validateCustomFieldValue(linkedin, "not a url").ok).toBe(false);
  });

  test("coerces emails and enforces required flag", () => {
    const emailDef: CustomFieldDef = {
      objectKey: "person",
      key: "billing_email",
      label: "Billing email",
      type: "email",
      required: true,
    };
    expect(validateCustomFieldValue(emailDef, "mailto:Finance@Example.Test ")).toEqual({
      ok: true,
      value: "finance@example.test",
    });
    expect(validateCustomFieldValue(emailDef, "").ok).toBe(false);
    expect(validateCustomFieldValue(emailDef, null).ok).toBe(false);
    expect(validateCustomFieldValue(emailDef, "not-an-email").ok).toBe(false);
  });
});
