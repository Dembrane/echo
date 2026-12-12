import { type SQLWrapper, sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  json,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { account_deal, account_demo, account_shared_workspace } from "./accounts";
import { auth_session, auth_user } from "./auth";
// Circular on purpose: app_user, org and training_session live in the baseline file,
// and the foreign key callbacks run only after both modules have loaded.
import { app_user, org, training_session, workspace_membership } from "./index";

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

/** A stable name for each permission. The grant history is the junction with app_user. */
export const staff_policy = pgTable("staff_policy", {
  name: text("name").primaryKey(),
});

/**
 * One named staff policy held by one staff member, with who granted it and why. This is what
 * the API enforces (apps/api principals): a staff member holds exactly their rows that are
 * neither revoked nor expired, and nothing without one. A grant is never deleted and the only
 * change is revoking it (`revokedAt`); a trigger refuses anything else (migration 0084), so the
 * trail of who held what, at which level, stays.
 */
export const staff_policy_grant = pgTable(
  "staff_policy_grant",
  {
    id: uuid("id").primaryKey(),
    appUserId: uuid("app_user_id")
      .notNull()
      .references(() => app_user.id, { onDelete: "cascade" }),
    /** One of STAFF_POLICIES in @dembrane/access; a name the code no longer knows grants nothing. */
    policy: text("policy")
      .notNull()
      .references(() => staff_policy.name),
    /** "read" or "write"; write includes read. */
    access: text("access").$type<"read" | "write">().notNull().default("write"),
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
    check("staff_policy_grant_access_check", sql`${t.access} IN ('read', 'write')`),
  ],
);

/** One credential scope is tied to one immutable grant. A subsequent grant
 * with the same name can never reactivate that scope on an older credential. */
export const staff_key_grant = pgTable(
  "staff_key_grant",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    keyId: uuid("key_id").references(() => staff_api_key.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => auth_session.id, { onDelete: "cascade" }),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => staff_policy_grant.id, { onDelete: "cascade" }),
  },
  (t) => [
    unique("staff_key_grant_key").on(t.keyId, t.grantId),
    unique("staff_key_grant_session").on(t.sessionId, t.grantId),
    index("staff_key_grant_grant").on(t.grantId),
    check("staff_key_grant_one_credential", sql`num_nonnulls(${t.keyId}, ${t.sessionId}) = 1`),
  ],
);

/** A demo maker's generated membership ends with the original account grant.
 * A customer's independently assigned membership never has this binding. */
export const staff_demo_workspace_access = pgTable(
  "staff_demo_workspace_access",
  {
    membershipId: uuid("membership_id").primaryKey(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => staff_policy_grant.id, { onDelete: "cascade" }),
    demoId: uuid("demo_id")
      .notNull()
      .references(() => account_demo.id, { onDelete: "cascade" }),
  },
  (t) => [
    foreignKey({
      name: "staff_demo_access_membership_fk",
      columns: [t.membershipId],
      foreignColumns: [workspace_membership.id],
    }).onDelete("cascade"),
    index("staff_demo_access_grant").on(t.grantId),
    index("staff_demo_access_demo").on(t.demoId),
  ],
);

/** A visit is tied to one grant and one client room. It never gives a seat or a host role. */
export const staff_shared_workspace_visit = pgTable(
  "staff_shared_workspace_visit",
  {
    grantId: uuid("grant_id")
      .notNull()
      .references(() => staff_policy_grant.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => account_shared_workspace.workspaceId, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.grantId, t.workspaceId] }),
    index("staff_shared_visit_expiry").on(t.expiresAt),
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

export const GTM_RELATION_LISTS = {
  relationKind: [
    "introduced_by",
    "peer_reference_cited",
    "shared_dpia",
    "co_delivered_with",
    "association_hub_member",
    "regional_consortium",
    "client_of",
    "partner_of",
    "member_of",
    "funded_by",
  ],
  intermediaryMode: [
    "direct_unmediated",
    "passive_partner_bundle",
    "agency_shielded_pdf",
    "agency_co_delivered_handoff",
  ],
  confidence: ["verified", "reported"],
  provenance: ["staff_logged", "attio_sync", "notion_import", "llm_research"],
} as const;

