-- When an outside provider says the person last signed in, which decides whether a sign-in is
-- recent enough for an action that cannot be taken back. One nullable column: sessions from
-- before this release read as before. Safe to run twice.
ALTER TABLE "auth_session" ADD COLUMN IF NOT EXISTS "authenticated_at" timestamp with time zone;
