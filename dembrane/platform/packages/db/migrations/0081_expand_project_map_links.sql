CREATE TABLE IF NOT EXISTS "project_map_link" (
	"project_id" uuid NOT NULL CONSTRAINT "project_map_link_project_foreign" REFERENCES "public"."project"("id") ON DELETE CASCADE,
	"link_key" text NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_map_link_project_id_link_key_pk" PRIMARY KEY("project_id","link_key"),
	CONSTRAINT "project_map_link_kind" CHECK ("project_map_link"."kind" in ('duplicate', 'strong', 'long_shot', 'negation'))
);
