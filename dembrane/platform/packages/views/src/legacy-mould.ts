import { safeHttpUrl } from "@dembrane/core";
import { z } from "zod";
import type { CustomFieldDef, CustomFieldOption, CustomFieldValue, StaffObjectKey } from "./model";

export const LEGACY_MOULD_FIELD_DEFS: readonly CustomFieldDef[] = [
  // Organisation (Attio Companies + Notion Clients)
  {
    objectKey: "organisation",
    key: "sector",
    label: "Sector",
    type: "select",
    options: [
      { value: "municipality", label: "Municipality" },
      { value: "province", label: "Province" },
      { value: "ministry", label: "Ministry" },
      { value: "water_board", label: "Water board" },
      { value: "healthcare", label: "Healthcare" },
      { value: "education", label: "Education" },
      { value: "housing", label: "Housing" },
      { value: "consultancy", label: "Consultancy" },
      { value: "enterprise", label: "Enterprise" },
      { value: "nonprofit", label: "Nonprofit" },
    ],
    defaultVisible: true,
    sortOrder: 10,
  },
  {
    objectKey: "organisation",
    key: "kvk_number",
    label: "KvK number",
    type: "text",
    defaultVisible: false,
    sortOrder: 20,
  },
  {
    objectKey: "organisation",
    key: "procurement_framework",
    label: "Procurement framework",
    type: "select",
    options: [
      { value: "direct", label: "Direct" },
      { value: "gibit", label: "GIBIT" },
      { value: "tender", label: "Tender" },
      { value: "framework_agreement", label: "Framework agreement" },
      { value: "partner_resale", label: "Partner resale" },
    ],
    defaultVisible: true,
    sortOrder: 30,
  },
  {
    objectKey: "organisation",
    key: "renewal_notice_days",
    label: "Renewal notice (days)",
    type: "number",
    defaultVisible: false,
    sortOrder: 40,
  },
  {
    objectKey: "organisation",
    key: "attio_record_id",
    label: "Attio record ID",
    type: "text",
    legacySource: "attio",
    defaultVisible: false,
    sortOrder: 90,
  },
  {
    objectKey: "organisation",
    key: "notion_page_id",
    label: "Notion page ID",
    type: "text",
    legacySource: "notion",
    defaultVisible: false,
    sortOrder: 95,
  },

  // Person (Attio People)
  {
    objectKey: "person",
    key: "job_title",
    label: "Job title",
    type: "text",
    defaultVisible: true,
    sortOrder: 10,
  },
  {
    objectKey: "person",
    key: "department",
    label: "Department",
    type: "text",
    defaultVisible: false,
    sortOrder: 20,
  },
  {
    objectKey: "person",
    key: "stakeholder_role",
    label: "Stakeholder role",
    type: "select",
    options: [
      { value: "champion", label: "Champion" },
      { value: "economic_buyer", label: "Economic buyer" },
      { value: "signer", label: "Signer" },
      { value: "dpo_legal", label: "DPO / Legal" },
      { value: "procurement", label: "Procurement" },
      { value: "facilitator", label: "Facilitator" },
      { value: "it_security", label: "IT security" },
    ],
    defaultVisible: true,
    sortOrder: 30,
  },
  {
    objectKey: "person",
    key: "linkedin_url",
    label: "LinkedIn URL",
    type: "url",
    defaultVisible: false,
    sortOrder: 40,
  },
  {
    objectKey: "person",
    key: "preferred_language",
    label: "Preferred language",
    type: "select",
    options: [
      { value: "nl-NL", label: "Dutch (nl-NL)" },
      { value: "en-US", label: "English (en-US)" },
      { value: "de-DE", label: "German (de-DE)" },
      { value: "fr-FR", label: "French (fr-FR)" },
    ],
    defaultVisible: false,
    sortOrder: 50,
  },
  {
    objectKey: "person",
    key: "attio_person_id",
    label: "Attio person ID",
    type: "text",
    legacySource: "attio",
    defaultVisible: false,
    sortOrder: 90,
  },

  // Deal (Attio Deals + Notion Offers)
  {
    objectKey: "deal",
    key: "lead_source",
    label: "Lead source",
    type: "select",
    options: [
      { value: "inbound_calculator", label: "Inbound calculator" },
      { value: "outbound", label: "Outbound" },
      { value: "partner_referral", label: "Partner referral" },
      { value: "tender", label: "Tender" },
      { value: "expansion", label: "Expansion" },
      { value: "event", label: "Event" },
    ],
    defaultVisible: true,
    sortOrder: 10,
  },
  {
    objectKey: "deal",
    key: "budget_confirmed",
    label: "Budget confirmed",
    type: "boolean",
    defaultVisible: true,
    sortOrder: 20,
  },
  {
    objectKey: "deal",
    key: "decision_criteria",
    label: "Decision criteria",
    type: "text",
    defaultVisible: false,
    sortOrder: 30,
  },
  {
    objectKey: "deal",
    key: "notion_offer_id",
    label: "Notion offer ID",
    type: "text",
    legacySource: "notion",
    defaultVisible: false,
    sortOrder: 90,
  },
  {
    objectKey: "deal",
    key: "attio_deal_id",
    label: "Attio deal ID",
    type: "text",
    legacySource: "attio",
    defaultVisible: false,
    sortOrder: 95,
  },

  // Partner
  {
    objectKey: "partner",
    key: "regions",
    label: "Regions",
    type: "multiselect",
    options: [
      { value: "NL", label: "NL" },
      { value: "BE", label: "BE" },
      { value: "DE", label: "DE" },
      { value: "EU", label: "EU" },
      { value: "Global", label: "Global" },
    ],
    defaultVisible: true,
    sortOrder: 10,
  },
  {
    objectKey: "partner",
    key: "specialisations",
    label: "Specialisations",
    type: "multiselect",
    options: [
      { value: "citizen_participation", label: "Citizen participation" },
      { value: "strategy", label: "Strategy" },
      { value: "healthcare", label: "Healthcare" },
      { value: "public_sector", label: "Public sector" },
    ],
    defaultVisible: true,
    sortOrder: 20,
  },
  {
    objectKey: "partner",
    key: "website_url",
    label: "Website URL",
    type: "url",
    defaultVisible: false,
    sortOrder: 30,
  },

  // Training (Notion Trainings)
  {
    objectKey: "training",
    key: "delivery_format",
    label: "Delivery format",
    type: "select",
    options: [
      { value: "in_person", label: "In person" },
      { value: "online", label: "Online" },
      { value: "hybrid", label: "Hybrid" },
    ],
    defaultVisible: true,
    sortOrder: 10,
  },
  {
    objectKey: "training",
    key: "location",
    label: "Location",
    type: "text",
    defaultVisible: true,
    sortOrder: 20,
  },
  {
    objectKey: "training",
    key: "participant_count",
    label: "Participant count",
    type: "number",
    defaultVisible: true,
    sortOrder: 30,
  },
  {
    objectKey: "training",
    key: "notion_training_id",
    label: "Notion training ID",
    type: "text",
    legacySource: "notion",
    defaultVisible: false,
    sortOrder: 90,
  },

  // Invoice (Notion Invoices)
  {
    objectKey: "invoice",
    key: "purchase_order_number",
    label: "Purchase order number",
    type: "text",
    defaultVisible: true,
    sortOrder: 10,
  },
  {
    objectKey: "invoice",
    key: "payment_terms_days",
    label: "Payment terms (days)",
    type: "number",
    defaultVisible: false,
    sortOrder: 20,
  },
  {
    objectKey: "invoice",
    key: "accounting_reference",
    label: "Accounting reference",
    type: "text",
    defaultVisible: false,
    sortOrder: 30,
  },
  {
    objectKey: "invoice",
    key: "notion_invoice_id",
    label: "Notion invoice ID",
    type: "text",
    legacySource: "notion",
    defaultVisible: false,
    sortOrder: 90,
  },
];

