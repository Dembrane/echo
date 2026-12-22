-- expand: when a two-step setup was finished. A nullable column, so the release before this
-- one runs against it. Added without a default so setups already there keep no date; safe to
-- run twice.
ALTER TABLE "auth_two_factor" ADD COLUMN IF NOT EXISTS "set_up_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "auth_two_factor" ALTER COLUMN "set_up_at" SET DEFAULT now();
