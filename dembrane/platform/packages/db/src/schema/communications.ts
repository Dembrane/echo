import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { resource_item, resource_version } from "./accounts";
// Circular on purpose, as in accounts.ts: the foreign key callbacks run after both load.
import { announcement, app_user, org } from "./index";
import { staff_proposal } from "./staff";
import { staff_saved_view } from "./views";

// Email communications (migration 0070): announcement campaigns, automated flows, the
// consent ledger and the suppression list. Echo owns contacts, consent and the send
// ledger; a mail provider only delivers. An address is known by a keyed HMAC-SHA256 hash
// (email_hash), so the suppression list holds no plaintext and outlives an erasure.

const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updated = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

const TOPICS = sql.raw(
  "('product_updates', 'onboarding_tips', 'usage_reviews', 'events_and_community')",
);
const TOPICS_OR_ALL = sql.raw(
  "('product_updates', 'onboarding_tips', 'usage_reviews', 'events_and_community', '*')",
);
const LEGAL_BASES = sql.raw("('contract', 'legal_obligation', 'soft_opt_in', 'explicit_consent')");
const MESSAGE_CLASSES = sql.raw("('service', 'product', 'marketing')");

/** The exact words a person agreed to, by version, so consent can be proven (GDPR Art. 7(1)). */
export const email_consent_wording = pgTable(
  "email_consent_wording",
  {
    version: text("version").primaryKey(),
    topic: text("topic").notNull(),
    legalBasis: text("legal_basis").notNull(),
    bodyByLocale: jsonb("body_by_locale").$type<Record<string, string>>().notNull(),
    createdAt: created(),
  },
  (t) => [
    check("email_consent_wording_topic_check", sql`${t.topic} IN ${TOPICS_OR_ALL}`),
    check("email_consent_wording_legal_basis_check", sql`${t.legalBasis} IN ${LEGAL_BASES}`),
  ],
);

/**
 * The consent ledger. Insert-only (triggers in migration 0070): no delete, no truncate, and
 * the only update allowed is the one-way erasure that sets email, app_user_id, ip_address
 * and user_agent to null while every other column stays as it was.
 */
