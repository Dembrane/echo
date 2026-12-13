---
title: Customer accounts
description: How dembrane staff run organisations, people, multi-deal pipelines, quotes, shared client workspaces, demos, offers, tasks, questions, and invoices.
audience: staff
---

# Customer accounts

The "Sales" group in the [staff console](./index.md) holds the commercial side of every customer:
**Organisations**, **People**, **Deals**, **Quotes**, and **Shared workspaces**. What you send to
a customer appears for the organisation's owners, admins, and billing members under "Tasks" and
"Documents".

## Organisations and Organisation 360°

Open **Organisations** (at `/staff/organisations`) to browse every customer, prospect, and
self-serve sign-up. It has two tabs:

- "Directory": every organisation with its "Status", "Open pipeline", "Open deals", "DPA",
  "Shared workspace", and "Members". The built-in views are "All", "Customers", "Active
  pipeline", "Sign-ups", "Partners", and "Missing DPA". You search, filter, sort, save views, and
  export CSVs with the shared [views and custom fields](./views-and-custom-fields.md) controls.
  "New demo" starts a demo.
- "Legacy accounts": the older account list. Each row summarises what is open ("Open tasks",
  "Waiting on us", "Unsigned", "Overdue", and "Questions"), and "Demos" above it lists demos that
  are building, ready to publish, or failed.

Select an organisation to open its **Organisation 360°** card:

| Part | What it is for |
|---|---|
| "Deals" | Active and historical commercial threads for the organisation, pipeline total, and "New deal" to open a deal directly from the card. |
| "Documents" | Offers, agreements, and invoices. "Push offer" and "Upload PDF" start a new one. |
| "Shared workspace" and data room | Provision or open the "dembrane x {organisation}" workspace, "Invite client observer", and curate pinned or client-visible room items ("Project", "Conversation", "Document", "Link", "Checklist") with view counts. |
| "Tasks" | What the customer still has to do, and their answers. |
| "Questions" | Questions from the customer, and your replies. |
| "Support access" | Each private workspace of the organisation, with its access status and actions ("Request access", "Join read-only", or "Open"). See [support access](./support-access.md). |
| "Stage" | Prospect, Customer, or Churned. A prospect becomes a customer when they sign an offer. |
| "Custom properties" | Operational fields configured in [Fields & views](./views-and-custom-fields.md), including migrated Notion or Attio properties, edited inline. |
| "Needs form and demo" | The customer's needs form (reference, email, booked call, answers) and the link to their demo. |
| "Billing details" | Invoice details filled in by the customer. You can read them and change how invoices are delivered. |
| "Compliance & trust" | The organisation's compliance register across DPA, GIBIT, DPIA, AI Act, security, and data residency frameworks, tracking status, owner, effective and expiry dates, and linked signed documents. |
| "Timeline" | Every event on the account (marked "Customer", "Staff", or "System"), together with staff call and deal notes logged by the team. |

An organisation that signed up on its own shows "This organisation has no account yet". Choose
"Open customer account" to create it, or build a demo for them first. You can also create a new
organisation from scratch with "New organisation" (name and, if you like, billing email and VAT
number).

## Person 360°

Open **People** (at `/staff/people`) to search every user across dembrane, see which organisations
and workspaces they belong to. Select a person to open **Person 360°**: their roles, support
tickets, training licences, and custom properties in one place.

## Multi-deal pipeline

An organisation can have more than one active commercial thread at the same time (for example an
annual plan, an event licence, a renewal, or a partner-referred expansion).

Open **Deals** (at `/staff/deals`) to work across all deals:

- Switch between **Board** (Kanban columns by deal stage) and **Table** (with rollups, multi-column
  sorting, filters, and CSV export).
- Each deal tracks its name, kind, stage, expected value in euros, expected close date, deal owner,
  linked organisation, optional partner organisation, and notes.
