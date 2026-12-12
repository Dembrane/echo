---
title: Support, triage and workspace access
description: How dembrane staff work the triage queue, answer and translate support tickets with labels, snooze, SLA clocks and macros, handle response feedback, and join a customer's private workspace.
audience: staff
---

# Support, triage and workspace access

This page covers three parts of daily support work in the [staff console](./index.md):

1. **Triage** (`/staff/triage`), the cross-team queue of items waiting on staff attention.
2. **Support** (`/staff/support` and `/staff/response-feedback`), the ticket inbox and chat
   feedback follow-ups.
3. **Private workspace support access** vs **shared client workspaces**, how and when you look
   inside a customer's projects.

## The triage inbox

**Triage** (at `/staff/triage`) collects what is waiting on staff across sales, support, and
training. Its queues are "All open", "sam proposals", "Support", "Calculator & sign-ups",
"Customer tasks", "Response feedback", "Training requests", and "Snoozed". "Customer tasks" lists
account tasks where the customer has submitted an answer and is waiting on dembrane review.

For each item:

- "Mark done" when it is handled, or "Dismiss" it when nothing needs doing.
- "Snooze" it for "4 hours", until "Tomorrow", or until "Next week". It comes back by itself.
- On a proposal from sam, select "Approve proposal" or "Decline".

"Log proposal / task" adds an item yourself, for example a task, a tier change, or a billing
adjustment.

## The support inbox

Open **Inbox** under "Support" (at `/staff/support`, best used on a computer). Tickets are grouped
into queues ("Unassigned", "All open", "Mine", "Waiting on dembrane", "Answered", and "Resolved").
Above the list, filter by search text, category, priority ("Any priority", "Urgent", "High",
"Normal", or "Low"), snooze state ("Hide snoozed", "Show snoozed", or "Snoozed"), or organisation.
Each inbox row shows "Urgent" and "High" priority badges, a live SLA countdown (or snooze time),
and up to two coloured label badges next to the subject.

Inside a ticket drawer:

- **"Triage" bar**: set "Assignee" and "Category", pick a "Priority" ("Urgent", "High", "Normal",
  or "Low"), "Snooze" the ticket ("4 hours", "Tomorrow", or "Next week", or clear an active
  snooze), check the live SLA countdown badge, and attach or create coloured "Labels".
- **Inbound thread translation**: above the messages, non-English tickets show a language badge
  beside "Translate thread to English". Selecting it translates the ticket subject and customer
  messages into English, saves that translation so other staff do not need to translate it again,
  marks translated customer messages with a note such as "Translated from Dutch", and shows an
  "English | Original" switch so you can read the customer's exact words at any time. When new
  customer messages arrive later, select "Refresh translation" to translate them as well.
- **Outbound reply translation**: in the public reply box, pick the target language (pre-selected
  from the ticket's detected language or browser language, such as Dutch, German, French, Spanish,
  Italian, Ukrainian, Czech, Portuguese, Polish, Arabic, or Turkish) and select "Translate reply".
  Your English draft is replaced with the translated reply, an inline "Back-translation check
  (English)" box shows what the translated text says back in English so you can verify the exact
  meaning before sending, and "Restore English draft" puts your original English draft back in one
  click.
- **"/" macro picker in the composer**: type "/" in the reply box (or select "Macros") to search
  and insert a saved macro response. Macros fill in requester, organisation, and workspace
  placeholders, switch between "Public reply" and "Internal note", and optionally set the ticket's
  category, priority, and status in one step.
- **Customer 360° context card**: alongside the "Conversation" tab, open "Customer" to see the
  Customer 360° card with the requester's practitioner certification status, their organisation's
  stage, plan tier, workspace count, direct links to "Organisation 360°" and any "Shared
  workspace", other tickets, and recent chat feedback. Open "Context" to inspect recent workspace
  errors and client details.

## Response feedback follow-up tickets

Under **Response feedback** (at `/staff/response-feedback`), you read the thumbs-up and
thumbs-down ratings and comments hosts leave on chat replies.

- Filter by rating, reason, chat mode ("Overview", "Deep Dive", "Agentic"), or date range. The
  table's "Triage" column shows whether each item is "Untriaged", "Reviewed", "Ticket opened", or
  "Dismissed".
