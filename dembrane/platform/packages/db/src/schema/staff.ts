import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  json,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { auth_user } from "./auth";
// Circular on purpose: app_user lives in the baseline file, and the foreign key callbacks
// run only after both modules have loaded.
import { app_user } from "./index";

// One row per use of a staff permission (spec 7 H-14): who, which permission, what they
// did and to which resource. Written in the same request as the action, read by the
// staff console and by audits. Staff support sessions keep their own customer-facing
// trail in support_access_event.
export const staff_audit_event = pgTable(
  "staff_audit_event",
  {
    id: uuid("id").primaryKey(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Directus user id of the staff member; app_user may not exist for staff. */
    staffUserId: uuid("staff_user_id").notNull(),
    permission: text("permission").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    detail: json("detail"),
    requestId: text("request_id"),
  },
  (t) => [
    index("staff_audit_event_staff_user_id_index").on(t.staffUserId),
    index("staff_audit_event_target_index").on(t.targetType, t.targetId),
    index("staff_audit_event_created_at_index").on(t.createdAt),
  ],
);

export const staff_triage_state = pgTable(
  "staff_triage_state",
  {
    itemKind: text("item_kind").notNull(),
    itemId: text("item_id").notNull(),
    state: text("state").notNull().default("open"),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    assignedStaffUserId: uuid("assigned_staff_user_id"),
    linkedTicketId: uuid("linked_ticket_id"),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.itemKind, t.itemId] })],
);

export const staff_proposal = pgTable(
  "staff_proposal",
  {
    id: uuid("id").primaryKey(),
    source: text("source").notNull().default("sam"),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    summary: text("summary"),
    orgId: uuid("org_id"),
    dealId: uuid("deal_id"),
    personEmail: text("person_email"),
    payload: jsonb("payload").notNull().default({}),
    status: text("status").notNull().default("pending"),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("staff_proposal_status_created_at_index").on(t.status, t.createdAt)],
);

export const staff_member_profile = pgTable(
  "staff_member_profile",
  {
    appUserId: uuid("app_user_id").primaryKey(),
    jobTitle: text("job_title"),
    phoneNumber: text("phone_number"),
    calBookingUrl: text("cal_booking_url"),
    bio: text("bio"),
    activeAccountManager: boolean("active_account_manager").notNull().default(true),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.appUserId],
      foreignColumns: [app_user.id],
      name: "staff_member_profile_app_user_id_fkey",
    }).onDelete("cascade"),
  ],
);

/**
 * A staff API key, presented as `Authorization: Bearer dmb_sk_...`. Only the SHA-256 of the
 * key is stored, with a short prefix to recognise it by: the key itself is shown once, when
 * it is minted. It acts as its principal with its scopes only, while that person is staff.
 */
export const staff_api_key = pgTable(
  "staff_api_key",
  {
    id: uuid("id").primaryKey(),
    label: text("label").notNull(),
    /** `dmb_sk_` and the next eight characters: enough to tell keys apart, not to use one. */
    tokenPrefix: text("token_prefix").notNull(),
    /** Lowercase hex SHA-256 of the whole key. */
    tokenHash: text("token_hash").notNull(),
    /** The staff member the key acts as: their auth_user id, which is their Directus user id. */
    principalUserId: uuid("principal_user_id")
      .notNull()
      .references(() => auth_user.id, { onDelete: "cascade" }),
    /** Named staff permissions; never staff:grant or staff:support_join. */
    scopes: text("scopes").array().notNull(),
    /** Directus user id of the staff member who minted it. */
    createdBy: uuid("created_by").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("staff_api_key_token_hash_unique").on(t.tokenHash),
    index("staff_api_key_principal_user_id_index").on(t.principalUserId),
    check("staff_api_key_scopes_check", sql`cardinality(${t.scopes}) > 0`),
  ],
);

/**
 * One named staff policy held by one staff member, with who granted it and why. This is what
 * the API enforces (apps/api principals): a staff member with any row here, revoked ones
 * included, holds exactly their rows that are neither revoked nor expired; one with no row at
 * all holds every policy, as every Administrator did before this table. A grant is never
 * deleted: revoking sets `revokedAt`, so the trail of who held what stays.
 */
export const staff_policy_grant = pgTable(
  "staff_policy_grant",
  {
    id: uuid("id").primaryKey(),
    appUserId: uuid("app_user_id")
      .notNull()
      .references(() => app_user.id, { onDelete: "cascade" }),
    /** One of STAFF_POLICIES in @dembrane/access; a name the code no longer knows grants nothing. */
    policy: text("policy").notNull(),
    grantedBy: uuid("granted_by").references(() => app_user.id, { onDelete: "set null" }),
    /** Kept beside the id so the trail still names the approver after their account is gone. */
    grantedByEmail: text("granted_by_email"),
    reason: text("reason").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => app_user.id, { onDelete: "set null" }),
    revokedReason: text("revoked_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("staff_policy_grant_active_unique")
      .on(t.appUserId, t.policy)
      .where(sql`${t.revokedAt} IS NULL`),
    index("staff_policy_grant_app_user_id_index").on(t.appUserId),
  ],
);

