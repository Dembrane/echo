-- Give existing rows a constant false default, without rewriting the project table.
-- Changing the default afterwards affects only newly inserted projects.
ALTER TABLE "project" ADD COLUMN IF NOT EXISTS "is_card_portal_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project" ALTER COLUMN "is_card_portal_enabled" SET DEFAULT true;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN IF NOT EXISTS "explore_card_positions" integer[];--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN IF NOT EXISTS "is_project_invite_enabled" boolean DEFAULT false NOT NULL;
