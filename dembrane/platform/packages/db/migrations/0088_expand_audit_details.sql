-- expand: what a change of settings was and is. Old code writes and reads rows without it.
ALTER TABLE "audit_event" ADD COLUMN IF NOT EXISTS "details" jsonb;