- Select any deal to open **Deal 360°**: edit its commercial terms and lost reason, attach or
  create offers and documents, review the organisation's compliance posture and custom properties,
  and log call or deal notes that appear on both Deal 360° and the organisation's timeline.

## Quotes

**Quotes** (at `/staff/quotes`) lists the offers of every account, with their "Deal", "Value", and
"Template". Filter by "Draft", "Sent / awaiting signature", "Signed", or "Void".

Cross-organisation compliance records, such as DPAs and security assessments, also appear under
**Compliance & governance** in "Configuration".

## Shared client workspaces and sales data rooms

Open **Shared workspaces** (at `/staff/shared-workspaces`), or work from an organisation's
**Organisation 360°** card, to manage shared collaboration spaces and customer data rooms.

- **Shared client workspaces** (named "dembrane x" and the client's name): a dedicated workspace shared between
  dembrane staff and a client organisation for onboarding, shared demo work, and joint sessions.
  Because both sides collaborate there directly, you do not need a temporary support access grant
  to open it.
- **Sales data rooms**: curated room items attached to an account or deal ("Project",
  "Conversation", "Document", "Link", and "Checklist"). You control whether each item is visible to
  the client, pin key items, and see view counts and when a client last opened an item.
- **What the customer sees**: once a shared workspace is provisioned (and openable by the member)
  or at least one room item is marked visible to the client, the customer's organisation account
  page shows a "Shared with you by dembrane" section with "Open shared workspace" and direct links
  to every visible project, call transcript, document, checklist, or link. Self-serve organisations
  with neither see nothing extra.

## Build a demo

1. On the organisations list, select "New demo".
2. Fill in "Organisation name", "Website", and "Brief". The brief is "What they want to hear from
   whom, and why now." "Event or customer example" is optional.
3. Choose the "Demo language" and fill in "Contact name" and "Contact email".
4. Decide on "Let them sign in with an email code" and on "Prepare an offer". The second one puts
   a draft offer on their account for you to send after the demo.
5. Select "Build the demo".

The build runs through "Website", "Research", "Corpus", "Seeding", "Extraction", and "Draft ready".
If a step fails, select "Retry". A build that has made no progress for half an hour has stopped:
the page then shows the step it stopped in as failed, with "The build stopped before this step
finished. Retry to go on from this step.", and "Retry" goes on from there. When the page says
"The draft is ready. Check it, then publish.", select "Open the draft (EN)" to look through the
demo, then select "Publish".

- The conversations in a demo are fictional.
- "Open the draft" shows the deck as the public link will show it, under a bar that says it is a
  draft and not public yet. Only staff can open it, and each time is written to the account's
  timeline.
- The build creates the prospect's organisation, with your contact as its admin. Nothing reaches
  them until you publish.
- The build makes you, the staff member who started it, an admin of the demo's workspace (not of
  the organisation), so the draft is in your own workspace list before you publish. Only a
  `@dembrane.com` account is added, and only you: an account manager who did not start the demo
  is not. If you are the demo's contact yourself, you are not added at the build: you get your
  place when it is published, like any contact. You stay in the workspace after publishing, in its
  member list like anyone, and its admins can remove you. You take no seat there.
- Outside the customer's organisation the dashboard shows you as "External" there. You can open
  the demo project, change it in the portal editor, and edit its brief. You cannot open the
  workspace's settings, make a new project or a copy, pin a project, or delete a conversation.
- "Publish" makes the public demo link live. With "Send the sign-in invitation" on, the contact
  gets the email "Your dembrane account for {org_name}" and signs in with a code. With it off, the
  page says "No email went out; share the demo link yourself."
- A contact you invite to sign in also joins the demo's workspace, "dembrane demo", as an admin,
  and the demo project is pinned on that workspace's card.
- "Unpublish" on a published demo takes the public link down and makes the demo a draft again.
  When you publish again the same link is live, and a contact who already has the sign-in
  invitation gets no second email.

### A demo for someone who already uses dembrane

