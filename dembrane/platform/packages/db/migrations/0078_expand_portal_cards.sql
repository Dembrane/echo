-- migrate: no-transaction
-- No backfill on a live conversation. Replays use the same project and reply keys.
CREATE TABLE IF NOT EXISTS "project_card_image" (
	"project_id" uuid NOT NULL CONSTRAINT "project_card_image_project_foreign" REFERENCES "public"."project"("id") ON DELETE CASCADE,
	"id" uuid NOT NULL,
	"content" text NOT NULL,
	CONSTRAINT "project_card_image_project_id_id_pk" PRIMARY KEY("project_id","id")
);
--> statement-breakpoint
ALTER TABLE "conversation_reply" ADD COLUMN IF NOT EXISTS "explore_card_id" uuid;--> statement-breakpoint
ALTER TABLE "conversation_reply" ADD COLUMN IF NOT EXISTS "explore_round" integer;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN IF NOT EXISTS "portal_card_settings" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "conversation_reply_explore_slot" ON "conversation_reply" USING btree ("conversation_id","explore_card_id","explore_round") WHERE "conversation_reply"."explore_card_id" is not null;
