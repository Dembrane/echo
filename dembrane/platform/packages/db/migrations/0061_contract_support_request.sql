-- Drops support_request after a final 0060 import; outside local/test/preview archive it first:
--   ARCHIVE_FOR=0061_contract_support_request DATABASE_URL=<owner URL> packages/db/scripts/archive-tables.sh support_request
DO $$ BEGIN
	IF to_regclass('public.support_request') IS NOT NULL THEN
		PERFORM "support_import_requests"();
	END IF;
END $$;--> statement-breakpoint
DROP TABLE IF EXISTS "support_request" CASCADE;--> statement-breakpoint
DROP FUNCTION IF EXISTS "support_import_requests"();
