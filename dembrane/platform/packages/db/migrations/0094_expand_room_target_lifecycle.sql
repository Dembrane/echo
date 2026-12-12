-- Validate the current target on every client read, including view tracking.
CREATE OR REPLACE FUNCTION staff_room_target_live(client_id uuid, target_kind text, target_key uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN target_key IS NULL THEN true
    WHEN target_kind = 'document' THEN EXISTS (
      SELECT 1 FROM account_document d WHERE d.id = target_key AND d.org_id = client_id
    )
    WHEN target_kind IN ('conversation', 'project') THEN EXISTS (
      SELECT 1 FROM account_shared_workspace r
      JOIN workspace w ON w.id = r.workspace_id AND w.deleted_at IS NULL
      JOIN project p ON p.workspace_id = w.id AND p.deleted_at IS NULL
      WHERE r.org_id = client_id AND CASE WHEN target_kind = 'project' THEN p.id = target_key
        ELSE EXISTS (
          SELECT 1 FROM conversation c JOIN project src ON src.id = c.project_id
          WHERE c.id = target_key AND c.deleted_at IS NULL AND src.deleted_at IS NULL AND
            (c.project_id = p.id OR (staff_internal_recording_source(src.workspace_id, w.org_id)
              AND EXISTS (SELECT 1 FROM project_conversation_link l
                WHERE l.project_id = p.id AND l.conversation_id = c.id)))
        ) END
    )
    ELSE true
  END
$$;
--> statement-breakpoint
-- Preserve view counts without retaining the copy of the recording's title or summary.
CREATE OR REPLACE FUNCTION staff_unlink_recording() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM project_chat_conversation a USING project_chat h
    WHERE a.project_chat_id = h.id AND h.project_id = OLD.project_id AND a.conversation_id = OLD.conversation_id;
  UPDATE account_room_item i SET visible_to_client = false, title = 'Recording removed',
      description = NULL, external_url = NULL
    FROM project p JOIN account_shared_workspace r ON r.workspace_id = p.workspace_id
    WHERE p.id = OLD.project_id AND i.org_id = r.org_id AND i.kind = 'conversation'
      AND i.target_id = OLD.conversation_id AND NOT EXISTS (
        SELECT 1 FROM project_conversation_link l JOIN project other ON other.id = l.project_id
        WHERE other.workspace_id = p.workspace_id AND l.conversation_id = OLD.conversation_id
      );
  RETURN OLD;
END $$;
--> statement-breakpoint
UPDATE account_room_item i SET visible_to_client = false, title = 'Recording removed',
  description = NULL, external_url = NULL
  WHERE i.kind = 'conversation' AND i.target_id IS NOT NULL AND
    NOT staff_room_target_live(i.org_id, i.kind, i.target_id);
--> statement-breakpoint
-- Expire before referential cascades lose the destination. An update that
-- transfers a room also disqualifies the new workspace as an internal source.
CREATE OR REPLACE FUNCTION staff_expire_recording_links() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected uuid[];
BEGIN
  IF TG_TABLE_NAME = 'conversation' THEN
    DELETE FROM project_conversation_link WHERE conversation_id = OLD.id;
  ELSIF TG_TABLE_NAME = 'project' THEN
    DELETE FROM project_conversation_link WHERE project_id = OLD.id OR conversation_id IN
      (SELECT c.id FROM conversation c WHERE c.project_id = OLD.id);
  ELSE
    IF TG_TABLE_NAME = 'workspace' THEN affected := ARRAY[OLD.id];
    ELSIF TG_OP = 'INSERT' THEN affected := ARRAY[NEW.workspace_id];
    ELSIF TG_OP = 'DELETE' THEN affected := ARRAY[OLD.workspace_id];
    ELSE affected := ARRAY[OLD.workspace_id,NEW.workspace_id]; END IF;
    DELETE FROM project_conversation_link WHERE project_id IN
      (SELECT p.id FROM project p WHERE p.workspace_id = ANY(affected))
      OR conversation_id IN (SELECT c.id FROM conversation c JOIN project p ON p.id = c.project_id
        WHERE p.workspace_id = ANY(affected));
  END IF;
  RETURN COALESCE(NEW,OLD);
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_expire_links ON account_shared_workspace;
--> statement-breakpoint
CREATE TRIGGER staff_expire_links BEFORE UPDATE OF org_id,workspace_id ON account_shared_workspace
  FOR EACH ROW WHEN ((OLD.org_id,OLD.workspace_id) IS DISTINCT FROM (NEW.org_id,NEW.workspace_id))
  EXECUTE FUNCTION staff_expire_recording_links();
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_expire_on_registration ON account_shared_workspace;
--> statement-breakpoint
CREATE TRIGGER staff_expire_on_registration AFTER INSERT ON account_shared_workspace
  FOR EACH ROW EXECUTE FUNCTION staff_expire_recording_links();
--> statement-breakpoint
DO $$ DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['project','conversation','workspace','account_shared_workspace'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS staff_expire_on_delete ON %I',tbl);
    EXECUTE format('CREATE TRIGGER staff_expire_on_delete BEFORE DELETE ON %I
      FOR EACH ROW EXECUTE FUNCTION staff_expire_recording_links()',tbl);
  END LOOP;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_replace_recording ON project_conversation_link;
--> statement-breakpoint
CREATE TRIGGER staff_replace_recording AFTER UPDATE OF project_id, conversation_id ON project_conversation_link
  FOR EACH ROW WHEN ((OLD.project_id,OLD.conversation_id) IS DISTINCT FROM (NEW.project_id,NEW.conversation_id))
  EXECUTE FUNCTION staff_unlink_recording();
