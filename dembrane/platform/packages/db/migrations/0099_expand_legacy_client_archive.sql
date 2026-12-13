CREATE TABLE IF NOT EXISTS "account_archive_entry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"sha256" text NOT NULL,
	"org_id" uuid,
	"entity_key" text NOT NULL,
	"scope" text NOT NULL,
	"kind" text NOT NULL,
	"reference" text NOT NULL,
	"document_date" date NOT NULL,
	"batch_digest" text NOT NULL,
	"prepared_by" text NOT NULL,
	"staged_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_by" text,
	"published_at" timestamp with time zone,
	"withdrawn_by" text,
	"withdrawn_at" timestamp with time zone,
	"withdrawal_reason" text,
	CONSTRAINT "archive_scope" CHECK ("account_archive_entry"."scope" in ('organisation','workspaces')),
	CONSTRAINT "archive_kind" CHECK ("account_archive_entry"."kind" in ('agreement','dpa','order','annex','invoice','credit_note')),
	CONSTRAINT "archive_reference" CHECK ("account_archive_entry"."reference" ~ '^[A-Z0-9][A-Z0-9._/-]{0,63}$'),
	CONSTRAINT "archive_release" CHECK (("account_archive_entry"."published_at" is null and "account_archive_entry"."published_by" is null) or
    ("account_archive_entry"."published_at" is not null and "account_archive_entry"."published_at" >= "account_archive_entry"."staged_at"
      and "account_archive_entry"."published_by" is not null and "account_archive_entry"."published_by" <> "account_archive_entry"."prepared_by")),
	CONSTRAINT "archive_withdrawal" CHECK (("account_archive_entry"."withdrawn_at" is null and "account_archive_entry"."withdrawn_by" is null and "account_archive_entry"."withdrawal_reason" is null) or
    ("account_archive_entry"."withdrawn_at" is not null and "account_archive_entry"."withdrawn_at" >= coalesce("account_archive_entry"."published_at", "account_archive_entry"."staged_at") and
      "account_archive_entry"."withdrawn_by" is not null and "account_archive_entry"."withdrawal_reason" is not null and length("account_archive_entry"."withdrawal_reason") > 0))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_archive_original" (
	"sha256" text PRIMARY KEY NOT NULL,
	"object_id" uuid NOT NULL,
	"byte_count" integer NOT NULL,
	CONSTRAINT "account_archive_original_object_id_unique" UNIQUE("object_id"),
	CONSTRAINT "archive_original_hash" CHECK ("account_archive_original"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "archive_original_bytes" CHECK ("account_archive_original"."byte_count" > 0 and "account_archive_original"."byte_count" <= 26214400)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_archive_source" (
	"source_key" text PRIMARY KEY NOT NULL,
	"source_digest" text NOT NULL,
	"match_keys" text[] NOT NULL,
	"sha256" text NOT NULL,
	"pointer" jsonb NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "account_archive_workspace" (
	"entry_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"billing_account_id" uuid NOT NULL,
	CONSTRAINT "account_archive_workspace_entry_id_workspace_id_pk" PRIMARY KEY("entry_id","workspace_id")
);
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "account_archive_entry" ADD CONSTRAINT "account_archive_entry_sha256_account_archive_original_sha256_fk" FOREIGN KEY ("sha256") REFERENCES "public"."account_archive_original"("sha256") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "account_archive_entry" ADD CONSTRAINT "account_archive_entry_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "account_archive_source" ADD CONSTRAINT "account_archive_source_sha256_account_archive_original_sha256_fk" FOREIGN KEY ("sha256") REFERENCES "public"."account_archive_original"("sha256") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "account_archive_workspace" ADD CONSTRAINT "account_archive_workspace_entry_id_account_archive_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."account_archive_entry"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "account_archive_workspace" ADD CONSTRAINT "account_archive_workspace_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "archive_entry_org_date" ON "account_archive_entry" USING btree ("org_id","document_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "archive_entry_batch" ON "account_archive_entry" USING btree ("batch_digest");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "archive_active_original" ON "account_archive_entry" USING btree ("sha256") WHERE "account_archive_entry"."withdrawn_at" is null;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "archive_active_reference" ON "account_archive_entry" USING btree ("org_id","kind","reference") WHERE "account_archive_entry"."withdrawn_at" is null;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "archive_issued_number" ON "account_archive_entry" USING btree ("reference") WHERE "account_archive_entry"."kind" in ('invoice','credit_note') and "account_archive_entry"."withdrawn_at" is null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "archive_source_original" ON "account_archive_source" USING btree ("sha256");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "archive_workspace_entry" ON "account_archive_workspace" USING btree ("workspace_id","entry_id");
