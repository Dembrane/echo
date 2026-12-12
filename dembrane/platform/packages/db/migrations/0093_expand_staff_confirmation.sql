ALTER TABLE "auth_session" ADD COLUMN IF NOT EXISTS "staff_confirmed_at" timestamp with time zone;
