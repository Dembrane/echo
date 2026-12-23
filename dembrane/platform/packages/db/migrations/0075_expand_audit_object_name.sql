-- The name of an entry's object, written with the entry for an organisation's own items.
-- Adds one nullable column. Safe to run twice.
ALTER TABLE "audit_event" ADD COLUMN IF NOT EXISTS "object_name" text;
