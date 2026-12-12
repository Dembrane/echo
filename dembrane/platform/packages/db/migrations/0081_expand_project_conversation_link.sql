-- Expand: live read-only shortcuts linking a single canonical conversation (such as an
-- internal dembrane sales recording) into a project in another workspace (such as a
-- client's shared workspace) without duplicating audio/transcripts or exposing sibling
-- recordings in the source project.
CREATE TABLE IF NOT EXISTS "project_conversation_link" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"linked_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_conversation_link_project_conversation_unique" UNIQUE("project_id", "conversation_id"),
	CONSTRAINT "project_conversation_link_project_id_foreign" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "project_conversation_link_conversation_id_foreign" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "project_conversation_link_linked_by_foreign" FOREIGN KEY ("linked_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "project_conversation_link_project_id_index" ON "project_conversation_link" USING btree ("project_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "project_conversation_link_conversation_id_index" ON "project_conversation_link" USING btree ("conversation_id");
