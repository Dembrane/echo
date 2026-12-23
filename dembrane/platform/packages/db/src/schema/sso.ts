import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
// Circular on purpose: org lives in the baseline file, and the foreign key callbacks run
// only after both modules have loaded.
import { app_user, org } from "./index";

// Sign-in with an organisation's own identity provider (Microsoft Entra ID).

const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updated = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/** One app registration per organisation. */
export const org_sso_connection = pgTable(
  "org_sso_connection",
  {
    orgId: uuid("org_id").primaryKey(),
    tenantId: text("tenant_id").notNull(),
    clientId: text("client_id").notNull(),
    /** Encrypted with AUTH_SECRET; never leaves the server. */
    clientSecretEnc: text("client_secret_enc").notNull(),
    secretLast4: text("secret_last4").notNull(),
    secretExpiresOn: date("secret_expires_on", { mode: "string" }),
    /** People on this organisation's verified domains may only sign in through it. */
    enforced: boolean("enforced").notNull().default(false),
    /** Owners with two-step verification keep their password, so a broken setup can be fixed. */
    ownersKeepPassword: boolean("owners_keep_password").notNull().default(true),
    status: text("status").notNull().default("untested"),
    lastError: text("last_error"),
    lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
    lastTestedBy: uuid("last_tested_by"),
    /** The token of that test said a second step was used. */
    testedSecondStep: boolean("tested_second_step").notNull().default(false),
    /**
     * When a token from this app registration first carried auth_time. From then on a
     * sign-in without it never counts as recent.
     */
    authTimeSeenAt: timestamp("auth_time_seen_at", { withTimezone: true }),
    createdAt: created(),
    /** When the tenant, client or secret last changed: a test older than this proves nothing. */
    updatedAt: updated(),
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
  },
  (t) => [
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "org_sso_connection_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.lastTestedBy],
      foreignColumns: [app_user.id],
      name: "org_sso_connection_last_tested_by_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.createdBy],
      foreignColumns: [app_user.id],
      name: "org_sso_connection_created_by_foreign",
    }).onDelete("set null"),
    foreignKey({
      columns: [t.updatedBy],
      foreignColumns: [app_user.id],
      name: "org_sso_connection_updated_by_foreign",
    }).onDelete("set null"),
    check(
      "org_sso_connection_status_check",
      sql`${t.status} in ('untested', 'ok', 'failed', 'secret_expired')`,
    ),
  ],
);

/** An email domain an organisation claims; it counts once its DNS record has been seen. */
export const org_sso_domain = pgTable(
  "org_sso_domain",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    /** Lower case, in its ASCII form. */
    domain: text("domain").notNull(),
    /** The value the DNS TXT record must carry. */
    token: text("token").notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    /** Until when the worker looks for the record on its own. */
    checkUntil: timestamp("check_until", { withTimezone: true }),
    /** When that ran out without the record, so the admin is told once. */
    checkStoppedAt: timestamp("check_stopped_at", { withTimezone: true }),
    createdBy: uuid("created_by"),
    createdAt: created(),
  },
  (t) => [
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "org_sso_domain_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.createdBy],
      foreignColumns: [app_user.id],
      name: "org_sso_domain_created_by_foreign",
    }).onDelete("set null"),
    unique("org_sso_domain_org_id_domain_unique").on(t.orgId, t.domain),
    // A verified domain belongs to one organisation.
    uniqueIndex("org_sso_domain_verified_unique")
      .on(t.domain)
      .where(sql`${t.verifiedAt} is not null`),
    index("org_sso_domain_domain_index").on(t.domain),
  ],
);

/**
 * A set-up under way: the row exists from the first domain until the admin finishes or stops,
 * so a connection without one is set up.
 */
export const org_sso_setup = pgTable(
  "org_sso_setup",
  {
    orgId: uuid("org_id").primaryKey(),
    /** The directory the app is to be registered in, confirmed with the first domain. */
    tenantId: text("tenant_id").notNull(),
    startedBy: uuid("started_by"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "org_sso_setup_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.startedBy],
      foreignColumns: [app_user.id],
      name: "org_sso_setup_started_by_foreign",
    }).onDelete("set null"),
  ],
);

/**
 * Lets someone without an account enter the app registration once. Only the token's hash is
 * kept, so the table cannot be used to open a link.
 */
export const org_sso_setup_link = pgTable(
  "org_sso_setup_link",
  {
    id: uuid("id").primaryKey(),
    orgId: uuid("org_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    createdBy: uuid("created_by"),
    createdAt: created(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      columns: [t.orgId],
      foreignColumns: [org.id],
      name: "org_sso_setup_link_org_id_foreign",
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.createdBy],
      foreignColumns: [app_user.id],
      name: "org_sso_setup_link_created_by_foreign",
    }).onDelete("set null"),
    unique("org_sso_setup_link_token_hash_unique").on(t.tokenHash),
    index("org_sso_setup_link_org_id_index").on(t.orgId),
  ],
);
