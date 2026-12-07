-- Whether an organisation's app registration has been seen to send auth_time, after which a
-- sign-in without it is no longer taken as recent. One nullable column: connections from
-- before this release read as before. Safe to run twice.
ALTER TABLE "org_sso_connection" ADD COLUMN IF NOT EXISTS "auth_time_seen_at" timestamp with time zone;
