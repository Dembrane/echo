CREATE TABLE IF NOT EXISTS "resource_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"resource_type" text NOT NULL,
	"visibility" text DEFAULT 'room_member' NOT NULL,
	"org_id" uuid,
	"audiences" text[] DEFAULT '{}' NOT NULL,
	"compliance_frameworks" text[] DEFAULT '{}' NOT NULL,
	"owner_email" text NOT NULL,
	"contract_signable" boolean DEFAULT false NOT NULL,
	"default_in_room" boolean DEFAULT true NOT NULL,
	"publish_to_trust_page" boolean DEFAULT false NOT NULL,
	"public_section" text DEFAULT 'assessments' NOT NULL,
	"sort_order" integer DEFAULT 100 NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resource_item_slug_unique" UNIQUE("slug"),
	CONSTRAINT "resource_item_type_check" CHECK ("resource_type" in ('legal', 'assessment', 'checklist', 'security', 'commercial', 'template')),
	CONSTRAINT "resource_item_visibility_check" CHECK ("visibility" in ('public', 'room_member', 'org_specific', 'staff_only')),
	CONSTRAINT "resource_item_org_scope_check" CHECK (("visibility" <> 'org_specific') OR ("org_id" IS NOT NULL)),
	CONSTRAINT "resource_item_public_section_check" CHECK ("public_section" in ('legal', 'assessments', 'security', 'templates'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resource_draft" (
	"resource_id" uuid NOT NULL,
	"locale" text DEFAULT 'en' NOT NULL,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"body_markdown" text NOT NULL,
	"attachment_file_key" text,
	"attachment_mime" text,
	"attachment_name" text,
	"planned_version" text DEFAULT '1.0' NOT NULL,
	"planned_effective_date" date,
	"release_notes" text DEFAULT '' NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resource_draft_resource_id_locale_pk" PRIMARY KEY("resource_id","locale"),
	CONSTRAINT "resource_draft_locale_check" CHECK ("locale" in ('en', 'nl', 'de', 'fr'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resource_version" (
	"id" uuid PRIMARY KEY NOT NULL,
	"resource_id" uuid NOT NULL,
	"locale" text DEFAULT 'en' NOT NULL,
	"version" text NOT NULL,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"body_markdown" text NOT NULL,
	"rendered_html" text NOT NULL,
	"sha256" text NOT NULL,
	"attachment_file_key" text,
	"attachment_mime" text,
	"attachment_name" text,
	"effective_date" date,
	"release_notes" text DEFAULT '' NOT NULL,
	"published_by" uuid,
	"published_by_email" text,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"git_mirror_repo" text,
	"git_mirror_branch" text,
	"git_mirror_path" text,
	"git_commit_sha" text,
	"git_commit_message" text,
	CONSTRAINT "resource_version_resource_locale_version_unique" UNIQUE("resource_id","locale","version"),
	CONSTRAINT "resource_version_locale_check" CHECK ("locale" in ('en', 'nl', 'de', 'fr'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resource_active_pointer" (
	"resource_id" uuid NOT NULL,
	"locale" text NOT NULL,
	"current_version_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resource_active_pointer_resource_id_locale_pk" PRIMARY KEY("resource_id","locale"),
	CONSTRAINT "resource_active_pointer_locale_check" CHECK ("locale" in ('en', 'nl', 'de', 'fr'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_room_resource_override" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"resource_id" uuid NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"position" integer,
	"pinned_version_id" uuid,
	"audience_override" text[],
	"staff_note" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_room_resource_override_org_resource_unique" UNIQUE("org_id","resource_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_resource_share_link" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"resource_id" uuid NOT NULL,
	"pinned_version_id" uuid,
	"locale" text DEFAULT 'en' NOT NULL,
	"token_hash" text NOT NULL,
	"recipient_hint_email" text,
	"created_by" uuid,
	"created_by_email" text,
	"allow_download" boolean DEFAULT true NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"view_count" integer DEFAULT 0 NOT NULL,
	"last_viewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_resource_share_link_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_resource_open" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"resource_id" uuid,
	"document_id" uuid,
	"version_id" uuid,
	"viewer_user_id" uuid,
	"viewer_email" text NOT NULL,
	"viewer_name" text,
	"viewer_labels" text[] DEFAULT '{}' NOT NULL,
	"share_link_id" uuid,
	"open_count" integer DEFAULT 1 NOT NULL,
	"total_duration_seconds" integer DEFAULT 0 NOT NULL,
	"first_opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_opened_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_room_config" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"headline" text,
	"welcome_note" text,
	"deal_id" uuid,
	"show_compliance_strip" boolean DEFAULT true NOT NULL,
	"account_lead_name" text,
	"account_lead_email" text,
	"booking_url" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_compliance_record" ADD COLUMN IF NOT EXISTS "resource_id" uuid;
--> statement-breakpoint
ALTER TABLE "account_compliance_record" ADD COLUMN IF NOT EXISTS "pinned_version_id" uuid;
--> statement-breakpoint
ALTER TABLE "account_compliance_record" ADD COLUMN IF NOT EXISTS "pinned_sha256" text;
--> statement-breakpoint
ALTER TABLE "account_compliance_record" ADD COLUMN IF NOT EXISTS "pinned_git_commit_sha" text;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "resource_item" ADD CONSTRAINT "resource_item_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "resource_draft" ADD CONSTRAINT "resource_draft_resource_id_foreign" FOREIGN KEY ("resource_id") REFERENCES "public"."resource_item"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "resource_version" ADD CONSTRAINT "resource_version_resource_id_foreign" FOREIGN KEY ("resource_id") REFERENCES "public"."resource_item"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "resource_active_pointer" ADD CONSTRAINT "resource_active_pointer_resource_id_foreign" FOREIGN KEY ("resource_id") REFERENCES "public"."resource_item"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "resource_active_pointer" ADD CONSTRAINT "resource_active_pointer_current_version_id_foreign" FOREIGN KEY ("current_version_id") REFERENCES "public"."resource_version"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_room_resource_override" ADD CONSTRAINT "account_room_resource_override_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_room_resource_override" ADD CONSTRAINT "account_room_resource_override_resource_id_foreign" FOREIGN KEY ("resource_id") REFERENCES "public"."resource_item"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_room_resource_override" ADD CONSTRAINT "account_room_resource_override_pinned_version_id_foreign" FOREIGN KEY ("pinned_version_id") REFERENCES "public"."resource_version"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_resource_share_link" ADD CONSTRAINT "account_resource_share_link_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_resource_share_link" ADD CONSTRAINT "account_resource_share_link_resource_id_foreign" FOREIGN KEY ("resource_id") REFERENCES "public"."resource_item"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_resource_share_link" ADD CONSTRAINT "account_resource_share_link_pinned_version_id_foreign" FOREIGN KEY ("pinned_version_id") REFERENCES "public"."resource_version"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_resource_open" ADD CONSTRAINT "account_resource_open_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_resource_open" ADD CONSTRAINT "account_resource_open_resource_id_foreign" FOREIGN KEY ("resource_id") REFERENCES "public"."resource_item"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_resource_open" ADD CONSTRAINT "account_resource_open_document_id_foreign" FOREIGN KEY ("document_id") REFERENCES "public"."account_document"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_resource_open" ADD CONSTRAINT "account_resource_open_version_id_foreign" FOREIGN KEY ("version_id") REFERENCES "public"."resource_version"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_resource_open" ADD CONSTRAINT "account_resource_open_viewer_user_id_foreign" FOREIGN KEY ("viewer_user_id") REFERENCES "public"."app_user"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_resource_open" ADD CONSTRAINT "account_resource_open_share_link_id_foreign" FOREIGN KEY ("share_link_id") REFERENCES "public"."account_resource_share_link"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_room_config" ADD CONSTRAINT "account_room_config_org_id_foreign" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_room_config" ADD CONSTRAINT "account_room_config_deal_id_foreign" FOREIGN KEY ("deal_id") REFERENCES "public"."account_deal"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_compliance_record" ADD CONSTRAINT "account_compliance_record_resource_id_foreign" FOREIGN KEY ("resource_id") REFERENCES "public"."resource_item"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_compliance_record" ADD CONSTRAINT "account_compliance_record_pinned_version_id_foreign" FOREIGN KEY ("pinned_version_id") REFERENCES "public"."resource_version"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_item_visibility_index" ON "resource_item" USING btree ("visibility");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_item_org_id_index" ON "resource_item" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resource_version_resource_locale_published_index" ON "resource_version" USING btree ("resource_id","locale","published_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_room_resource_override_org_id_index" ON "account_room_resource_override" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_resource_share_link_org_id_index" ON "account_resource_share_link" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_resource_open_org_id_index" ON "account_resource_open" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_resource_open_resource_id_index" ON "account_resource_open" USING btree ("resource_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_resource_open_document_id_index" ON "account_resource_open" USING btree ("document_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_resource_open_last_opened_at_index" ON "account_resource_open" USING btree ("last_opened_at");
--> statement-breakpoint
DROP TRIGGER IF EXISTS "resource_version_insert_only" ON "resource_version";
--> statement-breakpoint
CREATE TRIGGER "resource_version_insert_only" BEFORE UPDATE OR DELETE ON "resource_version"
	FOR EACH ROW EXECUTE FUNCTION "account_refuse_change"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "resource_version_no_truncate" ON "resource_version";
--> statement-breakpoint
CREATE TRIGGER "resource_version_no_truncate" BEFORE TRUNCATE ON "resource_version"
	FOR EACH STATEMENT EXECUTE FUNCTION "account_refuse_change"();
