-- The consent wording for usage reviews. 0070 seeded an explicit opt-in wording for three of
-- the four optional topics, so an opt-in to usage reviews was recorded with no wording at
-- all: nothing to show for what the person agreed to (GDPR Art. 7(1)). The words are the ones
-- the demo seed has used for this version, so a version has one text everywhere. Idempotent.
INSERT INTO "email_consent_wording" ("version", "topic", "legal_basis", "body_by_locale")
VALUES
	(
		'explicit_opt_in_usage_reviews_v1',
		'usage_reviews',
		'explicit_consent',
		'{
			"en-US": "Send me a short review of how my organisation uses dembrane, a few times a year. You can unsubscribe at any time.",
			"nl-NL": "Stuur mij een paar keer per jaar een kort overzicht van hoe mijn organisatie dembrane gebruikt. Je kunt je op elk moment uitschrijven."
		}'::jsonb
	)
ON CONFLICT ("version") DO NOTHING;
