---
title: Usage, billing and payments
description: The staff view of subscriptions and usage analytics (tier, cap meters, seats, trials, scholarships, and forecast), CSV export, unified invoices and payments, and AI costs per account.
audience: staff
---

# Usage, billing and payments

Under "Billing" in the [staff console](./index.md), **Subscriptions & usage**
(`/staff/subscriptions`) has three tabs: "Subscriptions" (headline figures and the account list),
"Usage and billing" (what each account used in a month, its cap meters, and what it is expected
to pay), and "AI costs" (model spend per account). **Invoices & payments** (`/staff/invoices`)
brings together Mollie charges, Peppol e-invoices, and offline managed billing.

## Usage and billing

Open **Subscriptions & usage** (`/staff/subscriptions`), select the "Usage and billing" tab, and
pick the month at the top: "This month", "Last month", "2 months ago", or "3 months ago".

Each row is one billing account.

| Column | What it shows |
|---|---|
| "Account" | An organisation's name with "Organisation account", or a workspace's name with "Workspace account". |
| "Tier" | The account's tier. |
| "Hours" | Hours of audio recorded that month in the account's workspaces, with a cap meter where the plan has an allowance. |
| "Seats" | People in a paid role in the account's workspaces, with a cap meter. Observers are free and not counted. |
| "Forecast" | What the account is expected to pay per month, worked out from its tier, seats, billing period, and discount. |

An "Organisation account" is the one plan that an organisation's internal workspaces share. A
"Workspace account" belongs to a workspace that is billed on its own, such as one made for an
external organisation.

### Cap meters, trials, and scholarships

- **Cap meters**: hours and seats show progress bars against the tier's included allowance. The
  bar turns yellow from 60% used and red from 90% or when the cap is reached.
- **Trial**: a paid tier with an end date and no payment carries the "Trial" badge. Its forecast
  is €0.
- **Scholarship and discounts**: accounts with a scholarship or commercial discount apply that
  percentage to their forecast. Manage tiers, trials, and discounts from the account's three-dot
  menu (see [tiers and discounts](./discounts-trials-and-tiers.md)).
- **Managed**: accounts invoiced offline carry the "Managed" badge ("Invoiced offline, no Mollie
  mandate."). See [managed billing](./managed-and-offline-billing.md).

Expand a row to see its workspaces with "Status" ("Active" or "Inactive"), "Hours", and "Seats".
A workspace is active when it has members or recorded audio in that month. "Breakdown by tier"
under the table counts the workspaces on each tier.

## Paying revenue

"Paying revenue this month" adds up the forecast of the accounts in view. Two kinds of account
count as €0:

- an account on a trial;
- an account on a paid tier that is neither managed nor paying by card (a comped account).

The number of trial and comped accounts shows next to the total.

## Find an account and export

- Search: "Search account, workspace, organisation, email, tier". The email is that of a
  workspace admin.
- "All tiers": pick one or more tiers.
- "All", "Active", or "Inactive".

The paying revenue total follows your search and filters. "Export CSV" downloads the accounts in
view for the chosen month, one line per workspace: the account, tier, billing mode, discount,
hours, seats, forecast, and a workspace admin's email. Set the month and the filters first.

## Invoices & payments

**Invoices & payments** (`/staff/invoices`) has three tabs:

- **"Ledger"**: every invoice in one list, Mollie, Peppol and managed alike, with what is open and
  what is overdue. Use "Log reminder" on an open or overdue invoice (or select multiple rows and
  choose "Log reminders") to log an invoice reminder against it.

- **"Payments"**: lists "Recent payments across all accounts" taken by card or direct debit
  through Mollie, grouped by month. Four totals sit at the top: "Paid", "Failed", "Pending", and
  "Accounts billed". Filter by status ("All", "Paid", "Failed", "Pending", "Open") or search by
  account, status, or description. "Open" on a row opens that payment at Mollie; "Open Mollie
  dashboard" opens the dashboard itself.
- **"Managed billing"**: issue payment links, Peppol e-invoices, and offline invoices, or
  record out-of-band payments. See [managed billing](./managed-and-offline-billing.md).

A failed Mollie charge does not stop the customer's plan. They get one notice in the app and the
email "Your payment to dembrane didn't go through", and their billing page shows "We couldn't
charge your payment method" with "Try again" and "Change payment method". Watch the "Failed"
total and follow up yourself.

Invoices generated from a signed offer appear under the organisation's "Documents" tab (see
[customer accounts](./customer-accounts.md#the-invoice)).

## AI costs

Open the **AI costs** tab under **Subscriptions & usage** (`/staff/subscriptions?view=ai-costs`)
to see what language models and transcription cost for "This month" or "Last month": every priced
call on every tier, in euros at the providers' list prices. Paid accounts are recorded the same
way as free ones; they just have no budget.

Under the month selector are two strips of figures:

- "Spend" splits the month's cost four ways, and the parts add up to the total:
  - "Total cost": every priced model call, on every tier.
  - "Charged to accounts": the sum of the account rows below, including calls billed to removed
    accounts ("incl. €x from removed accounts", or "Deleted" badge for soft-deleted accounts).
  - "Unattributed": calls that no account could be matched to (see below).
  - "Internal": calls that belong to no account and are never charged: staff demo building,
    voice input used outside any project or workspace, and dev tools.
- "Accounts and providers" shows "Accounts with AI calls", "Free accounts at or over budget"
  (100% or more), and one total per provider with its share of the total. Use the provider totals
  for the monthly invoice check: compare "Provider: Google Vertex" with the Vertex AI line of the
  Google invoice (cost before credits), and "Provider: Scaleway" with the Generative APIs line of
  the Scaleway invoice. A gap above about 5% means the prices or the recording need a look.

Below the strips, "By account" lists one row per billing account, most expensive first:

- "Account" shows the organisation's name, else the workspace's, else the account's label, with
  tier and account scope underneath.
- "Cost" is the account's model cost this month. Amounts never show as €0.00 when non-zero (two
  decimals from €1 up, up to four decimals below €1, and `< €0.0001` below that).
- "Budget" shows "€5.00 default", a custom limit (with optional "until" date), "No limit", or
  "Paid plan".
- "Used" shows a free account's share of its budget with a bar (yellow from 80%, red from 100%).
- "Top feature group" names the group that cost the most and its share (for example "Recording
  97%").

Click a row to expand its breakdown **By feature group** (Chat, Assistant, Reports, Map, Analysis,
Canvas, Portal, Recording, Voice input, and Other, down to individual operation keys) and **By
model** (with provider names such as "Google Vertex", "Scaleway", and "Test"). The three-dot
button opens the account actions, where "AI budget" sets the account's own budget.

Sample projects' model calls show in the account's "Cost" and features but never count toward
"Used" or the budget. Staff demo building and dev tools are recorded as internal. Each night a
job posts to the AI cost Slack channel if yesterday's unattributed share passes 1%, when prices
change by more than 3x, or when an unpriced model is called.

## Related

- [For staff](./index.md): all sections of the staff console.
- [Tiers and discounts](./discounts-trials-and-tiers.md): change what an account has and pays, its AI budget, and free plan limits under **Plans & limits**.
- [Managed billing](./managed-and-offline-billing.md): unified ledger for Mollie, Peppol, and offline invoices.
- [Support, triage and workspace access](./support-access.md): "Join for support" in the workspace actions.
- [Tiers and billing](../../features/tiers-and-billing.md): the same accounts from the customer's side.
