ALTER TABLE "account_deal" ADD COLUMN IF NOT EXISTS "new_arr_eur_cents" integer;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_deal_org_won_at_idx" ON "account_deal" USING btree ("org_id","won_at") WHERE "account_deal"."kind"='plan';--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "account_deal" ADD CONSTRAINT "account_deal_recurring_revenue_check" CHECK ("account_deal"."new_arr_eur_cents" is null or ("account_deal"."new_arr_eur_cents" >=0 and "account_deal"."kind"='plan' and "account_deal"."motion"<>'renewal'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- Ordinary edits carry no evidence of a sale. Imported rows without a verified
-- date remain undated. Existing explicit win dates always win over the backfill.
WITH first_win AS (
  SELECT org_id,subject_id,min(created_at) AS at
  FROM account_event
  WHERE type='deal.won' AND subject_type='deal'
  GROUP BY org_id,subject_id
)
UPDATE account_deal d SET won_at=f.at
FROM first_win f
WHERE d.org_id=f.org_id AND d.id::text=f.subject_id AND d.won_at IS NULL;
