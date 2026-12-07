-- Session time-outs an organisation sets for its people, and when each session's owner last
-- did something. A new table and a nullable column, so no row is rewritten. Safe to run twice.
CREATE TABLE IF NOT EXISTS "org_session_policy" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"idle_minutes" integer,
	"absolute_minutes" integer,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_session_policy_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "org_session_policy_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "org_session_policy_idle_minutes_check" CHECK ("org_session_policy"."idle_minutes" between 5 and 1440),
	CONSTRAINT "org_session_policy_absolute_minutes_check" CHECK ("org_session_policy"."absolute_minutes" between 60 and 10080)
);--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN IF NOT EXISTS "last_active_at" timestamp with time zone;