/**
 * A completed access review (ISO 27001 A.5.18): who signed off, for which quarter, and the
 * whole picture they signed, frozen. Insert-only in Postgres (account_refuse_change), so the
 * reviewer id carries no foreign key: one would refuse deleting a person who once reviewed.
 */
export const staff_access_review_cycle = pgTable(
  "staff_access_review_cycle",
  {
    id: uuid("id").primaryKey(),
    quarterLabel: text("quarter_label").notNull(),
    reviewerAppUserId: uuid("reviewer_app_user_id"),
    reviewerEmail: text("reviewer_email").notNull(),
    notes: text("notes").notNull().default(""),
    /** Staff grants, active API keys (never a key or its hash) and company stack access. */
    snapshotJson: jsonb("snapshot_json").notNull(),
    /** Lowercase hex SHA-256 of the snapshot's canonical JSON (keys sorted, no whitespace). */
    snapshotSha256: text("snapshot_sha256").notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("staff_access_review_cycle_completed_at_index").on(t.completedAt)],
);

const inList = (xs: readonly string[]) => sql.raw(`(${xs.map((x) => `'${x}'`).join(", ")})`);
/** The fixed lists of the company stack tables; the staff routes validate against the same. */
export const COMPANY_STACK_LISTS = {
  category: [
    "product",
    "engineering",
    "communication",
    "finance",
    "sales_crm",
    "security_isms",
    "analytics",
    "infrastructure",
  ],
  criticality: ["critical", "high", "standard"],
  status: ["draft", "verified", "review_due"],
  employment: ["active", "offboarded", "contractor"],
  source: ["live_sync", "isms", "manual", "unknown"],
} as const;

/** A system dembrane works with. No owner email means nobody owns it yet. */
export const company_system = pgTable(
  "company_system",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    category: text("category").notNull(),
    criticality: text("criticality").notNull().default("standard"),
    ownerEmail: text("owner_email"),
    /** Who approves a change of access to this system. */
    approverEmail: text("approver_email"),
    readLevels: text("read_levels").notNull().default("Read"),
    writeLevels: text("write_levels").notNull().default("Admin / Write"),
    status: text("status").notNull().default("draft"),
    lastReviewedAt: timestamp("last_reviewed_at", { withTimezone: true }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("company_system_slug_unique").on(t.slug),
    check(
      "company_system_category_check",
      sql`${t.category} IN ${inList(COMPANY_STACK_LISTS.category)}`,
    ),
    check(
      "company_system_criticality_check",
      sql`${t.criticality} IN ${inList(COMPANY_STACK_LISTS.criticality)}`,
    ),
    check("company_system_status_check", sql`${t.status} IN ${inList(COMPANY_STACK_LISTS.status)}`),
  ],
);

/** What one person holds on one system. `needsRevocation` marks access that should be gone. */
export const company_system_access = pgTable(
  "company_system_access",
  {
    id: uuid("id").primaryKey(),
    systemId: uuid("system_id")
      .notNull()
      .references(() => company_system.id, { onDelete: "cascade" }),
    personName: text("person_name").notNull(),
    /** Stored lowercase, so one person has one row per system. */
    personEmail: text("person_email").notNull(),
    staffAppUserId: uuid("staff_app_user_id").references(() => app_user.id, {
      onDelete: "set null",
    }),
    employmentStatus: text("employment_status").notNull().default("active"),
    /** The level as the system names it: Owner, Admin, Write, Read, Billing, Member, None. */
    accessLevel: text("access_level").notNull(),
    canRead: boolean("can_read").notNull().default(true),
    canWrite: boolean("can_write").notNull().default(false),
    canAdmin: boolean("can_admin").notNull().default(false),
    source: text("source").notNull().default("manual"),
    approvedByEmail: text("approved_by_email"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    openQuestion: text("open_question"),
    needsRevocation: boolean("needs_revocation").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("company_system_access_system_id_person_email_unique").on(t.systemId, t.personEmail),
    index("company_system_access_staff_app_user_id_index").on(t.staffAppUserId),
    check(
      "company_system_access_employment_status_check",
      sql`${t.employmentStatus} IN ${inList(COMPANY_STACK_LISTS.employment)}`,
    ),
    check(
      "company_system_access_source_check",
      sql`${t.source} IN ${inList(COMPANY_STACK_LISTS.source)}`,
    ),
  ],
);
