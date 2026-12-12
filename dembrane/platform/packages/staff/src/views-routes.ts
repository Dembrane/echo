import { requireStaff, type StaffAudit, type StaffPolicy, staffPoliciesOf } from "@dembrane/access";
import {
  BadRequestError,
  ForbiddenError,
  isUuid,
  NotFoundError,
  newId,
  safeHttpUrl,
} from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import { Hono } from "hono";
import { z } from "zod";
import { tablePermission } from "./table-permissions";
import {
  LEGACY_MOULD_FIELDS,
  STAFF_FIELD_TYPES,
  type StaffFieldDef,
  type StaffFieldType,
  type StaffViewsStorage,
  staffViewsStorage,
  type UpdateFieldDefPatch,
  type UpdateSavedViewPatch,
  type UpsertFieldValueInput,
} from "./views-storage";

export type StaffViewsRouteDeps = {
  readonly staffAudit: StaffAudit;
  readonly clock?: () => Date;
} & (
  | { readonly db: Db; readonly storage?: StaffViewsStorage }
  | { readonly db?: Db; readonly storage: StaffViewsStorage }
);

const MAX_BATCH_ENTITY_IDS = 500;
const MAX_IMPORT_ROWS = 1000;
const SLUG_RE = /^[a-z][a-z0-9_]{0,63}$/;

/** Normalises a field slug or raw legacy property name into snake_case. */
export function normalizeFieldSlug(raw: string): string {
  const trimmed = raw.trim();
  const separated = /[\s_-]/.test(trimmed)
    ? trimmed
    : trimmed.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2");
  return separated
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
}

function labelFromKey(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  if (!cleaned) return raw.trim();
  return cleaned.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

function inferFieldType(sample: unknown): StaffFieldType {
  if (typeof sample === "boolean") return "boolean";
  if (typeof sample === "number") return "number";
  if (Array.isArray(sample)) return "multiselect";
  if (typeof sample === "string") {
    const s = sample.trim();
    if (/^https?:\/\//i.test(s)) return "url";
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return "email";
    if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(s)) return "date";
  }
  return "text";
}

function parseBoolQuery(raw: string | undefined): boolean {
  if (!raw) return false;
  const v = raw.trim().toLowerCase();
  return v === "true" || v === "1";
}

interface NormalizedFieldOption {
  readonly value: string;
  readonly label: string;
}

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

function normalizeFieldOptions(options: unknown): NormalizedFieldOption[] | undefined {
  let rawList: readonly unknown[] | null = null;
  if (Array.isArray(options)) {
    rawList = options;
  } else if (options && typeof options === "object" && "choices" in options) {
    const choices = (options as { readonly choices?: unknown }).choices;
    if (Array.isArray(choices)) rawList = choices;
  }
  if (!rawList || rawList.length === 0) return undefined;

  const out: NormalizedFieldOption[] = [];
  for (const item of rawList) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed) out.push({ value: trimmed, label: trimmed });
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const valueRaw = "value" in item ? (item as { readonly value?: unknown }).value : undefined;
      const labelRaw = "label" in item ? (item as { readonly label?: unknown }).label : undefined;
      const value = typeof valueRaw === "string" ? valueRaw.trim() : "";
      if (!value) continue;
      const label =
        typeof labelRaw === "string" && labelRaw.trim().length > 0 ? labelRaw.trim() : value;
      out.push({ value, label });
    }
  }
  return out.length > 0 ? out : undefined;
}

