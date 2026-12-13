-- Staff security before go-live.
-- 1. A staff policy grant carries an access level: read, or write (which includes read).
--    Every grant so far could write, so existing rows are write.
-- 2. A session records whether it was made by the second-factor step (a TOTP or backup
--    code). Staff standing needs a session made that way.
-- 3. A staff member holds exactly their grants, and nothing when they have none. Until now
--    an Administrator with no grant rows held every policy. Those people get every policy
--    written down here, so nobody loses access when the code stops reading "none" as "all".
-- 4. Grants are a trail: never deleted, and the only change is revoking an unrevoked grant.
--    Changing who holds what, at which level or until when, is a new row. Enforced here so
--    it holds for every writer, not only the API.
-- Expand-only: new columns with defaults, rows added, a trigger. Safe to run twice.
ALTER TABLE "staff_policy_grant" ADD COLUMN IF NOT EXISTS "access" text DEFAULT 'write' NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "staff_policy_grant" ADD CONSTRAINT "staff_policy_grant_access_check" CHECK ("access" IN ('read', 'write'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "auth_session" ADD COLUMN IF NOT EXISTS "second_factor" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- The list is STAFF_POLICIES in @dembrane/access (a test keeps the two the same).
INSERT INTO "staff_policy_grant" ("id", "app_user_id", "policy", "access", "reason", "created_at")
SELECT gen_random_uuid(), a."id", p.policy, 'write',
	'Carried over: held every policy as an Administrator before named grants', now()
FROM "directus_users" u
JOIN "directus_roles" r ON r."id" = u."role" AND r."name" = 'Administrator'
JOIN "app_user" a ON a."directus_user_id" = u."id"
CROSS JOIN unnest(ARRAY[
	'staff:billing', 'staff:set_tier', 'staff:workspaces', 'staff:support_join', 'staff:training',
	'staff:feedback', 'staff:support', 'staff:support_open', 'staff:accounts',
	'staff:resources_publish', 'staff:announcements', 'staff:communications_send', 'staff:privacy',
	'staff:webhooks', 'staff:gtm_ingest', 'staff:partners', 'staff:audit', 'staff:automations',
	'staff:automations_run', 'staff:grant'
]) AS p(policy)
WHERE coalesce(u."status", '') NOT IN ('suspended', 'archived')
	AND NOT EXISTS (SELECT 1 FROM "staff_policy_grant" g WHERE g."app_user_id" = a."id");
--> statement-breakpoint
-- pg_trigger_depth() > 1 is a change cascading from elsewhere: erasing a person deletes
-- their grants, and deleting a granter clears granted_by / revoked_by. Those stay possible.
CREATE OR REPLACE FUNCTION "staff_policy_grant_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'TRUNCATE' THEN
		RAISE EXCEPTION 'staff_policy_grant is a trail: it is never truncated' USING ERRCODE = 'insufficient_privilege';
	END IF;
	IF pg_trigger_depth() > 1 THEN
		RETURN COALESCE(NEW, OLD);
	END IF;
	IF TG_OP = 'DELETE' THEN
		RAISE EXCEPTION 'staff_policy_grant is a trail: revoke a grant, never delete it' USING ERRCODE = 'insufficient_privilege';
	END IF;
	IF OLD."revoked_at" IS NULL AND NEW."revoked_at" IS NOT NULL
		AND NEW."id" = OLD."id"
		AND NEW."app_user_id" = OLD."app_user_id"
		AND NEW."policy" = OLD."policy"
		AND NEW."access" = OLD."access"
		AND NEW."granted_by" IS NOT DISTINCT FROM OLD."granted_by"
		AND NEW."granted_by_email" IS NOT DISTINCT FROM OLD."granted_by_email"
		AND NEW."reason" = OLD."reason"
		AND NEW."expires_at" IS NOT DISTINCT FROM OLD."expires_at"
		AND NEW."created_at" = OLD."created_at" THEN
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'staff_policy_grant: the only change is revoking an unrevoked grant; anything else is a new grant' USING ERRCODE = 'insufficient_privilege';
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "staff_policy_grant_guard" ON "staff_policy_grant";
--> statement-breakpoint
CREATE TRIGGER "staff_policy_grant_guard" BEFORE UPDATE OR DELETE ON "staff_policy_grant"
	FOR EACH ROW EXECUTE FUNCTION "staff_policy_grant_guard"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "staff_policy_grant_no_truncate" ON "staff_policy_grant";
--> statement-breakpoint
CREATE TRIGGER "staff_policy_grant_no_truncate" BEFORE TRUNCATE ON "staff_policy_grant"
	FOR EACH STATEMENT EXECUTE FUNCTION "staff_policy_grant_guard"();
