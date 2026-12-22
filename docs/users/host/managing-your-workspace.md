---
title: Invite members and manage workspace access
description: How a workspace admin invites people, assigns roles, controls workspace and project visibility and sets standing context for the assistant.
audience: host
generated_by: docs generator
---

# Invite members and manage workspace access

A workspace holds your projects and the people who work on them. As a workspace "Admin", you
manage members and access from two places in the workspace sidebar: "Members" and "Settings".

Members see only "Usage and billing" under "Settings". Guests ("External" and "Observer") do
not see workspace settings.

## Pick a role

Choose a role each time you invite someone:

| You want them to… | Role | Seat |
|---|---|---|
| Manage people, workspace settings and all projects | "Admin" | Yes |
| Create projects, edit, chat, generate and publish reports | "Member" | Yes |
| View usage and invoices, with no access to projects | "Billing" | Yes |
| Collaborate on projects from outside your organisation | "External" | Yes |
| Read projects, conversations and reports only (client workspaces) | "Observer" | Free |

You cannot assign a role above your own, and an existing member of your organisation cannot
join as "External" or "Observer". For the full permissions matrix, see
[roles and permissions](../../features/roles-and-permissions.md).

## Invite people

1. Open "Members" in the workspace sidebar and press "Invite people".
2. Enter one or more email addresses and choose a "Role".
3. Under "Add to workspaces", tick the workspaces they should join. The chosen role applies to
   each workspace you tick.
4. Send. Each address shows a status ("Added", "Sent", "Already a member" or "Already invited").

People already in your organisation are added straight away. Everyone else receives a personal
invite link that expires after 7 days. Manage open invites under "Pending invites" on "Members"
("Copy invite link", "Resend invite email" or "Revoke invite").

> [!NOTE]
> An invite link is tied to the invited email address and cannot be shared with a group.

## Change a role or remove someone

Use the role dropdown on "Members" to switch between "Member", "Billing" and "Admin". Switching
to or from "External" or "Observer" requires removing the person and sending a new invite.

Removing someone keeps them out even if they remain in your organisation; they can only return
with a fresh invite. The sole admin of a workspace cannot leave or step down until another
admin is assigned.

Pending invites do not count as seats until accepted. For how seats are counted across
workspaces, see [check usage, plans and invoices](./tiers-billing-and-usage.md).

## Control who can find the workspace or a project

Open workspace "Settings" > "General" and look for "Access". Pick an option and press "Save
access":

- "Everyone in your organisation" (default): organisation members can find the workspace and
  press "Request access" (approve or decline under "Access requests" on "Members").
- "Invite only" (Innovator or higher): hidden from organisation members; organisation admins
  can still join.
- "Private" (Innovator or higher): only people you add (plus the organisation owner).

To restrict a single project inside a workspace, open the project's "Manage" > "Access" page
and choose "Make private", then "Share with someone" (Innovator or higher). See
[visibility and discovery](../../features/visibility-and-discovery.md).

## Give the assistant standing context

In workspace "Settings" > "General", "Assistant context" (up to 4,000 characters, auto-saved)
stores standing instructions that the Agentic assistant reads in every project chat in the
workspace. For example:

> We are a research agency. Reports go to municipal clients, so keep summaries formal and in
> Dutch.

"Assistant memory" on the same page lists notes the assistant saved about the workspace. You
can "Remove" any note.

## Other workspace settings

- "General" also holds the workspace "Name", "Description", "Logo" (Changemaker or higher, PNG,
  JPEG or WebP up to 5 MB), "Data ownership", default GDPR "Legal basis" and
  [support access](./getting-help.md#let-dembrane-staff-into-your-workspace).
- "Danger zone" holds "Delete this workspace". Delete all projects inside it first, then type
  the workspace name to confirm.
- "Deleted data" lists what was deleted, and an organisation admin can restore a deleted workspace there. See [deleted data](./deleted-data.md).
- Project webhooks live inside each project under "Manage" > "Advanced" > "Webhooks".

## Related

- [For workspace and organisation admins](../admin/index.md): complete hub for roles, billing, compliance, webhooks and MCP.
- [Roles and permissions](../../features/roles-and-permissions.md): full permissions matrix.
- [Invites and access](../../features/invites-and-access.md): invite states and edge cases.
- [Visibility and discovery](../../features/visibility-and-discovery.md): workspace and project privacy rules.
- [External-client workspaces](../host-partner/external-client-workspaces.md): workspaces with data owners and free observers.
- [Check usage, plans and invoices](./tiers-billing-and-usage.md): seats, monthly usage and upgrades.
