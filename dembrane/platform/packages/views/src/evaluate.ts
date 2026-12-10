import type { FilterClause, FilterValue, SortRule, ViewState } from "./model";

export interface EvaluateViewOptions<T> {
  readonly searchFields?: readonly string[];
  readonly getFieldValue?: (row: T, field: string) => unknown;
  readonly formatGroupLabel?: (key: string, rawValue: unknown) => string;
}

export interface ViewGroup<T> {
  readonly key: string;
  readonly label: string;
  readonly rows: T[];
  readonly count: number;
}

export interface EvaluateViewResult<T> {
  readonly rows: T[];
  readonly totalBeforeFilter: number;
  readonly groups?: ViewGroup<T>[];
}

export type AggregationFn = "count" | "count_non_empty" | "sum" | "avg" | "min" | "max";

export interface AggregationSpec<T> {
  readonly key?: string;
  readonly field: string;
  readonly fn: AggregationFn;
  readonly getValue?: (row: T) => unknown;
}

export interface CsvColumn<T> {
  readonly key: string;
  readonly label: string;
  readonly format?: (row: T) => string | number | null | undefined;
}

export interface ExportCsvOptions {
  /** Prefix leading =, +, -, @, tab, or CR on non-numeric strings with a single quote. */
  readonly neutralizeFormula?: boolean;
}

const ISO_DATE_PREFIX =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

const COLLATOR = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

function defaultGetFieldValue(row: Record<string, unknown>, field: string): unknown {
  if (Object.hasOwn(row, field)) {
    return row[field];
  }
  if (!field.includes(".")) return undefined;
  let current: unknown = row;
  for (const segment of field.split(".")) {
    if (current === null || current === undefined || typeof current !== "object") {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "number") return Number.isNaN(value);
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function toTimestamp(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!ISO_DATE_PREFIX.test(trimmed)) return null;
    const ms = Date.parse(trimmed);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || !/^[+-]?\d+(\.\d+)?$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function scalarsEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) {
    return (a === null || a === undefined) && (b === null || b === undefined);
  }
  if (typeof a === "boolean" || typeof b === "boolean") {
    return a === b;
  }
  const dateA = toTimestamp(a);
  const dateB = toTimestamp(b);
  if (dateA !== null && dateB !== null) {
    return dateA === dateB;
  }
  if (typeof a === "number" || typeof b === "number") {
    const numA = toFiniteNumber(a);
    const numB = toFiniteNumber(b);
    if (numA !== null && numB !== null) return numA === numB;
    return false;
  }
  if (typeof a === "string" && typeof b === "string") {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
  }
  return false;
}

function valuesEqual(rowValue: unknown, target: FilterValue | undefined): boolean {
  if (target === undefined) return false;
  if (Array.isArray(rowValue)) {
    if (!Array.isArray(target)) return false;
    if (rowValue.length !== target.length) return false;
    return target.every((item) => rowValue.some((entry) => scalarsEqual(entry, item)));
  }
  if (Array.isArray(target)) return false;
  return scalarsEqual(rowValue, target);
}

/**
 * Compares two non-empty values. Returns < 0, 0, or > 0, or null when incomparable.
 */
function compareValues(a: unknown, b: unknown): number | null {
  if (isEmptyValue(a) || isEmptyValue(b)) return null;

  const dateA = toTimestamp(a);
  const dateB = toTimestamp(b);
  if (dateA !== null && dateB !== null) {
    return dateA - dateB;
  }

  if (typeof a === "number" || typeof b === "number") {
    const numA = toFiniteNumber(a);
    const numB = toFiniteNumber(b);
    if (numA !== null && numB !== null) {
      return numA - numB;
    }
  }

  if (typeof a === "boolean" && typeof b === "boolean") {
    return Number(a) - Number(b);
  }

  const strA = stringifyForCompare(a);
  const strB = stringifyForCompare(b);
  const cmp = COLLATOR.compare(strA, strB);
  if (cmp !== 0) return cmp;
  return strA < strB ? -1 : strA > strB ? 1 : 0;
}

function stringifyForCompare(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stringifyForCompare).join(", ");
  return String(value);
}

function valueContains(rowValue: unknown, target: FilterValue | undefined): boolean {
  if (isEmptyValue(rowValue) || target === undefined || target === null) return false;

  if (Array.isArray(rowValue)) {
    if (Array.isArray(target)) {
      return target.every((t) => rowValue.some((entry) => scalarsEqual(entry, t)));
    }
    return rowValue.some((entry) => scalarsEqual(entry, target));
  }

  if (Array.isArray(target) || typeof target === "object") return false;
  return stringifyForCompare(rowValue).toLowerCase().includes(String(target).toLowerCase());
}

function extractBetweenBounds(
  target: FilterValue | undefined,
): { readonly low: unknown; readonly high: unknown } | null {
  if (target === undefined || target === null) return null;
  if (Array.isArray(target)) {
    if (target.length < 2) return null;
    return { low: target[0], high: target[1] };
  }
  if (typeof target === "object") {
    return { low: target.from, high: target.to };
  }
  return null;
}

