CREATE TABLE IF NOT EXISTS "staff_key_grant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key_id" uuid,
	"session_id" uuid,
	"grant_id" uuid NOT NULL,
	CONSTRAINT "staff_key_grant_key" UNIQUE("key_id","grant_id"),
	CONSTRAINT "staff_key_grant_session" UNIQUE("session_id","grant_id"),
	CONSTRAINT "staff_key_grant_one_credential" CHECK (num_nonnulls("staff_key_grant"."key_id", "staff_key_grant"."session_id") = 1)
);
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "staff_key_grant" ADD CONSTRAINT "staff_key_grant_key_id_staff_api_key_id_fk" FOREIGN KEY ("key_id") REFERENCES "public"."staff_api_key"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "staff_key_grant" ADD CONSTRAINT "staff_key_grant_session_id_auth_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."auth_session"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "staff_key_grant" ADD CONSTRAINT "staff_key_grant_grant_id_staff_policy_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."staff_policy_grant"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_key_grant_grant" ON "staff_key_grant" USING btree ("grant_id");
--> statement-breakpoint
-- Preserve only a hashed key's original, still-live grants. An older key cannot
-- acquire a policy added after issue. A user agent alone does not establish that
-- a legacy session was minted by the CLI. Replace unbound CLI credentials.
INSERT INTO staff_key_grant (key_id,grant_id)
SELECT k.id,g.id FROM staff_api_key k
JOIN app_user u ON u.directus_user_id=k.principal_user_id
JOIN directus_users du ON du.id=u.directus_user_id AND du.status='active'
JOIN directus_roles r ON r.id=du.role AND r.name='Administrator'
JOIN staff_policy_grant g ON g.app_user_id=u.id AND g.policy=ANY(k.scopes)
WHERE k.revoked_at IS NULL AND k.expires_at>now() AND g.revoked_at IS NULL
  AND g.created_at<=k.created_at AND (g.expires_at IS NULL OR g.expires_at>now())
  AND NOT EXISTS (SELECT FROM staff_key_grant known WHERE known.key_id=k.id)
ON CONFLICT DO NOTHING;