export function legacyMouldFieldsFor(objectKey: StaffObjectKey): readonly CustomFieldDef[] {
  return LEGACY_MOULD_FIELD_DEFS.filter((def) => def.objectKey === objectKey);
}

export type CustomFieldValidationResult =
  | { readonly ok: true; readonly value: CustomFieldValue }
  | { readonly ok: false; readonly error: string };

const TRUE_TOKENS = new Set(["true", "yes", "y", "1", "ja", "on", "checked", "✓", "✔"]);
const FALSE_TOKENS = new Set(["false", "no", "n", "0", "nee", "off", "unchecked", "✗", "✘"]);
const EMAIL_SCHEMA = z.email();

function slugifyToken(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[\s/-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

function unwrapImportedToken(raw: unknown): string | null {
  if (typeof raw === "string") return raw.trim();
  if (typeof raw === "number" || typeof raw === "boolean") return String(raw);
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.value === "string") return obj.value.trim();
    if (typeof obj.name === "string") return obj.name.trim();
    if (typeof obj.label === "string") return obj.label.trim();
    if (typeof obj.title === "string") return obj.title.trim();
  }
  return null;
}

function matchOption(
  rawToken: string,
  options: readonly CustomFieldOption[] | undefined,
): string | null {
  const trimmed = rawToken.trim();
  if (!trimmed) return null;
  if (!options || options.length === 0) return trimmed;

  const exact = options.find((opt) => opt.value === trimmed);
  if (exact) return exact.value;

  const lower = trimmed.toLowerCase();
  const byCase = options.find(
    (opt) => opt.value.toLowerCase() === lower || opt.label.toLowerCase() === lower,
  );
  if (byCase) return byCase.value;

  const slug = slugifyToken(trimmed);
  if (slug) {
    const bySlug = options.find(
      (opt) => slugifyToken(opt.value) === slug || slugifyToken(opt.label) === slug,
    );
    if (bySlug) return bySlug.value;
  }

  return null;
}

