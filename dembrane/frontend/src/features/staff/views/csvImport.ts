export interface ParsedCsvImportRow {
	entity_id: string;
	external_id?: string;
	values: Record<string, unknown>;
}

export interface ParsedNotionAttioCsv {
	rows: ParsedCsvImportRow[];
	fieldSlugs: string[];
	headers: string[];
	entityIdColumn: string | null;
	externalIdColumn: string | null;
	skippedRows: number;
	inferredSource: "notion" | "attio" | null;
}

const ENTITY_ID_CANDIDATES = [
	"entity_id",
	"org_id",
	"record_id",
	"id",
	"notion_id",
	"attio_id",
] as const;

const EXTERNAL_ID_CANDIDATES = [
	"external_id",
	"notion_id",
	"attio_id",
] as const;

const SLUG_RE = /^[a-z][a-z0-9_]{0,63}$/;

/** Normalises a Notion or Attio CSV column header into a snake_case field slug. */
export function normalizeCsvFieldSlug(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) return "";
	const separated = /[\s_-]/.test(trimmed)
		? trimmed
		: trimmed
				.replace(/([a-z0-9])([A-Z])/g, "$1_$2")
				.replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2");
	return separated
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "_")
		.replace(/^_+|_+$/g, "")
		.replace(/_+/g, "_")
		.slice(0, 64);
}

const CSV_CR = String.fromCharCode(13);
const CSV_LF = String.fromCharCode(10);
const UTF8_BOM = String.fromCharCode(0xfeff);

/** Parses RFC 4180 CSV text into a 2D array of raw string cells. */
export function parseRfc4180Csv(csvText: string): string[][] {
	const text = csvText.startsWith(UTF8_BOM) ? csvText.slice(1) : csvText;
	if (text.length === 0) return [];

	const rows: string[][] = [];
	let currentRow: string[] = [];
	let field = "";
	let inQuotes = false;

	for (let i = 0; i < text.length; i++) {
		const ch = text[i];

		if (inQuotes) {
			if (ch === '"') {
				if (text[i + 1] === '"') {
					field += '"';
					i += 1;
				} else {
					inQuotes = false;
				}
			} else {
				field += ch;
			}
			continue;
		}

		if (ch === '"') {
			if (field.length === 0) {
				inQuotes = true;
			} else {
				field += ch;
			}
		} else if (ch === ",") {
			currentRow.push(field);
			field = "";
		} else if (ch === CSV_CR || ch === CSV_LF) {
			if (ch === CSV_CR && text[i + 1] === CSV_LF) {
				i += 1;
			}
			currentRow.push(field);
			field = "";
			if (currentRow.some((cell) => cell.trim().length > 0)) {
				rows.push(currentRow);
			}
			currentRow = [];
		} else {
			field += ch;
		}
	}

	if (field.length > 0 || currentRow.length > 0) {
		currentRow.push(field);
		if (currentRow.some((cell) => cell.trim().length > 0)) {
			rows.push(currentRow);
		}
	}

	return rows;
}

function coerceCsvCellValue(raw: string): unknown {
	const trimmed = raw.trim();
	if (trimmed.length === 0) return undefined;

	const lower = trimmed.toLowerCase();
	if (lower === "true") return true;
	if (lower === "false") return false;

	if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
		const num = Number(trimmed);
		if (Number.isFinite(num)) return num;
	}

	return trimmed;
}

/**
 * Parses an RFC 4180 CSV export from Notion or Attio into the payload shape
 * accepted by `POST /api/v2/admin/fields/import`.
 */
export function parseNotionAttioCsv(csvText: string): ParsedNotionAttioCsv {
	const matrix = parseRfc4180Csv(csvText);
	if (matrix.length === 0) {
		return {
			entityIdColumn: null,
			externalIdColumn: null,
			fieldSlugs: [],
			headers: [],
			inferredSource: null,
			rows: [],
			skippedRows: 0,
		};
	}

	const rawHeaders = matrix[0] ?? [];
	const normalizedHeaders = rawHeaders.map((h) => normalizeCsvFieldSlug(h));

	const slugToIndex = new Map<string, number>();
	for (let i = 0; i < normalizedHeaders.length; i++) {
		const slug = normalizedHeaders[i];
		if (slug && !slugToIndex.has(slug)) {
			slugToIndex.set(slug, i);
		}
	}

	let entityIdx = -1;
	let entityIdColumn: string | null = null;
	for (const candidate of ENTITY_ID_CANDIDATES) {
		const idx = slugToIndex.get(candidate);
		if (idx !== undefined) {
			entityIdx = idx;
			entityIdColumn = candidate;
			break;
		}
	}

	let externalIdx = -1;
	let externalIdColumn: string | null = null;
	for (const candidate of EXTERNAL_ID_CANDIDATES) {
		const idx = slugToIndex.get(candidate);
		if (idx !== undefined) {
			externalIdx = idx;
			externalIdColumn = candidate;
			break;
		}
	}

	if (
		externalIdx === -1 &&
		(entityIdColumn === "entity_id" || entityIdColumn === "org_id")
	) {
		for (const fallback of ["record_id", "id"] as const) {
			const idx = slugToIndex.get(fallback);
			if (idx !== undefined && idx !== entityIdx) {
				externalIdx = idx;
				externalIdColumn = fallback;
				break;
			}
		}
	}

	const inferredSource: "notion" | "attio" | null = slugToIndex.has("notion_id")
		? "notion"
		: slugToIndex.has("attio_id") || slugToIndex.has("record_id")
			? "attio"
			: null;

	const valueColumns: { index: number; slug: string }[] = [];
	const seenFieldSlugs = new Set<string>();
	for (let i = 0; i < normalizedHeaders.length; i++) {
		if (i === entityIdx || i === externalIdx) continue;
		const slug = normalizedHeaders[i];
		if (!slug || !SLUG_RE.test(slug)) continue;
		if (!seenFieldSlugs.has(slug)) {
			seenFieldSlugs.add(slug);
			valueColumns.push({ index: i, slug });
		}
	}

	const fieldSlugs = valueColumns.map((c) => c.slug);
	if (entityIdx === -1) {
		return {
			entityIdColumn: null,
			externalIdColumn,
			fieldSlugs,
			headers: rawHeaders.map((h) => h.trim()),
			inferredSource,
			rows: [],
			skippedRows: Math.max(0, matrix.length - 1),
		};
	}

	const rows: ParsedCsvImportRow[] = [];
	let skippedRows = 0;

	for (let r = 1; r < matrix.length; r++) {
		const cells = matrix[r] ?? [];
		const entityId = (cells[entityIdx] ?? "").trim();
		if (!entityId) {
			skippedRows += 1;
			continue;
		}

		const externalIdRaw =
			externalIdx >= 0 ? (cells[externalIdx] ?? "").trim() : "";

		const values: Record<string, unknown> = {};
		for (const col of valueColumns) {
			const rawCell = cells[col.index] ?? "";
			const coerced = coerceCsvCellValue(rawCell);
			if (coerced !== undefined) {
				values[col.slug] = coerced;
			}
		}

		const row: ParsedCsvImportRow = {
			entity_id: entityId,
			values,
		};
		if (externalIdRaw) {
			row.external_id = externalIdRaw;
		}
		rows.push(row);
	}

	return {
		entityIdColumn,
		externalIdColumn,
		fieldSlugs,
		headers: rawHeaders.map((h) => h.trim()),
		inferredSource,
		rows,
		skippedRows,
	};
}
