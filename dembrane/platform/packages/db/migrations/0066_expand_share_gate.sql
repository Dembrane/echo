-- Expand-only migration for the pre-share organiser gate (Slice C). Safe to run twice.
-- Existing organisations with an account stage or a non-default name are treated as confirmed.
-- Existing projects stay unlocked (default false).
ALTER TABLE "org" ADD COLUMN IF NOT EXISTS "name_confirmed_at" timestamp with time zone;--> statement-breakpoint
UPDATE "org"
   SET "name_confirmed_at" = COALESCE("created_at", now())
 WHERE "name_confirmed_at" IS NULL
   AND ("account_stage" IS NOT NULL OR ("name" NOT LIKE '%''s Organisation' AND "name" <> 'My Organisation'));--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN IF NOT EXISTS "is_share_gate_pending" boolean DEFAULT false NOT NULL;
