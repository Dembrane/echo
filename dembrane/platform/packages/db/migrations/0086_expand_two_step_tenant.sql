-- expand: additive column. A confirmation without a tenant counts for none, so it is asked again.
ALTER TABLE "org_two_step_provider" ADD COLUMN IF NOT EXISTS "tenant_id" text;
