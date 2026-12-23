-- Whether a person has seen their recovery codes, and whether an organisation's test sign-in
-- carried a second step. New columns that are null or have a default, so no row is
-- rewritten. Safe to run twice.
ALTER TABLE "auth_two_factor" ADD COLUMN IF NOT EXISTS "codes_shown_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "org_sso_connection" ADD COLUMN IF NOT EXISTS "tested_second_step" boolean DEFAULT false NOT NULL;