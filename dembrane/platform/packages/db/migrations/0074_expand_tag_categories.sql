-- Tag categories: a host can group a project's tags so participants answer one question per
-- group. Expand-only: a new table, a nullable column and a defaulted flag, all of which the
-- release before this one ignores. Conversations keep pointing at plain tags, so nothing is
-- converted when the switch goes on or off. Safe to run twice.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "project_tag_category" (
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
	"id" uuid PRIMARY KEY NOT NULL,
	"name" varchar(255) NOT NULL,
	"project_id" uuid NOT NULL,
	"sort" integer,
	"updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN IF NOT EXISTS "tag_categories_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_tag" ADD COLUMN IF NOT EXISTS "category_id" uuid;--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "project_tag_category" ADD CONSTRAINT "project_tag_category_project_id_foreign" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "project_tag_category_project_id_index" ON "project_tag_category" USING btree ("project_id");--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "project_tag" ADD CONSTRAINT "project_tag_category_id_foreign" FOREIGN KEY ("category_id") REFERENCES "public"."project_tag_category"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
