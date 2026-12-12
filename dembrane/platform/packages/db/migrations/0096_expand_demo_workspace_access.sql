CREATE TABLE IF NOT EXISTS "staff_demo_workspace_access" (
	"membership_id" uuid PRIMARY KEY NOT NULL,
	"grant_id" uuid NOT NULL,
	"demo_id" uuid NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "staff_demo_workspace_access" ADD CONSTRAINT "staff_demo_workspace_access_grant_id_staff_policy_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."staff_policy_grant"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "staff_demo_workspace_access" ADD CONSTRAINT "staff_demo_workspace_access_demo_id_account_demo_id_fk" FOREIGN KEY ("demo_id") REFERENCES "public"."account_demo"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "staff_demo_workspace_access" ADD CONSTRAINT "staff_demo_access_membership_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."workspace_membership"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_demo_access_grant" ON "staff_demo_workspace_access" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_demo_access_demo" ON "staff_demo_workspace_access" USING btree ("demo_id");
--> statement-breakpoint
-- Generated demo administrators are tied to the grant the maker held at creation.
-- The contact and everyone a customer independently adds remain regular members.
CREATE OR REPLACE FUNCTION staff_demo_access_live(member_id uuid, member_user uuid, room_id uuid, at_time timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM staff_demo_workspace_access a
    JOIN staff_policy_grant g ON g.id = a.grant_id AND g.app_user_id = member_user
    JOIN app_user u ON u.id = g.app_user_id
    JOIN directus_users du ON du.id = u.directus_user_id AND du.status = 'active'
    JOIN directus_roles r ON r.id = du.role AND r.name = 'Administrator'
    JOIN account_demo d ON d.id = a.demo_id AND d.created_by = du.id
    JOIN workspace w ON w.id = room_id AND w.org_id = d.org_id AND w.deleted_at IS NULL
    JOIN org o ON o.id = d.org_id AND o.deleted_at IS NULL
    WHERE a.membership_id = member_id AND d.seed->>'workspace_id' = room_id::text
      AND g.policy = 'staff:accounts' AND g.access = 'write' AND g.revoked_at IS NULL
      AND g.created_at <= d.created_at AND (g.expires_at IS NULL OR g.expires_at > at_time)
  )
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION staff_close_demo_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE workspace_membership m SET deleted_at = now(), updated_at = now()
    FROM staff_demo_workspace_access a
    WHERE a.grant_id = NEW.id AND a.membership_id = m.id
      AND m.source = 'staff_demo' AND m.deleted_at IS NULL;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_close_demo_access ON staff_policy_grant;
--> statement-breakpoint
CREATE TRIGGER staff_close_demo_access AFTER UPDATE OF revoked_at ON staff_policy_grant
  FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.policy = 'staff:accounts')
  EXECUTE FUNCTION staff_close_demo_access();
--> statement-breakpoint
-- Bind only a membership the seed event identifies as newly created. A later
-- invitation or role change is a customer decision and must survive the upgrade.
DO $$ BEGIN
  CREATE TEMP TABLE staff_seeded_demo_members ON COMMIT DROP AS
    SELECT DISTINCT m.id AS membership, d.id AS demo, g.id AS grant_id, g.expires_at
    FROM account_event e
    JOIN account_demo d ON d.id::text = e.detail->>'demo_id' AND e.org_id = d.org_id
    JOIN app_user u ON u.directus_user_id = d.created_by AND u.id::text = e.detail->>'staff_member_added_to_workspace'
    JOIN workspace_membership m ON m.workspace_id::text = d.seed->>'workspace_id' AND m.user_id = u.id
    LEFT JOIN staff_policy_grant g ON g.app_user_id = u.id AND g.policy = 'staff:accounts'
      AND g.access = 'write' AND g.revoked_at IS NULL AND g.created_at <= d.created_at
    WHERE e.type = 'demo.seeded' AND e.actor_kind = 'staff' AND e.actor_user_id = d.created_by
      AND m.source = 'direct' AND m.role = 'admin' AND m.deleted_at IS NULL
      AND m.updated_at = m.created_at AND m.created_at BETWEEN d.created_at AND e.created_at
      AND m.expires_at IS NULL AND d.seed->>'contact_user_id' <> d.created_by::text;
  INSERT INTO staff_demo_workspace_access (membership_id, grant_id, demo_id)
    SELECT membership, grant_id, demo FROM staff_seeded_demo_members WHERE grant_id IS NOT NULL
    ON CONFLICT DO NOTHING;
  UPDATE workspace_membership m SET source = 'staff_demo', expires_at = s.expires_at, updated_at = now(),
    deleted_at = CASE WHEN staff_demo_access_live(m.id, m.user_id, m.workspace_id, now()) THEN NULL ELSE now() END
    FROM staff_seeded_demo_members s WHERE s.membership = m.id;
END $$;