function matchFieldOption(
  rawToken: string,
  options: readonly NormalizedFieldOption[] | undefined,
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
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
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

function coerceAndValidateFieldValue(
  field: StaffFieldDef,
  raw: unknown,
  context?: string,
): unknown {
  const fail = (reason: string): never => {
    throw new BadRequestError("request.invalid", {
      message: context ? `${context}: ${reason}` : reason,
    });
  };

  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string" && raw.trim() === "") return null;

  const options = normalizeFieldOptions(field.options);

  switch (field.field_type) {
    case "text": {
      if (typeof raw === "string") return raw.trim();
      if (typeof raw === "number" || typeof raw === "boolean") return String(raw);
      return fail(`${field.slug} must be text`);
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
        return fail(`${field.slug} must be a valid number`);
      }
      return field.field_type === "currency_eur" ? Math.round(parsed * 100) / 100 : parsed;
    }

    case "boolean": {
      if (typeof raw === "boolean") return raw;
      if (typeof raw === "number") {
        if (raw === 1) return true;
        if (raw === 0) return false;
        return fail(`${field.slug} must be a boolean`);
      }
      if (typeof raw === "string") {
        const token = raw.trim().toLowerCase();
        if (TRUE_TOKENS.has(token)) return true;
        if (FALSE_TOKENS.has(token)) return false;
      }
      return fail(`${field.slug} must be a boolean`);
    }

    case "date": {
      const parsed = parseDateValue(raw);
      if (parsed === null) return fail(`${field.slug} must be a valid date`);
      return parsed;
    }

    case "select": {
      const token = unwrapImportedToken(raw);
      if (!token) return fail(`${field.slug} must be a valid option`);
      const matched = matchFieldOption(token, options);
      if (matched === null) return fail(`${field.slug} has unknown option "${token}"`);
      return matched;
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
        if (single === null) return fail(`${field.slug} must be a list of options`);
        rawItems = single ? [single] : [];
      }

      const seen = new Set<string>();
      const out: string[] = [];
      for (const item of rawItems) {
        const token = unwrapImportedToken(item);
        if (!token) continue;
        const matched = matchFieldOption(token, options);
        if (matched === null) return fail(`${field.slug} has unknown option "${token}"`);
        if (!seen.has(matched)) {
          seen.add(matched);
          out.push(matched);
        }
      }
      return out;
    }

    case "url": {
      if (typeof raw !== "string") return fail(`${field.slug} must be a valid http(s) URL`);
      const trimmed = raw.trim();
      const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
      const candidate =
        hasScheme || /\s/.test(trimmed) || !trimmed.includes(".") ? trimmed : `https://${trimmed}`;
      const safe = safeHttpUrl(candidate);
      if (!safe) return fail(`${field.slug} must be a valid http(s) URL`);
      return safe;
    }

    case "email": {
      if (typeof raw !== "string") return fail(`${field.slug} must be a valid email address`);
      const normalized = raw
        .trim()
        .replace(/^mailto:/i, "")
        .trim()
        .toLowerCase();
      if (!EMAIL_SCHEMA.safeParse(normalized).success) {
        return fail(`${field.slug} must be a valid email address`);
      }
      return normalized;
    }
  }
}

const ObjectKeySchema = z.string().trim().min(1).max(64);
const LayoutSchema = z.string().trim().min(1).max(32);

const CreateViewBody = z.object({
  object_key: ObjectKeySchema,
  name: z.string().trim().min(1).max(160),
  is_shared: z.boolean().default(false),
  is_default: z.boolean().default(false),
  position: z.number().int().min(0).default(0),
  layout: LayoutSchema.default("table"),
  state: z.record(z.string(), z.unknown()).default({}),
});

const PatchViewBody = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  is_shared: z.boolean().optional(),
  is_default: z.boolean().optional(),
  position: z.number().int().min(0).optional(),
  layout: LayoutSchema.optional(),
  state: z.record(z.string(), z.unknown()).optional(),
});

const CreateFieldBody = z.object({
  object_key: ObjectKeySchema,
  slug: z.string().trim().min(1).max(128).optional(),
  label: z.string().trim().min(1).max(160),
  field_type: z.enum(STAFF_FIELD_TYPES),
  options: z.unknown().nullable().optional(),
  legacy_source: z.string().trim().min(1).max(32).nullable().optional(),
  legacy_property_name: z.string().trim().min(1).max(160).nullable().optional(),
  position: z.number().int().min(0).default(0),
});

