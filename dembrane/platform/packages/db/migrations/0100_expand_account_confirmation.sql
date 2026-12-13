SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN IF NOT EXISTS "account_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN IF NOT EXISTS "account_code_digest" text;--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN IF NOT EXISTS "account_code_expires_at" timestamp with time zone;
