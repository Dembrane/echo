-- gtm_touch: one email message or calendar meeting with people outside dembrane, as metadata
-- only: when it happened and the outside email domains on it. No subject, body, address or
-- name is stored. A reader posts these; the same message or meeting seen in several staff
-- mailboxes is one row (dedupe_key is a hash of its Message-ID or iCalUID).
-- Also: links between organisations found by researching public websites (llm_research),
-- each with the page it came from, and an organisation's website.
-- Expand-only: a new table, new nullable columns and wider checks. Safe to run twice.
CREATE TABLE IF NOT EXISTS "gtm_touch" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"external_domains" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gtm_touch_dedupe_key_unique" UNIQUE ("dedupe_key"),
	CONSTRAINT "gtm_touch_source_check" CHECK ("source" IN ('email', 'meeting')),
	CONSTRAINT "gtm_touch_domains_check" CHECK (cardinality("external_domains") BETWEEN 1 AND 8)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gtm_touch_occurred_at_idx" ON "gtm_touch" USING btree ("occurred_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gtm_touch_external_domains_idx" ON "gtm_touch" USING gin ("external_domains");

--> statement-breakpoint
ALTER TABLE "org" ADD COLUMN IF NOT EXISTS "website" text;
--> statement-breakpoint
ALTER TABLE "org_relation" ADD COLUMN IF NOT EXISTS "source_url" text;
--> statement-breakpoint
ALTER TABLE "org_relation" DROP CONSTRAINT IF EXISTS "org_relation_kind_check";
--> statement-breakpoint
ALTER TABLE "org_relation" ADD CONSTRAINT "org_relation_kind_check" CHECK ("relation_kind" IN ('introduced_by', 'peer_reference_cited', 'shared_dpia', 'co_delivered_with', 'association_hub_member', 'regional_consortium', 'client_of', 'partner_of', 'member_of', 'funded_by'));
--> statement-breakpoint
ALTER TABLE "org_relation" DROP CONSTRAINT IF EXISTS "org_relation_provenance_check";
--> statement-breakpoint
ALTER TABLE "org_relation" ADD CONSTRAINT "org_relation_provenance_check" CHECK ("provenance" IN ('staff_logged', 'attio_sync', 'notion_import', 'llm_research'));
