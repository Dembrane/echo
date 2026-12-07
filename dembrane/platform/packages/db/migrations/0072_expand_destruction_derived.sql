-- Permanent deletion keeps reports and analysis and takes a destroyed conversation out of
-- them: the choice per deletion, what each record changed, the notices the dashboard shows,
-- and the one way past the guards that keep published analysis immutable. Safe to run twice.
CREATE TABLE IF NOT EXISTS "destruction_notice" (
	"kind" text NOT NULL,
	"item_id" text NOT NULL,
	"project_id" uuid NOT NULL,
	"noted_at" timestamp with time zone NOT NULL,
	CONSTRAINT "destruction_notice_pkey" PRIMARY KEY("kind","item_id"),
	CONSTRAINT "destruction_notice_kind_check" CHECK ("destruction_notice"."kind" in ('report', 'analysis_run', 'map'))
);
--> statement-breakpoint
ALTER TABLE "destruction_record" ADD COLUMN IF NOT EXISTS "with_reports" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "destruction_record" ADD COLUMN IF NOT EXISTS "derived" json;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "destruction_notice_project_index" ON "destruction_notice" USING btree ("project_id");
--> statement-breakpoint
-- Only a transaction that sets dembrane.erasing, as permanent deletion does, may rewrite.
CREATE OR REPLACE FUNCTION public.analysis_object_revision_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF current_setting('dembrane.erasing', true) = 'on' THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'INSERT' OR NEW.object_id IS DISTINCT FROM OLD.object_id
        OR NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.type IS DISTINCT FROM OLD.type THEN
        IF NOT EXISTS (
            SELECT 1 FROM analysis_object o
            WHERE o.id = NEW.object_id AND o.project_id = NEW.project_id AND o.type = NEW.type
        ) THEN
            PERFORM analysis_reference_violation('analysis_object_revision must match its object''s project and type');
        END IF;
    END IF;
    IF NEW.run_id IS NOT NULL
        AND (TG_OP = 'INSERT' OR NEW.run_id IS DISTINCT FROM OLD.run_id)
        AND NOT EXISTS (
            SELECT 1 FROM analysis_run r WHERE r.id = NEW.run_id AND r.project_id = NEW.project_id
        ) THEN
        PERFORM analysis_reference_violation('analysis_object_revision.run_id must belong to the same project');
    END IF;
    IF NEW.parent_revision_id IS NOT NULL
        AND (TG_OP = 'INSERT' OR NEW.parent_revision_id IS DISTINCT FROM OLD.parent_revision_id)
        AND NOT EXISTS (
            SELECT 1 FROM analysis_object_revision p
            WHERE p.id = NEW.parent_revision_id AND p.project_id = NEW.project_id
              AND p.object_id = NEW.object_id
        ) THEN
        PERFORM analysis_reference_violation('analysis_object_revision.parent_revision_id must be a revision of the same object');
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.status = 'published' AND (
        NEW.status IS DISTINCT FROM OLD.status
        OR NEW.object_id IS DISTINCT FROM OLD.object_id
        OR NEW.revision_number IS DISTINCT FROM OLD.revision_number
        OR NEW.type IS DISTINCT FROM OLD.type
        OR NEW.schema_version IS DISTINCT FROM OLD.schema_version
        OR NEW.origin IS DISTINCT FROM OLD.origin
        OR NEW.payload::jsonb IS DISTINCT FROM OLD.payload::jsonb
        OR NEW.attributes::jsonb IS DISTINCT FROM OLD.attributes::jsonb
        OR NEW.provenance::jsonb IS DISTINCT FROM OLD.provenance::jsonb
        OR NEW.embedding_refs::jsonb IS DISTINCT FROM OLD.embedding_refs::jsonb
        OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
        OR NEW.change_kind IS DISTINCT FROM OLD.change_kind
        OR NEW.published_at IS DISTINCT FROM OLD.published_at
        OR (NEW.run_id IS DISTINCT FROM OLD.run_id AND NEW.run_id IS NOT NULL)
        OR (NEW.parent_revision_id IS DISTINCT FROM OLD.parent_revision_id AND NEW.parent_revision_id IS NOT NULL)
    ) THEN
        PERFORM analysis_reference_violation('a published analysis_object_revision is immutable');
    END IF;
    RETURN NEW;