Once you type the contact's email, the form checks it. "New to dembrane. The demo gets a new
organisation." means they have no account, and the demo goes as above. When they have one, the
form lists their organisations under "Where the demo goes", next to "A new organisation", and
picks the first of their own organisations.

- Choose one of their organisations and the demo gets a workspace of its own there, named after
  the "Organisation name" you typed (for example "Brent Council"), with the demo project pinned on
  it. No organisation is created, no "Get started" steps are added, and the organisation's account
  manager, stage, billing details, and the contact's role in it stay as they are. "Prepare an
  offer" is not offered: push an offer from the account card instead.
- Choose "A new organisation" and everything goes as above, the "Your dembrane account for
  {org_name}" email included.
- If there is already a demo for that email or that name, or an organisation with that name the
  contact is not in, the form says so with a link to it ("Open it", "Open the account"). It never
  stops you from building.
- While the demo builds and while it is a draft, nobody in that organisation sees the workspace or
  the project, its owner included, and nobody gets an email or a notification about it. You do:
  the build made you its admin, so it is in your own workspace list and the demo project opens
  for you, as above. Support access to it cannot be asked for.
- "Email them the demo" on: publishing adds the contact to the workspace as an admin, opens the
  workspace to the organisation like any new workspace, and sends them "Your demo is ready:
  {demo_name}" in their own language, with a button that opens the demo project (they sign in
  first if they are signed out).
- With it off, publishing only makes the public link live. The workspace stays hidden and the
  contact gets nothing; share the link yourself.
- The demo's workspace takes no seats, before or after publishing: the contact and you add none
  to the organisation's bill, and someone who already has a seat there keeps that one seat.
- A `@dembrane.com` account in a customer's workspace takes no seat on its account unless it is a
  member of the customer's organisation: that covers you in a demo's workspace and anyone at
  dembrane a customer adds to a workspace for help.
- If the contact has left the organisation, or the organisation was deleted, before the build
  reached "Seeding", that step fails and says why. Fix it and select "Retry", or start a new demo.
  Publishing with the email on checks the same again: if either changed since, nothing is
  published and the page says why. Publishing with the email off still works.
- A draft never published, or published with the email off, leaves its workspace hidden from
  the organisation. When an organisation is deleted its hidden demo workspace goes with it.

## Send an offer

1. On the account card (or from **Quotes**), select "Push offer".
2. Choose the "Template" ("Subscription", "Event", or "Custom") and the "Language" (English or
   Dutch). Optionally link the offer to a specific deal.
3. Add the description, quantity, unit price and VAT for each line.
4. Check "Who signs for the customer?" If you name someone here, check the address.
   Placing the offer sends a signing request to that person. Leave the fields empty
   if the customer will choose.
5. Select "Save draft" to review the PDF first or "Send offer" to place it. Only staff
   can see a draft. Open it with "Review and send" and edit it with "Change". If the
   draft has changed, open it again and check the terms and recipient before approving.

When you choose "Approve and place the offer", it appears in the customer's account.
A named signer gets a link. You send any other email yourself. Check the recipient
before using "Copy the whole email" or "Open in your mail app". For a contact who has
yet to verify their address, the draft gives sign-in instructions only.

The offer usually stays open for 14 days. Check the date on the document. The offer
records the versions of the terms, SLA and DPA that apply. An event offer has no SLA.
Any unfinished "Get started" steps close. Billing details open after signing if the
customer still needs to supply them.

### Check the signer

Before the first customer signature, open the offer or DPA and select "Name the signer"
or "Change". Check each document separately. Changing the signer closes the previous
link for that document. A signing request does not add the recipient to the data room.

An outside signer can sign without joining. They may also be offered Billing for up to
30 days. If they accept while signing, they keep access to account tasks and invoices
and can sign documents with no named signer. A separate role offered in "Members"
must be accepted there.

