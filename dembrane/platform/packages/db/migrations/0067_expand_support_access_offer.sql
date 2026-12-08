-- Expand-only: until when a ticket's offer lets staff in. Safe to run twice.
ALTER TABLE "support_ticket" ADD COLUMN IF NOT EXISTS "support_access_until" timestamp with time zone;