export const org_relation = pgTable(
  "org_relation",
  {
    id: uuid("id").primaryKey(),
    sourceOrgId: uuid("source_org_id")
      .notNull()
      .references(() => org.id, { onDelete: "cascade" }),
    targetOrgId: uuid("target_org_id")
      .notNull()
      .references(() => org.id, { onDelete: "cascade" }),
    relationKind: text("relation_kind").notNull(),
    intermediaryMode: text("intermediary_mode"),
    dealId: uuid("deal_id").references(() => account_deal.id, { onDelete: "set null" }),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    confidence: text("confidence").notNull().default("verified"),
    provenance: text("provenance").notNull().default("staff_logged"),
    notes: text("notes"),
    /** The public page a researched link was read from. */
    sourceUrl: text("source_url"),
    createdBy: uuid("created_by").references(() => app_user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("org_relation_target_occurred_idx").on(t.targetOrgId, t.occurredAt),
    index("org_relation_source_occurred_idx").on(t.sourceOrgId, t.occurredAt),
    check("org_relation_no_self_link_check", sql`${t.sourceOrgId} <> ${t.targetOrgId}`),
    check(
      "org_relation_kind_check",
      sql`${t.relationKind} IN ${inList(GTM_RELATION_LISTS.relationKind)}`,
    ),
    check(
      "org_relation_intermediary_mode_check",
      sql`${t.intermediaryMode} IS NULL OR ${t.intermediaryMode} IN ${inList(GTM_RELATION_LISTS.intermediaryMode)}`,
    ),
    check(
      "org_relation_confidence_check",
      sql`${t.confidence} IN ${inList(GTM_RELATION_LISTS.confidence)}`,
    ),
    check(
      "org_relation_provenance_check",
      sql`${t.provenance} IN ${inList(GTM_RELATION_LISTS.provenance)}`,
    ),
  ],
);

export const gtm_acquisition_cost = pgTable(
  "gtm_acquisition_cost",
  {
    id: uuid("id").primaryKey(),
    periodMonth: date("period_month", { mode: "string" }).notNull(),
    costCategory: text("cost_category").notNull(),
    channel: text("channel").notNull(),
    cluster: text("cluster"),
    trainingSessionId: uuid("training_session_id").references(() => training_session.id, {
      onDelete: "set null",
    }),
    partnerOrgId: uuid("partner_org_id").references(() => org.id, { onDelete: "set null" }),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("EUR"),
    hoursSpent: real("hours_spent"),
    externalRef: text("external_ref"),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => app_user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("gtm_acquisition_cost_period_channel_idx").on(t.periodMonth, t.channel),
    index("gtm_acquisition_cost_cluster_idx").on(t.cluster),
  ],
);

// Reviewers can name a prospect before it has a customer account. Its domain remains private.
export const gtm_domain = pgTable(
  "gtm_domain",
  {
    id: uuid("id").primaryKey(),
    name: text("name").notNull().unique(),
    state: text("state")
      .$type<"pending" | "prospect" | "matched" | "ignored">()
      .default("pending")
      .notNull(),
    prospectName: text("prospect_name"),
    orgId: uuid("org_id").references(() => org.id, { onDelete: "cascade" }),
    firstSeen: date("first_seen").notNull(),
    lastSeen: date("last_seen").notNull(),
  },
  (t) => [
    check(
      "gtm_domain_valid_state",
      sql`(${t.state} = 'matched' and ${t.orgId} is not null and ${t.prospectName} is null)
        or (${t.state} in ('pending','ignored') and ${t.orgId} is null and ${t.prospectName} is null)
        or (${t.state} = 'prospect' and ${t.orgId} is null and ${t.prospectName} is not null
          and length(trim(${t.prospectName})) between 2 and 100 and ${t.prospectName} !~ '[@[:cntrl:]]')`,
    ),
    check(
      "gtm_domain_valid_name",
      sql`length(${t.name}) between 3 and 253 and ${t.name} ~ '^[a-z0-9.-]+$'`,
    ),
    index("gtm_domain_org_idx").on(t.orgId),
    index("gtm_domain_review_idx").on(t.state, t.firstSeen),
  ],
);

// An event token can only prevent a replay. It cannot be joined back to any party.
export const gtm_seen = pgTable(
  "gtm_seen",
  {
    token: text("token").notNull(),
    phase: text("phase").notNull(),
    expiresOn: date("expires_on").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.token, t.phase] }),
    index("gtm_seen_expiry_idx").on(t.expiresOn),
    check("gtm_seen_valid_token", sql`${t.token} ~ '^[0-9a-f]{64}$'`),
    check("gtm_seen_valid_phase", sql`${t.phase} in ('email','meeting_booked','meeting_held')`),
  ],
);

const signalFields = () => ({
  day: date("day").notNull(),
  domainId: uuid("domain_id")
    .notNull()
    .references(() => gtm_domain.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  n: integer("n").notNull(),
});
const signalCheck = (kind: SQLWrapper) =>
  sql`${kind} in ('email_in','email_out','email_unknown','meeting_booked','meeting_held')`;

export const gtm_activity_daily = pgTable("gtm_activity_daily", signalFields(), (t) => [
  primaryKey({ columns: [t.day, t.domainId, t.kind] }),
  check("gtm_activity_daily_kind", signalCheck(t.kind)),
  check("gtm_activity_daily_positive", sql`${t.n} > 0`),
  index("gtm_activity_daily_party_idx").on(t.domainId, t.day),
]);

export const gtm_contact_daily = pgTable(
  "gtm_contact_daily",
  {
    ...signalFields(),
    contactKey: text("contact_key").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.domainId, t.contactKey, t.kind] }),
    check("gtm_contact_daily_valid_key", sql`${t.contactKey} ~ '^[0-9a-f]{64}$'`),
    check("gtm_contact_daily_kind", signalCheck(t.kind)),
    check("gtm_contact_daily_positive", sql`${t.n} > 0`),
    index("gtm_contact_daily_party_idx").on(t.domainId, t.day),
    index("gtm_contact_daily_contact_idx").on(t.contactKey),
  ],
);

export const gtm_pair_daily = pgTable(
  "gtm_pair_daily",
  {
    ...signalFields(),
    otherId: uuid("other_id")
      .notNull()
      .references(() => gtm_domain.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.domainId, t.otherId, t.kind] }),
    check("gtm_pair_daily_order", sql`${t.domainId} < ${t.otherId}`),
    check("gtm_pair_daily_kind", signalCheck(t.kind)),
    check("gtm_pair_daily_positive", sql`${t.n} > 0`),
    index("gtm_pair_daily_party_idx").on(t.domainId, t.day),
    index("gtm_pair_daily_other_idx").on(t.otherId, t.day),
  ],
);
