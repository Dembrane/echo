-- Retire only the empty event table after the previous writer stops. Drain any
-- final inserts made by that version before the contract was released.
DO $$ BEGIN
  IF to_regclass('public.gtm_touch') IS NOT NULL THEN
    LOCK TABLE gtm_touch IN ACCESS EXCLUSIVE MODE;
    PERFORM staff_rollup_legacy_gtm();
    DROP TABLE gtm_touch;
  END IF;
END $$;
--> statement-breakpoint
DROP FUNCTION IF EXISTS staff_rollup_legacy_gtm();
