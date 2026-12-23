import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
// Circular on purpose: org and app_user live in the baseline file, and the foreign key
// callbacks run only after both modules have loaded.
import { app_user, org } from "./index";

// Better Auth's tables. A user's id is the id of their directus_users row, so every
// foreign key to directus_users keeps working until the contract phase moves them here.

export const auth_user = pgTable("auth_user", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  twoFactorEnabled: boolean("two_factor_enabled").default(false),
  // The last sign-in, which outlives the session: the access report reads it. Null for
  // people who have not signed in since the column was added and hold no session.
  lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auth_session = pgTable(
  "auth_session",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => auth_user.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    // The browser the dashboard signed in from: a random id it keeps in local storage.
    deviceId: text("device_id"),
    // True while the person has not yet chosen to replace their sessions on other browsers.
    // A held session signs nobody in.
    held: boolean("held").notNull().default(false),
    // When the session last made a request, to the nearest few minutes.
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    // When the person last did something: what the idle time-out measures. Background
    // requests do not move it. Null reads as createdAt.
    lastActiveAt: timestamp("last_active_at", { withTimezone: true }),
    // The Microsoft tenant the sign-in came through; null for every other way in.
    ssoTenantId: text("sso_tenant_id"),
    // When Microsoft or Google says the person last signed in there; the epoch when it did
    // not say. Null for a password or an emailed code, where createdAt says.
    authenticatedAt: timestamp("authenticated_at", { withTimezone: true }),
    // When a two-step code was accepted for this session (two-step.ts).
    secondStepAt: timestamp("second_step_at", { withTimezone: true }),
    // True when the provider's token said a second factor was used.
    providerSecondStep: boolean("provider_second_step").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("auth_session_user_id_index").on(t.userId)],
);

// One row each time someone signed in while the account was signed in on another browser:
// what we count per org to see how often an account is used in two places.
export const auth_sign_in_overlap = pgTable(
  "auth_sign_in_overlap",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => auth_user.id, { onDelete: "cascade" }),
    // The held session. Not a foreign key: the row outlives the session.
    sessionId: uuid("session_id").notNull(),
    deviceId: text("device_id"),
    otherSessions: integer("other_sessions").notNull(),
    otherDevices: integer("other_devices").notNull(),
    // When any of the other sessions last made a request.
    otherLastSeenAt: timestamp("other_last_seen_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Set when the person chose to sign in anyway; null when they turned back.
    replacedAt: timestamp("replaced_at", { withTimezone: true }),
  },
  (t) => [
    index("auth_sign_in_overlap_user_id_index").on(t.userId),
    index("auth_sign_in_overlap_session_id_index").on(t.sessionId),
  ],
);

export const auth_account = pgTable(
  "auth_account",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => auth_user.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    // Whether the latest sign-in through this provider used a second factor: what API keys
    // and agent access go by, which carry no sign-in of their own.
    providerSecondStep: boolean("provider_second_step").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("auth_account_user_id_index").on(t.userId)],
);

export const auth_verification = pgTable(
  "auth_verification",
  {
    id: uuid("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("auth_verification_identifier_index").on(t.identifier)],
);

export const auth_two_factor = pgTable(
  "auth_two_factor",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => auth_user.id, { onDelete: "cascade" }),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    /** When this person was shown recovery codes, or said they had them; null asks once. */
    codesShownAt: timestamp("codes_shown_at", { withTimezone: true }),
    /** When this setup was finished; null is from before the date was kept, so long ago. */
    setUpAt: timestamp("set_up_at", { withTimezone: true }).defaultNow(),
  },
  (t) => [index("auth_two_factor_user_id_index").on(t.userId)],
);

// How long an organisation lets its people stay signed in. Null means no limit of its own.
export const org_session_policy = pgTable(
  "org_session_policy",
  {
    org_id: uuid("org_id")
      .primaryKey()
      .references(() => org.id, { onDelete: "cascade" }),
    idle_minutes: integer("idle_minutes"),
    absolute_minutes: integer("absolute_minutes"),
    updated_by: uuid("updated_by").references(() => app_user.id, { onDelete: "set null" }),
    updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("org_session_policy_idle_minutes_check", sql`${t.idle_minutes} between 5 and 1440`),
    check(
      "org_session_policy_absolute_minutes_check",
      sql`${t.absolute_minutes} between 60 and 10080`,
    ),
  ],
);

// Whether an organisation requires two-step sign-in, and how often a member may put it off.
export const org_two_step_policy = pgTable(
  "org_two_step_policy",
  {
    org_id: uuid("org_id")
      .primaryKey()
      .references(() => org.id, { onDelete: "cascade" }),
    required: boolean("required").notNull().default(false),
    skips_allowed: integer("skips_allowed").notNull().default(2),
    // When it was last switched on; only skips taken since then count.
    required_since: timestamp("required_since", { withTimezone: true }),
    updated_by: uuid("updated_by").references(() => app_user.id, { onDelete: "set null" }),
    updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("org_two_step_policy_skips_check", sql`${t.skips_allowed} between 0 and 5`)],
);

// An admin's word that their provider asks for a second factor. One row per provider, so
// another kind of provider needs no change to the table.
export const org_two_step_provider = pgTable(
  "org_two_step_provider",
  {
    org_id: uuid("org_id")
      .notNull()
      .references(() => org.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    /** The tenant the word was about: it counts for no other. */
    tenant_id: text("tenant_id"),
    confirmed_by: uuid("confirmed_by").references(() => app_user.id, { onDelete: "set null" }),
    confirmed_at: timestamp("confirmed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.org_id, t.provider] })],
);

// One row per day a person put two-step off for an organisation.
export const org_two_step_skip = pgTable(
  "org_two_step_skip",
  {
    org_id: uuid("org_id")
      .notNull()
      .references(() => org.id, { onDelete: "cascade" }),
    user_id: uuid("user_id")
      .notNull()
      .references(() => auth_user.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    skipped_at: timestamp("skipped_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.org_id, t.user_id, t.day] }),
    index("org_two_step_skip_user_id_index").on(t.user_id),
  ],
);
