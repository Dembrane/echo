-- The previous release writes through account_ticket and never bumps version; its rows start at 0.
ALTER TABLE "support_ticket" ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_ticket_requester_user_id_index" ON "support_ticket" USING btree ("requester_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_ticket_workspace_id_index" ON "support_ticket" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_ticket_assignee_user_id_index" ON "support_ticket" USING btree ("assignee_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_ticket_status_updated_at_index" ON "support_ticket" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_ticket_updated_at_index" ON "support_ticket" USING btree ("updated_at","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_ticket_created_at_index" ON "support_ticket" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_ticket_resolved_at_index" ON "support_ticket" USING btree ("resolved_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_ticket_first_response_at_index" ON "support_ticket" USING btree ("first_response_at");
