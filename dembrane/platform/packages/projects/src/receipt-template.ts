/**
 * The receipt template: which blocks a conversation's receipt carries and what the host asks
 * of them. Saved on project.receipt_template (null means the default) and read by verify at
 * each pass. `projects` validates it on save; `verify` reads it.
 */

/** The eight Popcorn room kinds, plus todo. */
export const RECEIPT_KINDS = [
  "need",
  "observation",
  "distinction",
  "practice",
  "idea",
  "objection",
  "question",
  "decision",
  "todo",
] as const;
export type ReceiptKind = (typeof RECEIPT_KINDS)[number];

/** Evidence tests shared by extraction, correction and report writing. */
export const POPCORN_RUBRIC: Readonly<Record<ReceiptKind, string>> = {
  need: "A condition, value or unmet requirement. What must be possible? Keep a proposed solution separate.",
  observation:
    "A concrete experience, fact or perception as described. Keep its limits and uncertainty. No inference about everyone else.",
  distinction:
    "An explicit contrast between two things that might be confused. Name both sides and the difference that matters.",
  practice:
    "A way of working someone already uses or has tried. Keep where it works and any limits they named.",
  idea: "A proposed way to change something. A suggestion, including ‘we should’, stays a proposal until someone commits.",
  objection:
    "A challenge to a particular proposal or assumption. Keep the target and the reason or harm, even when voiced only once.",
  question:
    "A genuine unresolved request for information or clarification. A rhetorical proposal belongs with ideas.",
  decision:
    "An explicit choice or agreement to act. Require words confirming the choice. Silence, interest and repeated suggestions do not count.",
  todo: "A concrete next action someone accepted. Keep the owner or deadline only when stated. An unassigned wish is still an idea.",
};

export interface ReceiptTemplateField {
  key: string;
  label: string;
}

export interface ReceiptTemplate {
  v: 1;
  title: { on: boolean; prompt: string | null };
  /** One card; the selected verification topics steer it. */
  summary: { on: boolean };
  demographics: { on: boolean; fields: ReceiptTemplateField[] };
  popcorns: { on: boolean; prompt: string | null; kinds: ReceiptKind[] };
}

export const RECEIPT_PROMPT_MAX = 2000;
export const RECEIPT_FIELDS_MAX = 8;
export const RECEIPT_FIELD_LABEL_MAX = 60;
const FIELD_KEY = /^[a-z0-9_]{1,40}$/;

export const DEFAULT_RECEIPT_TEMPLATE: ReceiptTemplate = {
  v: 1,
  title: { on: true, prompt: null },
  summary: { on: true },
  demographics: { on: false, fields: [] },
  popcorns: { on: false, prompt: null, kinds: [...RECEIPT_KINDS] },
};

export const isReceiptKind = (v: unknown): v is ReceiptKind =>
  typeof v === "string" && (RECEIPT_KINDS as readonly string[]).includes(v);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const codePoints = (s: string) => [...s].length;

/** A prompt: null, or a string of at most RECEIPT_PROMPT_MAX characters (blank reads as null). */
function prompt(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (v === null || v === undefined) return { ok: true, value: null };
  if (typeof v !== "string" || codePoints(v) > RECEIPT_PROMPT_MAX) return { ok: false };
  return { ok: true, value: v.trim() ? v : null };
}

/** The template, or null when anything about it is invalid. */
export function parseReceiptTemplate(raw: unknown): ReceiptTemplate | null {
  if (!isRecord(raw) || raw.v !== 1) return null;
  const { title, summary, demographics, popcorns } = raw;
  if (!isRecord(title) || !isRecord(summary) || !isRecord(demographics) || !isRecord(popcorns))
    return null;
  if (
    typeof title.on !== "boolean" ||
    typeof summary.on !== "boolean" ||
    typeof demographics.on !== "boolean" ||
    typeof popcorns.on !== "boolean"
  )
    return null;
  if (!title.on && !summary.on && !demographics.on && !popcorns.on) return null;

  const titlePrompt = prompt(title.prompt);
  const popcornPrompt = prompt(popcorns.prompt);
  if (!titlePrompt.ok || !popcornPrompt.ok) return null;

  if (!Array.isArray(demographics.fields) || demographics.fields.length > RECEIPT_FIELDS_MAX)
    return null;
  const fields: ReceiptTemplateField[] = [];
  const keys = new Set<string>();
  for (const f of demographics.fields) {
    if (!isRecord(f) || typeof f.key !== "string" || typeof f.label !== "string") return null;
    const label = f.label.trim();
    if (!FIELD_KEY.test(f.key) || keys.has(f.key)) return null;
    if (codePoints(label) < 1 || codePoints(label) > RECEIPT_FIELD_LABEL_MAX) return null;
    keys.add(f.key);
    fields.push({ key: f.key, label });
  }
  if (demographics.on && fields.length === 0) return null;

  const rawKinds: unknown = popcorns.kinds;
  if (!Array.isArray(rawKinds) || !rawKinds.every(isReceiptKind)) return null;
  const kinds = RECEIPT_KINDS.filter((k) => rawKinds.includes(k));
  if (popcorns.on && kinds.length === 0) return null;

  return {
    v: 1,
    title: { on: title.on, prompt: titlePrompt.value },
    summary: { on: summary.on },
    demographics: { on: demographics.on, fields },
    popcorns: { on: popcorns.on, prompt: popcornPrompt.value, kinds },
  };
}

/** The template a project uses: its own when valid, otherwise the default. */
export function resolveReceiptTemplate(raw: unknown): ReceiptTemplate {
  return parseReceiptTemplate(raw) ?? DEFAULT_RECEIPT_TEMPLATE;
}
