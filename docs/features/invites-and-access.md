---
title: Invites & access
description: How people join an organisation or a workspace in dembrane. Sending an invite, what the invited person sees, accepting, pending invites, and leaving.
audience: all
---

# Invites & access

You add people with "Invite people". A colleague who is already in your organisation is
added to the workspace at once. Anyone else gets an invite and joins only when they accept
it, whether they have a dembrane account or not.

## Send an invite

1. Open the "Members" page of your organisation or of a workspace and choose "Invite
   people".
2. Type one or more email addresses.
3. Pick a "Role". See [roles & permissions](./roles-and-permissions.md) for which one.
4. Under "Add to workspaces", tick the workspaces they should join. The same role applies
   to every workspace you tick.
5. Send.

When you give someone Admin, Owner or Billing access, dembrane may ask you to
[confirm your identity](./offers-and-invoices.md#confirm-your-identity).
One check covers the people in the invitation form. Cancelling leaves the form open.

Who can invite, and to what:

- A workspace admin invites people to the workspaces they administer. They must pick one:
  "Pick at least one workspace to send the invite."
- An organisation admin can also invite to the organisation alone, with no workspace
  ticked: "No workspace picked. They'll be added to {orgName} and can request workspace
  access themselves."
- For a workspace you can give Admin, Member, Billing, External or Observer. For the
  organisation alone you can give Member, Billing or Admin.
- External and Observer need a workspace: "Externals only exist inside a workspace. Pick
  at least one to send the invite." Observer works only in a workspace for an external
  client.
- You cannot give a role above your own, and you cannot invite yourself.
- One person can send 20 workspace invites an hour.

## What happens next

Each address gets a result line.

| Result | What it means |
|---|---|
| "Added" | They are already in the workspace's organisation, so they are in the workspace now. They get a notification and the email "You've been added to {workspace_name}". |
| "Sent" | They need to accept. Look for an email with a personal link. If they have an account, they can also get a notification marked "Action needed". |
| "Already a member" | Nothing changes. |
| "Already invited" | Their invite is still open. No second email goes out. |
| "Rate limited" | You reached 20 workspace invites this hour. |
| "Reactivate plan" | Your plan is cancelled or a payment is overdue. See [seats](#seats). |

An organisation invitation from "Members" offers the role you chose for 30 days.
If the person already has an invitation to the data room, they can still use that
separate link to join as a Member. If they were asked to sign, the role you choose
replaces any optional Billing invitation that came with the request. They can still
sign the document. Removing them from the room or choosing another signer leaves
your invitation from "Members" in place.

See [sharing an offer with your team](./sharing-offers-with-your-team.md) for what
people can read and sign.

The result is the same for an address that has a dembrane account and one that does not.
Sending an invite never tells you whether someone has an account.

## What the invited person does

Open the link and check the organisation or workspace, role and expiry time before
accepting. Use the email address the invitation went to.

- If you are new, choose "Create an account to join" and verify your email. The welcome
  screen can accept your pending organisation and workspace invitations together.
- If you have an account, choose "Already have an account? Log in".
- Once signed in, choose "Accept and join" or "Not now". If you already joined through
  the data room, the page shows any higher role still on offer. Choose "Accept {roleName}
  role" only if you want to change your organisation role.
- If the account is wrong, choose "Log out and use the invited email".

If you have an account, you can also open "Pending invites". Check who sent the
invitation, the role, any change to workspace access and the deadline. You can
decline an invitation there.

Good to know:

- Only the invited email address can accept. Someone who registers with a different address
  gets no invite and starts with an organisation of their own.
- Accepting an organisation or workspace invitation can also accept other workspace
  invitations in the same organisation. A higher organisation role still needs your
  approval if you are already a member.
- Joining the room or signing a document does not accept a role offered in "Members".
  A room invitation and a request to sign have their own links.
- Changing from Member to Billing ends access to workspaces you could only open as
  a Member. You keep any direct workspace access.
- Accepting a workspace invite as Member, Billing or Admin also makes the person a member
  of your organisation.
- Declining removes the invite and tells the person who sent it.
- When someone accepts a workspace invitation, the sender is notified. Workspace admins
  are told when an external or an observer joins.

## Links, expiry, resend and revoke

A new organisation invitation lasts 30 days. A workspace invitation lasts seven days.
Check the deadline in the email or on the invitation page. Older organisation
invitations keep their original deadline. If the link has expired or been revoked,
ask for a new invitation. A used link cannot restore a removed organisation role.

- Choose "Copy invite link" on the result line or under "Pending invites". Each link
  works only for the person who verifies the invited address.
- Organisation admins can see pending organisation and workspace invitations.
  Workspace admins see their own workspace's invitations. Look under "Involved in
  procurement" for room invitations and on each document for signing requests.
- Choose "Resend invite email" to send another copy. For an organisation role the
  original deadline stays the same. For a workspace, resending gives the person
  another seven days.
- Choose "Revoke invite" to cancel the invitation. Owners and admins can do this for
  organisation invitations. A signature request or room invitation stays open until
  you change it separately.

## Seats

- Every role except Observer takes a seat once the person has joined. An open invite is not
  billed.
- No plan has a seat limit, so an invite is never refused for the number of people.
- One thing does block an invite to a paid role: a plan that is cancelled or has a payment
  overdue. The result line reads "Reactivate plan". Observer invites still go through.
- If you tick workspaces that are billed on their own, the screen warns: "These workspaces
  are billed separately. Each person you add takes a seat in {billingContextCount} billing
  contexts, each invoiced on its own."

The full rules are in [tiers & billing](./tiers-and-billing.md#seats).

## Leaving and removing

- Anyone can leave a workspace with "Leave workspace", except its last owner and its only
  admin.
- When an admin removes someone from a workspace, that person's organisation role does not
  let them back in. They return through a new invite.
- Removing someone from the organisation also removes them from all its workspaces
  and the data room. Check open offers and DPAs separately. If they are still named to
  sign, an owner or admin can choose "Send to someone else" on each document.
- Someone who has lost all access sees on their home screen, for 30 days: "Your access to
  {workspace} ended on {date}."
- You cannot turn an external into a member, or a member into an external, with the role
  picker. Remove the person and invite them again with the new role.

## Asking to join

People in your organisation can also ask to join a workspace they can find, and
organisation admins can join some workspaces without asking. See
[visibility & discovery](./visibility-and-discovery.md).

## Related

- [Roles & permissions](./roles-and-permissions.md): the roles you give.
- [Visibility & discovery](./visibility-and-discovery.md): finding a workspace and asking to join.
- [Organisations & workspaces](./organisations-and-workspaces.md): the two kinds of membership.
- [Tiers & billing](./tiers-and-billing.md): how seats are counted.
- [Notifications](./notifications.md): the notices and emails around invites.