- Open a row's drawer to read the host's feedback and conversation, mark it "Reviewed" or
  "Dismissed", or select "Create follow-up support ticket" to open a public or internal ticket
  pre-filled with the comment, question, and reply excerpt (then jump to it anytime via "Open
  linked ticket").

## Private workspace support access vs shared client workspaces

There are two ways to work with a customer in a workspace:

- **Shared client workspaces** (named "dembrane x" and the client's name): created explicitly for joint onboarding,
  demos, and sales collaboration. Both dembrane staff and the client organisation are members, so
  you can open them directly from [Shared workspaces](./customer-accounts.md#shared-client-workspaces-and-sales-data-rooms)
  without requesting support access.
- **Customer private workspaces**: dembrane staff cannot open a customer's private projects from
  the staff console. To look inside a customer's private workspace you must start an audited
  **support session**, and only the customer can allow one. A session lasts 24 hours, and the
  customer sees every step.

## Start a private support session

1. Open the organisation's card under **Organisations** (or open the "Customer" tab inside a support
   ticket, or the workspace actions under **Subscriptions & usage**).
2. Find the workspace under "Support access". Each row has one status, the next step as a
   button, and the rest under the three-dot button.

| Status | It means | Next step | Under the three-dot button |
|---|---|---|---|
| "No access" | Support access is off and you have not asked. | "Request access". An admin of the workspace decides. | |
| "Request sent" | You asked and the admins have not answered yet. The line under the name says when the request expires. | "Cancel request" takes it back. | "Join read-only", while the switch is on |
| "Read access on" | The customer has support access switched on. | "Join read-only". Your visit starts at once. | "Ask to edit" |
| "Read only" | You are in to read, until the time under the name. If you asked to edit, the line says "Request to edit sent". | "Open" | "Ask to edit" (or "Cancel request"), "Extend visit by 24 hours", "End visit now" |
| "Can edit" | An admin approved your request. You can edit until the time under the name. | "Open" | "Extend visit by 24 hours" (while the switch is on), "End visit now" |
| "Demo draft" | The workspace holds a demo that is not published yet. | Nothing. Open the draft from the demo's page. | |

A green status means you are in the workspace now. Blue means your request waits on the admins.

### Join when the customer allows it

When the customer has turned on "Support access" in their workspace settings, you join read-only
without waiting:

1. Select "Join read-only".
2. Your visit starts for 24 hours and the button becomes "Open". The workspace's admins get an
   email that you joined.

### Request access or ask to edit

When support access is off, or you are in to read and need to make a change:

1. Select "Request access". Where you can already read, the step is "Ask to edit" under the
   three-dot button; it sends the same request.
2. Write what you need access for. The note is optional, and the admins of that workspace read
   it. For example: "investigating the report issue you emailed about".
3. Select "Send request".

The workspace's admins get a notification and the email "dembrane staff requested access to
{workspace_name}". In their workspace a dialog opens with your name, the workspace, and your note,
with "Approve for 24 hours" and "Decline".

- While you wait, the row says "Request sent" and "Cancel request".
- When an admin approves, your visit starts at once and you can edit for 24 hours.
- You can also ask while you are in to read. When an admin approves, the same visit can edit for
  24 hours from the approval.
- A request nobody answers expires after 7 days.
- If the customer switches support access on while you wait, the request is cancelled and you
  can join directly.

## What a support session lets you do

| How it started | What you can do |
|---|---|
| You joined while support access was switched on | View projects, conversations, reports, and usage. Nothing else. |
| An admin approved your request, before you joined or while you were in to read | What a workspace admin can do, except invite people, manage members, change workspace settings, or delete projects, reports, and conversations. |

No session can turn support access on or off, approve or decline a support request, approve who
joins the workspace, remove members, change roles, share projects, or delete the workspace.

You are not listed under the workspace's "Members" and you take no seat.

## Extend or end a visit

Open the row's three-dot button. The line under the workspace's name says until when your visit
runs.

- "Extend visit by 24 hours" restarts the 24 hours and notifies the admins. It shows while the
  customer has support access switched on. It does not extend the right to edit: that still ends
  24 hours after the approval, and the rest of the visit reads only. With the switch off there is
  no extend step: when the visit ends, send a new request.
- "End visit now" ends your visit. End it when you are done.
- When a visit ends, so does any approval to edit. Joining again later reads only until an admin
  approves a new request.

## How a session ends

- Each session ends by itself after 24 hours.
- When the last session on a workspace ends, the customer's support switch turns itself off.
  The admins get "Support access to {workspace_name} turned off". To come back you need the
  switch on again, or a new request.
- If the customer turns the switch off, every open session ends at once.

> [!TIP]
> If yours is the only open session, "End visit now" also turns the customer's switch off. Finish
> what you came for before you end it.

## What the customer sees

The workspace's admins and owners find "Access history" in their workspace settings. Staff can also
inspect support access logs under **Compliance & governance** (`/staff/compliance`). The log
lists every step with your name and the time, for example "dembrane staff requested access",
"dembrane staff joined for support", "dembrane staff extended their session", and "dembrane staff
left".

Workspace admins get an email when you request access and when you join, and a notification when
you extend or leave.

## Related

- [Staff support access](../../features/staff-support-access.md): the same thing from the customer's side.
- [Customer accounts](./customer-accounts.md): the Organisation 360° card and shared client workspaces.
- [Usage, billing and payments](./usage-and-billing-rollup.md): where workspace actions also open.
- [The staff console](./admin-panel-overview.md): what the console shows and what it does not.
- [Roles and permissions](../../features/roles-and-permissions.md): what a workspace admin can do.
