-- Existing tickets count as forwarded, and so does any insert that does not ask to wait.
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'support_ticket' AND column_name = 'forwarded_at') THEN
		ALTER TABLE "support_ticket" ADD COLUMN "forwarded_at" timestamp with time zone DEFAULT now();
		UPDATE "support_ticket" SET "forwarded_at" = "created_at";
	END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_ticket_unforwarded_index" ON "support_ticket" USING btree ("created_at") WHERE "support_ticket"."forwarded_at" is null;
