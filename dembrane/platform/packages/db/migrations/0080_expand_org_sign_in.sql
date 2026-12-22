-- Sign-in with an organisation's own identity provider: one connection per organisation, the
-- email domains it speaks for, and the tenant each session came through. New tables and one
-- nullable column: nothing reads them before this release. Safe to run twice.
CREATE TABLE IF NOT EXISTS "org_sso_connection" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"client_id" text NOT NULL,
	"client_secret_enc" text NOT NULL,
	"secret_last4" text NOT NULL,
	"secret_expires_on" date,
	"enforced" boolean DEFAULT false NOT NULL,
	"owners_keep_password" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'untested' NOT NULL,
	"last_error" text,
	"last_tested_at" timestamp with time zone,
	"last_tested_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "org_sso_connection_status_check" CHECK ("org_sso_connection"."status" in ('untested', 'ok', 'failed', 'secret_expired'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "org_sso_domain" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"domain" text NOT NULL,
	"token" text NOT NULL,
	"verified_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_sso_domain_org_id_domain_unique" UNIQUE("org_id","domain")
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_sso_connection" ADD CONSTRAINT "org_sso_connection_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_sso_connection" ADD CONSTRAINT "org_sso_connection_last_tested_by_foreign" FOREIGN KEY ("last_tested_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_sso_connection" ADD CONSTRAINT "org_sso_connection_created_by_foreign" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_sso_connection" ADD CONSTRAINT "org_sso_connection_updated_by_foreign" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_sso_domain" ADD CONSTRAINT "org_sso_domain_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org_sso_domain" ADD CONSTRAINT "org_sso_domain_created_by_foreign" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "org_sso_domain_verified_unique" ON "org_sso_domain" USING btree ("domain") WHERE "org_sso_domain"."verified_at" is not null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_sso_domain_domain_index" ON "org_sso_domain" USING btree ("domain");--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN IF NOT EXISTS "sso_tenant_id" text;
