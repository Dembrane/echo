-- Code-first staff automations and hashed staff API keys.
-- automation_definition has one row per automation defined in code
-- (packages/staff/src/automations): the code owns the name, steps, input schema, source file
-- and hash; staff own enabled, schedule_override and timezone. automation_run is the run
-- history and automation_step_run the per-step trace a retry resumes from. staff_api_key
-- stores the SHA-256 of a key and its display prefix, never the key.
-- Expand-only: four new tables. Safe to run twice.
CREATE TABLE IF NOT EXISTS "automation_definition" (
	"slug" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"workflow_domain" text NOT NULL,
	"trigger_kind" text NOT NULL,
	"event_name" text,
	"default_schedule" text,
	"schedule_override" text,
	"timezone" text DEFAULT 'Europe/Amsterdam' NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"steps_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"input_schema_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_file" text NOT NULL,
	"code_hash" text NOT NULL,
	"run_count" integer DEFAULT 0 NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_status" text,
	"next_run_at" timestamp with time zone,
	"updated_by" uuid,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_definition_workflow_domain_check" CHECK ("workflow_domain" IN ('support', 'sales', 'communications', 'renewals', 'accounting', 'analytics', 'access')),
	CONSTRAINT "automation_definition_trigger_kind_check" CHECK ("trigger_kind" IN ('schedule', 'event', 'manual'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_definition_workflow_domain_index" ON "automation_definition" USING btree ("workflow_domain");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_definition_due_index" ON "automation_definition" USING btree ("next_run_at") WHERE "enabled" = true AND "next_run_at" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "automation_run" (
	"id" uuid PRIMARY KEY NOT NULL,
	"automation_slug" text NOT NULL REFERENCES "public"."automation_definition"("slug") ON DELETE cascade,
	"trigger_kind" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"dry_run" boolean DEFAULT false NOT NULL,
	"idempotency_key" text,
	"actor_user_id" uuid,
	"parent_run_id" uuid REFERENCES "public"."automation_run"("id") ON DELETE set null,
	"resume_from_step_index" integer,
	"code_hash" text NOT NULL,
	"input_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"output_json" jsonb,
	"error_message" text,
	"duration_ms" integer,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_run_trigger_kind_check" CHECK ("trigger_kind" IN ('schedule', 'event', 'manual', 'dry_run', 'retry')),
	CONSTRAINT "automation_run_status_check" CHECK ("status" IN ('queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "automation_run_idempotency_key_unique" ON "automation_run" USING btree ("automation_slug","idempotency_key") WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "automation_run_one_live_unique" ON "automation_run" USING btree ("automation_slug") WHERE "dry_run" = false AND "status" IN ('queued', 'running');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_run_slug_created_at_index" ON "automation_run" USING btree ("automation_slug","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_run_created_at_index" ON "automation_run" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "automation_run_parent_run_id_index" ON "automation_run" USING btree ("parent_run_id") WHERE "parent_run_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "automation_step_run" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL REFERENCES "public"."automation_run"("id") ON DELETE cascade,
	"step_index" integer NOT NULL,
	"step_key" text NOT NULL,
	"step_label" text NOT NULL,
	"step_kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"input_json" jsonb,
	"output_json" jsonb,
	"logs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error_message" text,
	"attempt" integer DEFAULT 1 NOT NULL,
	"duration_ms" integer,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	CONSTRAINT "automation_step_run_run_id_step_index_unique" UNIQUE("run_id","step_index"),
	CONSTRAINT "automation_step_run_status_check" CHECK ("status" IN ('pending', 'running', 'succeeded', 'failed', 'skipped', 'reused', 'waiting'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff_api_key" (
	"id" uuid PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"token_prefix" text NOT NULL,
	"token_hash" text NOT NULL,
	"principal_user_id" uuid NOT NULL REFERENCES "public"."auth_user"("id") ON DELETE cascade,
	"scopes" text[] NOT NULL,
	"created_by" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_api_key_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "staff_api_key_scopes_check" CHECK (cardinality("scopes") > 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_api_key_principal_user_id_index" ON "staff_api_key" USING btree ("principal_user_id");
