import type { ReceiptKind } from "@/lib/api";

/**
 * The receipt template as the platform has it (packages/projects/src/receipt-template.ts):
 * which cards a conversation's receipt carries. Saved whole on project.receipt_template;
 * null means the default. The portal editor edits it; the preview reads it.
 */
export interface ReceiptTemplate {
	v: 1;
	title: { on: boolean; prompt: string | null };
	summary: { on: boolean };
	demographics: { on: boolean; fields: { key: string; label: string }[] };
	popcorns: { on: boolean; prompt: string | null; kinds: ReceiptKind[] };
}

export const RECEIPT_KINDS: readonly ReceiptKind[] = [
	"need",
	"observation",
	"distinction",
	"practice",
	"idea",
	"objection",
	"question",
	"decision",
	"todo",
];
export const RECEIPT_PROMPT_MAX = 2000;
export const RECEIPT_FIELDS_MAX = 8;
export const RECEIPT_FIELD_LABEL_MAX = 60;
const FIELD_KEY = /^[a-z0-9_]{1,40}$/;

export const DEFAULT_RECEIPT_TEMPLATE: ReceiptTemplate = {
	demographics: { fields: [], on: false },
	// Off by default; the kinds stay listed so one switch turns popcorns on.
	popcorns: { kinds: [...RECEIPT_KINDS], on: false, prompt: null },
	/** One card; the selected verification topics steer it. */
	summary: { on: true },
	title: { on: true, prompt: null },
	v: 1,
};

/** Why the platform would refuse a template, or null when it would save it. */
export function receiptTemplateProblem(
	t: ReceiptTemplate,
): "no_blocks" | "no_fields" | "no_kinds" | "too_long" | null {
	if (!t.title.on && !t.summary.on && !t.demographics.on && !t.popcorns.on)
		return "no_blocks";
	const fields = t.demographics.fields;
	const keys = new Set(fields.map((f) => f.key));
	if (
		fields.length > RECEIPT_FIELDS_MAX ||
		keys.size !== fields.length ||
		fields.some(
			(f) =>
				!FIELD_KEY.test(f.key) ||
				!f.label.trim() ||
				[...f.label.trim()].length > RECEIPT_FIELD_LABEL_MAX,
		) ||
		[...(t.title.prompt ?? "")].length > RECEIPT_PROMPT_MAX ||
		[...(t.popcorns.prompt ?? "")].length > RECEIPT_PROMPT_MAX
	)
		return "too_long";
	if (t.demographics.on && fields.length === 0) return "no_fields";
	if (t.popcorns.on && t.popcorns.kinds.length === 0) return "no_kinds";
	return null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

/** The project's template as the platform reads it: its own when valid, else the default. */
export function resolveReceiptTemplate(raw: unknown): ReceiptTemplate {
	if (!isRecord(raw) || raw.v !== 1) return DEFAULT_RECEIPT_TEMPLATE;
	const { title, summary, demographics, popcorns } = raw;
	if (
		!isRecord(title) ||
		!isRecord(summary) ||
		!isRecord(demographics) ||
		!isRecord(popcorns) ||
		!Array.isArray(demographics.fields) ||
		!Array.isArray(popcorns.kinds)
	)
		return DEFAULT_RECEIPT_TEMPLATE;
	const prompt = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
	const template: ReceiptTemplate = {
		demographics: {
			fields: demographics.fields.filter(
				(f): f is { key: string; label: string } =>
					isRecord(f) &&
					typeof f.key === "string" &&
					typeof f.label === "string",
			),
			on: demographics.on === true,
		},
		popcorns: {
			kinds: RECEIPT_KINDS.filter((k) =>
				(popcorns.kinds as unknown[]).includes(k),
			),
			on: popcorns.on === true,
			prompt: prompt(popcorns.prompt),
		},
		summary: { on: summary.on === true },
		title: { on: title.on === true, prompt: prompt(title.prompt) },
		v: 1,
	};
	return receiptTemplateProblem(template) ? DEFAULT_RECEIPT_TEMPLATE : template;
}

/**
 * A new field's key, made once from its label: lowercase, anything but a-z and 0-9 to "_",
 * at most 40 characters, and unique among the keys already there. A label with no such
 * characters (Cyrillic, say) becomes "field".
 */
export function fieldKey(label: string, taken: readonly string[]): string {
	const base =
		label
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "_")
			.replace(/^_+|_+$/g, "")
			.slice(0, 40) || "field";
	if (!taken.includes(base)) return base;
	for (let n = 2; ; n++) {
		const suffix = `_${n}`;
		const key = `${base.slice(0, 40 - suffix.length)}${suffix}`;
		if (!taken.includes(key)) return key;
	}
}
