-- Rolling back past this migration: first confirm org_custom_role is empty, or remove the
-- memberships that point at a role. The release before this one ignores custom_role_id and
-- reads only `role`. A role that covers everything an observer or billing may do is stored
-- as that, so its holders narrow; any other holder is stored as member or external and
-- widens to it. The same holds on old pods during a rolling deploy.
--
-- An organisation's own roles, who granted each membership and when, and the last sign-in:
-- what custom roles and the access report read. A new table and nullable columns only, so
-- the release before this one runs against it. Safe to run twice.
CREATE TABLE IF NOT EXISTS "org_custom_role" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"policies" json DEFAULT '[]'::json NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "org_membership" ADD COLUMN IF NOT EXISTS "granted_by" uuid;
--> statement-breakpoint
ALTER TABLE "org_membership" ADD COLUMN IF NOT EXISTS "granted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "workspace_membership" ADD COLUMN IF NOT EXISTS "custom_role_id" uuid;
--> statement-breakpoint
ALTER TABLE "workspace_membership" ADD COLUMN IF NOT EXISTS "custom_role_standing" text;
--> statement-breakpoint
ALTER TABLE "workspace_membership" ADD COLUMN IF NOT EXISTS "granted_by" uuid;
--> statement-breakpoint
ALTER TABLE "workspace_membership" ADD COLUMN IF NOT EXISTS "granted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "auth_user" ADD COLUMN IF NOT EXISTS "last_sign_in_at" timestamp with time zone;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_custom_role" ADD CONSTRAINT "org_custom_role_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_custom_role" ADD CONSTRAINT "org_custom_role_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_custom_role_org_id_index" ON "org_custom_role" USING btree ("org_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "org_custom_role_live_name_unique" ON "org_custom_role" USING btree ("org_id",lower("name")) WHERE "org_custom_role"."deleted_at" is null;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_membership" ADD CONSTRAINT "org_membership_granted_by_foreign" FOREIGN KEY ("granted_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "workspace_membership" ADD CONSTRAINT "workspace_membership_custom_role_id_foreign" FOREIGN KEY ("custom_role_id") REFERENCES "public"."org_custom_role"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "workspace_membership" ADD CONSTRAINT "workspace_membership_granted_by_foreign" FOREIGN KEY ("granted_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_membership_custom_role_id_index" ON "workspace_membership" USING btree ("custom_role_id");
