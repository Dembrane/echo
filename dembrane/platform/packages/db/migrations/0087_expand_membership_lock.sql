-- expand: adding someone to an organisation or workspace, or bringing them back, waits for a
-- transaction that holds their app_user row for update. A new row already does through its
-- foreign key; bringing an old one back changes no key and has to ask.
CREATE OR REPLACE FUNCTION public.membership_person_lock() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.deleted_at IS NULL THEN
        PERFORM 1 FROM app_user WHERE id = NEW.user_id FOR KEY SHARE;
    END IF;
    RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER org_membership_person_lock BEFORE UPDATE OF deleted_at, user_id ON org_membership
    FOR EACH ROW EXECUTE FUNCTION public.membership_person_lock();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER workspace_membership_person_lock BEFORE UPDATE OF deleted_at, user_id ON workspace_membership
    FOR EACH ROW EXECUTE FUNCTION public.membership_person_lock();
