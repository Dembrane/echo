-- migrate: no-transaction, optional
-- expand: built without locking the tables, because conversations and chunks are written all day.
-- They make two questions cheap: a project's conversations, and whether any living row still names
-- an audio file. Without them the queries still answer, slower.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "conversation_project_id_index" ON "conversation" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "conversation_audio_name_index" ON "conversation" USING btree (regexp_replace(split_part(merged_audio_path, '?', 1), '^.*/', '')) WHERE "conversation"."merged_audio_path" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "conversation_chunk_audio_name_index" ON "conversation_chunk" USING btree (regexp_replace(split_part(path, '?', 1), '^.*/', '')) WHERE "conversation_chunk"."path" is not null;--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "audit_event_project_index" ON "audit_event" USING btree ("project_id","occurred_at");
