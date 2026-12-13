-- 0070_expand_email_communications.sql
-- Expand-only migration: native announcement campaigns, automated email flows,
-- GDPR Art. 7 consent ledger, and erasure-safe HMAC suppression store.

CREATE TABLE IF NOT EXISTS "email_consent_wording" (
	"version" text PRIMARY KEY NOT NULL,
	"topic" text NOT NULL,
	"legal_basis" text NOT NULL,
	"body_by_locale" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_consent_wording_topic_check" CHECK (
		"topic" IN ('product_updates', 'onboarding_tips', 'usage_reviews', 'events_and_community', '*')
	),
	CONSTRAINT "email_consent_wording_legal_basis_check" CHECK (
		"legal_basis" IN ('contract', 'legal_obligation', 'soft_opt_in', 'explicit_consent')
	)
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "email_consent_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email_hash" text NOT NULL,
	"hmac_key_version" smallint DEFAULT 1 NOT NULL,
	"app_user_id" uuid,
	"email" text,
	"topic" text NOT NULL,
	"action" text NOT NULL,
	"legal_basis" text NOT NULL,
	"source" text NOT NULL,
	"wording_version" text,
	"ip_address" text,
	"user_agent" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_consent_event_topic_check" CHECK (
		"topic" IN ('product_updates', 'onboarding_tips', 'usage_reviews', 'events_and_community', '*')
	),
	CONSTRAINT "email_consent_event_action_check" CHECK (
		"action" IN ('opt_in', 'opt_out', 'soft_opt_in', 'bounce', 'complaint', 'admin_suppress')
	),
	CONSTRAINT "email_consent_event_legal_basis_check" CHECK (
		"legal_basis" IN ('contract', 'legal_obligation', 'soft_opt_in', 'explicit_consent')
	),
	CONSTRAINT "email_consent_event_wording_version_foreign"
		FOREIGN KEY ("wording_version") REFERENCES "public"."email_consent_wording"("version") ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_consent_event_email_hash_created_at_index"
	ON "email_consent_event" USING btree ("email_hash", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_consent_event_app_user_id_index"
	ON "email_consent_event" USING btree ("app_user_id") WHERE "app_user_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_consent_event_email_lower_index"
	ON "email_consent_event" USING btree (lower("email")) WHERE "email" IS NOT NULL;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "email_consent_event_allow_erasure_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.id IS DISTINCT FROM OLD.id
		OR NEW.email_hash IS DISTINCT FROM OLD.email_hash
		OR NEW.hmac_key_version IS DISTINCT FROM OLD.hmac_key_version
		OR NEW.topic IS DISTINCT FROM OLD.topic
		OR NEW.action IS DISTINCT FROM OLD.action
		OR NEW.legal_basis IS DISTINCT FROM OLD.legal_basis
		OR NEW.source IS DISTINCT FROM OLD.source
		OR NEW.wording_version IS DISTINCT FROM OLD.wording_version
		OR NEW.metadata IS DISTINCT FROM OLD.metadata
		OR NEW.created_at IS DISTINCT FROM OLD.created_at
		OR NEW.email IS NOT NULL
		OR NEW.app_user_id IS NOT NULL
		OR NEW.ip_address IS NOT NULL
		OR NEW.user_agent IS NOT NULL
		OR (OLD.email IS NULL AND OLD.app_user_id IS NULL AND OLD.ip_address IS NULL AND OLD.user_agent IS NULL)
	THEN
		RAISE EXCEPTION 'email_consent_event is insert-only (only one-way GDPR Art. 17 PII erasure is allowed)'
			USING ERRCODE = 'insufficient_privilege';
	END IF;
	RETURN NEW;
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "email_consent_event_no_update" ON "email_consent_event";
--> statement-breakpoint
CREATE TRIGGER "email_consent_event_no_update" BEFORE UPDATE ON "email_consent_event"
	FOR EACH ROW EXECUTE FUNCTION "email_consent_event_allow_erasure_only"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "email_consent_event_no_delete" ON "email_consent_event";
--> statement-breakpoint
CREATE TRIGGER "email_consent_event_no_delete" BEFORE DELETE ON "email_consent_event"
	FOR EACH ROW EXECUTE FUNCTION "account_refuse_change"();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "email_consent_event_no_truncate" ON "email_consent_event";
--> statement-breakpoint
CREATE TRIGGER "email_consent_event_no_truncate" BEFORE TRUNCATE ON "email_consent_event"
	FOR EACH STATEMENT EXECUTE FUNCTION "account_refuse_change"();
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "email_subscription" (
	"email_lower" text NOT NULL,
	"topic" text NOT NULL,
	"email_hash" text NOT NULL,
	"hmac_key_version" smallint DEFAULT 1 NOT NULL,
	"app_user_id" uuid,
	"status" text NOT NULL,
	"legal_basis" text NOT NULL,
	"locale" text,
	"last_event_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_subscription_pkey" PRIMARY KEY ("email_lower", "topic"),
	CONSTRAINT "email_subscription_email_lower_check" CHECK ("email_lower" = lower(btrim("email_lower"))),
	CONSTRAINT "email_subscription_topic_check" CHECK (
		"topic" IN ('product_updates', 'onboarding_tips', 'usage_reviews', 'events_and_community')
	),
	CONSTRAINT "email_subscription_status_check" CHECK ("status" IN ('subscribed', 'unsubscribed')),
	CONSTRAINT "email_subscription_legal_basis_check" CHECK (
		"legal_basis" IN ('contract', 'legal_obligation', 'soft_opt_in', 'explicit_consent')
	),
	CONSTRAINT "email_subscription_app_user_id_foreign"
		FOREIGN KEY ("app_user_id") REFERENCES "public"."app_user"("id") ON DELETE SET NULL,
	CONSTRAINT "email_subscription_last_event_id_foreign"
		FOREIGN KEY ("last_event_id") REFERENCES "public"."email_consent_event"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_subscription_email_hash_topic_index"
	ON "email_subscription" USING btree ("email_hash", "topic");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_subscription_app_user_id_index"
	ON "email_subscription" USING btree ("app_user_id") WHERE "app_user_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_subscription_topic_status_index"
	ON "email_subscription" USING btree ("topic", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "email_suppression" (
	"email_hash" text PRIMARY KEY NOT NULL,
	"hmac_key_version" smallint DEFAULT 1 NOT NULL,
	"reason" text NOT NULL,
	"provider" text,
	"provider_event_id" text,
	"diagnostic" text,
	"soft_bounce_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_suppression_reason_check" CHECK (
		"reason" IN ('unsubscribe_all', 'hard_bounce', 'complaint', 'erasure', 'admin')
	)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_suppression_reason_created_at_index"
	ON "email_suppression" USING btree ("reason", "created_at" DESC);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "email_campaign" (
	"id" uuid PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"subject_by_locale" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"preview_by_locale" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"body_markdown_by_locale" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"cta_by_locale" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"message_class" text NOT NULL,
	"topic" text,
	"audience_filter" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"saved_view_id" uuid,
	"linked_resource_id" uuid,
	"linked_resource_version_id" uuid,
	"linked_announcement_id" uuid,
	"also_publish_announcement" boolean DEFAULT false NOT NULL,
	"reply_to_email" text,
	"ignore_frequency_cap" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"paused_reason" text,
	"scheduled_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"approved_content_hash" text,
	"proposal_id" uuid,
	"recipient_count" integer DEFAULT 0 NOT NULL,
	"sent_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"suppressed_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_campaign_message_class_check" CHECK ("message_class" IN ('service', 'product', 'marketing')),
	CONSTRAINT "email_campaign_topic_check" CHECK (
		"topic" IS NULL OR "topic" IN ('product_updates', 'onboarding_tips', 'usage_reviews', 'events_and_community')
	),
	CONSTRAINT "email_campaign_topic_required_check" CHECK (
		"message_class" = 'service' OR "topic" IS NOT NULL
	),
	CONSTRAINT "email_campaign_status_check" CHECK (
		"status" IN ('draft', 'pending_approval', 'approved', 'scheduled', 'sending', 'sent', 'cancelled', 'paused')
	),
	CONSTRAINT "email_campaign_saved_view_id_foreign"
		FOREIGN KEY ("saved_view_id") REFERENCES "public"."staff_saved_view"("id") ON DELETE SET NULL,
	CONSTRAINT "email_campaign_linked_resource_id_foreign"
		FOREIGN KEY ("linked_resource_id") REFERENCES "public"."resource_item"("id") ON DELETE SET NULL,
	CONSTRAINT "email_campaign_linked_resource_version_id_foreign"
		FOREIGN KEY ("linked_resource_version_id") REFERENCES "public"."resource_version"("id") ON DELETE SET NULL,
	CONSTRAINT "email_campaign_linked_announcement_id_foreign"
		FOREIGN KEY ("linked_announcement_id") REFERENCES "public"."announcement"("id") ON DELETE SET NULL,
	CONSTRAINT "email_campaign_proposal_id_foreign"
		FOREIGN KEY ("proposal_id") REFERENCES "public"."staff_proposal"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_campaign_status_scheduled_at_index"
	ON "email_campaign" USING btree ("status", "scheduled_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_campaign_linked_resource_id_index"
	ON "email_campaign" USING btree ("linked_resource_id") WHERE "linked_resource_id" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "email_flow" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"trigger_kind" text NOT NULL,
	"message_class" text NOT NULL,
	"topic" text,
	"active" boolean DEFAULT false NOT NULL,
	"activated_at" timestamp with time zone,
	"quiet_hours_tz" text DEFAULT 'Europe/Amsterdam' NOT NULL,
	"quiet_start_hour" smallint DEFAULT 8 NOT NULL,
	"quiet_end_hour" smallint DEFAULT 18 NOT NULL,
	"max_marketing_per_7d" smallint DEFAULT 2 NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stop_conditions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_flow_slug_unique" UNIQUE ("slug"),
	CONSTRAINT "email_flow_trigger_kind_check" CHECK (
		"trigger_kind" IN (
			'org_created',
			'offer_signed',
			'room_invited',
			'training_upcoming',
			'renewal_upcoming',
			'org_dormant',
			'legal_published'
		)
	),
	CONSTRAINT "email_flow_message_class_check" CHECK ("message_class" IN ('service', 'product', 'marketing')),
	CONSTRAINT "email_flow_topic_check" CHECK (
		"topic" IS NULL OR "topic" IN ('product_updates', 'onboarding_tips', 'usage_reviews', 'events_and_community')
	),
	CONSTRAINT "email_flow_topic_required_check" CHECK (
		"message_class" = 'service' OR "topic" IS NOT NULL
	),
	CONSTRAINT "email_flow_quiet_hours_check" CHECK (
		"quiet_start_hour" >= 0 AND "quiet_start_hour" <= 23
		AND "quiet_end_hour" >= 0 AND "quiet_end_hour" <= 24
		AND "quiet_start_hour" < "quiet_end_hour"
	),
	CONSTRAINT "email_flow_max_marketing_check" CHECK ("max_marketing_per_7d" >= 1 AND "max_marketing_per_7d" <= 14)
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "email_flow_enrollment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"flow_id" uuid NOT NULL,
	"trigger_entity_id" text NOT NULL,
	"recipient_email" text NOT NULL,
	"app_user_id" uuid,
	"org_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"current_step_index" integer DEFAULT 0 NOT NULL,
	"next_run_at" timestamp with time zone,
	"stopped_reason" text,
	"enrolled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_flow_enrollment_unique" UNIQUE ("flow_id", "trigger_entity_id", "recipient_email"),
	CONSTRAINT "email_flow_enrollment_status_check" CHECK ("status" IN ('active', 'completed', 'stopped', 'paused')),
	CONSTRAINT "email_flow_enrollment_step_index_check" CHECK ("current_step_index" >= 0),
	CONSTRAINT "email_flow_enrollment_flow_id_foreign"
		FOREIGN KEY ("flow_id") REFERENCES "public"."email_flow"("id") ON DELETE CASCADE,
	CONSTRAINT "email_flow_enrollment_app_user_id_foreign"
		FOREIGN KEY ("app_user_id") REFERENCES "public"."app_user"("id") ON DELETE SET NULL,
	CONSTRAINT "email_flow_enrollment_org_id_foreign"
		FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_flow_enrollment_due_index"
	ON "email_flow_enrollment" USING btree ("status", "next_run_at") WHERE "status" = 'active';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_flow_enrollment_recipient_email_index"
	ON "email_flow_enrollment" USING btree (lower("recipient_email"));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_flow_enrollment_org_id_index"
	ON "email_flow_enrollment" USING btree ("org_id") WHERE "org_id" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "email_send" (
	"id" uuid PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"campaign_id" uuid,
	"flow_id" uuid,
	"flow_enrollment_id" uuid,
	"step_index" integer,
	"recipient_email" text,
	"email_hash" text NOT NULL,
	"app_user_id" uuid,
	"org_id" uuid,
	"message_class" text NOT NULL,
	"topic" text,
	"locale" text NOT NULL,
	"subject" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"provider" text,
	"provider_message_id" text,
	"error_message" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_send_idempotency_key_unique" UNIQUE ("idempotency_key"),
	CONSTRAINT "email_send_message_class_check" CHECK ("message_class" IN ('service', 'product', 'marketing')),
	CONSTRAINT "email_send_topic_check" CHECK (
		"topic" IS NULL OR "topic" IN ('product_updates', 'onboarding_tips', 'usage_reviews', 'events_and_community')
	),
	CONSTRAINT "email_send_status_check" CHECK (
		"status" IN ('queued', 'sent', 'suppressed', 'failed', 'bounced', 'complained')
	),
	CONSTRAINT "email_send_campaign_id_foreign"
		FOREIGN KEY ("campaign_id") REFERENCES "public"."email_campaign"("id") ON DELETE SET NULL,
	CONSTRAINT "email_send_flow_id_foreign"
		FOREIGN KEY ("flow_id") REFERENCES "public"."email_flow"("id") ON DELETE SET NULL,
	CONSTRAINT "email_send_flow_enrollment_id_foreign"
		FOREIGN KEY ("flow_enrollment_id") REFERENCES "public"."email_flow_enrollment"("id") ON DELETE SET NULL,
	CONSTRAINT "email_send_app_user_id_foreign"
		FOREIGN KEY ("app_user_id") REFERENCES "public"."app_user"("id") ON DELETE SET NULL,
	CONSTRAINT "email_send_org_id_foreign"
		FOREIGN KEY ("org_id") REFERENCES "public"."org"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_send_email_hash_sent_at_index"
	ON "email_send" USING btree ("email_hash", "sent_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_send_campaign_id_status_index"
	ON "email_send" USING btree ("campaign_id", "status") WHERE "campaign_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_send_flow_id_created_at_index"
	ON "email_send" USING btree ("flow_id", "created_at" DESC) WHERE "flow_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_send_provider_msg_id_index"
	ON "email_send" USING btree ("provider_message_id") WHERE "provider_message_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_send_recipient_email_lower_index"
	ON "email_send" USING btree (lower("recipient_email")) WHERE "recipient_email" IS NOT NULL;
--> statement-breakpoint

-- Seed v1 versioned consent wordings (EN + NL) for GDPR Art. 7(1) proof
INSERT INTO "email_consent_wording" ("version", "topic", "legal_basis", "body_by_locale")
VALUES
	(
		'soft_opt_in_paid_org_v1',
		'product_updates',
		'soft_opt_in',
		'{
			"en-US": "As part of your organisation''s paid dembrane plan, we send occasional product updates, onboarding tips, and usage reviews. You can opt out now or at any time via any email or your account settings.",
			"nl-NL": "Als onderdeel van het betaalde dembrane-abonnement van je organisatie sturen we af en toe productupdates, tips om te starten en gebruiksoverzichten. Je kunt je nu of op elk moment uitschrijven via elke e-mail of je accountinstellingen."
		}'::jsonb
	),
	(
		'explicit_opt_in_product_v1',
		'product_updates',
		'explicit_consent',
		'{
			"en-US": "Send me product updates and release notes from dembrane. You can unsubscribe at any time.",
			"nl-NL": "Stuur mij productupdates en releasenotes van dembrane. Je kunt je op elk moment uitschrijven."
		}'::jsonb
	),
	(
		'explicit_opt_in_onboarding_v1',
		'onboarding_tips',
		'explicit_consent',
		'{
			"en-US": "Send me practical getting-started tips for using dembrane. You can unsubscribe at any time.",
			"nl-NL": "Stuur mij praktische tips om aan de slag te gaan met dembrane. Je kunt je op elk moment uitschrijven."
		}'::jsonb
	),
	(
		'explicit_opt_in_events_v1',
		'events_and_community',
		'explicit_consent',
		'{
			"en-US": "Send me the dembrane newsletter, training invitations, and community events. You can unsubscribe at any time.",
			"nl-NL": "Stuur mij de dembrane nieuwsbrief, trainingsuitnodigingen en evenementen. Je kunt je op elk moment uitschrijven."
		}'::jsonb
	)
ON CONFLICT ("version") DO NOTHING;
--> statement-breakpoint

-- Seed canonical automated flows (all inactive by default; switching active sets activated_at to prevent backfill)
INSERT INTO "email_flow" (
	"id", "slug", "name", "description", "trigger_kind", "message_class", "topic",
	"active", "quiet_hours_tz", "quiet_start_hour", "quiet_end_hour", "max_marketing_per_7d",
	"steps", "stop_conditions"
)
VALUES
	(
		'01960000-0000-7000-8000-000000000001',
		'org-onboarding-tips',
		'New organisation onboarding tips',
		'Guided getting-started emails for newly created organisations (D0, D3, D7, D14). Requires explicit opt-in on free tier; soft opt-in on paid tier.',
		'org_created',
		'marketing',
		'onboarding_tips',
		false,
		'Europe/Amsterdam', 8, 18, 2,
		'[{"delayHours":0,"subjectByLocale":{"en-US":"Getting started with dembrane","nl-NL":"Aan de slag met dembrane"},"bodyMarkdownByLocale":{"en-US":"Welcome to dembrane, {{first_name}}.","nl-NL":"Welkom bij dembrane, {{first_name}}."}},{"delayHours":72,"subjectByLocale":{"en-US":"Set up your first project in dembrane","nl-NL":"Richt je eerste project in bij dembrane"},"bodyMarkdownByLocale":{"en-US":"A short guide to running your first conversation.","nl-NL":"Een korte handleiding voor je eerste gesprek."}},{"delayHours":168,"subjectByLocale":{"en-US":"Turning conversations into structured insights","nl-NL":"Van gesprekken naar gestructureerde inzichten"},"bodyMarkdownByLocale":{"en-US":"How teams review transcripts and share findings.","nl-NL":"Hoe teams transcripten bekijken en inzichten delen."}}]'::jsonb,
		'["org_activated","org_upgraded_to_paid","unsubscribed"]'::jsonb
	),
	(
		'01960000-0000-7000-8000-000000000002',
		'offer-signed-rollout',
		'Welcome and rollout kickoff',
		'Service onboarding emails after an organisation signs an offer (+1d rollout checklist, +7d check-in).',
		'offer_signed',
		'service',
		NULL,
		false,
		'Europe/Amsterdam', 8, 18, 2,
		'[{"delayHours":24,"subjectByLocale":{"en-US":"Next steps for rolling out dembrane at {{org_name}}","nl-NL":"Volgende stappen voor de uitrol van dembrane bij {{org_name}}"},"bodyMarkdownByLocale":{"en-US":"Thank you for signing. Here is your rollout checklist and training booking link.","nl-NL":"Bedankt voor het ondertekenen. Hier vind je de checklist voor de uitrol en de link om een training te plannen."}},{"delayHours":168,"subjectByLocale":{"en-US":"How is setup going at {{org_name}}?","nl-NL":"Hoe gaat de opstart bij {{org_name}}?"},"bodyMarkdownByLocale":{"en-US":"Checking in to see if your team needs anything for launch.","nl-NL":"Even een korte check om te horen of je team nog iets nodig heeft voor de start."}}]'::jsonb,
		'["offer_voided","training_booked"]'::jsonb
	),
	(
		'01960000-0000-7000-8000-000000000003',
		'data-room-follow-up',
		'Shared workspace invite follow-up',
		'Alerts account owner after 3 days when an invited room person has not opened the shared workspace; queues optional follow-up at day 7.',
		'room_invited',
		'service',
		NULL,
		false,
		'Europe/Amsterdam', 8, 18, 2,
		'[{"delayHours":72,"internalOwnerOnly":true,"subjectByLocale":{"en-US":"Room invite unopened for 3 days: {{org_name}}","nl-NL":"Uitnodiging dataruimte al 3 dagen ongeopend: {{org_name}}"},"bodyMarkdownByLocale":{"en-US":"{{recipient_email}} has not opened the shared workspace for {{org_name}} yet.","nl-NL":"{{recipient_email}} heeft de gedeelde werkruimte voor {{org_name}} nog niet geopend."}}]'::jsonb,
		'["room_viewed","room_access_granted","deal_closed_lost"]'::jsonb
	),
	(
		'01960000-0000-7000-8000-000000000004',
		'training-session-reminders',
		'Training session reminders',
		'Service reminders for registered attendees at T-48h and T-2h before a scheduled training session.',
		'training_upcoming',
		'service',
		NULL,
		false,
		'Europe/Amsterdam', 8, 18, 2,
		'[{"offsetMinutesBeforeStart":2880,"subjectByLocale":{"en-US":"Reminder: your dembrane training is in 2 days","nl-NL":"Herinnering: je dembrane-training is over 2 dagen"},"bodyMarkdownByLocale":{"en-US":"Your training session starts soon. Meeting link and preparation notes are below.","nl-NL":"Je training start binnenkort. De vergaderlink en voorbereiding vind je hieronder."}},{"offsetMinutesBeforeStart":120,"subjectByLocale":{"en-US":"Starting in 2 hours: dembrane training","nl-NL":"Over 2 uur: dembrane-training"},"bodyMarkdownByLocale":{"en-US":"Your session begins in two hours.","nl-NL":"Je sessie begint over twee uur."}}]'::jsonb,
		'["session_cancelled","attendance_withdrawn"]'::jsonb
	),
	(
		'01960000-0000-7000-8000-000000000005',
		'renewals-and-expiry',
		'Renewals, offers, and licence expiry notices',
		'Service reminders for offers expiring within 7 days, compliance records within 30 days, and practitioner licences within 30 days.',
		'renewal_upcoming',
		'service',
		NULL,
		false,
		'Europe/Amsterdam', 8, 18, 2,
		'[{"delayHours":0,"subjectByLocale":{"en-US":"Action needed: upcoming expiry for {{org_name}}","nl-NL":"Actie vereist: naderende vervaldatum voor {{org_name}}"},"bodyMarkdownByLocale":{"en-US":"An item for {{org_name}} is approaching its expiry date.","nl-NL":"Een item voor {{org_name}} nadert de vervaldatum."}}]'::jsonb,
		'["offer_signed","licence_renewed","compliance_record_updated"]'::jsonb
	),
	(
		'01960000-0000-7000-8000-000000000006',
		'quiet-org-reengagement',
		'Quiet organisation re-engagement',
		'Alerts the account manager at 30 days of zero active logins on a paid org, then optionally nudges org owners 7 days later if still quiet.',
		'org_dormant',
		'product',
		'product_updates',
		false,
		'Europe/Amsterdam', 8, 18, 2,
		'[{"delayHours":0,"internalOwnerOnly":true,"subjectByLocale":{"en-US":"Quiet account alert: {{org_name}} (30 days inactive)","nl-NL":"Signaal inactief account: {{org_name}} (30 dagen geen login)"},"bodyMarkdownByLocale":{"en-US":"No member of {{org_name}} has signed in during the last 30 days.","nl-NL":"Geen enkel lid van {{org_name}} heeft de afgelopen 30 dagen ingelogd."}},{"delayHours":168,"subjectByLocale":{"en-US":"Checking in from dembrane","nl-NL":"Even contact vanuit dembrane"},"bodyMarkdownByLocale":{"en-US":"We noticed your team has been quiet lately. Reply directly if we can help with your next project.","nl-NL":"We zagen dat het even rustig was bij jullie team. Reageer gerust als we kunnen helpen bij een volgend project."}}]'::jsonb,
		'["org_member_logged_in","account_manager_paused","unsubscribed"]'::jsonb
	),
	(
		'01960000-0000-7000-8000-000000000007',
		'legal-resource-published',
		'Legal and sub-processor update draft trigger',
		'Creates a draft service email campaign whenever a new version of a legal, DPA, or sub-processor Resource is published (DPA Art. 9.2 30-day / GT&C Art. 15 60-day notice). Never auto-sends without human approval.',
		'legal_published',
		'service',
		NULL,
		false,
		'Europe/Amsterdam', 8, 18, 2,
		'[{"delayHours":0,"draftCampaignOnly":true,"subjectByLocale":{"en-US":"Important notice: update to dembrane legal documentation","nl-NL":"Belangrijke melding: wijziging in juridische documentatie van dembrane"},"bodyMarkdownByLocale":{"en-US":"We have published a new version of our legal documentation. Review the changes and effective date below.","nl-NL":"We hebben een nieuwe versie van onze juridische documentatie gepubliceerd. Bekijk de wijzigingen en ingangsdatum hieronder."}}]'::jsonb,
		'[]'::jsonb
	)
ON CONFLICT ("slug") DO NOTHING;
