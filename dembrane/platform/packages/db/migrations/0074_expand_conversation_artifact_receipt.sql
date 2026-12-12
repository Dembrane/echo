-- migrate: no-transaction
-- Receipt payload on verified outcomes, one receipt per conversation, and the project's
-- receipt template. Safe to run twice. Nullable columns rewrite no rows.
ALTER TABLE "conversation_artifact" ADD COLUMN IF NOT EXISTS "receipt" jsonb;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN IF NOT EXISTS "receipt_template" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "conversation_artifact_receipt_key" ON "conversation_artifact" USING btree ("conversation_id") WHERE ((key)::text = 'receipt'::text);
