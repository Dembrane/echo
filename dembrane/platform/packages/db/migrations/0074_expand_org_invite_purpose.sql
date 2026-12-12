-- The same address can have several independent invitations. A Members link must
-- not borrow the deadline or authority of a room link or a signer's Billing hold.
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "org_invite" ADD COLUMN IF NOT EXISTS "purpose" varchar(16) DEFAULT 'membership' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "org_invite" ADD CONSTRAINT "org_invite_purpose_check"
    CHECK (purpose = 'membership' OR (purpose = 'room' AND role = 'member')
      OR (purpose = 'signer' AND role = 'billing')) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

-- Only the original id, organisation and address prove who issued an invitation.
-- A Billing role by itself could equally well be an ordinary Members invitation.
UPDATE org_invite i SET purpose = 'signer'
FROM account_event e
WHERE i.purpose = 'membership' AND i.role = 'billing' AND i.org_id = e.org_id
  AND e.type IN ('document.signer_named', 'document.signer_replaced', 'room.person_removed')
  AND e.detail->>'invite_id' = i.id::text AND lower(e.detail->>'email') = lower(i.email);--> statement-breakpoint
UPDATE org_invite i SET purpose = 'room'
FROM account_room_person r
WHERE i.purpose = 'membership' AND i.role = 'member' AND i.org_id = r.org_id
  AND r.org_invite_id = i.id AND r.email = lower(i.email);--> statement-breakpoint

-- Older rooms could reuse a still-pending invitation that had arrived first. Keep
-- their mailed token (row id, address and grant time) and at most its old deadline.
-- An unrelated later invitation must never revive an expired or withdrawn link.
WITH shared AS (
  SELECT r.id AS person_id, r.org_id, r.email, r.invited_by, r.access_granted_at,
    gen_random_uuid() AS invite_id, least(i.expires_at, r.access_granted_at + interval '30 days') AS deadline
  FROM account_room_person r
  CROSS JOIN LATERAL (
    SELECT expires_at FROM org_invite
    WHERE org_id = r.org_id AND lower(email) = r.email AND purpose IN ('membership', 'signer')
      AND created_at <= r.access_granted_at AND expires_at > now()
      AND accepted_at IS NULL AND deleted_at IS NULL
    ORDER BY expires_at, id LIMIT 1
  ) i
  WHERE r.org_invite_id IS NULL AND r.access_granted_at > now() - interval '30 days'
    AND EXISTS (SELECT 1 FROM account_event e WHERE e.org_id = r.org_id
      AND e.type = 'room.person_invited' AND e.subject_id = r.id::text)
    AND NOT EXISTS (SELECT 1 FROM org_membership m WHERE m.org_id = r.org_id
      AND m.user_id = r.app_user_id AND m.deleted_at IS NULL)
), issued AS (
  INSERT INTO org_invite (id, org_id, email, role, purpose, invited_by, created_at, expires_at)
  SELECT invite_id, org_id, email, 'member', 'room', invited_by, access_granted_at, deadline FROM shared
  RETURNING id
)
UPDATE account_room_person r SET org_invite_id = s.invite_id
FROM shared s JOIN issued i ON i.id = s.invite_id WHERE r.id = s.person_id;
