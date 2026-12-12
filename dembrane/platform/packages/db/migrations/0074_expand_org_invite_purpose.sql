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

-- A room used to share the invitation that was pending when it was sent. Keep
-- its token (row id, address and grant time) and at most its original deadline.
-- If the invitee accepted in Members, keep the receipt, even after expiry.
-- A later invitation or an older use of the same room row is not evidence.
WITH shared AS (
  SELECT r.id AS person_id, r.org_id, r.email, r.invited_by, r.access_granted_at,
    gen_random_uuid() AS invite_id, i.accepted_at,
    least(i.expires_at, r.access_granted_at + interval '30 days') AS deadline
  FROM account_room_person r
  CROSS JOIN LATERAL (
    SELECT accepted_at, expires_at FROM org_invite
    WHERE org_id = r.org_id AND lower(email) = r.email AND purpose IN ('membership', 'signer')
      AND created_at <= r.access_granted_at AND deleted_at IS NULL
      AND ((accepted_at IS NULL AND expires_at > now() AND r.access_granted_at > now() - interval '30 days')
        OR (accepted_at >= r.access_granted_at AND accepted_at <= expires_at
          AND accepted_at <= r.access_granted_at + interval '30 days'))
    ORDER BY accepted_at NULLS LAST, expires_at, id LIMIT 1
  ) i
  WHERE r.org_invite_id IS NULL AND (
    SELECT e.type FROM account_event e WHERE e.org_id = r.org_id AND e.subject_id = r.id::text
      AND e.type IN ('room.person_invited', 'room.person_added')
    ORDER BY e.created_at DESC, e.id DESC LIMIT 1
  ) = 'room.person_invited'
), issued AS (
  INSERT INTO org_invite (id, org_id, email, role, purpose, invited_by, created_at, expires_at, accepted_at)
  SELECT invite_id, org_id, email, 'member', 'room', invited_by, access_granted_at, deadline, accepted_at FROM shared
  RETURNING id
)
UPDATE account_room_person r SET org_invite_id = s.invite_id
FROM shared s JOIN issued i ON i.id = s.invite_id WHERE r.id = s.person_id;--> statement-breakpoint

-- Older code populated app_user_id when sending to an existing account. That
-- lookup is not acceptance. Do not leave it as a grant after expiry or withdrawal.
UPDATE account_room_person r SET app_user_id = NULL
WHERE r.app_user_id IS NOT NULL AND r.access_granted_at IS NOT NULL
  AND (r.org_invite_id IS NOT NULL OR (
    SELECT e.type FROM account_event e WHERE e.org_id = r.org_id AND e.subject_id = r.id::text
      AND e.type IN ('room.person_invited', 'room.person_added')
    ORDER BY e.created_at DESC, e.id DESC LIMIT 1
  ) = 'room.person_invited')
  AND NOT EXISTS (SELECT 1 FROM org_invite i WHERE i.id = r.org_invite_id
    AND i.org_id = r.org_id AND i.email = r.email AND i.purpose = 'room'
    AND i.accepted_at BETWEEN r.access_granted_at AND i.expires_at AND i.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM app_user u JOIN account_event e ON e.actor_user_id = u.directus_user_id
      WHERE u.id = r.app_user_id AND e.org_id = r.org_id AND e.subject_id = r.id::text
        AND e.type = 'room.invite_accepted' AND e.created_at >= r.access_granted_at));--> statement-breakpoint

-- Accepting from the old invitation list did not bind the room row. Bind only
-- a verified account which already belonged at acceptance. A later owner of
-- the same address must not inherit the previous person's room.
UPDATE account_room_person r SET app_user_id = m.user_id
FROM org_invite i JOIN org_membership m ON m.org_id = i.org_id
  JOIN app_user u ON u.id = m.user_id JOIN auth_user a ON a.id = u.directus_user_id
WHERE r.app_user_id IS NULL AND r.org_invite_id = i.id AND r.org_id = i.org_id
  AND i.purpose = 'room' AND i.email = r.email AND i.deleted_at IS NULL
  AND i.accepted_at BETWEEN r.access_granted_at AND i.expires_at
  AND m.created_at <= i.accepted_at AND m.deleted_at IS NULL
  AND lower(a.email) = r.email AND a.email_verified;