A sent offer cannot be edited. Use "Revise" for a new version. A signed document
cannot be withdrawn. "Open signed PDF" gives you the copy with the signing record.
Customers in the data room can also download signed offers and DPAs.

## Send another document

1. On the account card, select "Upload PDF". The file can be 10 MB at most.
2. Give it a "Title", choose "Document" or "DPA", and choose the language.
3. Leave "Needs a signature" off to send it right away, to read ("Upload and send"). Turn it on to
   place the fields first ("Upload and place fields").

In the field editor, select "Add a field" and choose its kind: "Signature", "Initials", "Name",
"Role", "Date", "Text", or "Checkbox". Drag a field to move it and pull its corner to resize it.
The document needs a name field and a signature field before "Send to sign" works. After sending,
the fields are fixed.

## Set a task

1. On the account card, select "New task".
2. Fill in the "Title" and, if you like, "What we ask".
3. Under "The customer answers with", choose "A text answer" or "A file".
4. To hold the task back until a document is signed, pick that document under "Opens after
   signing".
5. Select "Create task".

When the customer answers, the task reads "Waiting on dembrane". Select "Approve", or "Send back"
and write "What to change". "Withdraw" takes back a task you no longer need.

## Answer a question

A customer's question lands under "Questions". Write your answer and select "Reply", or "Reply and
close" when it is settled. The customer reads it on their own page. "New message" starts a thread
from your side.

## What the customer gets by email

| Email subject | When |
|---|---|
| "Your dembrane account for {org_name}" | You publish a demo with the sign-in invitation on. |
| "Your demo is ready: {demo_name}" | You publish a demo in an organisation they already work in, with "Email them the demo" on. |
| "Request to sign for {org_name}" | You or the customer name a signer, or the customer sends a reminder. |
| "Your offer from dembrane is ready to sign" | Account notifications are requested when an offer is placed. The staff screen leaves this off. |
| "Still open for {org_name}: {task_title}" | You select "Remind" on a task and send it. |
| "{document_title} has been withdrawn" | You select "Email the customer" on a withdrawn document and send it. |

For a reminder or a withdrawal, check the recipients and the preview, then add "Your
own line (optional)" if needed. Only verified contacts who can act on a task get its
reminder. If the preview changes, check it again before sending. A queued email can
still be skipped if access changes before delivery. The timeline records what was
queued. It cannot confirm delivery.

Everyone in the data room can read replies and notes on tasks about offers and DPAs.
Keep private questions under "Questions". See
[sharing an offer with your team](../../features/sharing-offers-with-your-team.md).

## The invoice

When an offer with an amount is signed, the billing details are complete and, where the DPA is a
document of its own, that DPA is signed too, dembrane is asked once to send the invoice. The order
of the three does not matter. An offer whose signer agreed to the DPA together with the offer waits
for no second signature. The "Timeline" shows "Ready to invoice".

Until then "Documents" says what the offer still waits for, for example "Invoice waits for the DPA
signature", and the "Timeline" says the same each time the answer changes.

dembrane's accounting system makes and sends the invoice. A copy with its PDF then appears under
"Documents", for you and for the customer.

A customer who chose "Another way" gets no invoice by email or Peppol. What they wrote arrives as a
question under "Questions", and their "Billing details" say: "Send each invoice by hand." Agree the
way with them there. The same card says when a customer in the EU has no VAT number.

Signing an offer does not change the customer's tier. Set it under
[tiers and discounts](./discounts-trials-and-tiers.md).

## Related

- [Offers and invoices](../../features/offers-and-invoices.md): signing, tasks, billing details, and paying, from the customer's side.
- [Tiers and discounts](./discounts-trials-and-tiers.md): set the tier after an offer.
- [Managed billing](./managed-and-offline-billing.md): accounts that pay by invoice.
- [Views and custom fields](./views-and-custom-fields.md): filtering, sorting, Kanban boards, and custom properties.
- [For staff](./index.md): every section of the staff console.
