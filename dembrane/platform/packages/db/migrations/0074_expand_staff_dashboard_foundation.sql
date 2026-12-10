-- Staff dashboard foundation: saved views and custom fields, deals, partners, triage,
-- support labels and macros, training sessions, compliance records and shared workspaces.
-- Expand-only: new tables and nullable or defaulted columns. training_license.org_id now
-- sets null instead of cascading, so deleting an organisation keeps its people's licences.
-- Safe to run twice.
CREATE TABLE IF NOT EXISTS "training_attendance" (
	"app_user_id" uuid,
	"attended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"email" varchar(255),
	"id" uuid PRIMARY KEY NOT NULL,
	"license_id" uuid,
	"name" varchar(255),
	"notes" text,
	"org_id" uuid,
	"session_id" uuid NOT NULL,
	"status" varchar(64) DEFAULT 'registered' NOT NULL,
	"training_id" uuid,
	"updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "training_offering" (
	"active" boolean DEFAULT true NOT NULL,
	"coming_soon" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"description" text,
	"duration_minutes" integer DEFAULT 120 NOT NULL,
	"extra_participant_cents" integer,
	"format" varchar(64) DEFAULT 'remote' NOT NULL,
	"grants_license" boolean DEFAULT true NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"included_participants" integer DEFAULT 5 NOT NULL,
	"level" varchar(64) DEFAULT 'foundational' NOT NULL,
	"license_duration_days" integer DEFAULT 365 NOT NULL,
	"max_participants" integer,
	"name" varchar(255) NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"price_cents" integer DEFAULT 0 NOT NULL,
	"slug" varchar(64) NOT NULL,
	"syllabus" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "training_offering_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "training_session" (
	"capacity" integer,
	"created_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"ends_at" timestamp with time zone,
	"id" uuid PRIMARY KEY NOT NULL,
	"location" text,
	"meeting_url" text,
	"notes" text,
	"offering_id" uuid,
	"org_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"status" varchar(64) DEFAULT 'scheduled' NOT NULL,
	"timezone" varchar(64) DEFAULT 'Europe/Amsterdam' NOT NULL,
	"title" varchar(255) NOT NULL,
	"trainer_name" varchar(255),
	"trainer_user_id" uuid,
	"training_id" uuid,
	"updated_at" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_compliance_record" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"framework" text NOT NULL,
	"status" text DEFAULT 'not_started' NOT NULL,
	"document_id" uuid,
	"external_url" text,
	"owner_email" text,
	"effective_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"notes" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_deal" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'plan' NOT NULL,
	"stage" text DEFAULT 'prospect' NOT NULL,
	"owner_user_id" uuid,
	"expected_value_cents" integer,
	"expected_close_date" text,
	"partner_org_id" uuid,
	"lost_reason" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_room_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"deal_id" uuid,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"target_id" uuid,
	"external_url" text,
	"visible_to_client" boolean DEFAULT true NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"view_count" integer DEFAULT 0 NOT NULL,
	"last_viewed_at" timestamp with time zone,
	"last_viewed_by_email" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_room_view_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"room_item_id" uuid NOT NULL,
	"org_id" uuid,
	"viewer_email" text,
	"viewer_user_id" uuid,
	"duration_seconds" integer,
	"viewed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_shared_workspace" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_shared_workspace_workspace_id_unique" UNIQUE("workspace_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "partner_commission_entry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"partner_org_id" uuid NOT NULL,
	"client_org_id" uuid,
	"deal_id" uuid,
	"document_id" uuid,
	"description" text NOT NULL,
	"gross_cents" integer DEFAULT 0 NOT NULL,
	"rate_bps" integer DEFAULT 1500 NOT NULL,
	"commission_cents" integer DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'EUR' NOT NULL,
	"status" text DEFAULT 'accrued' NOT NULL,
	"payout_reference" text,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "partner_profile" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"tier" text DEFAULT 'registered' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"agreement_signed_at" timestamp with time zone,
	"default_commission_bps" integer DEFAULT 1500 NOT NULL,
	"referral_code" text,
	"partner_manager_user_id" uuid,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_profile_referral_code_unique" UNIQUE("referral_code")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "partner_referral" (
	"id" uuid PRIMARY KEY NOT NULL,
	"partner_org_id" uuid NOT NULL,
	"client_org_id" uuid,
	"client_org_name" text,
	"deal_id" uuid,
	"kind" text DEFAULT 'referral' NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff_proposal" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source" text DEFAULT 'sam' NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"org_id" uuid,
	"deal_id" uuid,
	"person_email" text,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff_triage_state" (
	"item_kind" text NOT NULL,
	"item_id" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"snoozed_until" timestamp with time zone,
	"assigned_staff_user_id" uuid,
	"linked_ticket_id" uuid,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_triage_state_item_kind_item_id_pk" PRIMARY KEY("item_kind","item_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "support_label" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"color" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_label_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "support_macro" (
	"id" uuid PRIMARY KEY NOT NULL,
	"shortcut" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"visibility" text DEFAULT 'public' NOT NULL,
	"set_category" text,
	"set_priority" text,
	"set_status" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_macro_shortcut_unique" UNIQUE("shortcut")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "support_ticket_label" (
	"ticket_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	CONSTRAINT "support_ticket_label_ticket_id_label_id_pk" PRIMARY KEY("ticket_id","label_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff_field_def" (
	"id" uuid PRIMARY KEY NOT NULL,
	"object_key" text NOT NULL,
	"slug" text NOT NULL,
	"label" text NOT NULL,
	"field_type" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"legacy_source" text,
	"legacy_property_name" text,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff_field_value" (
	"field_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"value" jsonb,
	"external_ref" jsonb,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_field_value_field_id_entity_id_pk" PRIMARY KEY("field_id","entity_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "staff_saved_view" (
	"id" uuid PRIMARY KEY NOT NULL,
	"object_key" text NOT NULL,
	"name" text NOT NULL,
	"owner_staff_user_id" uuid,
	"is_shared" boolean DEFAULT false NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"layout" text DEFAULT 'table' NOT NULL,
	"state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "training_license" DROP CONSTRAINT IF EXISTS "training_license_org_id_foreign";
--> statement-breakpoint
ALTER TABLE "training_license" ADD CONSTRAINT "training_license_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "model_response_feedback" ADD COLUMN IF NOT EXISTS "reviewed_by" uuid;
--> statement-breakpoint
ALTER TABLE "model_response_feedback" ADD COLUMN IF NOT EXISTS "triage_status" varchar(32) DEFAULT 'untriaged' NOT NULL;
--> statement-breakpoint
ALTER TABLE "model_response_feedback" ADD COLUMN IF NOT EXISTS "linked_ticket_id" uuid;
--> statement-breakpoint
ALTER TABLE "training_license" ADD COLUMN IF NOT EXISTS "certificate_code" varchar(64);
--> statement-breakpoint
ALTER TABLE "training_license" ADD COLUMN IF NOT EXISTS "revoked_reason" text;
--> statement-breakpoint
ALTER TABLE "account_document" ADD COLUMN IF NOT EXISTS "deal_id" uuid;
--> statement-breakpoint
ALTER TABLE "support_ticket" ADD COLUMN IF NOT EXISTS "priority" text DEFAULT 'normal' NOT NULL;
--> statement-breakpoint
ALTER TABLE "support_ticket" ADD COLUMN IF NOT EXISTS "snoozed_until" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "support_ticket" ADD COLUMN IF NOT EXISTS "sla_due_at" timestamp with time zone;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "training_attendance" ADD CONSTRAINT "training_attendance_app_user_id_foreign" FOREIGN KEY ("app_user_id") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "training_attendance" ADD CONSTRAINT "training_attendance_license_id_foreign" FOREIGN KEY ("license_id") REFERENCES "public"."training_license"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "training_attendance" ADD CONSTRAINT "training_attendance_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "training_attendance" ADD CONSTRAINT "training_attendance_session_id_foreign" FOREIGN KEY ("session_id") REFERENCES "public"."training_session"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "training_attendance" ADD CONSTRAINT "training_attendance_training_id_foreign" FOREIGN KEY ("training_id") REFERENCES "public"."training"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "training_session" ADD CONSTRAINT "training_session_offering_id_foreign" FOREIGN KEY ("offering_id") REFERENCES "public"."training_offering"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "training_session" ADD CONSTRAINT "training_session_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "training_session" ADD CONSTRAINT "training_session_training_id_foreign" FOREIGN KEY ("training_id") REFERENCES "public"."training"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "account_compliance_record" ADD CONSTRAINT "account_compliance_record_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "account_compliance_record" ADD CONSTRAINT "account_compliance_record_document_id_foreign" FOREIGN KEY ("document_id") REFERENCES "public"."account_document"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "account_deal" ADD CONSTRAINT "account_deal_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "account_deal" ADD CONSTRAINT "account_deal_partner_org_id_foreign" FOREIGN KEY ("partner_org_id") REFERENCES "public"."org"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "account_room_item" ADD CONSTRAINT "account_room_item_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "account_room_item" ADD CONSTRAINT "account_room_item_deal_id_foreign" FOREIGN KEY ("deal_id") REFERENCES "public"."account_deal"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "account_room_view_event" ADD CONSTRAINT "account_room_view_event_room_item_id_foreign" FOREIGN KEY ("room_item_id") REFERENCES "public"."account_room_item"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "account_shared_workspace" ADD CONSTRAINT "account_shared_workspace_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "account_shared_workspace" ADD CONSTRAINT "account_shared_workspace_workspace_id_foreign" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "partner_commission_entry" ADD CONSTRAINT "partner_commission_entry_partner_org_id_org_id_fk" FOREIGN KEY ("partner_org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "partner_commission_entry" ADD CONSTRAINT "partner_commission_entry_client_org_id_org_id_fk" FOREIGN KEY ("client_org_id") REFERENCES "public"."org"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "partner_profile" ADD CONSTRAINT "partner_profile_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "partner_referral" ADD CONSTRAINT "partner_referral_partner_org_id_org_id_fk" FOREIGN KEY ("partner_org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "partner_referral" ADD CONSTRAINT "partner_referral_client_org_id_org_id_fk" FOREIGN KEY ("client_org_id") REFERENCES "public"."org"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "support_ticket_label" ADD CONSTRAINT "support_ticket_label_ticket_id_foreign" FOREIGN KEY ("ticket_id") REFERENCES "public"."support_ticket"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "support_ticket_label" ADD CONSTRAINT "support_ticket_label_label_id_foreign" FOREIGN KEY ("label_id") REFERENCES "public"."support_label"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "staff_field_value" ADD CONSTRAINT "staff_field_value_field_id_staff_field_def_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."staff_field_def"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_attendance_session_id_index" ON "training_attendance" USING btree ("session_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_attendance_app_user_id_index" ON "training_attendance" USING btree ("app_user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_session_starts_at_index" ON "training_session" USING btree ("starts_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_session_training_id_index" ON "training_session" USING btree ("training_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_compliance_record_org_id_index" ON "account_compliance_record" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_deal_org_id_index" ON "account_deal" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_deal_stage_index" ON "account_deal" USING btree ("stage");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_deal_partner_org_id_index" ON "account_deal" USING btree ("partner_org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_room_item_org_id_index" ON "account_room_item" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_room_item_deal_id_index" ON "account_room_item" USING btree ("deal_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_room_view_event_room_item_id_index" ON "account_room_view_event" USING btree ("room_item_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_room_view_event_org_id_index" ON "account_room_view_event" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "partner_commission_entry_partner_org_id_index" ON "partner_commission_entry" USING btree ("partner_org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "partner_referral_partner_org_id_index" ON "partner_referral" USING btree ("partner_org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_proposal_status_created_at_index" ON "staff_proposal" USING btree ("status","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_ticket_label_label_id_index" ON "support_ticket_label" USING btree ("label_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "staff_field_def_object_key_slug_unique" ON "staff_field_def" USING btree ("object_key","slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_field_value_entity_id_index" ON "staff_field_value" USING btree ("entity_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_saved_view_object_key_is_shared_index" ON "staff_saved_view" USING btree ("object_key","is_shared");
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "account_document" ADD CONSTRAINT "account_document_deal_id_foreign" FOREIGN KEY ("deal_id") REFERENCES "public"."account_deal"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_document_deal_id_index" ON "account_document" USING btree ("deal_id");
