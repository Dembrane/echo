-- Abridgements retain passage numbers. The timeline belongs to the source conversation.
CREATE TABLE IF NOT EXISTS "conversation_abridgement" (
	"id" uuid PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL CONSTRAINT "conversation_abridgement_conversation_fk" REFERENCES "public"."conversation"("id") ON DELETE CASCADE,
	"source_key" text NOT NULL,
	"passages" integer[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "conversation_flow_event" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL CONSTRAINT "conversation_flow_event_conversation_fk" REFERENCES "public"."conversation"("id") ON DELETE CASCADE,
	"occurred_at" timestamp with time zone NOT NULL,
	"payload" jsonb NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "conversation_abridgement_conversation_key" ON "conversation_abridgement" USING btree ("conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "conversation_flow_event_once" ON "conversation_flow_event" USING btree ("conversation_id","event_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversation_flow_event_order" ON "conversation_flow_event" USING btree ("conversation_id","occurred_at","seq");
