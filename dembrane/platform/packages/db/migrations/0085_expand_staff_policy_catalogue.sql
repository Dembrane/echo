CREATE TABLE IF NOT EXISTS "staff_policy" (
	"name" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO "staff_policy" ("name") VALUES
  ('staff:billing'), ('staff:set_tier'), ('staff:workspaces'), ('staff:support_join'), ('staff:training'),
  ('staff:feedback'), ('staff:support'), ('staff:support_open'), ('staff:accounts'), ('staff:resources_publish'),
  ('staff:announcements'), ('staff:communications_send'), ('staff:privacy'), ('staff:webhooks'), ('staff:gtm_ingest'),
  ('staff:partners'), ('staff:audit'), ('staff:automations'), ('staff:automations_run'), ('staff:grant')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Preserve retired names already in the immutable audit history. Only the application's
-- current allowlist can give a name any effect.
INSERT INTO "staff_policy" ("name") SELECT DISTINCT "policy" FROM "staff_policy_grant"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "staff_policy_grant" ADD CONSTRAINT "staff_policy_grant_policy_staff_policy_name_fk" FOREIGN KEY ("policy") REFERENCES "public"."staff_policy"("name") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- Older translations could include notes that have since been erased.
UPDATE "support_ticket" SET "context" = "context" - 'staff_translation'
WHERE "context" ? 'staff_translation';
