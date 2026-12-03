-- Expand-only: who may offer support access on a ticket, and until when a ticket's offer lets staff in. Safe to run twice.
ALTER TABLE "workspace" ADD COLUMN IF NOT EXISTS "members_can_offer_support" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "support_ticket" ADD COLUMN IF NOT EXISTS "support_access_until" timestamp with time zone;
