-- Imports each support_request row as a ticket once (imported_at marks it); the next release reruns it, then drops the table.
CREATE OR REPLACE FUNCTION "support_import_requests"() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
	uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
	marker constant text := E'\nMessage:\n';
	r record;
	opened timestamptz;
	requester uuid;
	ws uuid;
	ws_org uuid;
	org uuid;
	head text;
	said text;
	subject text;
	conversation text;
	files jsonb;
	ticket uuid;
	done timestamptz;
	imported integer := 0;
BEGIN
	FOR r IN
		SELECT s.* FROM "support_request" s WHERE s."imported_at" IS NULL
		ORDER BY s."created_at" NULLS FIRST, s."id"
	LOOP
		opened := coalesce(r."created_at", now());
		SELECT d."id" INTO requester FROM "directus_users" d
		WHERE d."id" = CASE WHEN r."directus_user_id" ~ uuid_re THEN r."directus_user_id"::uuid END;
		IF requester IS NULL THEN
			SELECT d."id" INTO requester FROM "app_user" a JOIN "directus_users" d ON d."id" = a."directus_user_id"
			WHERE a."id" = CASE WHEN r."app_user_id" ~ uuid_re THEN r."app_user_id"::uuid END;
		END IF;
		SELECT w."id", w."org_id" INTO ws, ws_org FROM "workspace" w
		WHERE w."id" = CASE WHEN r."workspace_id" ~ uuid_re THEN r."workspace_id"::uuid END AND w."deleted_at" IS NULL;
		org := ws_org;
		IF org IS NULL AND requester IS NOT NULL THEN
			SELECT CASE WHEN count(DISTINCT m."org_id") = 1 THEN min(m."org_id"::text)::uuid END INTO org
			FROM "org_membership" m
			JOIN "app_user" a ON a."id" = m."user_id"
			JOIN "org" o ON o."id" = m."org_id"
			WHERE a."directus_user_id" = requester AND m."deleted_at" IS NULL AND o."deleted_at" IS NULL;
		END IF;

		-- Strip server lines and MCP prefix.
		head := '';
		conversation := NULL;
		said := coalesce(r."message", '');
		IF r."source" = 'dashboard' AND position(marker IN said) > 0 THEN
			head := left(said, position(marker IN said) - 1);
			said := substr(said, position(marker IN said) + length(marker));
		ELSIF r."source" = 'agent_mcp' THEN
			conversation := substring(said FROM '\nConversation: ([^\n]*)$');
			said := regexp_replace(said, '\nConversation: [^\n]*$', '');
			said := regexp_replace(said, '^\[[^\n]*? via MCP\] ', '');
		END IF;
		said := btrim(said, E' \t\r\n');
		subject := btrim(split_part(said, E'\n', 1), E' \t\r');
		IF subject = '' THEN
			subject := 'Imported request';
		ELSIF char_length(subject) > 80 THEN
			subject := rtrim(left(subject, 77), E' \t') || '...';
		END IF;

		-- Attach only keys from the server header.
		SELECT coalesce(jsonb_agg(jsonb_build_object(
			'key', 'feedback/' || f."report" || '/' || f."name",
			'filename', regexp_replace(f."name", '^[0-9]+-', ''),
			'content_type', CASE lower(substring(f."name" FROM '\.([A-Za-z0-9]+)$'))
				WHEN 'png' THEN 'image/png' WHEN 'jpg' THEN 'image/jpeg' WHEN 'jpeg' THEN 'image/jpeg'
				WHEN 'webp' THEN 'image/webp' WHEN 'gif' THEN 'image/gif' ELSE 'application/octet-stream' END,
			'size', 0) ORDER BY f."first"), '[]'::jsonb)
		INTO files
		FROM (
			SELECT x.m[1] AS "report", x.m[2] AS "name", min(x.n) AS "first"
			FROM regexp_matches(head, 'feedback/(?:attachments/)?([0-9a-fA-F-]{36})/([A-Za-z0-9._-]+)', 'g')
				WITH ORDINALITY AS x(m, n)
			GROUP BY 1, 2
		) f;

		ticket := gen_random_uuid();
		-- Forwarded, or handled by status in the old inbox.
		done := CASE WHEN r."forwarded_at" IS NOT NULL THEN r."forwarded_at"
			WHEN coalesce(r."status", 'new') <> 'new' THEN opened END;
		INSERT INTO "support_ticket" ("id", "kind", "scope", "org_id", "workspace_id", "subject", "status",
			"opened_by", "requester_user_id", "source", "context", "resolved_at", "forwarded_at", "created_at", "updated_at")
		VALUES (ticket, 'request',
			CASE WHEN requester IS NOT NULL AND ws IS NOT NULL THEN 'workspace' ELSE 'unplaced' END,
			org,
			CASE WHEN requester IS NOT NULL THEN ws END,
			subject,
			CASE WHEN done IS NOT NULL THEN 'resolved' ELSE 'waiting_on_dembrane' END,
			requester, requester, 'import',
			jsonb_strip_nulls(jsonb_build_object(
				'import_id', r."id"::text,
				'project_id', CASE WHEN r."project_id" ~ uuid_re THEN r."project_id" END,
				'chat_id', CASE WHEN coalesce(r."chat_id", r."project_chat_id") ~ uuid_re THEN coalesce(r."chat_id", r."project_chat_id") END,
				'conversation_id', CASE WHEN conversation ~ uuid_re THEN conversation END)),
			done, coalesce(r."forwarded_at", opened), opened, coalesce(done, opened));
		INSERT INTO "support_ticket_message" ("id", "ticket_id", "author_user_id", "from_staff", "visibility", "body", "attachments", "created_at")
		VALUES
			(gen_random_uuid(), ticket, requester, false, 'public', CASE WHEN said = '' THEN '(empty message)' ELSE said END, files, opened),
			(gen_random_uuid(), ticket, NULL, true, 'internal_note',
				'Imported from support request ' || r."id" || ' (source ' || coalesce(r."source", 'unknown') || E').\n\nAs stored:\n'
					|| coalesce(r."message", '') || coalesce(E'\n\nPage context:\n' || r."page_context", ''),
				'[]'::jsonb, opened + interval '1 millisecond');
		UPDATE "support_request" SET "imported_at" = now() WHERE "id" = r."id";
		imported := imported + 1;
	END LOOP;
	RETURN imported;
END $$;--> statement-breakpoint
DO $$ BEGIN
	IF to_regclass('public.support_request') IS NOT NULL THEN
		ALTER TABLE "support_request" ADD COLUMN IF NOT EXISTS "imported_at" timestamp with time zone;
		PERFORM "support_import_requests"();
	END IF;
END $$;
