---
title: Support tickets
description: How dembrane staff work the Support inbox in the staff console: queues, assignment, internal notes, Copy context, resolving tickets, and joining a workspace from a ticket.
audience: staff
generated_by: echo-docs-refresh-2026-12
---

# Support tickets

"Support" (`/admin/support`) in the [staff console](./admin-panel-overview.md) is the inbox for
every customer support ticket, including account questions, reports from the dashboard, and
tickets opened from the assistant or MCP.

The inbox is built for a desktop screen. On a phone it shows a note asking you to open it at a desk.

## Find a ticket

Pick a queue on the left:

- "Unassigned": open tickets with no owner yet.
- "All open": every open ticket across the team.
- "Mine": open tickets assigned to you.
- "Waiting on dembrane": tickets where the customer spoke last.
- "Answered": tickets where staff replied and are waiting on the customer.
- "Resolved": settled tickets.

You can also filter by category, search across all queues, or filter to one organisation (for
example from the `"All support tickets"` link on an [account card](./customer-accounts.md)).

## Assignment

New tickets are assigned automatically to the active staff member configured in
`SUPPORT_DEFAULT_ASSIGNEE_EMAIL` (they get an in-app notification, not an email). If that setting
is unset or does not match an active staff account, new tickets land in "Unassigned".

- Reassign any ticket from its header to another staff member, or unassign it.
- When a customer replies to an unassigned ticket, a notice posts in Slack so the team sees it.
- When a customer replies to an assigned ticket, only the assignee gets an email.

## Reply, internal notes and resolving

Open a ticket to read its thread and reply in the composer at the bottom.

| Mode or action | What it does |
|---|---|
| "Reply" tab | Sends a public reply to the customer and emails them a link to the ticket. |
| "Internal note" tab | Saves a note visible only to dembrane staff ("Only the team sees a note."). Never emails the customer. |
| "Reply and resolve" | Sends your public reply and marks the ticket resolved in one email. |
| "Resolve" | Marks the ticket resolved without sending a new reply (sends one email saying the ticket is resolved). |

Replying on a resolved ticket reopens it. You can attach images to both public replies and
internal notes (including by pasting screenshots).

Keyboard shortcuts in the inbox: `Ctrl+Enter` (`⌘+Enter` on macOS) sends, `K` moves to the next
ticket, `J` to the previous ticket, and `Esc` returns to the list.

## Copy context

Select "Copy context" in the ticket header to copy the full ticket (metadata, link, and thread)
as Markdown to your clipboard. Use it when handing a bug or question to an engineer or pasting
context into another tool.

## Join a workspace from a ticket

When a workspace admin opens a ticket, they see a toggle labelled "Let dembrane support into
this workspace" (off by default; available to workspace admins). When they switch it on, the ticket grants
dembrane support a 24-hour offer to join that workspace directly.

1. Open the ticket's "Context" pane.
2. Under "Join for support", you will see `"The customer let dembrane support in until ..."`.
3. Select "Join for support (24h)" to start a 24-hour support session right away, with no extra
   approval step and regardless of the workspace's support-access switch.

Joining through a live ticket offer lets you make changes in the workspace, the same as an
approved access request. Once you join, locked place links in the ticket's context unlock so you
can open the exact project, conversation or page the customer came from. See
[support access](./support-access.md) for what a session can and cannot do.

## Related

- [The staff console](./admin-panel-overview.md): where "Support" sits in the sidebar.
- [Support access](./support-access.md): all three ways to enter a customer's workspace.
- [Customer accounts](./customer-accounts.md): the account card and its link to an organisation's tickets.
- [Staff support access](../../features/staff-support-access.md): how customers control support access.
