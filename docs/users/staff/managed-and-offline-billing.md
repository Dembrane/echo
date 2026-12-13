---
title: Managed and offline billing
description: How dembrane staff manage the unified Invoices & payments ledger across Mollie, Peppol e-invoicing, and offline managed billing, assign account managers, and move accounts back to self-serve.
audience: staff
---

# Managed and offline billing

Under "Billing" in the [staff console](./index.md), **Invoices & payments** (`/staff/invoices`)
unifies self-serve **Payments** (Mollie card and direct debit charges) with **Managed billing**
(`/staff/invoices?view=managed-billing`) for accounts that pay by invoice, payment link, or Peppol
e-invoice.

A managed account pays by invoice rather than automatic card billing. dembrane does not charge it
automatically and its tier has no end date, while every feature of its tier stays on.

The customer's billing page then shows the badge "Managed by dembrane" and the line "Your plan is
managed by dembrane. Contact your account manager to make changes.", with "Seats", "Account
manager", their invoices, and the billing details form.

> [!NOTE]
> Invoices triggered automatically by a signed offer are created by dembrane's accounting system
> and appear under the organisation's "Documents" tab. See
> [customer accounts](./customer-accounts.md#the-invoice).

## The tabs on Invoices & payments

**Invoices & payments** has three tabs: "Ledger" lists every invoice with what is open and overdue, and the two below cover the rest:

- **Payments** shows every online card and direct debit charge processed through Mollie, grouped by
  month with totals for "Paid", "Failed", "Pending", and "Accounts billed".
- **Managed billing** handles accounts billed out-of-band, whether by standard PDF invoice,
  Peppol e-invoice, one-off Mollie payment link, or recorded bank transfer.

## Put an account on managed billing

1. Open the account actions on **Subscriptions & usage** (the three-dot button on the account's
   row).
2. Under "Billing mode", select "Set to managed billing".
3. Confirm with "Set to managed".

The account keeps its tier. Changing an account to a paid tier also puts it on managed billing.
See [tiers and discounts](./discounts-trials-and-tiers.md).

An account that pays by card subscription cannot be switched: "This account has a live Mollie
subscription. Cancel it first." The customer cancels it from their own billing page.

## Managed billing actions

Open **Invoices & payments** and switch to **Managed billing** (or open
`/staff/invoices?view=managed-billing`), then pick the customer under "Account". Accounts that are
already managed are marked "(managed)".

| You want to | Use |
|---|---|
| Put the account on managed billing at a tier | "Tier", then "Set managed" |
| Name the customer's contact at dembrane | "Account manager", then "Assign" |
| Give the customer a link to pay online | "Payment link amount, EUR", then "Issue payment link" |
| Issue a standard sales invoice | "Invoice amount, EUR", leave "E-invoice" unticked, then "Issue invoice" |
| Issue a Peppol e-invoice | "Invoice amount, EUR", tick "E-invoice", then "Issue invoice" |
| Record an invoice the customer has already paid | "Invoice amount, EUR" and "Payment reference", then "Mark invoice paid" |

- Amounts left blank default to the account's seats times the tier's per-seat price. Fill in an
  amount only when you need to override it.
- "Issue payment link" opens the Mollie checkout link in a new tab.
- "Account manager" expects the staff member's `@dembrane.com` user id.
- "Mark invoice paid" only records an out-of-band payment (such as a bank transfer against a PO)
  with your "Payment reference". It does not settle an invoice you created earlier with "Issue
  invoice".

## Leave managed billing

1. Open the account actions on **Subscriptions & usage**.
2. Under "Billing mode", select "Switch to self-serve billing".
3. Choose what happens to the plan:
   - "Downgrade to Free now": the account moves to Free.
   - "Keep {tier} until a date": pick the date under "Access ends on". The account keeps its tier
     until then.
4. Select "Switch to self-serve".

An account that keeps its tier until a date carries the "Trial" badge on **Subscriptions &
usage**. When the date passes:

- The account moves to Free within the hour.
- The workspace's admins, owners, and billing members get a notice in the app and the email
  "{workspace_name} is now on the free plan".
- A workspace billed on its own account also gets one warning 3 days before: "{workspace_name}
  moves to the free plan on {date}". Workspaces on an organisation account get no warning email,
  so tell that customer the date yourself.

## Related

- [Tiers and discounts](./discounts-trials-and-tiers.md): change the tier and set a discount.
- [Usage, billing and payments](./usage-and-billing-rollup.md): monthly usage, cap meters, and Mollie payments.
- [Customer accounts](./customer-accounts.md): offers, quotes, and invoices that follow a signed offer.
- [Tiers and billing](../../features/tiers-and-billing.md): the billing page as the customer sees it.
