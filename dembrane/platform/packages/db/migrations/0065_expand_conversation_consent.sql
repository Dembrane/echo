-- Recording consent provenance stamped by the server at conversation initiate. Safe to run twice.
-- Nullable columns rewrite no rows; one statement avoids taking multiple locks on a hot table.
ALTER TABLE "conversation"
  ADD COLUMN IF NOT EXISTS "consent_accepted_at" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "consent_version" varchar(32),
  ADD COLUMN IF NOT EXISTS "consent_basis" varchar(32);
