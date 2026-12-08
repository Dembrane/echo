-- Landscape gate columns and check constraints on conversation. Safe to run twice.
-- All eight columns are nullable with no default (no table rewrite); constraints are added
-- NOT VALID so the hot conversation table is not scanned under lock.
ALTER TABLE "conversation"
  ADD COLUMN IF NOT EXISTS "landscape_status" varchar(16),
  ADD COLUMN IF NOT EXISTS "landscape_review" varchar(16),
  ADD COLUMN IF NOT EXISTS "landscape_text" text,
  ADD COLUMN IF NOT EXISTS "landscape_text_hash" varchar(64),
  ADD COLUMN IF NOT EXISTS "landscape_consent_version" varchar(32),
  ADD COLUMN IF NOT EXISTS "landscape_decided_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "landscape_moderation" jsonb,
  ADD COLUMN IF NOT EXISTS "landscape_entered_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "conversation" ADD CONSTRAINT "conversation_landscape_status" CHECK ("conversation"."landscape_status" in ('pending', 'accepted', 'rejected')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "conversation" ADD CONSTRAINT "conversation_landscape_review" CHECK ("conversation"."landscape_review" in ('auto_approved', 'held', 'host_approved', 'host_rejected')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "conversation" ADD CONSTRAINT "conversation_landscape_entry" CHECK ("conversation"."landscape_entered_at" is null or (coalesce("conversation"."landscape_status", '') = 'accepted' and coalesce("conversation"."landscape_review", '') in ('auto_approved', 'host_approved') and "conversation"."landscape_text" is not null)) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
