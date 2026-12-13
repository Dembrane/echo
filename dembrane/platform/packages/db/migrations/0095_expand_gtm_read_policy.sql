-- Reading the network is a separate, human-only permission. Neither an
-- existing account grant nor a key should acquire access on upgrade.
INSERT INTO staff_policy(name) VALUES ('staff:gtm_signals') ON CONFLICT DO NOTHING;
