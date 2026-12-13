-- Go-To-Market workflow foundation: org clustering & attribution, deal motion & timing,
-- resource editorial pipeline, partner enablement playbook, org_relation trust graph,
-- gtm_acquisition_cost ledger, and the 'gtm' automation workflow domain.
-- Expand-only: new tables and nullable or defaulted columns. Safe to run twice.

-- 1. org: GTM cluster & attribution columns + index
ALTER TABLE "org" ADD COLUMN IF NOT EXISTS "country_code" varchar(2);
--> statement-breakpoint
ALTER TABLE "org" ADD COLUMN IF NOT EXISTS "region" text;
--> statement-breakpoint
ALTER TABLE "org" ADD COLUMN IF NOT EXISTS "sector" text;
--> statement-breakpoint
ALTER TABLE "org" ADD COLUMN IF NOT EXISTS "acquisition_channel" text;
--> statement-breakpoint
ALTER TABLE "org" ADD COLUMN IF NOT EXISTS "attributed_partner_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "org" ADD CONSTRAINT "org_attributed_partner_id_foreign" FOREIGN KEY ("attributed_partner_id") REFERENCES "public"."org"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_gtm_cluster_idx" ON "org" USING btree ("country_code", "region", "sector");
--> statement-breakpoint

-- 2. account_deal: GTM motion, channel, timing & training attribution
ALTER TABLE "account_deal" ADD COLUMN IF NOT EXISTS "motion" text DEFAULT 'new_logo' NOT NULL;
--> statement-breakpoint
ALTER TABLE "account_deal" ADD COLUMN IF NOT EXISTS "acquisition_channel" text;
--> statement-breakpoint
ALTER TABLE "account_deal" ADD COLUMN IF NOT EXISTS "won_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "account_deal" ADD COLUMN IF NOT EXISTS "first_touch_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "account_deal" ADD COLUMN IF NOT EXISTS "attributed_training_session_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "account_deal" ADD CONSTRAINT "account_deal_motion_check" CHECK ("motion" IN ('new_logo', 'expansion', 'renewal'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "account_deal" ADD CONSTRAINT "account_deal_attributed_training_session_id_foreign" FOREIGN KEY ("attributed_training_session_id") REFERENCES "public"."training_session"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint

-- 3. resource_item: editorial pipeline & partner kit metadata
ALTER TABLE "resource_item" ADD COLUMN IF NOT EXISTS "asset_kind" text DEFAULT 'document' NOT NULL;
--> statement-breakpoint
ALTER TABLE "resource_item" ADD COLUMN IF NOT EXISTS "editorial_stage" text DEFAULT 'published' NOT NULL;
--> statement-breakpoint
ALTER TABLE "resource_item" ADD COLUMN IF NOT EXISTS "external_url" text;
--> statement-breakpoint
ALTER TABLE "resource_item" ADD COLUMN IF NOT EXISTS "partner_kit_eligible" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "resource_item" ADD CONSTRAINT "resource_item_asset_kind_check" CHECK ("asset_kind" IN ('document', 'video', 'article', 'deck', 'training_pack'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "resource_item" ADD CONSTRAINT "resource_item_editorial_stage_check" CHECK ("editorial_stage" IN ('idea', 'draft', 'review', 'published', 'distributed'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint

-- 4. partner_profile: default commission bps -> 0, enablement stage & financing model
ALTER TABLE "partner_profile" ALTER COLUMN "default_commission_bps" SET DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "partner_profile" ADD COLUMN IF NOT EXISTS "enablement_stage" text DEFAULT 'identified' NOT NULL;
--> statement-breakpoint
ALTER TABLE "partner_profile" ADD COLUMN IF NOT EXISTS "financing_model" text DEFAULT 'infra_split' NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "partner_profile" ADD CONSTRAINT "partner_profile_enablement_stage_check" CHECK ("enablement_stage" IN ('identified', 'signed', 'training', 'first_codelivery', 'repeatable'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "partner_profile" ADD CONSTRAINT "partner_profile_financing_model_check" CHECK ("financing_model" IN ('infra_split', 'free_training_grant', 'year1_referral', 'reseller_bundle'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint

-- 5. org_relation: peer/partner trust bridge graph
CREATE TABLE IF NOT EXISTS "org_relation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source_org_id" uuid NOT NULL REFERENCES "public"."org"("id") ON DELETE cascade,
	"target_org_id" uuid NOT NULL REFERENCES "public"."org"("id") ON DELETE cascade,
	"relation_kind" text NOT NULL,
	"intermediary_mode" text,
	"deal_id" uuid REFERENCES "public"."account_deal"("id") ON DELETE set null,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confidence" text DEFAULT 'verified' NOT NULL,
	"provenance" text DEFAULT 'staff_logged' NOT NULL,
	"notes" text,
	"created_by" uuid REFERENCES "public"."app_user"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_relation_no_self_link_check" CHECK ("source_org_id" <> "target_org_id"),
	CONSTRAINT "org_relation_kind_check" CHECK ("relation_kind" IN ('introduced_by', 'peer_reference_cited', 'shared_dpia', 'co_delivered_with', 'association_hub_member', 'regional_consortium')),
	CONSTRAINT "org_relation_intermediary_mode_check" CHECK ("intermediary_mode" IS NULL OR "intermediary_mode" IN ('direct_unmediated', 'passive_partner_bundle', 'agency_shielded_pdf', 'agency_co_delivered_handoff')),
	CONSTRAINT "org_relation_confidence_check" CHECK ("confidence" IN ('verified', 'reported')),
	CONSTRAINT "org_relation_provenance_check" CHECK ("provenance" IN ('staff_logged', 'attio_sync', 'notion_import'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_relation_target_occurred_idx" ON "org_relation" USING btree ("target_org_id", "occurred_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "org_relation_source_occurred_idx" ON "org_relation" USING btree ("source_org_id", "occurred_at");
--> statement-breakpoint

-- 6. gtm_acquisition_cost: monthly GTM spend ledger by channel & cluster
CREATE TABLE IF NOT EXISTS "gtm_acquisition_cost" (
	"id" uuid PRIMARY KEY NOT NULL,
	"period_month" date NOT NULL,
	"cost_category" text NOT NULL,
	"channel" text NOT NULL,
	"cluster" text,
	"training_session_id" uuid REFERENCES "public"."training_session"("id") ON DELETE set null,
	"partner_org_id" uuid REFERENCES "public"."org"("id") ON DELETE set null,
	"amount_cents" bigint NOT NULL,
	"currency" text DEFAULT 'EUR' NOT NULL,
	"hours_spent" real,
	"external_ref" text,
	"notes" text,
	"created_by" uuid REFERENCES "public"."app_user"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gtm_acquisition_cost_period_channel_idx" ON "gtm_acquisition_cost" USING btree ("period_month", "channel");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gtm_acquisition_cost_cluster_idx" ON "gtm_acquisition_cost" USING btree ("cluster");
--> statement-breakpoint

-- 7. automation_definition: allow 'gtm' workflow domain
ALTER TABLE "automation_definition" DROP CONSTRAINT IF EXISTS "automation_definition_workflow_domain_check";
--> statement-breakpoint
ALTER TABLE "automation_definition" ADD CONSTRAINT "automation_definition_workflow_domain_check" CHECK ("workflow_domain" IN ('support', 'sales', 'communications', 'renewals', 'accounting', 'analytics', 'access', 'gtm'));
