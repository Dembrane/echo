-- Existing tickets count as seen now, so no answer from before reads as unread; new ones start unseen.
DO $$ BEGIN
	IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'support_ticket' AND column_name = 'requester_seen_at') THEN
		ALTER TABLE "support_ticket" ADD COLUMN "requester_seen_at" timestamp with time zone;
		UPDATE "support_ticket" SET "requester_seen_at" = date_trunc('milliseconds', now());
	END IF;
END $$;
