-- A recording may be shared only from an internal workspace into a room on the same host.
-- Other clients' rooms, including legacy ones on that host, are never internal sources.
CREATE OR REPLACE FUNCTION staff_internal_recording_source(source_id uuid, host_id uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM workspace w
    WHERE w.id = source_id AND w.org_id = host_id AND w.deleted_at IS NULL
      AND COALESCE(lower(trim(w.usage_context)), '') IN ('', 'internal')
      AND w.effective_client_team_id IS NULL AND NULLIF(trim(w.data_owner_email), '') IS NULL
      AND (w.billed_to_team_id IS NULL OR w.billed_to_team_id = w.org_id)
      AND NOT EXISTS (SELECT 1 FROM account_shared_workspace r WHERE r.workspace_id = w.id)
  )
$$;
--> statement-breakpoint
-- Removing a shortcut also removes its use as live chat context. Keep the canonical
-- recording and any chat on its own project. Hide copied titles and summaries immediately.
CREATE OR REPLACE FUNCTION staff_unlink_recording() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM project_chat_conversation a USING project_chat h
    WHERE a.project_chat_id = h.id AND h.project_id = OLD.project_id AND a.conversation_id = OLD.conversation_id;
  UPDATE account_room_item i SET visible_to_client = false, description = NULL
    FROM project p JOIN account_shared_workspace r ON r.workspace_id = p.workspace_id
    WHERE p.id = OLD.project_id AND i.org_id = r.org_id AND i.kind = 'conversation'
      AND i.target_id = OLD.conversation_id AND NOT EXISTS (
        SELECT 1 FROM project_conversation_link l JOIN project other ON other.id = l.project_id
        WHERE other.workspace_id = p.workspace_id AND l.conversation_id = OLD.conversation_id
      );
  RETURN OLD;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_unlink_recording ON project_conversation_link;
--> statement-breakpoint
CREATE TRIGGER staff_unlink_recording AFTER DELETE ON project_conversation_link
  FOR EACH ROW EXECUTE FUNCTION staff_unlink_recording();
--> statement-breakpoint
-- Only registered rooms may receive shortcuts. Remove pre-existing ineligible links.
DELETE FROM project_conversation_link l WHERE NOT EXISTS (
  SELECT 1 FROM project target JOIN workspace room ON room.id = target.workspace_id
  JOIN account_shared_workspace r ON r.workspace_id = room.id
  JOIN conversation c ON c.id = l.conversation_id JOIN project src ON src.id = c.project_id
  WHERE target.id = l.project_id AND target.deleted_at IS NULL AND room.deleted_at IS NULL
    AND c.deleted_at IS NULL AND src.deleted_at IS NULL
    AND staff_internal_recording_source(src.workspace_id, room.org_id)
);
--> statement-breakpoint
-- Before a recording or either project changes ownership, remove the shortcut while
-- the destination room can still be resolved. Restoring a deleted row never re-shares it.
CREATE OR REPLACE FUNCTION staff_expire_recording_links() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE wid uuid;
BEGIN
  IF TG_TABLE_NAME = 'conversation' THEN
    DELETE FROM project_conversation_link WHERE conversation_id = OLD.id;
  ELSIF TG_TABLE_NAME = 'project' THEN
    DELETE FROM project_conversation_link WHERE project_id = OLD.id OR conversation_id IN
      (SELECT c.id FROM conversation c WHERE c.project_id = OLD.id);
  ELSE
    IF TG_TABLE_NAME = 'workspace' THEN wid := OLD.id;
    ELSIF TG_OP = 'INSERT' THEN wid := NEW.workspace_id;
    ELSE wid := OLD.workspace_id; END IF;
    DELETE FROM project_conversation_link WHERE project_id IN
      (SELECT p.id FROM project p WHERE p.workspace_id = wid)
      OR conversation_id IN (SELECT c.id FROM conversation c JOIN project p ON p.id = c.project_id
        WHERE p.workspace_id = wid);
  END IF;
  RETURN COALESCE(NEW,OLD);
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_expire_links ON conversation;
--> statement-breakpoint
CREATE TRIGGER staff_expire_links BEFORE UPDATE OF project_id, deleted_at ON conversation
  FOR EACH ROW WHEN ((OLD.project_id,OLD.deleted_at) IS DISTINCT FROM (NEW.project_id,NEW.deleted_at))
  EXECUTE FUNCTION staff_expire_recording_links();
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_expire_links ON project;
--> statement-breakpoint
CREATE TRIGGER staff_expire_links BEFORE UPDATE OF workspace_id, deleted_at ON project
  FOR EACH ROW WHEN ((OLD.workspace_id,OLD.deleted_at) IS DISTINCT FROM (NEW.workspace_id,NEW.deleted_at))
  EXECUTE FUNCTION staff_expire_recording_links();
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_expire_links ON workspace;
--> statement-breakpoint
CREATE TRIGGER staff_expire_links BEFORE UPDATE OF org_id, deleted_at, usage_context, effective_client_team_id, billed_to_team_id, data_owner_email ON workspace
  FOR EACH ROW WHEN ((OLD.org_id,OLD.deleted_at,OLD.usage_context,OLD.effective_client_team_id,OLD.billed_to_team_id,OLD.data_owner_email)
    IS DISTINCT FROM (NEW.org_id,NEW.deleted_at,NEW.usage_context,NEW.effective_client_team_id,NEW.billed_to_team_id,NEW.data_owner_email))
  EXECUTE FUNCTION staff_expire_recording_links();
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_expire_links ON account_shared_workspace;
--> statement-breakpoint
CREATE TRIGGER staff_expire_links BEFORE INSERT OR DELETE OR UPDATE OF org_id, workspace_id ON account_shared_workspace
  FOR EACH ROW EXECUTE FUNCTION staff_expire_recording_links();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION staff_check_recording_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM project target JOIN workspace room ON room.id = target.workspace_id
    JOIN account_shared_workspace r ON r.workspace_id = room.id
    JOIN conversation c ON c.id = NEW.conversation_id JOIN project src ON src.id = c.project_id
    JOIN workspace origin ON origin.id = src.workspace_id
    WHERE target.id = NEW.project_id AND target.deleted_at IS NULL AND room.deleted_at IS NULL
      AND c.deleted_at IS NULL AND src.deleted_at IS NULL
      AND staff_internal_recording_source(origin.id, room.org_id)
    FOR SHARE OF target, room, r, c, src, origin;
  IF NOT FOUND THEN RAISE EXCEPTION 'ineligible recording shortcut' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS staff_check_recording_link ON project_conversation_link;
--> statement-breakpoint
CREATE TRIGGER staff_check_recording_link BEFORE INSERT OR UPDATE OF conversation_id, project_id ON project_conversation_link
  FOR EACH ROW EXECUTE FUNCTION staff_check_recording_link();
