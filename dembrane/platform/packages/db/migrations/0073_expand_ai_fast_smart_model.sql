-- Analysis is split into two tiers: the fast model (popcorn, summaries and the other light
-- calls) and the smart model (chat and reports). An account that chose an analysis model keeps
-- it for both, which is what it ran before; one that never chose reads each tier as the
-- provider's first catalog model. ai_analysis_model is no longer read or written but stays: the
-- release before this one still reads it, so dropping it here would break a rollback. A later
-- contract migration drops it. Safe to run twice: the backfill only fills a tier still empty.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "org" ADD COLUMN IF NOT EXISTS "ai_fast_model" varchar(128);--> statement-breakpoint
ALTER TABLE "org" ADD COLUMN IF NOT EXISTS "ai_smart_model" varchar(128);--> statement-breakpoint
UPDATE "org" SET "ai_fast_model" = "ai_analysis_model" WHERE "ai_fast_model" IS NULL AND "ai_analysis_model" IS NOT NULL;--> statement-breakpoint
UPDATE "org" SET "ai_smart_model" = "ai_analysis_model" WHERE "ai_smart_model" IS NULL AND "ai_analysis_model" IS NOT NULL;
