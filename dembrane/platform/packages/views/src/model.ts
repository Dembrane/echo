import { z } from "zod";

export const STAFF_OBJECT_KEYS = [
  "organisation",
  "person",
  "deal",
  "quote",
  "shared_workspace",
  "ticket",
  "feedback",
  "subscription",
  "invoice",
  "training",
  "practitioner",
  "partner",
  "commission",
  "audit",
  "compliance",
  "partner_workspace",
  "partner_referral",
] as const;

export type StaffObjectKey = (typeof STAFF_OBJECT_KEYS)[number];
export const StaffObjectKeySchema = z.enum(STAFF_OBJECT_KEYS);

export const FIELD_TYPES = [
  "text",
  "number",
  "currency_eur",
  "boolean",
  "date",
  "select",
  "multiselect",
  "url",
  "email",
] as const;

export type FieldType = (typeof FIELD_TYPES)[number];
export const FieldTypeSchema = z.enum(FIELD_TYPES);

export const FILTER_OPERATORS = [
  "is",
  "is_not",
  "contains",
  "not_contains",
  "gt",
  "gte",
  "lt",
  "lte",
  "between",
  "in",
  "is_empty",
  "is_not_empty",
] as const;

export type FilterOperator = (typeof FILTER_OPERATORS)[number];
export const FilterOperatorSchema = z.enum(FILTER_OPERATORS);

export const VIEW_LAYOUTS = ["table", "board", "summary"] as const;

export type ViewLayout = (typeof VIEW_LAYOUTS)[number];
export const ViewLayoutSchema = z.enum(VIEW_LAYOUTS);

export const VIEW_DENSITIES = ["compact", "default", "comfortable"] as const;

export type ViewDensity = (typeof VIEW_DENSITIES)[number];
export const ViewDensitySchema = z.enum(VIEW_DENSITIES);

export const COLUMN_AGGREGATION_FNS = [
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
] as const;

export type ColumnAggregationFn = (typeof COLUMN_AGGREGATION_FNS)[number];
export const ColumnAggregationFnSchema = z.enum(COLUMN_AGGREGATION_FNS);

export const SORT_DIRECTIONS = ["asc", "desc"] as const;

export type SortDirection = (typeof SORT_DIRECTIONS)[number];
export const SortDirectionSchema = z.enum(SORT_DIRECTIONS);

export const EXTERNAL_SYSTEMS = ["notion", "attio", "manual"] as const;

export type ExternalSystem = (typeof EXTERNAL_SYSTEMS)[number];
export const ExternalSystemSchema = z.enum(EXTERNAL_SYSTEMS);

export const FilterPrimitiveSchema = z.union([z.string(), z.number(), z.boolean()]);
export type FilterPrimitive = z.infer<typeof FilterPrimitiveSchema>;

export const FilterRangeSchema = z.object({
  from: z.union([z.string(), z.number()]).optional(),
  to: z.union([z.string(), z.number()]).optional(),
});
export type FilterRange = z.infer<typeof FilterRangeSchema>;

export const FilterValueSchema = z.union([
  FilterPrimitiveSchema,
  z.null(),
  z.array(FilterPrimitiveSchema),
  FilterRangeSchema,
]);
export type FilterValue = z.infer<typeof FilterValueSchema>;

export const FilterClauseSchema = z.object({
  field: z.string().min(1),
  op: FilterOperatorSchema,
  value: FilterValueSchema.optional(),
});

export interface FilterClause {
  readonly field: string;
  readonly op: FilterOperator;
  readonly value?: FilterValue | undefined;
}

export const SortRuleSchema = z.object({
  field: z.string().min(1),
  dir: SortDirectionSchema,
});

export interface SortRule {
  readonly field: string;
  readonly dir: SortDirection;
}

export const ViewStateSchema = z.object({
  q: z.string().optional(),
  filters: z.array(FilterClauseSchema).default([]),
  sort: z.array(SortRuleSchema).default([]),
  hiddenColumns: z.array(z.string().min(1)).optional(),
  pinnedColumns: z.array(z.string().min(1)).optional(),
  groupBy: z.string().min(1).nullable().optional(),
  layout: ViewLayoutSchema.optional(),
  // Table and board chrome the dashboard stores in staff_saved_view.state.
  columnOrder: z.array(z.string().min(1)).optional(),
  columnWidths: z.record(z.string(), z.number().positive()).optional(),
  frozenColumns: z.number().int().min(0).optional(),
  aggregations: z.record(z.string(), ColumnAggregationFnSchema).optional(),
  density: ViewDensitySchema.optional(),
  wrapCells: z.boolean().optional(),
  wrappedColumns: z.array(z.string().min(1)).optional(),
  boardCardFields: z.array(z.string().min(1)).optional(),
  collapsedGroups: z.array(z.string()).optional(),
  hideEmptyGroups: z.boolean().optional(),
});

