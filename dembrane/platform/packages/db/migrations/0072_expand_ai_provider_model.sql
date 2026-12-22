-- The model an account runs for each job on its default provider, and the model the policy chose
-- for each logged call. Nullable columns without a default and no backfill: an account that never
-- chose a model reads as the provider's first catalog model, which is what it ran before. No CHECK
-- on the ids: the catalog is configuration and the service validates against it. Safe to run twice.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "org" ADD COLUMN IF NOT EXISTS "ai_transcription_model" varchar(128);--> statement-breakpoint
ALTER TABLE "org" ADD COLUMN IF NOT EXISTS "ai_analysis_model" varchar(128);--> statement-breakpoint
ALTER TABLE "model_call" ADD COLUMN IF NOT EXISTS "routing_model" text;
