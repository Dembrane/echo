---
title: The staff console
description: Where the dembrane staff console is, how its 17 pages and global search are organised, how account and workspace actions work, and what is recorded.
audience: staff
---

# The staff console

The staff console is at `/staff` in the dashboard. You use your normal sign-in. Open it with
"Staff" in the user menu or "Admin dashboard" in the sidebar. It opens on "Overview"
(`/staff/overview`).

Someone who is not staff sees "Staff only" and the line "This area is for dembrane staff. If you
think you should have access, email support@dembrane.com." Staff access and permissions are
granted to dembrane employees by dembrane's engineers outside the browser, so no screen in the
product can grant or escalate them.

## The 17 pages and global search

The staff sidebar starts with two cross-cutting screens ("Overview" and "Triage"), followed by
five groups: "Sales", "Support", "Billing", "Programmes", and "Configuration".

Press ⌘K (or Ctrl+K on Windows and Linux), or select the search button in the sidebar, to open
global search across console pages, organisations, people, deals, quotes, partners, support
tickets, and trainings.

| Page | Group | What you do there | Guide |
|---|---|---|---|
| "Overview" | Top | See the operational snapshot across revenue, usage, and support. | [For staff](./index.md) |
| "Triage" | Top | Work the cross-team queue of items needing staff attention across sales, support, and billing. | [Support, triage and workspace access](./support-access.md) |
| "Organisations" | "Sales" | Manage customer accounts, workspaces, stages, and sign-ups across "Directory" and "Legacy accounts". | [Customer accounts](./customer-accounts.md) |
| "People" | "Sales" | Search users, inspect roles and invitations, and see account memberships. | [Customer accounts](./customer-accounts.md) |
| "Deals" | "Sales" | Manage the commercial pipeline, stages, owners, and renewals. | [Customer accounts](./customer-accounts.md) |
| "Quotes" | "Sales" | Manage offers, order forms, and signature tracking. | [Customer accounts](./customer-accounts.md) |
| "Shared workspaces" | "Sales" | Manage customer data rooms and shared onboarding spaces. | [Customer accounts](./customer-accounts.md) |
| "Inbox" | "Support" | Answer customer support tickets with SLA clocks, labels, macros, and internal notes. | [Support, triage and workspace access](./support-access.md) |
| "Response feedback" | "Support" | Read host ratings and comments on language model chat replies, and create follow-up tickets. | [Response feedback](#response-feedback) |
| "Subscriptions & usage" | "Billing" | Check "Subscriptions", "Usage and billing" (tier, hours, seats, cap meters, and forecast), and "AI costs", and open account actions. | [Usage, billing and payments](./usage-and-billing-rollup.md) |
| "Invoices & payments" | "Billing" | Work across "Ledger" (unified invoices and "Log reminder" / "Log reminders"), "Managed billing" (payment links, Peppol e-invoices, and offline invoices), and "Payments" (Mollie charges). | [Usage, billing and payments](./usage-and-billing-rollup.md#invoices--payments), [Managed billing](./managed-and-offline-billing.md) |
| "Training" | "Programmes" | Run training offerings, cohort sessions, and portable practitioner licences. | [Trainings and licences](./trainings-and-licences.md) |
| "Partners" | "Programmes" | Manage partner tiers, referrals, and commissions across "Partner hub" and "Referral ledger". | [Partners and commissions](./partners-and-commissions.md) |
| "Plans & limits" | "Configuration" | Set "Free plan limits" for every free account: audio, projects, the popcorn interval, the monthly AI budget (EUR 5 by default), and the AI budget off switch. | [Tiers and discounts](./discounts-trials-and-tiers.md#free-plan-limits) |
| "Compliance & governance" | "Configuration" | Handle data subject requests, inspect the support access audit trail, and publish announcements. | [Support, triage and workspace access](./support-access.md) |
| "Staff & keys" | "Configuration" | View the staff roster and permissions, active workspace support sessions (with 1-click revoke), and read-only staff key inventory (minted from the CLI). | [For staff](./index.md) |
| "Fields & views" | "Configuration" | Configure custom fields and saved table presets across staff records. | [Views and custom fields](./views-and-custom-fields.md) |

Older links to `/admin`, `/admin/*`, `/admin/accounts`, `/admin/usage-and-billing`, `/admin/payments`,
`/admin/managed-billing`, `/admin/ai-costs`, `/admin/free-limits`, and `/admin/feedback`
redirect automatically to their place under `/staff`.

## Actions on an account and on a workspace

Most tier, discount, billing mode, and AI budget changes start under **Subscriptions & usage**
(on the "Usage and billing" or "AI costs" tabs). Each row there is one billing account.

- The three-dot button at the end of a row opens the account actions.
- Expand the row on "Usage and billing" to see its workspaces. Each workspace has its own
  three-dot button for the workspace actions.

| Where | What is in it |
|---|---|
| Account actions | "Partner organisation" (on an organisation account), "Change tier", "Billing mode", "Discount", "AI budget", and "Workspaces in this account" with a "Workspace actions" button for each. |
| Workspace actions | "Join for support". For a workspace billed on its own account: also "Change tier" and "Billing mode". |

A workspace on its organisation's plan has no tier of its own. Its workspace actions say: "This
workspace shares its organisation's billing. Change the tier from the organisation account, where
it applies to every internal workspace in the org."

Where each action is explained:

- "Change tier", "Discount", "AI budget" and "Partner organisation": [tiers and discounts](./discounts-trials-and-tiers.md).
- "Billing mode": [managed billing](./managed-and-offline-billing.md).
- "Join for support": [support access](./support-access.md).

> [!WARNING]
> These actions take effect at once and the customer sees most of them. The tier screen says it
> plainly: "A downgrade limits features immediately."

## What is recorded, and what you cannot see

Every staff action is written to an audit trail before it runs.

The console does not open a customer's projects, conversations or reports. For that you need a
[support session](./support-access.md), and only the customer can allow one.

## Response feedback

Hosts can give a chat reply a thumbs up or a thumbs down. **Response feedback** (under "Support")
lists those ratings with "Date", "Rating", "Question", "Organisation", and "Triage".

- Filter with "Rating", "Reason", "Mode" and "Date range".
- Open a row to read "Host's feedback" (their comment) and "Conversation": the question they
  asked and the reply they rated. Mark it "Reviewed" or "Dismissed", or select "Create follow-up
  support ticket".

A thumbs down asks the host for a reason and tells them: "Your feedback and this response go to
the dembrane team."

## Related

- [For staff](./index.md): every staff job and its page.
- [Usage, billing and payments](./usage-and-billing-rollup.md): **Subscriptions & usage** and **Invoices & payments**.
- [Support, triage and workspace access](./support-access.md): the only way into a customer's workspace.
- [Chat and Ask](../../features/chat-and-ask.md): where hosts give the thumbs you read here.
- [Roles and policies in code](../developer-internal/roles-and-policies.md): the staff permissions, for engineers.
