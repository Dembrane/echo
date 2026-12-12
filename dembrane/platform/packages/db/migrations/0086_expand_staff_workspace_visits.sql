CREATE TABLE IF NOT EXISTS "staff_shared_workspace_visit" (
	"grant_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "staff_shared_workspace_visit_grant_id_workspace_id_pk" PRIMARY KEY("grant_id","workspace_id")
);
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "staff_shared_workspace_visit" ADD CONSTRAINT "staff_shared_workspace_visit_grant_id_staff_policy_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."staff_policy_grant"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "staff_shared_workspace_visit" ADD CONSTRAINT "staff_shared_workspace_visit_workspace_id_account_shared_workspace_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."account_shared_workspace"("workspace_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_shared_visit_expiry" ON "staff_shared_workspace_visit" USING btree ("expires_at");
--> statement-breakpoint
-- Close visits along with the exact grant that permitted them. A future grant starts fresh.
CREATE OR REPLACE FUNCTION staff_end_visits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.policy = 'staff:support_join' THEN
    DELETE FROM workspace_membership WHERE user_id = NEW.app_user_id AND source = 'staff_support';
  ELSIF NEW.policy = 'staff:accounts' THEN
    DELETE FROM staff_shared_workspace_visit WHERE grant_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_end_visits ON staff_policy_grant;
--> statement-breakpoint
CREATE TRIGGER staff_end_visits AFTER UPDATE OF revoked_at ON staff_policy_grant
  FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
  EXECUTE FUNCTION staff_end_visits();
--> statement-breakpoint
-- Older builds added two ordinary admin rows. Retire only rows created by the same
-- recorded room action. A pre-existing or separately managed membership needs review.
DO $$ BEGIN
  CREATE TEMP TABLE staff_old_visits ON COMMIT DROP AS
    SELECT DISTINCT wm.id AS membership, wm.user_id, w.org_id, wm.created_at
    FROM workspace_membership wm
    JOIN workspace w ON w.id = wm.workspace_id
    JOIN account_shared_workspace room ON room.workspace_id = w.id
    JOIN app_user u ON u.id = wm.user_id
    WHERE wm.source = 'direct' AND wm.role = 'admin' AND wm.deleted_at IS NULL
      AND wm.created_at = wm.updated_at
      AND ((room.created_by = wm.user_id AND room.created_at = wm.created_at)
        OR EXISTS (SELECT 1 FROM staff_audit_event a
          WHERE a.staff_user_id = u.directus_user_id AND a.target_id = room.org_id::text
            AND a.action IN ('staff.shared_workspaces.provision', 'staff.shared_workspaces.join_staff')
            AND a.created_at BETWEEN wm.created_at - interval '30 seconds' AND wm.created_at));
  UPDATE org_membership m SET deleted_at = now(), updated_at = now()
    FROM staff_old_visits v WHERE m.user_id = v.user_id AND m.org_id = v.org_id
    AND m.role = 'admin' AND m.deleted_at IS NULL AND m.created_at = v.created_at AND m.updated_at = v.created_at;
  UPDATE workspace_membership m SET deleted_at = now(), updated_at = now()
    FROM staff_old_visits v WHERE m.id = v.membership;
  DROP TABLE staff_old_visits;
END $$;
