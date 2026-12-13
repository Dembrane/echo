import type { StaffPolicy } from "@dembrane/access";
import { ConflictError, newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { sql } from "drizzle-orm";

export const STAFF_FIELD_TYPES = [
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

export type StaffFieldType = (typeof STAFF_FIELD_TYPES)[number];

export interface StaffSavedView {
  readonly id: string;
  readonly object_key: string;
  readonly name: string;
  readonly owner_staff_user_id: string;
  readonly is_shared: boolean;
  readonly is_default: boolean;
  readonly position: number;
  readonly layout: string;
  readonly state: Record<string, unknown>;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface CreateSavedViewInput {
  readonly id: string;
  readonly object_key: string;
  readonly name: string;
  readonly owner_staff_user_id: string;
  readonly is_shared: boolean;
  readonly is_default: boolean;
  readonly position: number;
  readonly layout: string;
  readonly state: Record<string, unknown>;
  readonly nowIso: string;
}

export interface UpdateSavedViewPatch {
  readonly name?: string;
  readonly is_shared?: boolean;
  readonly is_default?: boolean;
  readonly position?: number;
  readonly layout?: string;
  readonly state?: Record<string, unknown>;
}

export interface StaffFieldDef {
  readonly id: string;
  readonly object_key: string;
  readonly slug: string;
  readonly label: string;
  readonly field_type: StaffFieldType;
  readonly options: unknown;
  readonly legacy_source: string | null;
  readonly legacy_property_name: string | null;
  readonly position: number;
  readonly archived_at: string | null;
  readonly created_at: string;
}

export interface CreateFieldDefInput {
  readonly id: string;
  readonly object_key: string;
  readonly slug: string;
  readonly label: string;
  readonly field_type: StaffFieldType;
  readonly options: unknown;
  readonly legacy_source: string | null;
  readonly legacy_property_name: string | null;
  readonly position: number;
  readonly nowIso: string;
}

export interface UpdateFieldDefPatch {
  readonly label?: string;
  readonly options?: unknown;
  readonly position?: number;
  readonly archived_at?: string | null;
}

export interface LegacyFieldSeedSpec {
  readonly object_key: string;
  readonly slug: string;
  readonly label: string;
  readonly field_type: StaffFieldType;
  readonly options: unknown;
  readonly legacy_source: "notion" | "attio";
  readonly legacy_property_name: string;
  readonly position: number;
}

export interface StaffFieldValueRow {
  readonly field_id: string;
  readonly entity_id: string;
  readonly slug: string;
  readonly field_type: StaffFieldType;
  readonly value: unknown;
  readonly external_ref: string | null;
  readonly updated_by: string | null;
  readonly updated_at: string;
}

export interface UpsertFieldValueInput {
  readonly field_id: string;
  readonly entity_id: string;
  readonly value: unknown;
  /** `undefined` preserves existing external_ref on conflict; `null` clears it. */
  readonly external_ref?: string | null;
  readonly updated_by: string;
  readonly updated_at: string;
}

export const STAFF_SEARCH_KINDS = [
  "organisation",
  "partner",
  "person",
  "deal",
  "quote",
  "invoice",
  "subscription",
  "shared_workspace",
  "certificate",
  "training",
  "ticket",
  "feedback",
  "compliance",
] as const;

export type StaffSearchKind = (typeof STAFF_SEARCH_KINDS)[number];

export interface StaffSearchItem {
  readonly kind: StaffSearchKind;
  readonly id: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly href: string;
}

export interface StaffViewsStorage {
  listSavedViews(ownerStaffUserId: string, objectKey?: string): Promise<StaffSavedView[]>;
  getSavedView(viewId: string): Promise<StaffSavedView | null>;
  createSavedView(input: CreateSavedViewInput): Promise<StaffSavedView>;
  updateSavedView(
    viewId: string,
    patch: UpdateSavedViewPatch,
    nowIso: string,
    actorId: string,
  ): Promise<StaffSavedView | null>;
  deleteSavedView(viewId: string, actorId: string): Promise<boolean>;

  listFieldDefs(opts: { objectKey?: string; includeArchived?: boolean }): Promise<StaffFieldDef[]>;
  getFieldDef(fieldId: string): Promise<StaffFieldDef | null>;
  createFieldDef(input: CreateFieldDefInput): Promise<StaffFieldDef>;
  updateFieldDef(fieldId: string, patch: UpdateFieldDefPatch): Promise<StaffFieldDef | null>;
  upsertLegacyFieldDefs(
    specs: readonly LegacyFieldSeedSpec[],
    nowIso: string,
  ): Promise<{ fields: StaffFieldDef[]; seededCount: number }>;

  getFieldValuesBatch(
    objectKey: string,
    entityIds: readonly string[],
  ): Promise<StaffFieldValueRow[]>;
  upsertFieldValue(input: UpsertFieldValueInput): Promise<{
    field_id: string;
    entity_id: string;
    value: unknown;
    external_ref: string | null;
    updated_by: string | null;
    updated_at: string;
  }>;
  batchUpsertFieldValues(inputs: readonly UpsertFieldValueInput[]): Promise<number>;

  /** `policies` are the caller's staff permissions: a kind they may not read is left out. */
  search(
    query: string,
    limit: number,
    policies: ReadonlySet<StaffPolicy>,
  ): Promise<StaffSearchItem[]>;
}

/** Standard Notion & Attio mould fields seeded idempotently by POST /fields/seed-legacy. */
export const LEGACY_MOULD_FIELDS: readonly LegacyFieldSeedSpec[] = [
  // organisation
  {
    object_key: "organisation",
    slug: "sector",
    label: "Sector",
    field_type: "text",
    options: null,
    legacy_source: "attio",
    legacy_property_name: "Sector",
    position: 10,
  },
  {
    object_key: "organisation",
    slug: "kvk_number",
    label: "KvK Number",
    field_type: "text",
    options: null,
    legacy_source: "attio",
    legacy_property_name: "KvK Number",
    position: 20,
  },
  {
    object_key: "organisation",
    slug: "procurement_framework",
    label: "Procurement Framework",
    field_type: "text",
    options: null,
    legacy_source: "notion",
    legacy_property_name: "Procurement Framework",
    position: 30,
  },
  {
    object_key: "organisation",
    slug: "renewal_notice_days",
    label: "Renewal Notice Days",
    field_type: "number",
    options: null,
    legacy_source: "notion",
    legacy_property_name: "Renewal Notice Days",
    position: 40,
  },
  {
    object_key: "organisation",
    slug: "attio_record_id",
    label: "Attio Record ID",
    field_type: "text",
    options: null,
    legacy_source: "attio",
    legacy_property_name: "record_id",
    position: 50,
  },
  {
    object_key: "organisation",
    slug: "notion_page_id",
    label: "Notion Page ID",
    field_type: "text",
    options: null,
    legacy_source: "notion",
    legacy_property_name: "page_id",
    position: 60,
  },
  // person
  {
    object_key: "person",
    slug: "job_title",
    label: "Job Title",
    field_type: "text",
    options: null,
    legacy_source: "attio",
    legacy_property_name: "Job Title",
    position: 10,
  },
  {
    object_key: "person",
    slug: "department",
    label: "Department",
    field_type: "text",
    options: null,
    legacy_source: "attio",
    legacy_property_name: "Department",
    position: 20,
  },
  {
    object_key: "person",
    slug: "stakeholder_role",
    label: "Stakeholder Role",
    field_type: "select",
    options: [
      "champion",
      "decision_maker",
      "economic_buyer",
      "influencer",
      "procurement",
      "user",
      "blocker",
    ],
    legacy_source: "attio",
    legacy_property_name: "Stakeholder Role",
    position: 30,
  },
  {
    object_key: "person",
    slug: "linkedin_url",
    label: "LinkedIn URL",
    field_type: "url",
    options: null,
    legacy_source: "attio",
    legacy_property_name: "LinkedIn",
    position: 40,
  },
  {
    object_key: "person",
    slug: "preferred_language",
    label: "Preferred Language",
    field_type: "select",
    options: ["en", "nl"],
    legacy_source: "attio",
    legacy_property_name: "Preferred Language",
    position: 50,
  },
  {
    object_key: "person",
    slug: "attio_person_id",
    label: "Attio Person ID",
    field_type: "text",
    options: null,
    legacy_source: "attio",
    legacy_property_name: "record_id",
    position: 60,
  },
  // deal
  {
    object_key: "deal",
    slug: "lead_source",
    label: "Lead Source",
    field_type: "select",
    options: ["inbound", "outbound", "referral", "partner", "event", "network"],
    legacy_source: "attio",
    legacy_property_name: "Lead Source",
    position: 10,
  },
  {
    object_key: "deal",
    slug: "budget_confirmed",
    label: "Budget Confirmed",
    field_type: "boolean",
    options: null,
    legacy_source: "attio",
    legacy_property_name: "Budget Confirmed",
    position: 20,
  },
  {
    object_key: "deal",
    slug: "decision_criteria",
    label: "Decision Criteria",
    field_type: "text",
    options: null,
    legacy_source: "notion",
    legacy_property_name: "Decision Criteria",
    position: 30,
  },
  {
    object_key: "deal",
    slug: "notion_offer_id",
    label: "Notion Offer ID",
    field_type: "text",
    options: null,
    legacy_source: "notion",
    legacy_property_name: "Offer ID",
    position: 40,
  },
  {
    object_key: "deal",
    slug: "attio_deal_id",
    label: "Attio Deal ID",
    field_type: "text",
    options: null,
    legacy_source: "attio",
    legacy_property_name: "record_id",
    position: 50,
  },
  // partner
  {
    object_key: "partner",
    slug: "regions",
    label: "Regions",
    field_type: "multiselect",
    options: ["NL", "BE", "DE", "UK", "EU", "Global"],
    legacy_source: "notion",
    legacy_property_name: "Regions",
    position: 10,
  },
  {
    object_key: "partner",
    slug: "specialisations",
    label: "Specialisations",
    field_type: "multiselect",
    options: [],
    legacy_source: "notion",
    legacy_property_name: "Specialisations",
    position: 20,
  },
  {
    object_key: "partner",
    slug: "website_url",
    label: "Website URL",
    field_type: "url",
    options: null,
    legacy_source: "attio",
    legacy_property_name: "Website",
    position: 30,
  },
];

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  return value == null ? null : toIso(value);
}

function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  const parsed = parseJsonValue(value);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return {};
}

export function pgErrorCode(err: unknown): string | null {
  let cur: unknown = err;
  for (let i = 0; i < 5 && cur && typeof cur === "object"; i++) {
    const rec = cur as { code?: unknown; cause?: unknown; error?: unknown };
    if (typeof rec.code === "string") return rec.code;
    cur = rec.cause ?? rec.error;
  }
  return null;
}

export function escapeIlike(input: string): string {
  return input.replace(/[!%_]/g, (ch) => `!${ch}`);
}

type RawSavedViewRow = {
  id: string;
  object_key: string;
  name: string;
  owner_staff_user_id: string;
  is_shared: boolean;
  is_default: boolean;
  position: number;
  layout: string;
  state: unknown;
  created_at: Date | string;
  updated_at: Date | string;
};

type RawFieldDefRow = {
  id: string;
  object_key: string;
  slug: string;
  label: string;
  field_type: StaffFieldType;
  options: unknown;
  legacy_source: string | null;
  legacy_property_name: string | null;
  position: number;
  archived_at: Date | string | null;
  created_at: Date | string;
};

type RawFieldValueJoinRow = {
  field_id: string;
  entity_id: string;
  slug: string;
  field_type: StaffFieldType;
  value: unknown;
  external_ref: unknown;
  updated_by: string | null;
  updated_at: Date | string;
};

type RawFieldValueRow = {
  field_id: string;
  entity_id: string;
  value: unknown;
  external_ref: unknown;
  updated_by: string | null;
  updated_at: Date | string;
};

function parseExternalRef(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const parsed = parseJsonValue(value);
  if (parsed === null || parsed === undefined) return null;
  return typeof parsed === "string" ? parsed : JSON.stringify(parsed);
}

function mapSavedView(r: RawSavedViewRow): StaffSavedView {
  return {
    id: r.id,
    object_key: r.object_key,
    name: r.name,
    owner_staff_user_id: r.owner_staff_user_id,
    is_shared: Boolean(r.is_shared),
    is_default: Boolean(r.is_default),
    position: Number(r.position),
    layout: r.layout,
    state: parseJsonObject(r.state),
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
  };
}

function mapFieldDef(r: RawFieldDefRow): StaffFieldDef {
  return {
    id: r.id,
    object_key: r.object_key,
    slug: r.slug,
    label: r.label,
    field_type: r.field_type,
    options: r.options === null || r.options === undefined ? null : parseJsonValue(r.options),
    legacy_source: r.legacy_source ?? null,
    legacy_property_name: r.legacy_property_name ?? null,
    position: Number(r.position),
    archived_at: toIsoOrNull(r.archived_at),
    created_at: toIso(r.created_at),
  };
}

function mapFieldValueJoin(r: RawFieldValueJoinRow): StaffFieldValueRow {
  return {
    field_id: r.field_id,
    entity_id: r.entity_id,
    slug: r.slug,
    field_type: r.field_type,
    value: parseJsonValue(r.value),
    external_ref: parseExternalRef(r.external_ref),
    updated_by: r.updated_by ?? null,
    updated_at: toIso(r.updated_at),
  };
}

/**
 * Self-contained Drizzle SQL storage for staff saved views, custom field definitions,
 * custom field values, legacy Notion/Attio field seeding/import, and unified staff search.
 */
export function staffViewsStorage(db: Db): StaffViewsStorage {
  return {
    async listSavedViews(ownerStaffUserId, objectKey) {
      const objectFilter = objectKey ? sql`AND object_key = ${objectKey}` : sql``;
      const rows = await db.execute<RawSavedViewRow>(sql`
        SELECT id, object_key, name, owner_staff_user_id, is_shared, is_default,
               position, layout, state, created_at, updated_at
        FROM staff_saved_view
        WHERE (owner_staff_user_id = ${ownerStaffUserId}::uuid OR is_shared = true)
        ${objectFilter}
        ORDER BY position ASC, created_at ASC
      `);
      return rows.map(mapSavedView);
    },

    async getSavedView(viewId) {
      const [row] = await db.execute<RawSavedViewRow>(sql`
        SELECT id, object_key, name, owner_staff_user_id, is_shared, is_default,
               position, layout, state, created_at, updated_at
        FROM staff_saved_view
        WHERE id = ${viewId}::uuid
        LIMIT 1
      `);
      return row ? mapSavedView(row) : null;
    },

    async createSavedView(input) {
      const [row] = await db.execute<RawSavedViewRow>(sql`
        INSERT INTO staff_saved_view (
          id, object_key, name, owner_staff_user_id, is_shared, is_default,
          position, layout, state, created_at, updated_at
        )
        VALUES (
          ${input.id}::uuid,
          ${input.object_key},
          ${input.name},
          ${input.owner_staff_user_id}::uuid,
          ${input.is_shared},
          ${input.is_default},
          ${input.position},
          ${input.layout},
          ${JSON.stringify(input.state)}::jsonb,
          ${input.nowIso}::timestamptz,
          ${input.nowIso}::timestamptz
        )
        RETURNING id, object_key, name, owner_staff_user_id, is_shared, is_default,
                  position, layout, state, created_at, updated_at
      `);
      if (!row) throw new Error("staff_saved_view insert returned no row");
      return mapSavedView(row);
    },

    async updateSavedView(viewId, patch, nowIso, actorId) {
      const sets = [sql`updated_at = ${nowIso}::timestamptz`];
      if (patch.name !== undefined) sets.push(sql`name = ${patch.name}`);
      if (patch.is_shared !== undefined) sets.push(sql`is_shared = ${patch.is_shared}`);
      if (patch.is_default !== undefined) sets.push(sql`is_default = ${patch.is_default}`);
      if (patch.position !== undefined) sets.push(sql`position = ${patch.position}`);
      if (patch.layout !== undefined) sets.push(sql`layout = ${patch.layout}`);
      if (patch.state !== undefined) sets.push(sql`state = ${JSON.stringify(patch.state)}::jsonb`);

      const [row] = await db.execute<RawSavedViewRow>(sql`
        UPDATE staff_saved_view
        SET ${sql.join(sets, sql`, `)}
        WHERE id = ${viewId}::uuid AND (owner_staff_user_id=${actorId}::uuid OR is_shared)
        RETURNING id, object_key, name, owner_staff_user_id, is_shared, is_default,
                  position, layout, state, created_at, updated_at
      `);
      return row ? mapSavedView(row) : null;
    },

    async deleteSavedView(viewId, actorId) {
      const rows = await db.execute<{ id: string }>(sql`
        DELETE FROM staff_saved_view
        WHERE id = ${viewId}::uuid AND (owner_staff_user_id=${actorId}::uuid OR is_shared)
        RETURNING id
      `);
      return rows.length > 0;
    },

    async listFieldDefs({ objectKey, includeArchived = false }) {
      const clauses = [sql`TRUE`];
      if (objectKey) clauses.push(sql`object_key = ${objectKey}`);
      if (!includeArchived) clauses.push(sql`archived_at IS NULL`);
      const rows = await db.execute<RawFieldDefRow>(sql`
        SELECT id, object_key, slug, label, field_type, options,
               legacy_source, legacy_property_name, position, archived_at, created_at
        FROM staff_field_def
        WHERE ${sql.join(clauses, sql` AND `)}
        ORDER BY position ASC, created_at ASC
      `);
      return rows.map(mapFieldDef);
    },

    async getFieldDef(fieldId) {
      const [row] = await db.execute<RawFieldDefRow>(sql`
        SELECT id, object_key, slug, label, field_type, options,
               legacy_source, legacy_property_name, position, archived_at, created_at
        FROM staff_field_def
        WHERE id = ${fieldId}::uuid
        LIMIT 1
      `);
      return row ? mapFieldDef(row) : null;
    },

    async createFieldDef(input) {
      // options is NOT NULL: a field without choices stores an empty list.
      const optionsJson = JSON.stringify(input.options ?? []);
      try {
        const [row] = await db.execute<RawFieldDefRow>(sql`
          INSERT INTO staff_field_def (
            id, object_key, slug, label, field_type, options,
            legacy_source, legacy_property_name, position, archived_at, created_at
          )
          VALUES (
            ${input.id}::uuid,
            ${input.object_key},
            ${input.slug},
            ${input.label},
            ${input.field_type},
            ${optionsJson}::jsonb,
            ${input.legacy_source},
            ${input.legacy_property_name},
            ${input.position},
            NULL,
            ${input.nowIso}::timestamptz
          )
          RETURNING id, object_key, slug, label, field_type, options,
                    legacy_source, legacy_property_name, position, archived_at, created_at
        `);
        if (!row) throw new Error("staff_field_def insert returned no row");
        return mapFieldDef(row);
      } catch (err) {
        if (pgErrorCode(err) === "23505") {
          throw new ConflictError("request.invalid", {
            message: `Field '${input.slug}' already exists on '${input.object_key}'`,
          });
        }
        throw err;
      }
    },

    async updateFieldDef(fieldId, patch) {
      const sets = [];
      if (patch.label !== undefined) sets.push(sql`label = ${patch.label}`);
      if (patch.options !== undefined) {
        const optionsJson = JSON.stringify(patch.options ?? []);
        sets.push(sql`options = ${optionsJson}::jsonb`);
      }
      if (patch.position !== undefined) sets.push(sql`position = ${patch.position}`);
      if (patch.archived_at !== undefined) {
        sets.push(
          patch.archived_at === null
            ? sql`archived_at = NULL`
            : sql`archived_at = ${patch.archived_at}::timestamptz`,
        );
      }
      if (!sets.length) return null;

      const [row] = await db.execute<RawFieldDefRow>(sql`
        UPDATE staff_field_def
        SET ${sql.join(sets, sql`, `)}
        WHERE id = ${fieldId}::uuid
        RETURNING id, object_key, slug, label, field_type, options,
                  legacy_source, legacy_property_name, position, archived_at, created_at
      `);
      return row ? mapFieldDef(row) : null;
    },

    async upsertLegacyFieldDefs(specs, nowIso) {
      if (!specs.length) return { fields: [], seededCount: 0 };
      const values = specs.map((spec) => {
        const optionsJson = JSON.stringify(spec.options ?? []);
        return sql`(
          ${newId()}::uuid,
          ${spec.object_key},
          ${spec.slug},
          ${spec.label},
          ${spec.field_type},
          ${optionsJson}::jsonb,
          ${spec.legacy_source},
          ${spec.legacy_property_name},
          ${spec.position},
          ${nowIso}::timestamptz
        )`;
      });

      const rows = await db.execute<RawFieldDefRow & { inserted: boolean }>(sql`
        INSERT INTO staff_field_def (
          id, object_key, slug, label, field_type, options,
          legacy_source, legacy_property_name, position, created_at
        )
        VALUES ${sql.join(values, sql`, `)}
        ON CONFLICT (object_key, slug) DO UPDATE SET
          legacy_source = COALESCE(staff_field_def.legacy_source, EXCLUDED.legacy_source),
          legacy_property_name = COALESCE(
            staff_field_def.legacy_property_name,
            EXCLUDED.legacy_property_name
          )
        RETURNING id, object_key, slug, label, field_type, options,
                  legacy_source, legacy_property_name, position, archived_at, created_at,
                  (xmax = 0) AS inserted
      `);
      let seededCount = 0;
      const fields = rows.map((r) => {
        if (r.inserted) seededCount++;
        return mapFieldDef(r);
      });
      return { fields, seededCount };
    },

    async getFieldValuesBatch(objectKey, entityIds) {
      if (!entityIds.length) return [];
      const idList = sql.join(
        entityIds.map((id) => sql`${id}`),
        sql`, `,
      );
      const rows = await db.execute<RawFieldValueJoinRow>(sql`
        SELECT
          fv.field_id,
          fv.entity_id,
          fd.slug,
          fd.field_type,
          fv.value,
          fv.external_ref,
          fv.updated_by,
          fv.updated_at
        FROM staff_field_value fv
        INNER JOIN staff_field_def fd ON fd.id = fv.field_id
        WHERE fd.object_key = ${objectKey}
          AND fd.archived_at IS NULL
          AND fv.entity_id IN (${idList})
        ORDER BY fv.entity_id ASC, fd.position ASC, fd.created_at ASC
      `);
      return rows.map(mapFieldValueJoin);
    },

    async upsertFieldValue(input) {
      const hasExternalRef = input.external_ref !== undefined;
      const externalRefSet = hasExternalRef
        ? sql`external_ref = EXCLUDED.external_ref`
        : sql`external_ref = staff_field_value.external_ref`;
      const externalRefSql =
        input.external_ref == null
          ? sql`NULL::jsonb`
          : sql`${JSON.stringify(input.external_ref)}::jsonb`;
      const [row] = await db.execute<RawFieldValueRow>(sql`
        INSERT INTO staff_field_value (
          field_id, entity_id, value, external_ref, updated_by, updated_at
        )
        VALUES (
          ${input.field_id}::uuid,
          ${input.entity_id},
          ${JSON.stringify(input.value)}::jsonb,
          ${externalRefSql},
          ${input.updated_by}::uuid,
          ${input.updated_at}::timestamptz
        )
        ON CONFLICT (field_id, entity_id) DO UPDATE SET
          value = EXCLUDED.value,
          ${externalRefSet},
          updated_by = EXCLUDED.updated_by,
          updated_at = EXCLUDED.updated_at
        RETURNING field_id, entity_id, value, external_ref, updated_by, updated_at
      `);
      if (!row) throw new Error("staff_field_value upsert returned no row");
      return {
        field_id: row.field_id,
        entity_id: row.entity_id,
        value: parseJsonValue(row.value),
        external_ref: parseExternalRef(row.external_ref),
        updated_by: row.updated_by ?? null,
        updated_at: toIso(row.updated_at),
      };
    },

    async batchUpsertFieldValues(inputs) {
      if (!inputs.length) return 0;
      const CHUNK_SIZE = 500;
      let total = 0;
      for (let i = 0; i < inputs.length; i += CHUNK_SIZE) {
        const chunk = inputs.slice(i, i + CHUNK_SIZE);
        const values = chunk.map((item) => {
          const externalRefSql =
            item.external_ref == null
              ? sql`NULL::jsonb`
              : sql`${JSON.stringify(item.external_ref)}::jsonb`;
          return sql`(
            ${item.field_id}::uuid,
            ${item.entity_id},
            ${JSON.stringify(item.value)}::jsonb,
            ${externalRefSql},
            ${item.updated_by}::uuid,
            ${item.updated_at}::timestamptz
          )`;
        });
        await db.execute(sql`
          INSERT INTO staff_field_value (
            field_id, entity_id, value, external_ref, updated_by, updated_at
          )
          VALUES ${sql.join(values, sql`, `)}
          ON CONFLICT (field_id, entity_id) DO UPDATE SET
            value = EXCLUDED.value,
            external_ref = COALESCE(EXCLUDED.external_ref, staff_field_value.external_ref),
            updated_by = EXCLUDED.updated_by,
            updated_at = EXCLUDED.updated_at
        `);
        total += chunk.length;
      }
      return total;
    },

    async search(query, limit, policies) {
      return searchGlobal(db, query, limit, policies);
    },
  };
}

function safeOptionalQuery<T extends Record<string, unknown>>(
  promise: Promise<readonly T[]>,
): Promise<readonly T[]> {
  return promise.catch((err) => {
    const code = pgErrorCode(err);
    if (code === "42P01" || code === "42703") return [];
    throw err;
  });
}

/**
 * The staff permission that guards a kind of search result beyond staff:accounts, which
 * opens the search itself. A kind not named here is account data.
 */
export const SEARCH_KIND_POLICY: Readonly<Partial<Record<StaffSearchKind, StaffPolicy>>> = {
  ticket: "staff:support",
  feedback: "staff:feedback",
  certificate: "staff:training",
  training: "staff:training",
  subscription: "staff:billing",
  partner: "staff:partners",
};

/**
 * Search across everything staff look up. A kind guarded by another permission is searched
 * only for a caller who holds it: its query does not run, so nothing of it is read. Without
 * staff:partners a partner is found as the organisation it also is.
 */
export async function searchGlobal(
  db: Db,
  query: string,
  limit: number,
  policies: ReadonlySet<StaffPolicy>,
): Promise<StaffSearchItem[]> {
  const pattern = `%${escapeIlike(query)}%`;
  const may = (kind: StaffSearchKind) => {
    const policy = SEARCH_KIND_POLICY[kind];
    return !policy || policies.has(policy);
  };
  const only = <T>(kind: StaffSearchKind, run: () => Promise<readonly T[]>) =>
    may(kind) ? run() : Promise.resolve<readonly T[]>([]);

  const [
    orgs,
    people,
    roomPeople,
    deals,
    quotes,
    invoices,
    subscriptions,
    sharedWorkspaces,
    certificates,
    trainingOfferings,
    trainings,
    tickets,
    feedbackRows,
    complianceRows,
  ] = await Promise.all([
    db
      .execute<{
        id: string;
        name: string;
        account_stage: string | null;
        is_partner: boolean;
      }>(sql`
        SELECT id, name, account_stage,
          (is_partner OR EXISTS (SELECT 1 FROM partner_profile pp WHERE pp.org_id = org.id))
            AS is_partner
        FROM org
        WHERE deleted_at IS NULL
          AND name ILIKE ${pattern} ESCAPE '!'
        ORDER BY updated_at DESC NULLS LAST, name ASC
        LIMIT ${limit}
      `)
      .catch((err) => {
        const code = pgErrorCode(err);
        if (code === "42P01" || code === "42703") {
          return safeOptionalQuery(
            db.execute<{
              id: string;
              name: string;
              account_stage: string | null;
              is_partner: boolean;
            }>(sql`
              SELECT id, name, account_stage, COALESCE(is_partner, false) AS is_partner
              FROM org
              WHERE deleted_at IS NULL
                AND name ILIKE ${pattern} ESCAPE '!'
              ORDER BY updated_at DESC NULLS LAST, name ASC
              LIMIT ${limit}
            `),
          );
        }
        throw err;
      }),
    safeOptionalQuery(
      db.execute<{ id: string; email: string | null; display_name: string | null }>(sql`
        SELECT id, email, display_name
        FROM app_user
        WHERE email ILIKE ${pattern} ESCAPE '!'
           OR display_name ILIKE ${pattern} ESCAPE '!'
        ORDER BY updated_at DESC NULLS LAST, email ASC
        LIMIT ${limit}
      `),
    ),
    // Data room contacts without an account; those with one are found as app users.
    safeOptionalQuery(
      db.execute<{ id: string; name: string; email: string; org_name: string | null }>(sql`
        SELECT p.id, p.name, p.email, o.name AS org_name
        FROM account_room_person p
        LEFT JOIN org o ON o.id = p.org_id
        WHERE p.app_user_id IS NULL
          AND (p.name ILIKE ${pattern} ESCAPE '!' OR p.email ILIKE ${pattern} ESCAPE '!')
        ORDER BY p.updated_at DESC, p.email ASC
        LIMIT ${limit}
      `),
    ),
    safeOptionalQuery(
      db.execute<{
        id: string;
        name: string;
        stage: string | null;
        org_name: string | null;
      }>(sql`
        SELECT d.id, d.name, d.stage, o.name AS org_name
        FROM account_deal d
        LEFT JOIN org o ON o.id = d.org_id
        WHERE d.name ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(d.stage, '') ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(o.name, '') ILIKE ${pattern} ESCAPE '!'
        ORDER BY d.updated_at DESC NULLS LAST, d.name ASC
        LIMIT ${limit}
      `),
    ),
    safeOptionalQuery(
      db.execute<{
        id: string;
        org_id: string;
        title: string;
        reference: string | null;
        status: string | null;
        org_name: string | null;
      }>(sql`
        SELECT d.id, d.org_id, d.title, d.reference, d.status, o.name AS org_name
        FROM account_document d
        LEFT JOIN org o ON o.id = d.org_id
        WHERE d.kind = 'offer'
          AND (
            d.title ILIKE ${pattern} ESCAPE '!'
            OR COALESCE(d.reference, '') ILIKE ${pattern} ESCAPE '!'
            OR COALESCE(o.name, '') ILIKE ${pattern} ESCAPE '!'
          )
        ORDER BY d.updated_at DESC NULLS LAST, d.id ASC
        LIMIT ${limit}
      `),
    ),
    safeOptionalQuery(
      db.execute<{
        id: string;
        org_id: string;
        title: string;
        reference: string | null;
        status: string | null;
        invoice_status: string | null;
        org_name: string | null;
      }>(sql`
        SELECT d.id, d.org_id, d.title, d.reference, d.status, d.invoice_status, o.name AS org_name
        FROM account_document d
        LEFT JOIN org o ON o.id = d.org_id
        WHERE d.kind = 'invoice'
          AND (
            d.title ILIKE ${pattern} ESCAPE '!'
            OR COALESCE(d.reference, '') ILIKE ${pattern} ESCAPE '!'
            OR COALESCE(d.payment_reference, '') ILIKE ${pattern} ESCAPE '!'
            OR COALESCE(d.invoice_status, '') ILIKE ${pattern} ESCAPE '!'
            OR COALESCE(o.name, '') ILIKE ${pattern} ESCAPE '!'
          )
        ORDER BY d.updated_at DESC NULLS LAST, d.id ASC
        LIMIT ${limit}
      `),
    ),
    only("subscription", () =>
      safeOptionalQuery(
        db.execute<{
          id: string;
          org_id: string;
          tier: string | null;
          status: string | null;
          billing_legal_name: string | null;
          org_name: string;
        }>(sql`
        SELECT ba.id, ba.org_id, ba.tier, ba.status, ba.billing_legal_name, o.name AS org_name
        FROM billing_account ba
        INNER JOIN org o ON o.id = ba.org_id
        WHERE ba.deleted_at IS NULL
          AND o.deleted_at IS NULL
          AND (
            o.name ILIKE ${pattern} ESCAPE '!'
            OR COALESCE(ba.tier, '') ILIKE ${pattern} ESCAPE '!'
            OR COALESCE(ba.status, '') ILIKE ${pattern} ESCAPE '!'
            OR COALESCE(ba.billing_legal_name, '') ILIKE ${pattern} ESCAPE '!'
          )
        ORDER BY ba.updated_at DESC NULLS LAST, ba.id ASC
        LIMIT ${limit}
      `),
      ),
    ),
    safeOptionalQuery(
      db.execute<{
        org_id: string;
        workspace_id: string;
        workspace_name: string | null;
        org_name: string | null;
      }>(sql`
        SELECT sw.org_id, sw.workspace_id, w.name AS workspace_name, o.name AS org_name
        FROM account_shared_workspace sw
        LEFT JOIN workspace w ON w.id = sw.workspace_id
        LEFT JOIN org o ON o.id = sw.org_id
        WHERE (w.deleted_at IS NULL OR w.id IS NULL)
          AND (
            COALESCE(w.name, '') ILIKE ${pattern} ESCAPE '!'
            OR COALESCE(o.name, '') ILIKE ${pattern} ESCAPE '!'
          )
        ORDER BY sw.created_at DESC NULLS LAST, sw.org_id ASC
        LIMIT ${limit}
      `),
    ),
    only("certificate", () =>
      safeOptionalQuery(
        db.execute<{
          id: string;
          certificate_code: string | null;
          status: string | null;
          user_name: string | null;
          user_email: string | null;
          org_name: string | null;
        }>(sql`
        SELECT tl.id, tl.certificate_code, tl.status,
          u.display_name AS user_name, u.email AS user_email, o.name AS org_name
        FROM training_license tl
        LEFT JOIN app_user u ON u.id = tl.app_user_id
        LEFT JOIN org o ON o.id = tl.org_id
        WHERE COALESCE(tl.certificate_code, '') ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(u.display_name, '') ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(u.email, '') ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(o.name, '') ILIKE ${pattern} ESCAPE '!'
        ORDER BY tl.created_at DESC NULLS LAST, tl.id ASC
        LIMIT ${limit}
      `),
      ),
    ),
    only("training", () =>
      safeOptionalQuery(
        db.execute<{
          id: string;
          name: string;
          slug: string | null;
          level: string | null;
          format: string | null;
        }>(sql`
        SELECT id, name, slug, level, format
        FROM training_offering
        WHERE name ILIKE ${pattern} ESCAPE '!'
           OR slug ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(description, '') ILIKE ${pattern} ESCAPE '!'
        ORDER BY position ASC, name ASC
        LIMIT ${limit}
      `),
      ),
    ),
    only("training", () =>
      safeOptionalQuery(
        db.execute<{
          id: string;
          type: string | null;
          status: string | null;
          org_name: string | null;
        }>(sql`
        SELECT t.id, t.type, t.status, o.name AS org_name
        FROM training t
        LEFT JOIN org o ON o.id = t.org_id
        WHERE COALESCE(t.type, '') ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(t.notes, '') ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(o.name, '') ILIKE ${pattern} ESCAPE '!'
        ORDER BY t.updated_at DESC NULLS LAST, t.id ASC
        LIMIT ${limit}
      `),
      ),
    ),
    only("ticket", () =>
      safeOptionalQuery(
        db.execute<{
          id: string;
          number: number | null;
          subject: string;
          subject_en: string | null;
          detected_language_code: string | null;
          status: string | null;
        }>(sql`
        SELECT id, number, subject,
          context->'staff_translation'->>'subject_en' AS subject_en,
          context->'staff_translation'->>'detected_language_code' AS detected_language_code,
          status
        FROM support_ticket
        WHERE subject ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(context->'staff_translation'->>'subject_en', '') ILIKE ${pattern} ESCAPE '!'
           OR CAST(number AS text) ILIKE ${pattern} ESCAPE '!'
           OR ('#' || CAST(number AS text)) ILIKE ${pattern} ESCAPE '!'
        ORDER BY updated_at DESC NULLS LAST, id ASC
        LIMIT ${limit}
      `),
      ),
    ),
    only("feedback", () =>
      safeOptionalQuery(
        db.execute<{
          id: string;
          rating: string | null;
          reason: string | null;
          comment: string | null;
          response_snapshot: string | null;
          triage_status: string | null;
        }>(sql`
        SELECT id, rating, reason, comment, response_snapshot, triage_status
        FROM model_response_feedback
        WHERE COALESCE(reason, '') ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(comment, '') ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(response_snapshot, '') ILIKE ${pattern} ESCAPE '!'
        ORDER BY date_created DESC NULLS LAST, id ASC
        LIMIT ${limit}
      `),
      ),
    ),
    safeOptionalQuery(
      db.execute<{
        id: string;
        framework: string;
        status: string | null;
        owner_email: string | null;
        org_name: string | null;
        document_title: string | null;
      }>(sql`
        SELECT c.id, c.framework, c.status, c.owner_email,
          o.name AS org_name, d.title AS document_title
        FROM account_compliance_record c
        LEFT JOIN org o ON o.id = c.org_id
        LEFT JOIN account_document d ON d.id = c.document_id
        WHERE c.framework ILIKE ${pattern} ESCAPE '!'
           OR c.status ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(c.owner_email, '') ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(d.title, '') ILIKE ${pattern} ESCAPE '!'
           OR COALESCE(o.name, '') ILIKE ${pattern} ESCAPE '!'
        ORDER BY c.updated_at DESC NULLS LAST, c.id ASC
        LIMIT ${limit}
      `),
    ),
  ]);

  const seenTrainingIds = new Set<string>();
  const trainingItems: StaffSearchItem[] = [];
  for (const row of trainingOfferings) {
    if (seenTrainingIds.has(row.id)) continue;
    seenTrainingIds.add(row.id);
    trainingItems.push({
      kind: "training",
      id: row.id,
      title: row.name,
      subtitle: [row.level, row.format].filter(Boolean).join(" · ") || row.slug || null,
      href: "/staff/training",
    });
  }
  for (const row of trainings) {
    if (seenTrainingIds.has(row.id)) continue;
    seenTrainingIds.add(row.id);
    trainingItems.push({
      kind: "training",
      id: row.id,
      title: row.org_name
        ? `${row.org_name} (${row.type ?? "training"})`
        : (row.type ?? "Training"),
      subtitle: row.status ?? null,
      href: "/staff/training",
    });
  }

  const asPartner = (o: { is_partner: boolean }) => o.is_partner && may("partner");
  const buckets: StaffSearchItem[][] = [
    orgs
      .filter((o) => !asPartner(o))
      .map((o) => ({
        kind: "organisation" as const,
        id: o.id,
        title: o.name,
        subtitle: o.account_stage ?? null,
        href: `/staff/accounts/${o.id}`,
      })),
    orgs.filter(asPartner).map((o) => ({
      kind: "partner" as const,
      id: o.id,
      title: o.name,
      subtitle: "Partner",
      href: `/staff/partners/${o.id}`,
    })),
    people.map((u) => ({
      kind: "person" as const,
      id: u.id,
      title: u.display_name?.trim() || u.email || u.id,
      subtitle: u.display_name?.trim() ? (u.email ?? null) : null,
      href: `/staff/people/${u.id}`,
    })),
    roomPeople.map((p) => ({
      kind: "person" as const,
      id: `room:${p.id}`,
      title: p.name.trim() || p.email,
      subtitle: p.org_name ? `${p.email} · ${p.org_name}` : p.email,
      href: `/staff/people/room%3A${p.id}`,
    })),
    deals.map((d) => ({
      kind: "deal" as const,
      id: d.id,
      title: d.name,
      subtitle: [d.org_name, d.stage].filter(Boolean).join(" · ") || null,
      href: `/staff/deals/${d.id}`,
    })),
    quotes.map((q) => ({
      kind: "quote" as const,
      id: q.id,
      title: q.reference ? `${q.reference} · ${q.title}` : q.title,
      subtitle: [q.org_name, q.status].filter(Boolean).join(" · ") || null,
      href: `/staff/accounts/${q.org_id}/documents/${q.id}`,
    })),
    invoices.map((inv) => ({
      kind: "invoice" as const,
      id: inv.id,
      title: inv.reference ? `${inv.reference} · ${inv.title}` : inv.title,
      subtitle:
        [inv.org_name, inv.invoice_status ?? inv.status].filter(Boolean).join(" · ") || null,
      href: `/staff/accounts/${inv.org_id}/documents/${inv.id}`,
    })),
    subscriptions.map((ba) => {
      const legalName = ba.billing_legal_name?.trim() || null;
      const status = ba.status && ba.status !== "none" ? ba.status : null;
      return {
        kind: "subscription" as const,
        id: ba.id,
        title: ba.org_name || legalName || ba.id,
        subtitle:
          [ba.tier, status, legalName && legalName !== ba.org_name ? legalName : null]
            .filter(Boolean)
            .join(" · ") || null,
        href: `/staff/accounts/${ba.org_id}`,
      };
    }),
    sharedWorkspaces.map((sw) => {
      const workspaceName = sw.workspace_name?.trim() || null;
      const orgName = sw.org_name?.trim() || null;
      return {
        kind: "shared_workspace" as const,
        id: sw.workspace_id || sw.org_id,
        title: workspaceName || orgName || sw.workspace_id,
        subtitle: workspaceName && orgName ? orgName : null,
        href: "/staff/shared-workspaces",
      };
    }),
    certificates.map((tl) => {
      const holder = tl.user_name?.trim() || tl.user_email?.trim() || null;
      const code = tl.certificate_code?.trim() || null;
      return {
        kind: "certificate" as const,
        id: tl.id,
        title: code ? (holder ? `${code} · ${holder}` : code) : holder || tl.org_name || tl.id,
        subtitle: [tl.org_name, tl.status].filter(Boolean).join(" · ") || null,
        href: "/staff/training",
      };
    }),
    trainingItems.slice(0, limit),
    tickets.map((t) => {
      const displaySubject = t.subject_en?.trim() || t.subject;
      const langTag = t.detected_language_code?.trim()
        ? t.detected_language_code.trim().toUpperCase()
        : null;
      return {
        kind: "ticket" as const,
        id: t.id,
        title: t.number != null ? `#${t.number} ${displaySubject}` : displaySubject,
        subtitle: [langTag, t.status].filter(Boolean).join(" · ") || null,
        href: `/staff/support/${t.id}`,
      };
    }),
    feedbackRows.map((fb) => {
      const rawText =
        fb.comment?.trim() ||
        fb.reason?.trim() ||
        fb.response_snapshot?.trim() ||
        "Response feedback";
      const title = rawText.length > 80 ? `${rawText.slice(0, 77)}...` : rawText;
      return {
        kind: "feedback" as const,
        id: fb.id,
        title,
        subtitle:
          [fb.rating, fb.comment?.trim() ? fb.reason : null, fb.triage_status]
            .filter(Boolean)
            .join(" · ") || null,
        href: "/staff/response-feedback",
      };
    }),
    complianceRows.map((c) => ({
      kind: "compliance" as const,
      id: c.id,
      title:
        [c.org_name, c.framework].filter(Boolean).join(" · ") || c.document_title || c.framework,
      subtitle: [c.status, c.document_title, c.owner_email].filter(Boolean).join(" · ") || null,
      href: "/staff/compliance",
    })),
  ];

  // Interleave across object kinds so one noisy category does not crowd out the others.
  const items: StaffSearchItem[] = [];
  let index = 0;
  while (items.length < limit) {
    let added = false;
    for (const bucket of buckets) {
      const item = bucket[index];
      if (item && items.length < limit) {
        items.push(item);
        added = true;
      }
    }
    if (!added) break;
    index++;
  }
  return items;
}
