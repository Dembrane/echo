-- Organisations can require two-step sign-in: the policy, an admin's confirmation that their
-- provider asks for a second factor, the days members put it off, and how each session
-- passed it. New tables and new columns with defaults, so no row is rewritten. Safe to run
-- twice.
CREATE TABLE IF NOT EXISTS "org_two_step_policy" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"skips_allowed" integer DEFAULT 2 NOT NULL,
	"required_since" timestamp with time zone,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_two_step_policy_skips_check" CHECK ("org_two_step_policy"."skips_allowed" between 0 and 5),
	CONSTRAINT "org_two_step_policy_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "org_two_step_policy_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "org_two_step_provider" (
	"org_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"confirmed_by" uuid,
	"confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_two_step_provider_org_id_provider_pk" PRIMARY KEY("org_id","provider"),
	CONSTRAINT "org_two_step_provider_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "org_two_step_provider_confirmed_by_app_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "org_two_step_skip" (
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"skipped_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_two_step_skip_org_id_user_id_day_pk" PRIMARY KEY("org_id","user_id","day"),
	CONSTRAINT "org_two_step_skip_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "org_two_step_skip_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action
);--> statement-breakpoint
ALTER TABLE "auth_account" ADD COLUMN IF NOT EXISTS "provider_second_step" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN IF NOT EXISTS "second_step_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN IF NOT EXISTS "provider_second_step" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_two_step_skip_user_id_index" ON "org_two_step_skip" USING btree ("user_id");
