-- expand: audio deletion after inactivity. New tables and an index, and destruction records may
-- also be of type audio. Old code writes and reads rows without any of it. Safe to run twice.
CREATE TABLE IF NOT EXISTS "audio_exemption" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"set_by" uuid,
	"set_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audio_inactivity_email" (
	"batch_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "audio_inactivity_email_pkey" PRIMARY KEY("batch_id","user_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audio_inactivity_notice" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"status" text NOT NULL,
	"last_activity_at" timestamp with time zone NOT NULL,
	"noticed_at" timestamp with time zone NOT NULL,
	"delete_on" date NOT NULL,
	"emailed_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "audio_inactivity_notice_status_check" CHECK ("audio_inactivity_notice"."status" in ('noticed', 'cancelled', 'deleting', 'deleted'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audio_keep" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"kept_by" uuid,
	"kept_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "destruction_record" DROP CONSTRAINT IF EXISTS "destruction_record_type_check";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "audio_inactivity_notice_open_unique" ON "audio_inactivity_notice" USING btree ("project_id") WHERE "audio_inactivity_notice"."status" in ('noticed', 'deleting');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audio_inactivity_notice_project_index" ON "audio_inactivity_notice" USING btree ("project_id","noticed_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audio_inactivity_notice_batch_index" ON "audio_inactivity_notice" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audio_inactivity_notice_status_index" ON "audio_inactivity_notice" USING btree ("status","delete_on");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_event_project_index" ON "audit_event" USING btree ("project_id","occurred_at");--> statement-breakpoint
ALTER TABLE "destruction_record" ADD CONSTRAINT "destruction_record_type_check" CHECK ("destruction_record"."object_type" in ('conversation', 'project', 'workspace', 'audio'));
