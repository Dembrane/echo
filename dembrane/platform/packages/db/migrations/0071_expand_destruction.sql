-- Permanent deletion: destruction records and the two settings. New tables only: nothing reads
-- them before this release. Safe to run twice.
CREATE TABLE IF NOT EXISTS "destruction_record" (
	"id" uuid PRIMARY KEY NOT NULL,
	"batch_id" uuid NOT NULL,
	"parent_id" uuid,
	"org_id" uuid,
	"workspace_id" uuid,
	"object_type" text NOT NULL,
	"object_id" uuid NOT NULL,
	"aggregation_level" text NOT NULL,
	"status" text NOT NULL,
	"trigger" text NOT NULL,
	"requested_by" uuid,
	"requested_at" timestamp with time zone,
	"executor" text,
	"executed_by" uuid,
	"started_at" timestamp with time zone,
	"executed_at" timestamp with time zone,
	"backup_expires_at" timestamp with time zone,
	"metadata" json,
	CONSTRAINT "destruction_record_object_unique" UNIQUE("object_type","object_id"),
	CONSTRAINT "destruction_record_type_check" CHECK ("destruction_record"."object_type" in ('conversation', 'project', 'workspace')),
	CONSTRAINT "destruction_record_status_check" CHECK ("destruction_record"."status" in ('scheduled', 'destroying', 'destroyed'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "org_destruction_setting" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"grace_days" integer NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "org_destruction_setting_grace_check" CHECK ("org_destruction_setting"."grace_days" between 0 and 30)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_destruction_setting" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"metadata_mode" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "workspace_destruction_setting_mode_check" CHECK ("workspace_destruction_setting"."metadata_mode" in ('delete', 'anonymise', 'keep'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "destruction_record_workspace_index" ON "destruction_record" USING btree ("workspace_id","executed_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "destruction_record_org_index" ON "destruction_record" USING btree ("org_id","executed_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "destruction_record_batch_index" ON "destruction_record" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "destruction_record_parent_index" ON "destruction_record" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "destruction_record_status_index" ON "destruction_record" USING btree ("status");
