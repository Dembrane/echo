-- expand: audio deletion after inactivity. New tables and nullable columns, and destruction
-- records may also be of type audio. Old code writes and reads rows without any of it. Safe to
-- run twice.
CREATE TABLE IF NOT EXISTS "audio_exemption" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"set_by" uuid,
	"set_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audio_inactivity_copy" (
	"notice_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"queued_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"message_id" text,
	"delivered_at" timestamp with time zone,
	"bounced_at" timestamp with time zone,
	CONSTRAINT "audio_inactivity_copy_pkey" PRIMARY KEY("notice_id","user_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audio_inactivity_file" (
	"conversation_id" uuid NOT NULL,
	"key" text NOT NULL,
	"notice_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"chunk_id" uuid,
	"recorded_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "audio_inactivity_file_pkey" PRIMARY KEY("conversation_id","key")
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
CREATE TABLE IF NOT EXISTS "audio_inactivity_state" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"since" date NOT NULL,
	"left_at" timestamp with time zone,
	CONSTRAINT "audio_inactivity_state_one_check" CHECK ("audio_inactivity_state"."id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audio_keep" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"kept_by" uuid,
	"kept_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "destruction_record" DROP CONSTRAINT IF EXISTS "destruction_record_type_check";--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN IF NOT EXISTS "audio_deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN IF NOT EXISTS "audio_deleted_seconds" real;--> statement-breakpoint
ALTER TABLE "conversation_chunk" ADD COLUMN IF NOT EXISTS "audio_deleted_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "audio_inactivity_copy" ADD CONSTRAINT "audio_inactivity_copy_notice_id_foreign" FOREIGN KEY ("notice_id") REFERENCES "public"."audio_inactivity_notice"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audio_inactivity_file_project_index" ON "audio_inactivity_file" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audio_inactivity_file_pending_index" ON "audio_inactivity_file" USING btree ("conversation_id") WHERE "audio_inactivity_file"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "audio_inactivity_notice_open_unique" ON "audio_inactivity_notice" USING btree ("project_id") WHERE "audio_inactivity_notice"."status" in ('noticed', 'deleting');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audio_inactivity_notice_project_index" ON "audio_inactivity_notice" USING btree ("project_id","noticed_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audio_inactivity_notice_org_index" ON "audio_inactivity_notice" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audio_inactivity_notice_status_index" ON "audio_inactivity_notice" USING btree ("status","id");--> statement-breakpoint
ALTER TABLE "destruction_record" ADD CONSTRAINT "destruction_record_type_check" CHECK ("destruction_record"."object_type" in ('conversation', 'project', 'workspace', 'audio'));