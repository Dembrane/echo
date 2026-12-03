-- Expand-only migration for the pre-share organiser gate. Safe to run twice.
-- Existing organisations count as confirmed when they are a managed account, pay for a plan,
-- or carry a name other than an onboarding default. Existing projects stay unlocked (default false).
ALTER TABLE "org" ADD COLUMN IF NOT EXISTS "name_confirmed_at" timestamp with time zone;--> statement-breakpoint
UPDATE "org" o
   SET "name_confirmed_at" = COALESCE(o."created_at", now())
 WHERE o."name_confirmed_at" IS NULL
   AND (
     o."account_stage" IS NOT NULL
     OR (o."name" NOT LIKE '%''s Organisation' AND o."name" <> 'My Organisation')
     OR EXISTS (
       SELECT 1
         FROM "billing_account" b
        WHERE b."deleted_at" IS NULL
          AND b."tier" <> 'free'
          AND (
            b."org_id" = o."id"
            OR b."workspace_id" IN (SELECT w."id" FROM "workspace" w WHERE w."org_id" = o."id")
          )
     )
   );--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN IF NOT EXISTS "is_share_gate_pending" boolean DEFAULT false NOT NULL;
