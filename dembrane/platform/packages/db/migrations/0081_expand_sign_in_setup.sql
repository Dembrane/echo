-- Setting up Microsoft sign-in as its own flow: the set-up under way, the link that lets
-- someone without an account enter the app registration, and how long a domain's DNS record
-- is looked for. New tables and nullable columns: nothing reads them before this release.
-- Safe to run twice.
CREATE TABLE IF NOT EXISTS "org_sso_setup" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"started_by" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "org_sso_setup_link" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "org_sso_setup_link_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "org_sso_domain" ADD COLUMN IF NOT EXISTS "check_until" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "org_sso_domain" ADD COLUMN IF NOT EXISTS "check_stopped_at" timestamp with time zone;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_sso_setup" ADD CONSTRAINT "org_sso_setup_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_sso_setup" ADD CONSTRAINT "org_sso_setup_started_by_foreign" FOREIGN KEY ("started_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_sso_setup_link" ADD CONSTRAINT "org_sso_setup_link_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_sso_setup_link" ADD CONSTRAINT "org_sso_setup_link_created_by_foreign" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_sso_setup_link_org_id_index" ON "org_sso_setup_link" USING btree ("org_id");