const PatchFieldBody = z.object({
  label: z.string().trim().min(1).max(160).optional(),
  options: z.unknown().nullable().optional(),
  position: z.number().int().min(0).optional(),
  archived_at: z.iso.datetime({ offset: true }).nullable().optional(),
});

const PutFieldValueBody = z.object({
  value: z.unknown().refine((val) => val !== undefined, { message: "Value is required" }),
  external_ref: z.string().trim().max(255).nullable().optional(),
});

const ImportFieldsBody = z.object({
  object_key: ObjectKeySchema,
  source: z.enum(["notion", "attio"]),
  auto_create_fields: z.boolean().default(false),
  rows: z
    .array(
      z.object({
        entity_id: z.string().trim().min(1).max(128),
        external_id: z.string().trim().min(1).max(255).optional(),
        values: z.record(z.string(), z.unknown()),
      }),
    )
    .max(MAX_IMPORT_ROWS),
});

const ViewsQuerySchema = z.object({
  object_key: ObjectKeySchema.optional(),
});

const FieldsQuerySchema = z.object({
  object_key: ObjectKeySchema.optional(),
  include_archived: z.string().optional(),
});

const FieldValuesQuerySchema = z.object({
  object_key: ObjectKeySchema,
  entity_ids: z.string().optional(),
});

const SearchQuerySchema = z.object({
  q: z.string().max(160).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(20),
});

/**
 * Staff saved views, custom field definitions, custom field values, legacy mould seeding/import,
 * and unified command-palette search under `/api/v2/admin`.
 */
