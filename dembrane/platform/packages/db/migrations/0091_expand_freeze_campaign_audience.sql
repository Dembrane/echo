ALTER TABLE "email_campaign" ADD COLUMN IF NOT EXISTS "audience_frozen_at" timestamp with time zone;
--> statement-breakpoint
-- The old sender wrote all recipients and the optional announcement in one
-- transaction. If either exists, retries must keep that audience.
UPDATE email_campaign c
SET audience_frozen_at = coalesce(c.started_at,c.completed_at,c.updated_at)
WHERE c.audience_frozen_at IS NULL AND (c.status='sent'
  OR c.linked_announcement_id IS NOT NULL
  OR EXISTS (SELECT 1 FROM email_send s WHERE s.campaign_id=c.id));
