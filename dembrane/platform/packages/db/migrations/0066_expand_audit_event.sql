-- The organisations' audit trail and how long each keeps it. New tables only, nothing
-- existing changes. Safe to run twice.
CREATE TABLE IF NOT EXISTS "audit_event" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_event_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"org_id" uuid,
	"workspace_id" uuid,
	"project_id" uuid,
	"actor_user_id" uuid,
	"actor_account_id" uuid,
	"actor_email" text,
	"actor_kind" text NOT NULL,
	"action" text NOT NULL,
	"object_type" text,
	"object_id" text,
	"item_count" integer,
	"status" smallint NOT NULL,
	"result" text NOT NULL,
	"ip" text,
	"user_agent" text,
	"request_id" text,
	"host" text NOT NULL,
	"application" text NOT NULL,
	CONSTRAINT "audit_event_id_unique" UNIQUE("id"),
	CONSTRAINT "audit_event_actor_kind_check" CHECK ("audit_event"."actor_kind" in ('user', 'participant', 'staff', 'agent', 'system')),
	CONSTRAINT "audit_event_result_check" CHECK ("audit_event"."result" in ('ok', 'denied', 'failed'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_retention" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"months" integer DEFAULT 12 NOT NULL,
	"hold_until" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_retention_months_check" CHECK ("audit_retention"."months" between 6 and 24)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_event_org_seq_index" ON "audit_event" USING btree ("org_id","seq");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_event_org_occurred_index" ON "audit_event" USING btree ("org_id","occurred_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_event_account_seq_index" ON "audit_event" USING btree ("actor_account_id","seq");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_event_event_index" ON "audit_event" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_event_org_recorded_index" ON "audit_event" USING btree ("org_id","recorded_at");
--> statement-breakpoint

-- The audit trail is append-only for every database role (see src/schema/audit.ts). The
-- runtime role also lacks UPDATE, DELETE and TRUNCATE (grantRuntimeRole); these triggers
-- hold for the table owner too, so no application code, console session or later grant
-- changes history by accident. Retention is the one way out: audit_event_purge() takes no
-- cutoff, so its caller cannot choose what is old enough, and the shortest retention an
-- organisation can have is 6 months.
CREATE OR REPLACE FUNCTION public.audit_event_kept_months(org uuid) RETURNS integer
    LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
    AS $$
    SELECT COALESCE(
        (SELECT CASE WHEN r.hold_until >= (now() AT TIME ZONE 'UTC')::date THEN 36 ELSE r.months END
           FROM public.audit_retention r WHERE r.org_id = org),
        12)
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.audit_event_guard() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
    AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.recorded_at := now();
        RETURN NEW;
    END IF;
    IF TG_OP = 'DELETE'
        AND current_setting('dembrane.audit_purge', true) = 'on'
        AND OLD.recorded_at < now() - make_interval(months => public.audit_event_kept_months(OLD.org_id)) THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'audit_event is append-only: % is refused', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END
$$;
--> statement-breakpoint

CREATE OR REPLACE TRIGGER audit_event_guard_rows BEFORE INSERT OR UPDATE OR DELETE ON public.audit_event
    FOR EACH ROW EXECUTE FUNCTION public.audit_event_guard();
--> statement-breakpoint

CREATE OR REPLACE TRIGGER audit_event_guard_truncate BEFORE TRUNCATE ON public.audit_event
    FOR EACH STATEMENT EXECUTE FUNCTION public.audit_event_guard();
--> statement-breakpoint

-- Removes up to `batch` of one organisation's rows past its retention (null: the rows of no
-- organisation) and says how many. The cutoff is worked out once from that organisation's
-- retention, so the index goes straight to the rows to remove and never reads kept ones.
-- Runs with the owner's rights because the runtime role cannot delete.
CREATE OR REPLACE FUNCTION public.audit_event_purge(org uuid, batch integer DEFAULT 5000) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
    AS $$
DECLARE
    cutoff timestamptz := now() - make_interval(months => public.audit_event_kept_months(org));
    removed integer;
BEGIN
    PERFORM set_config('dembrane.audit_purge', 'on', true);
    IF org IS NULL THEN
        DELETE FROM public.audit_event WHERE seq IN (
            SELECT e.seq FROM public.audit_event e
            WHERE e.org_id IS NULL AND e.recorded_at < cutoff
            ORDER BY e.recorded_at LIMIT greatest(batch, 1));
    ELSE
        DELETE FROM public.audit_event WHERE seq IN (
            SELECT e.seq FROM public.audit_event e
            WHERE e.org_id = org AND e.recorded_at < cutoff
            ORDER BY e.recorded_at LIMIT greatest(batch, 1));
    END IF;
    GET DIAGNOSTICS removed = ROW_COUNT;
    PERFORM set_config('dembrane.audit_purge', 'off', true);
    RETURN removed;
END
$$;
--> statement-breakpoint

-- The name of an entry's object, written with the entry for an organisation's own items.
-- Adds one nullable column. Safe to run twice.
ALTER TABLE "audit_event" ADD COLUMN IF NOT EXISTS "object_name" text;
