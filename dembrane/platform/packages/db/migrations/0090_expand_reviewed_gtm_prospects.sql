ALTER TABLE "gtm_domain" DROP CONSTRAINT IF EXISTS "gtm_domain_valid_state";--> statement-breakpoint
ALTER TABLE "gtm_domain" ADD COLUMN IF NOT EXISTS "prospect_name" text;--> statement-breakpoint
ALTER TABLE "gtm_domain" ADD CONSTRAINT "gtm_domain_valid_state" CHECK (("gtm_domain"."state" = 'matched' and "gtm_domain"."org_id" is not null and "gtm_domain"."prospect_name" is null)
        or ("gtm_domain"."state" in ('pending','ignored') and "gtm_domain"."org_id" is null and "gtm_domain"."prospect_name" is null)
        or ("gtm_domain"."state" = 'prospect' and "gtm_domain"."org_id" is null and "gtm_domain"."prospect_name" is not null
          and length(trim("gtm_domain"."prospect_name")) between 2 and 100 and "gtm_domain"."prospect_name" !~ '[@[:cntrl:]]'));
