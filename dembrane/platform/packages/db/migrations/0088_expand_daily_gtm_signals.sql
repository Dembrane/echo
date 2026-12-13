CREATE TABLE IF NOT EXISTS "gtm_activity_daily" (
	"day" date NOT NULL,
	"domain_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"n" integer NOT NULL,
	CONSTRAINT "gtm_activity_daily_day_domain_id_kind_pk" PRIMARY KEY("day","domain_id","kind"),
	CONSTRAINT "gtm_activity_daily_kind" CHECK ("gtm_activity_daily"."kind" in ('email_in','email_out','email_unknown','meeting_booked','meeting_held')),
	CONSTRAINT "gtm_activity_daily_positive" CHECK ("gtm_activity_daily"."n" > 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "gtm_contact_daily" (
	"day" date NOT NULL,
	"domain_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"n" integer NOT NULL,
	"contact_key" text NOT NULL,
	CONSTRAINT "gtm_contact_daily_day_domain_id_contact_key_kind_pk" PRIMARY KEY("day","domain_id","contact_key","kind"),
	CONSTRAINT "gtm_contact_daily_valid_key" CHECK ("gtm_contact_daily"."contact_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "gtm_contact_daily_kind" CHECK ("gtm_contact_daily"."kind" in ('email_in','email_out','email_unknown','meeting_booked','meeting_held')),
	CONSTRAINT "gtm_contact_daily_positive" CHECK ("gtm_contact_daily"."n" > 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "gtm_domain" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"org_id" uuid,
	"first_seen" date NOT NULL,
	"last_seen" date NOT NULL,
	CONSTRAINT "gtm_domain_name_unique" UNIQUE("name"),
	CONSTRAINT "gtm_domain_valid_state" CHECK (("gtm_domain"."state" = 'matched' and "gtm_domain"."org_id" is not null) or ("gtm_domain"."state" in ('pending','ignored') and "gtm_domain"."org_id" is null)),
	CONSTRAINT "gtm_domain_valid_name" CHECK (length("gtm_domain"."name") between 3 and 253 and "gtm_domain"."name" ~ '^[a-z0-9.-]+$')
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "gtm_pair_daily" (
	"day" date NOT NULL,
	"domain_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"n" integer NOT NULL,
	"other_id" uuid NOT NULL,
	CONSTRAINT "gtm_pair_daily_day_domain_id_other_id_kind_pk" PRIMARY KEY("day","domain_id","other_id","kind"),
	CONSTRAINT "gtm_pair_daily_order" CHECK ("gtm_pair_daily"."domain_id" < "gtm_pair_daily"."other_id"),
	CONSTRAINT "gtm_pair_daily_kind" CHECK ("gtm_pair_daily"."kind" in ('email_in','email_out','email_unknown','meeting_booked','meeting_held')),
	CONSTRAINT "gtm_pair_daily_positive" CHECK ("gtm_pair_daily"."n" > 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "gtm_seen" (
	"token" text NOT NULL,
	"phase" text NOT NULL,
	"expires_on" date NOT NULL,
	CONSTRAINT "gtm_seen_token_phase_pk" PRIMARY KEY("token","phase"),
	CONSTRAINT "gtm_seen_valid_token" CHECK ("gtm_seen"."token" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "gtm_seen_valid_phase" CHECK ("gtm_seen"."phase" in ('email','meeting_booked','meeting_held'))
);
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "gtm_activity_daily" ADD CONSTRAINT "gtm_activity_daily_domain_id_gtm_domain_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."gtm_domain"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "gtm_contact_daily" ADD CONSTRAINT "gtm_contact_daily_domain_id_gtm_domain_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."gtm_domain"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "gtm_domain" ADD CONSTRAINT "gtm_domain_org_id_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "gtm_pair_daily" ADD CONSTRAINT "gtm_pair_daily_domain_id_gtm_domain_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."gtm_domain"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
ALTER TABLE "gtm_pair_daily" ADD CONSTRAINT "gtm_pair_daily_other_id_gtm_domain_id_fk" FOREIGN KEY ("other_id") REFERENCES "public"."gtm_domain"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gtm_activity_daily_party_idx" ON "gtm_activity_daily" USING btree ("domain_id","day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gtm_contact_daily_party_idx" ON "gtm_contact_daily" USING btree ("domain_id","day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gtm_contact_daily_contact_idx" ON "gtm_contact_daily" USING btree ("contact_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gtm_domain_org_idx" ON "gtm_domain" USING btree ("org_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gtm_domain_review_idx" ON "gtm_domain" USING btree ("state","first_seen");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gtm_pair_daily_party_idx" ON "gtm_pair_daily" USING btree ("domain_id","day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gtm_pair_daily_other_idx" ON "gtm_pair_daily" USING btree ("other_id","day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gtm_seen_expiry_idx" ON "gtm_seen" USING btree ("expires_on");
--> statement-breakpoint
-- Domain review is a new human permission. The old administrator carry-over does not include it.
INSERT INTO staff_policy(name) VALUES ('staff:gtm_match') ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Drain the old table exactly once. No address, source ID, timestamp or participant list
-- is copied. Old email had no direction. A future calendar invitation is not attendance.
-- Existing domains go through the same review as incoming ones.
CREATE OR REPLACE FUNCTION staff_rollup_legacy_gtm() RETURNS void LANGUAGE plpgsql AS $rollup$ BEGIN
  IF to_regclass('public.gtm_touch') IS NULL THEN RETURN; END IF;
  LOCK TABLE gtm_touch IN SHARE ROW EXCLUSIVE MODE;
  CREATE TEMP TABLE old_signal ON COMMIT DROP AS
    SELECT DISTINCT t.id, (t.occurred_at AT TIME ZONE 'UTC')::date AS day,
      CASE t.source WHEN 'email' THEN 'email_unknown' ELSE 'meeting_held' END AS kind,
      regexp_replace(lower(trim(d)),'^www[.]','') AS domain
    FROM gtm_touch t CROSS JOIN unnest(t.external_domains) d
    WHERE t.occurred_at <= now() AND t.occurred_at >= now() - interval '276 weeks'
      AND length(trim(d)) BETWEEN 3 AND 253 AND lower(trim(d)) ~ '^[a-z0-9][a-z0-9.-]*[.][a-z]{2,}$'
      AND lower(trim(d)) !~ '(^|[.])(dembrane[.]com|gmail[.]com|googlemail[.]com|outlook[.]com|hotmail[.]com|live[.](com|nl)|msn[.]com|icloud[.]com|me[.]com|yahoo[.]com|proton[.]me|protonmail[.]com|ziggo[.]nl|kpnmail[.]nl|hetnet[.]nl|planet[.]nl|xs4all[.]nl|gmx[.]de|web[.]de|t-online[.]de)$';
  INSERT INTO gtm_domain(id, name, first_seen, last_seen)
    SELECT gen_random_uuid(), domain, (now() AT TIME ZONE 'UTC')::date, (now() AT TIME ZONE 'UTC')::date FROM old_signal GROUP BY domain
    ON CONFLICT (name) DO NOTHING;
  INSERT INTO gtm_activity_daily(day,domain_id,kind,n)
    SELECT r.day, d.id, r.kind, count(*)::int FROM old_signal r JOIN gtm_domain d ON d.name = r.domain
    WHERE d.state <> 'ignored' GROUP BY r.day, d.id, r.kind
    ON CONFLICT (day,domain_id,kind) DO UPDATE SET n = gtm_activity_daily.n + EXCLUDED.n;
  INSERT INTO gtm_pair_daily(day,domain_id,other_id,kind,n)
    SELECT a.day,x.id,y.id,a.kind,count(*)::int FROM old_signal a JOIN old_signal b ON a.id=b.id
    JOIN gtm_domain x ON x.name=a.domain JOIN gtm_domain y ON y.name=b.domain
    WHERE x.id < y.id AND x.state <> 'ignored' AND y.state <> 'ignored' GROUP BY a.day,x.id,y.id,a.kind
    ON CONFLICT (day,domain_id,other_id,kind) DO UPDATE SET n=gtm_pair_daily.n+EXCLUDED.n;
  DROP TABLE old_signal;
  DELETE FROM gtm_touch;
END $rollup$;
--> statement-breakpoint
SELECT staff_rollup_legacy_gtm();
