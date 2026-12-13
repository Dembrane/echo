-- The authorisation matrix: which staff member holds which named staff policy, the quarterly
-- review that signs the whole picture off, and the company stack beside it (each system
-- dembrane works with and who holds what on it).
-- staff_policy_grant is what the API enforces. A staff member with any row here, revoked
-- ones included, holds exactly their rows that are neither revoked nor expired; one with no
-- row at all holds every policy, as every Administrator did before this table.
-- staff_access_review_cycle is evidence: insert-only, like account_signature. Its reviewer id
-- carries no foreign key, because one would refuse the deletion of a person who once signed
-- a review off and the row itself cannot be changed.
-- Expand-only: four new tables. Safe to run twice.
CREATE TABLE IF NOT EXISTS "staff_policy_grant" (
	"id" uuid PRIMARY KEY NOT NULL,
	"app_user_id" uuid NOT NULL REFERENCES "public"."app_user"("id") ON DELETE cascade,
	"policy" text NOT NULL,
	"granted_by" uuid REFERENCES "public"."app_user"("id") ON DELETE set null,
	"granted_by_email" text,
	"reason" text NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid REFERENCES "public"."app_user"("id") ON DELETE set null,
	"revoked_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "staff_policy_grant_active_unique" ON "staff_policy_grant" USING btree ("app_user_id","policy") WHERE "revoked_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_policy_grant_app_user_id_index" ON "staff_policy_grant" USING btree ("app_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff_access_review_cycle" (
	"id" uuid PRIMARY KEY NOT NULL,
	"quarter_label" text NOT NULL,
	"reviewer_app_user_id" uuid,
	"reviewer_email" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"snapshot_json" jsonb NOT NULL,
	"snapshot_sha256" text NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_access_review_cycle_completed_at_index" ON "staff_access_review_cycle" USING btree ("completed_at");
--> statement-breakpoint
DROP TRIGGER IF EXISTS "staff_access_review_cycle_insert_only" ON "staff_access_review_cycle";
--> statement-breakpoint
CREATE TRIGGER "staff_access_review_cycle_insert_only" BEFORE UPDATE OR DELETE ON "staff_access_review_cycle"
	FOR EACH ROW EXECUTE FUNCTION "account_refuse_change"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "staff_access_review_cycle_no_truncate" ON "staff_access_review_cycle";
--> statement-breakpoint
CREATE TRIGGER "staff_access_review_cycle_no_truncate" BEFORE TRUNCATE ON "staff_access_review_cycle"
	FOR EACH STATEMENT EXECUTE FUNCTION "account_refuse_change"();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "company_system" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"criticality" text DEFAULT 'standard' NOT NULL,
	"owner_email" text,
	"approver_email" text,
	"read_levels" text DEFAULT 'Read' NOT NULL,
	"write_levels" text DEFAULT 'Admin / Write' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"last_reviewed_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_system_slug_unique" UNIQUE("slug"),
	CONSTRAINT "company_system_category_check" CHECK ("category" IN ('product', 'engineering', 'communication', 'finance', 'sales_crm', 'security_isms', 'analytics', 'infrastructure')),
	CONSTRAINT "company_system_criticality_check" CHECK ("criticality" IN ('critical', 'high', 'standard')),
	CONSTRAINT "company_system_status_check" CHECK ("status" IN ('draft', 'verified', 'review_due'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "company_system_access" (
	"id" uuid PRIMARY KEY NOT NULL,
	"system_id" uuid NOT NULL REFERENCES "public"."company_system"("id") ON DELETE cascade,
	"person_name" text NOT NULL,
	"person_email" text NOT NULL,
	"staff_app_user_id" uuid REFERENCES "public"."app_user"("id") ON DELETE set null,
	"employment_status" text DEFAULT 'active' NOT NULL,
	"access_level" text NOT NULL,
	"can_read" boolean DEFAULT true NOT NULL,
	"can_write" boolean DEFAULT false NOT NULL,
	"can_admin" boolean DEFAULT false NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"approved_by_email" text,
	"approved_at" timestamp with time zone,
	"open_question" text,
	"needs_revocation" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_system_access_system_id_person_email_unique" UNIQUE("system_id","person_email"),
	CONSTRAINT "company_system_access_employment_status_check" CHECK ("employment_status" IN ('active', 'offboarded', 'contractor')),
	CONSTRAINT "company_system_access_source_check" CHECK ("source" IN ('live_sync', 'isms', 'manual', 'unknown'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_system_access_staff_app_user_id_index" ON "company_system_access" USING btree ("staff_app_user_id");