function matchesFilter(rowValue: unknown, clause: FilterClause): boolean {
  switch (clause.op) {
    case "is_empty":
      return isEmptyValue(rowValue);
    case "is_not_empty":
      return !isEmptyValue(rowValue);
    case "is":
      return valuesEqual(rowValue, clause.value);
    case "is_not":
      return !valuesEqual(rowValue, clause.value);
    case "contains":
      return valueContains(rowValue, clause.value);
    case "not_contains":
      return !valueContains(rowValue, clause.value);
    case "gt": {
      const cmp = compareValues(rowValue, clause.value);
      return cmp !== null && cmp > 0;
    }
    case "gte": {
      const cmp = compareValues(rowValue, clause.value);
      return cmp !== null && cmp >= 0;
    }
    case "lt": {
      const cmp = compareValues(rowValue, clause.value);
      return cmp !== null && cmp < 0;
    }
    case "lte": {
      const cmp = compareValues(rowValue, clause.value);
      return cmp !== null && cmp <= 0;
    }
    case "between": {
      if (isEmptyValue(rowValue)) return false;
      const bounds = extractBetweenBounds(clause.value);
      if (!bounds) return false;
      const hasLow = !isEmptyValue(bounds.low);
      const hasHigh = !isEmptyValue(bounds.high);
      if (!hasLow && !hasHigh) return false;
      if (hasLow) {
        const cmpLow = compareValues(rowValue, bounds.low);
        if (cmpLow === null || cmpLow < 0) return false;
      }
      if (hasHigh) {
        const cmpHigh = compareValues(rowValue, bounds.high);
        if (cmpHigh === null || cmpHigh > 0) return false;
      }
      return true;
    }
    case "in": {
      const candidates = Array.isArray(clause.value)
        ? clause.value
        : clause.value !== undefined
          ? [clause.value]
          : [];
      if (candidates.length === 0) return false;
      if (Array.isArray(rowValue)) {
        return rowValue.some((entry) => candidates.some((c) => scalarsEqual(entry, c)));
      }
      return candidates.some((c) => scalarsEqual(rowValue, c));
    }
  }
}

function collectSearchText(value: unknown, out: string[]): void {
  if (value === null || value === undefined) return;
  if (typeof value === "string") {
    if (value.length > 0) out.push(value.toLowerCase());
    return;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    out.push(String(value).toLowerCase());
    return;
  }
  if (value instanceof Date) {
    out.push(value.toISOString().toLowerCase());
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectSearchText(item, out);
    return;
  }
  if (typeof value === "object") {
    for (const entry of Object.values(value as Record<string, unknown>)) {
      collectSearchText(entry, out);
    }
  }
}

function matchesSearch<T extends Record<string, unknown>>(
  row: T,
  tokens: readonly string[],
  searchFields: readonly string[] | undefined,
  getValue: (row: T, field: string) => unknown,
): boolean {
  const haystackParts: string[] = [];
  if (searchFields && searchFields.length > 0) {
    for (const field of searchFields) {
      collectSearchText(getValue(row, field), haystackParts);
    }
  } else {
    collectSearchText(row, haystackParts);
  }
  const haystack = haystackParts.join(" ");
  return tokens.every((token) => haystack.includes(token));
}

function sortRows<T>(
  rows: readonly T[],
  rules: readonly SortRule[],
  getValue: (row: T, field: string) => unknown,
): T[] {
  const copy = [...rows];
  if (rules.length === 0) return copy;

  copy.sort((a, b) => {
    for (const rule of rules) {
      const valA = getValue(a, rule.field);
      const valB = getValue(b, rule.field);
      const emptyA = isEmptyValue(valA);
      const emptyB = isEmptyValue(valB);
      if (emptyA && emptyB) continue;
      // Nulls and empty values always sort last, regardless of direction.
      if (emptyA) return 1;
      if (emptyB) return -1;

      const cmp = compareValues(valA, valB) ?? 0;
      if (cmp !== 0) {
        return rule.dir === "desc" ? -cmp : cmp;
      }
    }
    return 0;
  });

  return copy;
}

const EMPTY_GROUP_KEY = "__empty__";

function groupRows<T>(
  rows: readonly T[],
  groupBy: string,
  getValue: (row: T, field: string) => unknown,
  formatGroupLabel?: (key: string, rawValue: unknown) => string,
): ViewGroup<T>[] {
  const buckets = new Map<string, { label: string; rows: T[] }>();

  for (const row of rows) {
    const raw = getValue(row, groupBy);
    const empty = isEmptyValue(raw);
    const key = empty ? EMPTY_GROUP_KEY : stringifyForCompare(raw);
    const existing = buckets.get(key);
    if (existing) {
      existing.rows.push(row);
    } else {
      const label = formatGroupLabel ? formatGroupLabel(key, raw) : empty ? "Empty" : key;
      buckets.set(key, { label, rows: [row] });
    }
  }

  const ordered: ViewGroup<T>[] = [];
  let emptyGroup: ViewGroup<T> | undefined;
  for (const [key, bucket] of buckets) {
    const group: ViewGroup<T> = {
      key,
      label: bucket.label,
      rows: bucket.rows,
      count: bucket.rows.length,
    };
    if (key === EMPTY_GROUP_KEY) {
      emptyGroup = group;
    } else {
      ordered.push(group);
    }
  }
  if (emptyGroup) {
    ordered.push(emptyGroup);
  }
  return ordered;
}