export interface ViewState {
  readonly q?: string | undefined;
  readonly filters: readonly FilterClause[];
  readonly sort: readonly SortRule[];
  readonly hiddenColumns?: readonly string[] | undefined;
  readonly pinnedColumns?: readonly string[] | undefined;
  readonly groupBy?: string | null | undefined;
  readonly layout?: ViewLayout | undefined;
  readonly columnOrder?: readonly string[] | undefined;
  readonly columnWidths?: Readonly<Record<string, number>> | undefined;
  readonly frozenColumns?: number | undefined;
  readonly aggregations?: Readonly<Record<string, ColumnAggregationFn>> | undefined;
  readonly density?: ViewDensity | undefined;
  readonly wrapCells?: boolean | undefined;
  readonly wrappedColumns?: readonly string[] | undefined;
  readonly boardCardFields?: readonly string[] | undefined;
  readonly collapsedGroups?: readonly string[] | undefined;
  readonly hideEmptyGroups?: boolean | undefined;
}

export const EMPTY_VIEW_STATE: ViewState = {
  filters: [],
  sort: [],
};

export const CustomFieldOptionSchema = z.object({
  value: z.string().min(1),
  label: z.string().min(1),
  color: z.string().min(1).optional(),
});

export interface CustomFieldOption {
  readonly value: string;
  readonly label: string;
  readonly color?: string | undefined;
}

export const CustomFieldDefSchema = z.object({
  objectKey: StaffObjectKeySchema,
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  label: z.string().min(1),
  type: FieldTypeSchema,
  description: z.string().optional(),
  options: z.array(CustomFieldOptionSchema).optional(),
  required: z.boolean().optional(),
  legacySource: ExternalSystemSchema.optional(),
  legacyPropertyName: z.string().min(1).optional(),
  defaultVisible: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export interface CustomFieldDef {
  readonly objectKey: StaffObjectKey;
  readonly key: string;
  readonly label: string;
  readonly type: FieldType;
  readonly description?: string | undefined;
  readonly options?: readonly CustomFieldOption[] | undefined;
  readonly required?: boolean | undefined;
  readonly legacySource?: ExternalSystem | undefined;
  readonly legacyPropertyName?: string | undefined;
  readonly defaultVisible?: boolean | undefined;
  readonly sortOrder?: number | undefined;
}

export const CustomFieldValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.null(),
]);

export type CustomFieldValue = z.infer<typeof CustomFieldValueSchema>;

export const ExternalRefSchema = z.object({
  system: ExternalSystemSchema,
  externalId: z.string().min(1).optional(),
  databaseId: z.string().min(1).optional(),
  importedAt: z.string().min(1).optional(),
});

export interface ExternalRef {
  readonly system: ExternalSystem;
  readonly externalId?: string | undefined;
  readonly databaseId?: string | undefined;
  readonly importedAt?: string | undefined;
}

function normalizeFilterValueForEncoding(value: FilterValue): FilterValue {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const out: { from?: string | number; to?: string | number } = {};
    if (value.from !== undefined) out.from = value.from;
    if (value.to !== undefined) out.to = value.to;
    return out;
  }
  return value;
}