END
$$;
--> statement-breakpoint
-- Only a transaction that sets dembrane.erasing, as permanent deletion does, may rewrite.
CREATE OR REPLACE FUNCTION public.analysis_relation_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF current_setting('dembrane.erasing', true) = 'on' THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'INSERT' OR NEW.from_revision_id IS DISTINCT FROM OLD.from_revision_id
        OR NEW.from_object_id IS DISTINCT FROM OLD.from_object_id
        OR NEW.project_id IS DISTINCT FROM OLD.project_id THEN
        IF NOT EXISTS (
            SELECT 1 FROM analysis_object_revision v
            WHERE v.id = NEW.from_revision_id AND v.project_id = NEW.project_id
              AND v.object_id = NEW.from_object_id
        ) THEN
            PERFORM analysis_reference_violation('analysis_relation.from_revision_id must be a revision of from_object_id in the same project');
        END IF;
    END IF;
    IF TG_OP = 'INSERT' OR NEW.to_revision_id IS DISTINCT FROM OLD.to_revision_id
        OR NEW.to_object_id IS DISTINCT FROM OLD.to_object_id
        OR NEW.project_id IS DISTINCT FROM OLD.project_id THEN
        IF NOT EXISTS (
            SELECT 1 FROM analysis_object_revision v
            WHERE v.id = NEW.to_revision_id AND v.project_id = NEW.project_id
              AND v.object_id = NEW.to_object_id
        ) THEN
            PERFORM analysis_reference_violation('analysis_relation.to_revision_id must be a revision of to_object_id in the same project');
        END IF;
    END IF;
    IF NEW.run_id IS NOT NULL
        AND (TG_OP = 'INSERT' OR NEW.run_id IS DISTINCT FROM OLD.run_id)
        AND NOT EXISTS (
            SELECT 1 FROM analysis_run r WHERE r.id = NEW.run_id AND r.project_id = NEW.project_id
        ) THEN
        PERFORM analysis_reference_violation('analysis_relation.run_id must belong to the same project');
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.status = 'published' AND (
        NEW.status IS DISTINCT FROM OLD.status
        OR NEW.type IS DISTINCT FROM OLD.type
        OR NEW.basis IS DISTINCT FROM OLD.basis
        OR NEW.from_revision_id IS DISTINCT FROM OLD.from_revision_id
        OR NEW.to_revision_id IS DISTINCT FROM OLD.to_revision_id
        OR NEW.attributes::jsonb IS DISTINCT FROM OLD.attributes::jsonb
        OR NEW.provenance::jsonb IS DISTINCT FROM OLD.provenance::jsonb
        OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
        OR (NEW.run_id IS DISTINCT FROM OLD.run_id AND NEW.run_id IS NOT NULL)
    ) THEN
        PERFORM analysis_reference_violation('a published analysis_relation is immutable');
    END IF;
    RETURN NEW;
END
$$;
--> statement-breakpoint
-- Only a transaction that sets dembrane.erasing, as permanent deletion does, may rewrite.
CREATE OR REPLACE FUNCTION public.analysis_run_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF current_setting('dembrane.erasing', true) = 'on' THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'INSERT' OR NEW.scope_id IS DISTINCT FROM OLD.scope_id
        OR NEW.project_id IS DISTINCT FROM OLD.project_id THEN
        IF NOT EXISTS (
            SELECT 1 FROM analysis_scope s
            WHERE s.id = NEW.scope_id AND s.project_id = NEW.project_id
              AND s.kind = 'producer' AND s.recipe_id = NEW.recipe_id
        ) THEN
            PERFORM analysis_reference_violation('analysis_run.scope_id must be a producer scope of this project and recipe');
        END IF;
    END IF;
    IF NEW.reused_run_id IS NOT NULL
        AND (TG_OP = 'INSERT' OR NEW.reused_run_id IS DISTINCT FROM OLD.reused_run_id)
        AND NOT EXISTS (
            SELECT 1 FROM analysis_run r WHERE r.id = NEW.reused_run_id AND r.project_id = NEW.project_id
        ) THEN
        PERFORM analysis_reference_violation('analysis_run.reused_run_id must belong to the same project');
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.status = 'ready'
        AND (NEW.status IS DISTINCT FROM OLD.status
             OR NEW.output_manifest::jsonb IS DISTINCT FROM OLD.output_manifest::jsonb
             OR NEW.input_manifest::jsonb IS DISTINCT FROM OLD.input_manifest::jsonb) THEN
        PERFORM analysis_reference_violation('a ready analysis_run is immutable');
    END IF;
    -- Pinned inputs are written once.
    IF TG_OP = 'UPDATE' AND OLD.input_manifest IS NOT NULL
        AND (NEW.input_manifest::jsonb IS DISTINCT FROM OLD.input_manifest::jsonb
             OR NEW.input_fingerprint IS DISTINCT FROM OLD.input_fingerprint) THEN
        PERFORM analysis_reference_violation('an analysis_run''s pinned inputs are immutable');
    END IF;
    RETURN NEW;
END
$$;
--> statement-breakpoint
-- Only a transaction that sets dembrane.erasing, as permanent deletion does, may rewrite.
CREATE OR REPLACE FUNCTION public.analysis_snapshot_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF current_setting('dembrane.erasing', true) = 'on' THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' THEN
        -- Only the parent reference may change, and only to NULL (its parent
        -- was deleted). Every other column, settings included, stays.
        IF NEW.parent_snapshot_id IS NULL AND OLD.parent_snapshot_id IS NOT NULL
            AND (to_jsonb(NEW) - 'parent_snapshot_id') = (to_jsonb(OLD) - 'parent_snapshot_id') THEN
            RETURN NEW;
        END IF;
        PERFORM analysis_reference_violation('an analysis_snapshot is immutable');
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM analysis_scope s
        WHERE s.id = NEW.scope_id AND s.project_id = NEW.project_id
          AND s.kind = 'view' AND s.view_id = NEW.view_id
    ) THEN
        PERFORM analysis_reference_violation('analysis_snapshot.scope_id must be a view scope of this project and view');
    END IF;
    IF NEW.parent_snapshot_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM analysis_snapshot p WHERE p.id = NEW.parent_snapshot_id AND p.project_id = NEW.project_id
    ) THEN
        PERFORM analysis_reference_violation('analysis_snapshot.parent_snapshot_id must belong to the same project');
    END IF;
    RETURN NEW;
END
$$;
