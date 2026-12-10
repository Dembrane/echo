-- Staff members directory profile (job title, phone number, Cal.com booking link, bio)
-- and account_room_config.account_lead_user_id link for automatic Sales Data Room wiring.
-- Expand-only and safe to run twice.
CREATE TABLE IF NOT EXISTS "staff_member_profile" (
	"app_user_id" uuid PRIMARY KEY NOT NULL REFERENCES "public"."app_user"("id") ON DELETE cascade,
	"job_title" text,
	"phone_number" text,
	"cal_booking_url" text,
	"bio" text,
	"active_account_manager" boolean DEFAULT true NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_room_config" ADD COLUMN IF NOT EXISTS "account_lead_user_id" uuid REFERENCES "public"."app_user"("id") ON DELETE set null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_room_config_account_lead_user_id_index" ON "account_room_config" USING btree ("account_lead_user_id");