function dedupeNonEmpty(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

/** Encodes a ViewState into compact, deterministic URLSearchParams. */
export function encodeViewStateToParams(state: ViewState): URLSearchParams {
  const params = new URLSearchParams();

  const q = state.q?.trim();
  if (q) {
    params.set("q", q);
  }

  const validFilters: Array<[string, FilterOperator] | [string, FilterOperator, FilterValue]> = [];
  for (const clause of state.filters) {
    const parsed = FilterClauseSchema.safeParse(clause);
    if (!parsed.success) continue;
    const { field, op, value } = parsed.data;
    if (value === undefined || op === "is_empty" || op === "is_not_empty") {
      validFilters.push([field, op]);
    } else {
      validFilters.push([field, op, normalizeFilterValueForEncoding(value)]);
    }
  }
  if (validFilters.length > 0) {
    params.set("f", JSON.stringify(validFilters));
  }

  const validSorts: string[] = [];
  for (const rule of state.sort) {
    const parsed = SortRuleSchema.safeParse(rule);
    if (!parsed.success) continue;
    validSorts.push(`${parsed.data.field}:${parsed.data.dir}`);
  }
  if (validSorts.length > 0) {
    params.set("s", validSorts.join(","));
  }

  if (state.hiddenColumns && state.hiddenColumns.length > 0) {
    const hidden = dedupeNonEmpty(state.hiddenColumns);
    if (hidden.length > 0) {
      params.set("hide", hidden.join(","));
    }
  }

  if (state.pinnedColumns && state.pinnedColumns.length > 0) {
    const pinned = dedupeNonEmpty(state.pinnedColumns);
    if (pinned.length > 0) {
      params.set("pin", pinned.join(","));
    }
  }

  const groupBy = state.groupBy?.trim();
  if (groupBy) {
    params.set("group", groupBy);
  }

  if (state.layout !== undefined) {
    const parsedLayout = ViewLayoutSchema.safeParse(state.layout);
    if (parsedLayout.success) {
      params.set("layout", parsedLayout.data);
    }
  }

  return params;
}

function readParam(
  params: URLSearchParams | Record<string, string | undefined>,
  key: string,
): string | undefined {
  if (params instanceof URLSearchParams) {
    const value = params.get(key);
    return value === null ? undefined : value;
  }
  return params[key];
}

function decodeFilters(raw: string | undefined): FilterClause[] {
  if (!raw) return [];
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsedJson)) return [];

  const clauses: FilterClause[] = [];
  for (const entry of parsedJson) {
    let candidate: unknown;
    if (Array.isArray(entry)) {
      if (entry.length < 2 || entry.length > 3) continue;
      candidate =
        entry.length === 2
          ? { field: entry[0], op: entry[1] }
          : { field: entry[0], op: entry[1], value: entry[2] };
    } else if (entry !== null && typeof entry === "object") {
      candidate = entry;
    } else {
      continue;
    }

    const parsed = FilterClauseSchema.safeParse(candidate);
    if (!parsed.success) continue;
    const { field, op, value } = parsed.data;
    if (value === undefined || op === "is_empty" || op === "is_not_empty") {
      clauses.push({ field, op });
    } else {
      clauses.push({ field, op, value });
    }
  }
  return clauses;
}

function decodeSort(raw: string | undefined): SortRule[] {
  if (!raw) return [];
  const rules: SortRule[] = [];
  for (const token of raw.split(",")) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const colon = trimmed.lastIndexOf(":");
    if (colon <= 0) continue;
    const field = trimmed.slice(0, colon).trim();
    const dir = trimmed.slice(colon + 1).trim();
    const parsed = SortRuleSchema.safeParse({ field, dir });
    if (parsed.success) {
      rules.push(parsed.data);
    }
  }
  return rules;
}

function decodeColumnList(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  const cols = dedupeNonEmpty(raw.split(","));
  return cols.length > 0 ? cols : undefined;
}

/** Decodes URLSearchParams or a plain record into a validated ViewState, ignoring malformed values. */
export function decodeViewStateFromParams(
  params: URLSearchParams | Record<string, string | undefined>,
): ViewState {
  const filters = decodeFilters(readParam(params, "f"));
  const sort = decodeSort(readParam(params, "s"));

  const qRaw = readParam(params, "q")?.trim();
  const hiddenColumns = decodeColumnList(readParam(params, "hide"));
  const pinnedColumns = decodeColumnList(readParam(params, "pin"));
  const groupRaw = readParam(params, "group")?.trim();
  const layoutRaw = readParam(params, "layout")?.trim();
  const parsedLayout = layoutRaw ? ViewLayoutSchema.safeParse(layoutRaw) : null;

  return {
    ...(qRaw ? { q: qRaw } : {}),
    filters,
    sort,
    ...(hiddenColumns ? { hiddenColumns } : {}),
    ...(pinnedColumns ? { pinnedColumns } : {}),
    ...(groupRaw ? { groupBy: groupRaw } : {}),
    ...(parsedLayout?.success ? { layout: parsedLayout.data } : {}),
  };
}