function parseNumericString(raw: string): number | null {
  let cleaned = raw
    .trim()
    .replace(/eur/gi, "")
    .replace(/€/g, "")
    .replace(/[\s\u00A0]+/g, "");
  if (!cleaned) return null;

  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");

  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")) {
      // European format: 1.234,56
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      // US/UK format: 1,234.56
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    if (/^[+-]?\d{1,3}(,\d{3})+$/.test(cleaned)) {
      cleaned = cleaned.replace(/,/g, "");
    } else {
      cleaned = cleaned.replace(",", ".");
    }
  } else if (hasDot) {
    if (/^[+-]?\d{1,3}(\.\d{3}){2,}$/.test(cleaned)) {
      cleaned = cleaned.replace(/\./g, "");
    }
  }

  if (!/^[+-]?\d+(\.\d+)?$/.test(cleaned)) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function parseDateValue(raw: unknown): string | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString();
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof raw !== "string") return null;

  const trimmed = raw.trim();
  if (!trimmed) return null;

  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]);
    const day = Number(isoDateMatch[3]);
    return isValidCalendarDate(year, month, day) ? trimmed : null;
  }

  // Dutch/European DD-MM-YYYY or DD/MM/YYYY
  const euDateMatch = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(trimmed);
  if (euDateMatch) {
    const day = Number(euDateMatch[1]);
    const month = Number(euDateMatch[2]);
    const year = Number(euDateMatch[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Coerces and validates raw Notion, Attio, or UI values into a typed CustomFieldValue
 * according to the field definition.
 */
export function validateCustomFieldValue(
  def: CustomFieldDef,
  raw: unknown,
): CustomFieldValidationResult {
  if (raw === null || raw === undefined) {
    return def.required
      ? { ok: false, error: `${def.key} is required` }
      : { ok: true, value: null };
  }

  if (typeof raw === "string" && raw.trim() === "") {
    return def.required
      ? { ok: false, error: `${def.key} is required` }
      : { ok: true, value: null };
  }

  switch (def.type) {
    case "text": {
      if (typeof raw === "string") {
        return { ok: true, value: raw.trim() };
      }
      if (typeof raw === "number" || typeof raw === "boolean") {
        return { ok: true, value: String(raw) };
      }
      return { ok: false, error: `${def.key} must be text` };
    }

    case "number":
    case "currency_eur": {
      let parsed: number | null = null;
      if (typeof raw === "number") {
        parsed = Number.isFinite(raw) ? raw : null;
      } else if (typeof raw === "string") {
        parsed = parseNumericString(raw);
      }
      if (parsed === null) {
        return { ok: false, error: `${def.key} must be a valid number` };
      }
      const value = def.type === "currency_eur" ? Math.round(parsed * 100) / 100 : parsed;
      return { ok: true, value };
    }

    case "boolean": {
      if (typeof raw === "boolean") {
        return { ok: true, value: raw };
      }
      if (typeof raw === "number") {
        if (raw === 1) return { ok: true, value: true };
        if (raw === 0) return { ok: true, value: false };
        return { ok: false, error: `${def.key} must be a boolean` };
      }
      if (typeof raw === "string") {
        const token = raw.trim().toLowerCase();
        if (TRUE_TOKENS.has(token)) return { ok: true, value: true };
        if (FALSE_TOKENS.has(token)) return { ok: true, value: false };
      }
      return { ok: false, error: `${def.key} must be a boolean` };
    }

    case "date": {
      const parsed = parseDateValue(raw);
      if (parsed === null) {
        return { ok: false, error: `${def.key} must be a valid date` };
      }
      return { ok: true, value: parsed };
    }

    case "select": {
      const token = unwrapImportedToken(raw);
      if (token === null || token === "") {
        return { ok: false, error: `${def.key} must be a valid option` };
      }
      const matched = matchOption(token, def.options);
      if (matched === null) {
        return { ok: false, error: `${def.key} has unknown option "${token}"` };
      }
      return { ok: true, value: matched };
    }

    case "multiselect": {
      let rawItems: unknown[];
      if (Array.isArray(raw)) {
        rawItems = raw;
      } else if (typeof raw === "string") {
        rawItems = raw
          .split(/[,;]/)
          .map((part) => part.trim())
          .filter((part) => part.length > 0);
      } else {
        const single = unwrapImportedToken(raw);
        if (single === null) {
          return { ok: false, error: `${def.key} must be a list of options` };
        }
        rawItems = single ? [single] : [];
      }

      if (rawItems.length === 0) {
        return def.required
          ? { ok: false, error: `${def.key} is required` }
          : { ok: true, value: [] };
      }

      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of rawItems) {
        const token = unwrapImportedToken(item);
        if (!token) continue;
        const matched = matchOption(token, def.options);
        if (matched === null) {
          return { ok: false, error: `${def.key} has unknown option "${token}"` };
        }
        if (!seen.has(matched)) {
          seen.add(matched);
          out.push(matched);
        }
      }

      if (out.length === 0 && def.required) {
        return { ok: false, error: `${def.key} is required` };
      }
      return { ok: true, value: out };
    }

    case "url": {
      if (typeof raw !== "string") {
        return { ok: false, error: `${def.key} must be a valid http(s) URL` };
      }
      const trimmed = raw.trim();
      const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
      const candidate =
        hasScheme || /\s/.test(trimmed) || !trimmed.includes(".") ? trimmed : `https://${trimmed}`;
      const safe = safeHttpUrl(candidate);
      if (!safe) {
        return { ok: false, error: `${def.key} must be a valid http(s) URL` };
      }
      return { ok: true, value: safe };
    }

    case "email": {
      if (typeof raw !== "string") {
        return { ok: false, error: `${def.key} must be a valid email address` };
      }
      const normalized = raw
        .trim()
        .replace(/^mailto:/i, "")
        .trim()
        .toLowerCase();
      if (!EMAIL_SCHEMA.safeParse(normalized).success) {
        return { ok: false, error: `${def.key} must be a valid email address` };
      }
      return { ok: true, value: normalized };
    }
  }
}
