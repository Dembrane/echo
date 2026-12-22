import { sql } from "drizzle-orm";
import { index, json, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
// Circular on purpose, as in accounts.ts: the foreign key callbacks run only after both
// modules have loaded.
import { app_user, org } from "./index";

// The roles an organisation defines for itself. A workspace membership that points at one
// (workspace_membership.custom_role_id) may do exactly what the role lists. Rows are soft
// deleted, and only once no live membership points at them.
export const org_custom_role = pgTable(
  "org_custom_role",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => org.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    /** Policy names from @dembrane/access; anything unknown grants nothing. */
    policies: json("policies").notNull().default([]),
    createdBy: uuid("created_by").references(() => app_user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("org_custom_role_org_id_index").on(t.orgId),
    uniqueIndex("org_custom_role_live_name_unique")
      .on(t.orgId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
  ],
);

/** Each time an owner or admin said they had reviewed who has access. Only added to. */
export const access_review = pgTable(
  "access_review",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => org.id, { onDelete: "cascade" }),
    reviewedBy: uuid("reviewed_by").references(() => app_user.id, { onDelete: "set null" }),
    /** The name at the time, which stays when the account is renamed or gone. */
    reviewerName: text("reviewer_name").notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("access_review_org_index").on(t.orgId, t.reviewedAt)],
);
