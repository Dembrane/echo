CREATE TABLE IF NOT EXISTS "project_map_story_revision" (
	"project_id" uuid NOT NULL CONSTRAINT "project_map_story_project_foreign" REFERENCES "public"."project"("id") ON DELETE CASCADE,
	"story_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"steps" jsonb NOT NULL,
	"created_by" uuid CONSTRAINT "project_map_story_creator_foreign" REFERENCES "public"."directus_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_map_story_revision_project_id_story_id_version_pk" PRIMARY KEY("project_id","story_id","version"),
	CONSTRAINT "project_map_story_version_positive" CHECK ("project_map_story_revision"."version" > 0)
);