export function createStaffViewsRoutes(deps: StaffViewsRouteDeps) {
  const storage = deps.storage ?? (deps.db ? staffViewsStorage(deps.db) : null);
  if (!storage) throw new Error("createStaffViewsRoutes requires db or storage");
  const clock = deps.clock ?? (() => new Date());

  async function staff(
    c: Ctx,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
  ) {
    const who = requireUser(c);
    const permission: StaffPolicy | undefined =
      typeof detail?.object_key === "string"
        ? tablePermission(staffPoliciesOf(who), detail.object_key)
        : "staff:accounts";
    if (!permission) throw new ForbiddenError("access.staff_only");
    await requireStaff(deps.staffAudit, who, {
      permission,
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  // ID-based mutations derive the object from the stored record. The caller
  // cannot substitute a less privileged table name in the request body.
  const requireTableUser = (c: Ctx) => {
    const who = requireUser(c);
    if (!staffPoliciesOf(who).size) throw new ForbiddenError("access.staff_only");
  };
  async function viewForChange(c: Ctx, id: string, action: string) {
    requireTableUser(c);
    const view = isUuid(id) ? await storage?.getSavedView(id) : null;
    if (!view)
      throw new NotFoundError("request.route_not_found", { message: "Saved view not found" });
    const who = await staff(c, action, ["staff_saved_view", id], { object_key: view.object_key });
    if (!view.is_shared && view.owner_staff_user_id !== who.directusUserId)
      throw new ForbiddenError("access.forbidden", {
        message: "Only the owner can change a personal view",
      });
    return who;
  }
  async function fieldForChange(c: Ctx, id: string, action: string, entityId?: string) {
    requireTableUser(c);
    const field = isUuid(id) ? await storage?.getFieldDef(id) : null;
    if (!field)
      throw new NotFoundError("request.route_not_found", { message: "Field definition not found" });
    const who = await staff(c, action, ["staff_field_def", id], {
      object_key: field.object_key,
      ...(entityId ? { entity_id: entityId } : {}),
    });
    return { field, who };
  }

  const app = new Hono<Env>();
  const A = "/api/v2/admin";

  // ── 1. GET /views ────────────────────────────────────────────────────
  app.get(`${A}/views`, async (c) => {
    const query = parse(ViewsQuerySchema, { object_key: c.req.query("object_key") }, "query");
    const who = await staff(c, "staff.views.list", undefined, {
      object_key: query.object_key ?? null,
    });
    const views = await storage.listSavedViews(who.directusUserId, query.object_key);
    const held = staffPoliciesOf(who);
    return c.json({ views: views.filter((view) => tablePermission(held, view.object_key)) });
  });

  // ── 2. POST /views ───────────────────────────────────────────────────
  app.post(`${A}/views`, async (c) => {
    const data = await body(c, CreateViewBody);
    const id = newId();
    const who = await staff(c, "staff.views.create", ["staff_saved_view", id], {
      object_key: data.object_key,
      is_shared: data.is_shared,
    });
    const view = await storage.createSavedView({
      id,
      object_key: data.object_key,
      name: data.name,
      owner_staff_user_id: who.directusUserId,
      is_shared: data.is_shared,
      is_default: data.is_default,
      position: data.position,
      layout: data.layout,
      state: data.state,
      nowIso: clock().toISOString(),
    });
    return c.json(view, 201);
  });

  // ── 3. PATCH /views/:view_id ─────────────────────────────────────────
  app.patch(`${A}/views/:view_id`, async (c) => {
    const viewId = c.req.param("view_id");
    const data = await body(c, PatchViewBody);
    const who = await viewForChange(c, viewId, "staff.views.update");

    const patch: UpdateSavedViewPatch = {
      ...(data.name !== undefined && { name: data.name }),
      ...(data.is_shared !== undefined && { is_shared: data.is_shared }),
      ...(data.is_default !== undefined && { is_default: data.is_default }),
      ...(data.position !== undefined && { position: data.position }),
      ...(data.layout !== undefined && { layout: data.layout }),
      ...(data.state !== undefined && { state: data.state }),
    };
    if (!Object.keys(patch).length) {
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    }

    const updated = await storage.updateSavedView(
      viewId,
      patch,
      clock().toISOString(),
      who.directusUserId,
    );
    if (!updated) {
      throw new NotFoundError("request.route_not_found", { message: "Saved view not found" });
    }
    return c.json(updated);
  });

  // ── 4. DELETE /views/:view_id ────────────────────────────────────────
  app.delete(`${A}/views/:view_id`, async (c) => {
    const viewId = c.req.param("view_id");
    const who = await viewForChange(c, viewId, "staff.views.delete");
    const deleted = await storage.deleteSavedView(viewId, who.directusUserId);
    if (!deleted) {
      throw new NotFoundError("request.route_not_found", { message: "Saved view not found" });
    }
    return c.json({ status: "ok", id: viewId });
  });

  // ── 5. GET /fields ───────────────────────────────────────────────────
  app.get(`${A}/fields`, async (c) => {
    const query = parse(
      FieldsQuerySchema,
      {
        object_key: c.req.query("object_key"),
        include_archived: c.req.query("include_archived"),
      },
      "query",
    );
    const includeArchived = parseBoolQuery(query.include_archived);
    const who = await staff(c, "staff.fields.list", undefined, {
      object_key: query.object_key ?? null,
      include_archived: includeArchived,
    });
    const fields = await storage.listFieldDefs({
      ...(query.object_key !== undefined && { objectKey: query.object_key }),
      includeArchived,
    });
    const held = staffPoliciesOf(who);
    return c.json({ fields: fields.filter((field) => tablePermission(held, field.object_key)) });
  });

  // ── 6. POST /fields ──────────────────────────────────────────────────
  app.post(`${A}/fields`, async (c) => {
    const data = await body(c, CreateFieldBody);
    const slug = normalizeFieldSlug(data.slug ?? data.label);
    if (!SLUG_RE.test(slug)) {
      throw new BadRequestError("request.invalid", {
        message:
          "Field slug must start with a letter and contain only lowercase snake_case characters",
      });
    }
    const id = newId();
    await staff(c, "staff.fields.create", ["staff_field_def", id], {
      object_key: data.object_key,
      slug,
      field_type: data.field_type,
    });
    const field = await storage.createFieldDef({
      id,
      object_key: data.object_key,
      slug,
      label: data.label,
      field_type: data.field_type,
      options: data.options ?? null,
      legacy_source: data.legacy_source ?? null,
      legacy_property_name: data.legacy_property_name ?? null,
      position: data.position,
      nowIso: clock().toISOString(),
    });
    return c.json(field, 201);
  });

  // ── 8. POST /fields/seed-legacy ──────────────────────────────────────
  app.post(`${A}/fields/seed-legacy`, async (c) => {
    const held = staffPoliciesOf(requireUser(c));
    const permitted = LEGACY_MOULD_FIELDS.filter((spec) => tablePermission(held, spec.object_key));
    await staff(c, "staff.fields.seed_legacy", undefined, {
      count: permitted.length,
    });
    const { fields, seededCount } = await storage.upsertLegacyFieldDefs(
      permitted,
      clock().toISOString(),
    );
    return c.json({
      fields,
      seeded_count: seededCount,
      total_count: fields.length,
    });
  });

  // ── 11. POST /fields/import ──────────────────────────────────────────
  app.post(`${A}/fields/import`, async (c) => {
    const data = await body(c, ImportFieldsBody);
    const who = await staff(c, "staff.fields.import", undefined, {
      object_key: data.object_key,
      source: data.source,
      row_count: data.rows.length,
      auto_create_fields: data.auto_create_fields,
    });

    const existing = await storage.listFieldDefs({
      objectKey: data.object_key,
      includeArchived: true,
    });
    const bySlug = new Map<string, StaffFieldDef>(existing.map((f) => [f.slug, f]));
    let nextPosition = existing.reduce((max, f) => (f.position > max ? f.position : max), 0) + 10;

    // Collect first non-null sample value & original property name for every normalized slug.
    const rawMeta = new Map<string, { rawKey: string; sample: unknown }>();
    for (const row of data.rows) {
      for (const [rawKey, value] of Object.entries(row.values)) {
        const slug = normalizeFieldSlug(rawKey);
        if (!SLUG_RE.test(slug)) continue;
        const prev = rawMeta.get(slug);
        if (!prev) {
          rawMeta.set(slug, { rawKey, sample: value });
        } else if (prev.sample == null && value != null) {
          rawMeta.set(slug, { rawKey: prev.rawKey, sample: value });
        }
      }
    }

    const nowIso = clock().toISOString();
    const createdFields: StaffFieldDef[] = [];
    const skippedSlugs: string[] = [];

    for (const [slug, meta] of rawMeta) {
      if (bySlug.has(slug)) continue;
      if (!data.auto_create_fields) {
        skippedSlugs.push(slug);
        continue;
      }
      const created = await storage.createFieldDef({
        id: newId(),
        object_key: data.object_key,
        slug,
        label: labelFromKey(meta.rawKey),
        field_type: inferFieldType(meta.sample),
        options: null,
        legacy_source: data.source,
        legacy_property_name: meta.rawKey,
        position: nextPosition,
        nowIso,
      });
      nextPosition += 10;
      bySlug.set(slug, created);
      createdFields.push(created);
    }

    // Deduplicate by (field_id, entity_id) so a single SQL batch upsert never conflicts twice.
    const deduped = new Map<string, UpsertFieldValueInput>();
    for (let rowIndex = 0; rowIndex < data.rows.length; rowIndex++) {
      const row = data.rows[rowIndex];
      if (!row) continue;
      const externalRef = row.external_id ? `${data.source}:${row.external_id}` : data.source;
      for (const [rawKey, rawValue] of Object.entries(row.values)) {
        const slug = normalizeFieldSlug(rawKey);
        const field = bySlug.get(slug);
        if (!field) continue;
        const value = coerceAndValidateFieldValue(
          field,
          rawValue,
          `Row ${rowIndex + 1} (${row.entity_id})`,
        );
        deduped.set(`${field.id}:${row.entity_id}`, {
          field_id: field.id,
          entity_id: row.entity_id,
          value,
          external_ref: externalRef,
          updated_by: who.directusUserId,
          updated_at: nowIso,
        });
      }
    }

    const upsertedCount = await storage.batchUpsertFieldValues([...deduped.values()]);
    return c.json({
      object_key: data.object_key,
      source: data.source,
      rows_processed: data.rows.length,
      values_upserted: upsertedCount,
      fields_created: createdFields,
      skipped_slugs: skippedSlugs,
    });
  });

  // ── 7. PATCH /fields/:field_id ───────────────────────────────────────
  app.patch(`${A}/fields/:field_id`, async (c) => {
    const fieldId = c.req.param("field_id");
    const data = await body(c, PatchFieldBody);
    await fieldForChange(c, fieldId, "staff.fields.update");
    const patch: UpdateFieldDefPatch = {
      ...(data.label !== undefined && { label: data.label }),
      ...(data.options !== undefined && { options: data.options }),
      ...(data.position !== undefined && { position: data.position }),
      ...(data.archived_at !== undefined && { archived_at: data.archived_at }),
    };
    if (!Object.keys(patch).length) {
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    }

    const updated = await storage.updateFieldDef(fieldId, patch);
    if (!updated) {
      throw new NotFoundError("request.route_not_found", {
        message: "Field definition not found",
      });
    }
    return c.json(updated);
  });

  // ── 9. GET /field-values ─────────────────────────────────────────────
  app.get(`${A}/field-values`, async (c) => {
    const query = parse(
      FieldValuesQuerySchema,
      {
        object_key: c.req.query("object_key"),
        entity_ids: c.req.query("entity_ids"),
      },
      "query",
    );
    const entityIds = [
      ...new Set(
        (query.entity_ids ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
    if (entityIds.length > MAX_BATCH_ENTITY_IDS) {
      throw new BadRequestError("request.invalid", {
        message: `At most ${MAX_BATCH_ENTITY_IDS} entity_ids may be requested at once`,
      });
    }
    await staff(c, "staff.field_values.read", undefined, {
      object_key: query.object_key,
      entity_count: entityIds.length,
    });

    const items = entityIds.length
      ? await storage.getFieldValuesBatch(query.object_key, entityIds)
      : [];
    const values: Record<string, Record<string, unknown>> = {};
    for (const item of items) {
      let bucket = values[item.entity_id];
      if (!bucket) {
        bucket = {};
        values[item.entity_id] = bucket;
      }
      bucket[item.slug] = item.value;
    }
    return c.json({
      object_key: query.object_key,
      values,
      items,
    });
  });

  // ── 10. PUT /field-values/:field_id/:entity_id ───────────────────────
  app.put(`${A}/field-values/:field_id/:entity_id`, async (c) => {
    const fieldId = c.req.param("field_id");
    const entityId = c.req.param("entity_id").trim();
    const data = await body(c, PutFieldValueBody);
    const { who, field } = await fieldForChange(c, fieldId, "staff.field_values.upsert", entityId);
    if (!entityId) {
      throw new BadRequestError("request.invalid", { message: "entity_id is required" });
    }

    const value = coerceAndValidateFieldValue(field, data.value);

    const row = await storage.upsertFieldValue({
      field_id: fieldId,
      entity_id: entityId,
      value,
      ...(data.external_ref !== undefined && { external_ref: data.external_ref }),
      updated_by: who.directusUserId,
      updated_at: clock().toISOString(),
    });
    return c.json({
      ...row,
      slug: field.slug,
      field_type: field.field_type,
    });
  });

  // ── 12. GET /search ──────────────────────────────────────────────────
  app.get(`${A}/search`, async (c) => {
    const query = parse(
      SearchQuerySchema,
      {
        q: c.req.query("q"),
        limit: c.req.query("limit"),
      },
      "query",
    );
    const term = (query.q ?? "").trim();
    const who = await staff(c, "staff.search", undefined, {
      q_length: term.length,
      limit: query.limit,
    });
    if (term.length < 2) return c.json({ items: [] });

    // staff:accounts opens the search; tickets, feedback, training, billing accounts and
    // partners are each found only by a caller who holds that permission too.
    const items = await storage.search(term, query.limit, staffPoliciesOf(who));
    return c.json({ items });
  });

  return app;
}
