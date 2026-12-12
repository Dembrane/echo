import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const staff_saved_view = pgTable(
  "staff_saved_view",
  {
    id: uuid("id").primaryKey(),
    objectKey: text("object_key").notNull(),
    name: text("name").notNull(),
    ownerStaffUserId: uuid("owner_staff_user_id"),
    isShared: boolean("is_shared").notNull().default(false),
    isDefault: boolean("is_default").notNull().default(false),
    position: integer("position").notNull().default(0),
    layout: text("layout").notNull().default("table"),
    state: jsonb("state").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("staff_saved_view_object_key_is_shared_index").on(t.objectKey, t.isShared)],
);

export const staff_field_def = pgTable(
  "staff_field_def",
  {
    id: uuid("id").primaryKey(),
    objectKey: text("object_key").notNull(),
    slug: text("slug").notNull(),
    label: text("label").notNull(),
    fieldType: text("field_type").notNull(),
    options: jsonb("options").notNull().default([]),
    legacySource: text("legacy_source"),
    legacyPropertyName: text("legacy_property_name"),
    position: integer("position").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("staff_field_def_object_key_slug_unique").on(t.objectKey, t.slug)],
);

export const staff_field_value = pgTable(
  "staff_field_value",
  {
    fieldId: uuid("field_id")
      .notNull()
      .references(() => staff_field_def.id, { onDelete: "cascade" }),
    entityId: uuid("entity_id").notNull(),
    value: jsonb("value"),
    externalRef: jsonb("external_ref"),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.fieldId, t.entityId] }),
    index("staff_field_value_entity_id_index").on(t.entityId),
  ],
);
