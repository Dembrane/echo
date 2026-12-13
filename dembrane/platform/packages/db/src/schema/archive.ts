import { sql } from "drizzle-orm";
import {
  check,
  date,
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
import { org, workspace } from "./index";

// Historical originals never enter the signing, billing or notification state machines.
export const account_archive_original = pgTable(
  "account_archive_original",
  {
    sha256: text("sha256").primaryKey(),
    objectId: uuid("object_id").notNull().unique(),
    byteCount: integer("byte_count").notNull(),
  },
  (t) => [
    check("archive_original_hash", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check("archive_original_bytes", sql`${t.byteCount} > 0 and ${t.byteCount} <= 26214400`),
  ],
);

// Several separately verified source revisions may contain the same PDF.
export const account_archive_source = pgTable(
  "account_archive_source",
  {
    sourceKey: text("source_key").primaryKey(),
    sourceDigest: text("source_digest").notNull(),
    // Stable keys for checking source-to-customer mappings across batches.
    matchKeys: text("match_keys").array().notNull(),
    sha256: text("sha256")
      .notNull()
      .references(() => account_archive_original.sha256),
    pointer: jsonb("pointer").$type<Record<string, string | number | null>>().notNull(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("archive_source_original").on(t.sha256)],
);

export const account_archive_entry = pgTable(
  "account_archive_entry",
  {
    id: uuid("id").primaryKey(),
    sha256: text("sha256")
      .notNull()
      .references(() => account_archive_original.sha256),
    orgId: uuid("org_id").references(() => org.id, { onDelete: "set null" }),
    entityKey: text("entity_key").notNull(),
    scope: text("scope").$type<"organisation" | "workspaces">().notNull(),
    kind: text("kind")
      .$type<"agreement" | "dpa" | "order" | "annex" | "invoice" | "credit_note">()
      .notNull(),
    reference: text("reference").notNull(),
    documentDate: date("document_date", { mode: "string" }).notNull(),
    // Links to the signed review record in the restricted transfer file.
    batchDigest: text("batch_digest").notNull(),
    preparedBy: text("prepared_by").notNull(),
    stagedAt: timestamp("staged_at", { withTimezone: true }).defaultNow().notNull(),
    publishedBy: text("published_by"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    withdrawnBy: text("withdrawn_by"),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    withdrawalReason: text("withdrawal_reason"),
  },
  (t) => [
    index("archive_entry_org_date").on(t.orgId, t.documentDate),
    index("archive_entry_batch").on(t.batchDigest),
    uniqueIndex("archive_active_original").on(t.sha256).where(sql`${t.withdrawnAt} is null`),
    uniqueIndex("archive_active_reference")
      .on(t.orgId, t.kind, t.reference)
      .where(sql`${t.withdrawnAt} is null`),
    uniqueIndex("archive_issued_number")
      .on(t.reference)
      .where(sql`${t.kind} in ('invoice','credit_note') and ${t.withdrawnAt} is null`),
    check("archive_scope", sql`${t.scope} in ('organisation','workspaces')`),
    check(
      "archive_kind",
      sql`${t.kind} in ('agreement','dpa','order','annex','invoice','credit_note')`,
    ),
    check("archive_reference", sql`${t.reference} ~ '^[A-Z0-9][A-Z0-9._/-]{0,63}$'`),
    check(
      "archive_release",
      sql`(${t.publishedAt} is null and ${t.publishedBy} is null) or
    (${t.publishedAt} is not null and ${t.publishedAt} >= ${t.stagedAt}
      and ${t.publishedBy} is not null and ${t.publishedBy} <> ${t.preparedBy})`,
    ),
    check(
      "archive_withdrawal",
      sql`(${t.withdrawnAt} is null and ${t.withdrawnBy} is null and ${t.withdrawalReason} is null) or
    (${t.withdrawnAt} is not null and ${t.withdrawnAt} >= coalesce(${t.publishedAt}, ${t.stagedAt}) and
      ${t.withdrawnBy} is not null and ${t.withdrawalReason} is not null and length(${t.withdrawalReason}) > 0)`,
    ),
  ],
);

// Losing the last workspace link never converts a filing to organisation-wide access.
export const account_archive_workspace = pgTable(
  "account_archive_workspace",
  {
    entryId: uuid("entry_id")
      .notNull()
      .references(() => account_archive_entry.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    billingAccountId: uuid("billing_account_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.entryId, t.workspaceId] }),
    index("archive_workspace_entry").on(t.workspaceId, t.entryId),
  ],
);