/**
 * Pure view evaluator: applies free-text search, filter clauses, multi-column sort,
 * and optional grouping without mutating the input rows.
 */
export function evaluateView<T extends Record<string, unknown>>(
  rows: readonly T[],
  state: ViewState,
  options?: EvaluateViewOptions<T>,
): EvaluateViewResult<T> {
  const getValue =
    options?.getFieldValue ?? ((row: T, field: string) => defaultGetFieldValue(row, field));

  const query = state.q?.trim() ?? "";
  const searchTokens = query
    ? query
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => t.length > 0)
    : [];

  const filtered = rows.filter((row) => {
    if (
      searchTokens.length > 0 &&
      !matchesSearch(row, searchTokens, options?.searchFields, getValue)
    ) {
      return false;
    }
    for (const clause of state.filters) {
      if (!matchesFilter(getValue(row, clause.field), clause)) {
        return false;
      }
    }
    return true;
  });

  const sorted = sortRows(filtered, state.sort, getValue);

  const groupBy = state.groupBy?.trim();
  if (groupBy) {
    const groups = groupRows(sorted, groupBy, getValue, options?.formatGroupLabel);
    return {
      rows: sorted,
      totalBeforeFilter: rows.length,
      groups,
    };
  }

  return {
    rows: sorted,
    totalBeforeFilter: rows.length,
  };
}

/** Computes numeric and count rollups across a set of rows. */
export function computeAggregations<T>(
  rows: readonly T[],
  specs: ReadonlyArray<AggregationSpec<T>>,
): Record<string, number | null> {
  const result: Record<string, number | null> = {};

  for (const spec of specs) {
    const outKey = spec.key ?? spec.field;
    const read =
      spec.getValue ??
      ((row: T) => defaultGetFieldValue(row as Record<string, unknown>, spec.field));

    switch (spec.fn) {
      case "count": {
        result[outKey] = rows.length;
        break;
      }
      case "count_non_empty": {
        let count = 0;
        for (const row of rows) {
          if (!isEmptyValue(read(row))) count++;
        }
        result[outKey] = count;
        break;
      }
      case "sum":
      case "avg":
      case "min":
      case "max": {
        let count = 0;
        let sum = 0;
        let min = Number.POSITIVE_INFINITY;
        let max = Number.NEGATIVE_INFINITY;
        for (const row of rows) {
          const num = toFiniteNumber(read(row));
          if (num === null) continue;
          count++;
          sum += num;
          if (num < min) min = num;
          if (num > max) max = num;
        }
        if (count === 0) {
          result[outKey] = null;
        } else if (spec.fn === "sum") {
          result[outKey] = sum;
        } else if (spec.fn === "avg") {
          result[outKey] = sum / count;
        } else if (spec.fn === "min") {
          result[outKey] = min;
        } else {
          result[outKey] = max;
        }
        break;
      }
    }
  }

  return result;
}

const FORMULA_START = /^[=+\-@\t\r]/;

function formatCsvCell(value: unknown, neutralizeFormula: boolean): string {
  let text: string;
  if (value === null || value === undefined) {
    text = "";
  } else if (typeof value === "string") {
    text = value;
  } else if (typeof value === "number" || typeof value === "boolean") {
    text = String(value);
  } else if (value instanceof Date) {
    text = value.toISOString();
  } else if (Array.isArray(value)) {
    text = value
      .map((item) => (item === null || item === undefined ? "" : String(item)))
      .join(", ");
  } else {
    text = String(value);
  }

  if (
    neutralizeFormula &&
    typeof value === "string" &&
    text.length > 0 &&
    FORMULA_START.test(text) &&
    toFiniteNumber(text) === null
  ) {
    text = `'${text}`;
  }

  if (text.includes('"') || text.includes(",") || text.includes("\n") || text.includes("\r")) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Exports rows to an RFC 4180 compliant CSV string with CRLF line endings. */
export function exportRowsToCsv<T>(
  rows: readonly T[],
  columns: ReadonlyArray<CsvColumn<T>>,
  options?: ExportCsvOptions,
): string {
  const neutralize = options?.neutralizeFormula ?? false;
  const lines: string[] = [];

  lines.push(columns.map((col) => formatCsvCell(col.label, neutralize)).join(","));

  for (const row of rows) {
    const cells = columns.map((col) => {
      const value = col.format
        ? col.format(row)
        : defaultGetFieldValue(row as Record<string, unknown>, col.key);
      return formatCsvCell(value, neutralize);
    });
    lines.push(cells.join(","));
  }

  return lines.join("\r\n");
}