export const email_consent_event = pgTable(
  "email_consent_event",
  {
    id: uuid("id").primaryKey(),
    emailHash: text("email_hash").notNull(),
    hmacKeyVersion: smallint("hmac_key_version").notNull().default(1),
    /** No foreign key on purpose: a cascade would be an update the ledger refuses. */
    appUserId: uuid("app_user_id"),
    email: text("email"),
    topic: text("topic").notNull(),
    action: text("action").notNull(),
    legalBasis: text("legal_basis").notNull(),
    source: text("source").notNull(),
    wordingVersion: text("wording_version"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: created(),
  },
  (t) => [
    index("email_consent_event_email_hash_created_at_index").on(t.emailHash, t.createdAt.desc()),
    index("email_consent_event_app_user_id_index")
      .on(t.appUserId)
      .where(sql`${t.appUserId} IS NOT NULL`),
    index("email_consent_event_email_lower_index")
      .using("btree", sql`lower(${t.email})`)
      .where(sql`${t.email} IS NOT NULL`),
    foreignKey({
      columns: [t.wordingVersion],
      foreignColumns: [email_consent_wording.version],
      name: "email_consent_event_wording_version_foreign",
    }).onDelete("restrict"),
    check("email_consent_event_topic_check", sql`${t.topic} IN ${TOPICS_OR_ALL}`),
    check(
      "email_consent_event_action_check",
      sql`${t.action} IN ('opt_in', 'opt_out', 'soft_opt_in', 'bounce', 'complaint', 'admin_suppress')`,
    ),
    check("email_consent_event_legal_basis_check", sql`${t.legalBasis} IN ${LEGAL_BASES}`),
  ],
);

/** Where a person stands on one optional topic now; the ledger above says how they got there. */
export const email_subscription = pgTable(
  "email_subscription",
  {
    emailLower: text("email_lower").notNull(),
    topic: text("topic").notNull(),
    emailHash: text("email_hash").notNull(),
    hmacKeyVersion: smallint("hmac_key_version").notNull().default(1),
    appUserId: uuid("app_user_id"),
    status: text("status").notNull(),
    legalBasis: text("legal_basis").notNull(),
    locale: text("locale"),
    lastEventId: uuid("last_event_id"),
    updatedAt: updated(),
  },
  (t) => [
    primaryKey({ columns: [t.emailLower, t.topic], name: "email_subscription_pkey" }),
    index("email_subscription_email_hash_topic_index").on(t.emailHash, t.topic),
    index("email_subscription_app_user_id_index")
      .on(t.appUserId)
      .where(sql`${t.appUserId} IS NOT NULL`),
    index("email_subscription_topic_status_index").on(t.topic, t.status),
    foreignKey({
      columns: [t.appUserId],
      foreignColumns: [app_user.id],
      name: "email_subscription_app_user_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.lastEventId],
      foreignColumns: [email_consent_event.id],
      name: "email_subscription_last_event_id_foreign",
    }).onDelete("set null"),
    check(
      "email_subscription_email_lower_check",
      sql`${t.emailLower} = lower(btrim(${t.emailLower}))`,
    ),
    check("email_subscription_topic_check", sql`${t.topic} IN ${TOPICS}`),
    check("email_subscription_status_check", sql`${t.status} IN ('subscribed', 'unsubscribed')`),
    check("email_subscription_legal_basis_check", sql`${t.legalBasis} IN ${LEGAL_BASES}`),
  ],
);

/** Addresses that must not be written to, by hash only: no plaintext address is ever stored here. */
export const email_suppression = pgTable(
  "email_suppression",
  {
    emailHash: text("email_hash").primaryKey(),
    hmacKeyVersion: smallint("hmac_key_version").notNull().default(1),
    reason: text("reason").notNull(),
    provider: text("provider"),
    providerEventId: text("provider_event_id"),
    diagnostic: text("diagnostic"),
    softBounceCount: integer("soft_bounce_count").notNull().default(0),
    createdAt: created(),
  },
  (t) => [
    index("email_suppression_reason_created_at_index").on(t.reason, t.createdAt.desc()),
    check(
      "email_suppression_reason_check",
      sql`${t.reason} IN ('unsubscribe_all', 'hard_bounce', 'complaint', 'erasure', 'admin')`,
    ),
  ],
);

/** One announcement email: its words per language, who it goes to, and its approval. */
export const email_campaign = pgTable(
  "email_campaign",
  {
    id: uuid("id").primaryKey(),
    title: text("title").notNull(),
    subjectByLocale: jsonb("subject_by_locale")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    previewByLocale: jsonb("preview_by_locale")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    bodyMarkdownByLocale: jsonb("body_markdown_by_locale")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    ctaByLocale: jsonb("cta_by_locale")
      .$type<Record<string, { label: string; url: string }>>()
      .notNull()
      .default({}),
    messageClass: text("message_class").notNull(),
    topic: text("topic"),
    audienceFilter: jsonb("audience_filter").$type<Record<string, unknown>>().notNull().default({}),
    savedViewId: uuid("saved_view_id"),
    linkedResourceId: uuid("linked_resource_id"),
    linkedResourceVersionId: uuid("linked_resource_version_id"),
    linkedAnnouncementId: uuid("linked_announcement_id"),
    alsoPublishAnnouncement: boolean("also_publish_announcement").notNull().default(false),
    replyToEmail: text("reply_to_email"),
    ignoreFrequencyCap: boolean("ignore_frequency_cap").notNull().default(false),
    status: text("status").notNull().default("draft"),
    pausedReason: text("paused_reason"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    /** Written atomically with the recipient ledger, including a deliberately empty audience. */
    audienceFrozenAt: timestamp("audience_frozen_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /** Directus user id of the staff member who drafted it. */
    createdBy: uuid("created_by").notNull(),
    approvedBy: uuid("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    /** SHA-256 of the content and audience as approved; a later edit no longer matches. */
    approvedContentHash: text("approved_content_hash"),
    proposalId: uuid("proposal_id"),
    recipientCount: integer("recipient_count").notNull().default(0),
    sentCount: integer("sent_count").notNull().default(0),
    failedCount: integer("failed_count").notNull().default(0),
    suppressedCount: integer("suppressed_count").notNull().default(0),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    index("email_campaign_status_scheduled_at_index").on(t.status, t.scheduledAt),
    index("email_campaign_linked_resource_id_index")
      .on(t.linkedResourceId)
      .where(sql`${t.linkedResourceId} IS NOT NULL`),
    foreignKey({
      columns: [t.savedViewId],
      foreignColumns: [staff_saved_view.id],
      name: "email_campaign_saved_view_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.linkedResourceId],
      foreignColumns: [resource_item.id],
      name: "email_campaign_linked_resource_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.linkedResourceVersionId],
      foreignColumns: [resource_version.id],
      name: "email_campaign_linked_resource_version_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.linkedAnnouncementId],
      foreignColumns: [announcement.id],
      name: "email_campaign_linked_announcement_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.proposalId],
      foreignColumns: [staff_proposal.id],
      name: "email_campaign_proposal_id_foreign",
    }).onDelete("set null"),
    check("email_campaign_message_class_check", sql`${t.messageClass} IN ${MESSAGE_CLASSES}`),
    check("email_campaign_topic_check", sql`${t.topic} IS NULL OR ${t.topic} IN ${TOPICS}`),
    check(
      "email_campaign_topic_required_check",
      sql`${t.messageClass} = 'service' OR ${t.topic} IS NOT NULL`,
    ),
    check(
      "email_campaign_status_check",
      sql`${t.status} IN ('draft', 'pending_approval', 'approved', 'scheduled', 'sending', 'sent', 'cancelled', 'paused')`,
    ),
  ],
);

/** An automated flow: what starts it, its steps, and when it may send. Inactive until switched on. */
export const email_flow = pgTable(
  "email_flow",
  {
    id: uuid("id").primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    triggerKind: text("trigger_kind").notNull(),
    messageClass: text("message_class").notNull(),
    topic: text("topic"),
    active: boolean("active").notNull().default(false),
    /** Set when switched on: only events after it enrol, so nothing is backfilled. */
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    quietHoursTz: text("quiet_hours_tz").notNull().default("Europe/Amsterdam"),
    quietStartHour: smallint("quiet_start_hour").notNull().default(8),
    quietEndHour: smallint("quiet_end_hour").notNull().default(18),
    maxMarketingPer7d: smallint("max_marketing_per_7d").notNull().default(2),
    steps: jsonb("steps").$type<unknown[]>().notNull().default([]),
    stopConditions: jsonb("stop_conditions").$type<string[]>().notNull().default([]),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [
    unique("email_flow_slug_unique").on(t.slug),
    check(
      "email_flow_trigger_kind_check",
      sql`${t.triggerKind} IN ('org_created', 'offer_signed', 'room_invited', 'training_upcoming', 'renewal_upcoming', 'org_dormant', 'legal_published')`,
    ),
    check("email_flow_message_class_check", sql`${t.messageClass} IN ${MESSAGE_CLASSES}`),
    check("email_flow_topic_check", sql`${t.topic} IS NULL OR ${t.topic} IN ${TOPICS}`),
    check(
      "email_flow_topic_required_check",
      sql`${t.messageClass} = 'service' OR ${t.topic} IS NOT NULL`,
    ),
    check(
      "email_flow_quiet_hours_check",
      sql`${t.quietStartHour} >= 0 AND ${t.quietStartHour} <= 23 AND ${t.quietEndHour} >= 0 AND ${t.quietEndHour} <= 24 AND ${t.quietStartHour} < ${t.quietEndHour}`,
    ),
    check(
      "email_flow_max_marketing_check",
      sql`${t.maxMarketingPer7d} >= 1 AND ${t.maxMarketingPer7d} <= 14`,
    ),
  ],
);

/** One person in one flow for one triggering record; the unique key stops a second enrolment. */
export const email_flow_enrollment = pgTable(
  "email_flow_enrollment",
  {
    id: uuid("id").primaryKey(),
    flowId: uuid("flow_id").notNull(),
    triggerEntityId: text("trigger_entity_id").notNull(),
    recipientEmail: text("recipient_email").notNull(),
    appUserId: uuid("app_user_id"),
    orgId: uuid("org_id"),
    status: text("status").notNull().default("active"),
    currentStepIndex: integer("current_step_index").notNull().default(0),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    stoppedReason: text("stopped_reason"),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: updated(),
  },
  (t) => [
    unique("email_flow_enrollment_unique").on(t.flowId, t.triggerEntityId, t.recipientEmail),
    index("email_flow_enrollment_due_index")
      .on(t.status, t.nextRunAt)
      .where(sql`${t.status} = 'active'`),
    index("email_flow_enrollment_recipient_email_index").using(
      "btree",
      sql`lower(${t.recipientEmail})`,
    ),
    index("email_flow_enrollment_org_id_index").on(t.orgId).where(sql`${t.orgId} IS NOT NULL`),
    foreignKey({
      columns: [t.flowId],
      foreignColumns: [email_flow.id],
      name: "email_flow_enrollment_flow_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.appUserId],
      foreignColumns: [app_user.id],
      name: "email_flow_enrollment_app_user_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "email_flow_enrollment_org_id_foreign",
    }).onDelete("cascade"),
    check(
      "email_flow_enrollment_status_check",
      sql`${t.status} IN ('active', 'completed', 'stopped', 'paused')`,
    ),
    check("email_flow_enrollment_step_index_check", sql`${t.currentStepIndex} >= 0`),
  ],
);

/**
 * The send ledger: one row per email to one person, written before the email leaves. The
 * unique idempotency key is what makes a second send of the same email impossible.
 */
export const email_send = pgTable(
  "email_send",
  {
    id: uuid("id").primaryKey(),
    idempotencyKey: text("idempotency_key").notNull(),
    campaignId: uuid("campaign_id"),
    flowId: uuid("flow_id"),
    flowEnrollmentId: uuid("flow_enrollment_id"),
    stepIndex: integer("step_index"),
    /** Null once the person is erased; email_hash stays. */
    recipientEmail: text("recipient_email"),
    emailHash: text("email_hash").notNull(),
    appUserId: uuid("app_user_id"),
    orgId: uuid("org_id"),
    messageClass: text("message_class").notNull(),
    topic: text("topic"),
    locale: text("locale").notNull(),
    subject: text("subject").notNull(),
    status: text("status").notNull().default("queued"),
    provider: text("provider"),
    providerMessageId: text("provider_message_id"),
    errorMessage: text("error_message"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: created(),
  },
  (t) => [
    unique("email_send_idempotency_key_unique").on(t.idempotencyKey),
    index("email_send_email_hash_sent_at_index").on(t.emailHash, t.sentAt.desc()),
    index("email_send_campaign_id_status_index")
      .on(t.campaignId, t.status)
      .where(sql`${t.campaignId} IS NOT NULL`),
    index("email_send_flow_id_created_at_index")
      .on(t.flowId, t.createdAt.desc())
      .where(sql`${t.flowId} IS NOT NULL`),
    index("email_send_provider_msg_id_index")
      .on(t.providerMessageId)
      .where(sql`${t.providerMessageId} IS NOT NULL`),
    index("email_send_recipient_email_lower_index")
      .using("btree", sql`lower(${t.recipientEmail})`)
      .where(sql`${t.recipientEmail} IS NOT NULL`),
    foreignKey({
      columns: [t.campaignId],
      foreignColumns: [email_campaign.id],
      name: "email_send_campaign_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.flowId],
      foreignColumns: [email_flow.id],
      name: "email_send_flow_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.flowEnrollmentId],
      foreignColumns: [email_flow_enrollment.id],
      name: "email_send_flow_enrollment_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.appUserId],
      foreignColumns: [app_user.id],
      name: "email_send_app_user_id_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "email_send_org_id_foreign",
    }).onDelete("set null"),
    check("email_send_message_class_check", sql`${t.messageClass} IN ${MESSAGE_CLASSES}`),
    check("email_send_topic_check", sql`${t.topic} IS NULL OR ${t.topic} IN ${TOPICS}`),
    check(
      "email_send_status_check",
      sql`${t.status} IN ('queued', 'sent', 'suppressed', 'failed', 'bounced', 'complained')`,
    ),
  ],
);
