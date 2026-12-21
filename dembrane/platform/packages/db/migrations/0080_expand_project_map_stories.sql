CREATE TABLE "project_map_story_revision" (
	"project_id" uuid NOT NULL,
	"story_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"steps" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_map_story_revision_project_id_story_id_version_pk" PRIMARY KEY("project_id","story_id","version"),
	CONSTRAINT "project_map_story_version_positive" CHECK ("project_map_story_revision"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "project_map_story_revision" ADD CONSTRAINT "project_map_story_project_foreign" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_map_story_revision" ADD CONSTRAINT "project_map_story_creator_foreign" FOREIGN KEY ("created_by") REFERENCES "public"."directus_users"("id") ON DELETE set null ON UPDATE no action;