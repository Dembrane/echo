# Data room access and invitation lifetimes

## Who can do what

Customer actions require a verified account. A scoped staff key cannot act as the
customer or email a signer. Authorised staff can assign a signer through the
staff routes. The timeline records the staff actor.

- **Owner, admin or Billing** can read account documents, billing, invoices, tasks
  and support requests, use the room and sign unassigned documents. Of these
  roles, only owners and admins can invite outsiders or change the signer.
- **A member with room access** can see participants, shared offers and DPAs,
  signed copies and related task replies. The room grants no permission to sign,
  answer tasks or open invoices.
- **A named signer** can open the assigned document while it awaits their
  signature. Reassignment, closure, expiry or signing ends the request. An
  offer is valid through its last day in UTC. A separate DPA has its own
  lifecycle. A signer can retrieve their own completed copy.
- **Labels** describe work on the purchase. They grant no permissions.

Anyone in the room can add an existing verified member and edit their own labels.
Owners, admins and Billing can manage other people's room entries. Other
participants can manage the people they brought in. Nobody removes themselves here.

## When a customer needs a code

A verified sign-in or confirmation on this browser lasts 10 minutes for signing,
choosing signers, sharing the room and granting Owner, Admin, Billing or staff
support access. Activity cannot extend this window. A code does not change the
user's role, the session expiry or any invitation deadline. Reading, editing
labels, withdrawing access and sending a Members reminder need no extra check.

Use the authenticator for an account with two-factor authentication. Otherwise
send a single-use code to the verified address. The email code expires after
10 minutes or when the session ends, whichever comes first. Resending replaces
only this session's code. A customer confirmation cannot unlock staff actions.
The dashboard retries the reviewed request once, bound to the same sign-in.
After a switch of account, reload the form and review it again.

## Which invitation an action can accept

Check the organisation, verified address, purpose, identifier, status and deadline.
Each invitation expires at its stored timestamp. Resending keeps that deadline,
including for older seven-day Members links. Opening a link alone does not accept it.

| `org_invite.purpose` | New deadline | Effect |
| --- | --- | --- |
| `membership` | 30 days from issue | The role offered in Members. Onboarding can accept a first membership. A higher role for an existing member needs explicit acceptance. |
| `room` | 30 days from issue | Joining opens the room. A newcomer also becomes a Member and can reach workspaces shared with all members. Existing members keep their role. |
| `signer` | 30 days from issue | An outside signer can opt into Billing when signing, using the exact invitation ID. This deadline does not change the document's signing window. |

A Members invitation supersedes the conditional Billing offer. It leaves the
signature request and room link intact. Joining the room closes a conditional
Billing offer. A separate Members invitation can still be accepted. Replacing the
last outstanding assignment releases the conditional offer. An accepted role
continues until changed or removed.

Removing a member closes their room access and pending invitations. Check open
documents separately. Removing the room entry alone leaves membership, workspace
access and signing assignments intact. Previously downloaded files cannot be recalled.

## Releasing migrations 0099 and 0100

Apply the staff branch through 0098 first. Migration 0099 separates invitation
purposes. Migration 0100 adds nullable confirmation fields to existing sessions.
It gives older sessions no new confirmation time.

1. Stop older invitation writers before the backfill. They omit the purpose and
   would create ordinary membership invitations. Stop the old mail workers too.
   New workers fail older room, signer, Members, offer, task, withdrawal and
   signed-copy jobs that lack delivery evidence. Review those failures. Check
   the current grant and issue a new message if still needed. Do not replay an
   old payload or forward an attachment. Existing links keep their deadlines.
2. Run both migrations with the normal database runner. The backfill preserves room token
   inputs and uses invitation IDs, matching events and membership evidence to
   distinguish old grants. Review ambiguous historical rows before release.
   Never infer a signer invitation from a Billing role alone.
3. Switch the API, worker and dashboard together. Keep the invite secret unchanged.
   Older dashboards omit the checks for changed drafts and assignments. A client
   that omits Billing consent grants no Billing role.
4. Verify with synthetic identities and a memory mailer that each new invitation
   works for 30 days from its own issue. Check that the room link grants only
   Member and an older seven-day Members link stays expired. Revoke a room
   invitation and verify a queued retry sends nothing.
5. For rollback, pause invitation processing again. An older reader cannot
   distinguish purposes and could apply the wrong role. Keep readers that check
   the purpose in service until pending grants have been reconciled.

## Regression tests

The API suite `members-invite-held.integration.test.ts` covers both invitation
orders, expiry, races, retries and removal. The database suite
`invite-purpose.test.ts` exercises the backfill twice. The accounts suites
`signer-invitation.integration.test.ts` and `signing-review.integration.test.ts`
cover changes during signing and delivery. The dashboard suite
`account-room-harness.spec.ts` uses synthetic accounts in English and Dutch with
`VITE_ACCOUNTS_FIXTURES=1`. Run `account-confirmation-harness.spec.ts` with
`VITE_ACCOUNTS_FIXTURES=0` to exercise the HTTP client. Playwright supplies
the responses locally and blocks outside requests.
