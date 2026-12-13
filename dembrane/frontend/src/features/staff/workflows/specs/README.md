# Staff dashboard workflow review

Use this guide to review the eight workflows in [PR #1506](https://github.com/Dembrane/echo/pull/1506). The linked cases open the actual React screens with synthetic records and simulated API responses. The server tests use separate fixtures. Passing these tests tells us what the software does. Staff still need to demonstrate that they can find each action and recognise the result.

## How to read the cases

Start with the task, the current record and the person’s grants. Work out the available actions from the saved state. After one action, check what the person can see, what they can do next and what was written. Repeat with a missing grant, stale data and an interrupted request. This follows the Lunchbot approach of deriving controls from state and running the written examples against the implementation.

[The feature runner](runFeature.ts) reads Given, When, Then and And. Unrecognised steps fail. Each scenario starts with fresh fixtures. [Workflow journeys](../workflowJourneys.test.tsx) exercise routing and recovery. The focused screen tests inspect outgoing requests as well as button state. The [staff policy machine](../../../../../../platform/packages/staff/src/policy-grant-machine.ts) and its [server cases](../../../../../../platform/packages/staff/specs/staff-policy-grant.feature) remain authoritative for grants.

A workflow is the task. A table is a shared collection. A record is the item being acted on. A relationship such as a policy grant is a record with its own lifetime. [Workflow shortcuts](../../shell/workflowTables.ts) open the same tables and saved views from different jobs. A shortcut adds no permission. The [inbox badge](../../triage/api.ts) receives just the open count for the queues the viewer can read. Only opening the inbox requests the items. The [navigation helpers](../../shell/recordNavigation.ts) preserve selected tabs and supported queue filters. A missing target must never open the first row.

## Support

**Job.** Find the ticket, identify the requester and workspace, check prior work and decide whether to reply, add a note, assign, escalate, visit, resolve or reopen. Staff can also start a ticket for someone who cannot sign in.

**Interaction.** Public reply and private note have separate words, images and retry IDs. A macro goes to its intended audience. Starting a ticket keeps internal and individual customer drafts separate. Changing the customer clears the previous recipient’s content from view. If the person has no workspace, the ticket can still be opened. An absent account and a failed lookup have different messages. Read access allows inspection. A workspace visit needs its own permission.

**Check.** [Replies and notes](support.feature) and [new tickets](newTicket.feature) cover seven cases. During a staff trial, ask someone to answer a Dutch question, save a private screenshot, check a colleague’s update and recover from a timeout. Check what the customer actually receives. Sign-in delivery diagnosis, concurrent editing and a usable phone inbox still need hands-on verification.

[Zendesk separates public comments and internal notes](https://support.zendesk.com/hc/en-us/articles/4408828489370-Adding-comments-to-tickets) and [shows when another agent is working on the same ticket](https://support.zendesk.com/hc/en-us/articles/9186264597146-Avoiding-agent-collision).

## Sales

**Job.** Find the organisation, open or create the right deal, confirm its owner, prepare an offer, follow every signature, check the DPA and bill-to details, then close or revise the deal.

**Interaction.** A new deal needs a deliberate organisation choice. If duplicate checking fails, the form keeps the draft and asks the user to retry. A matching open deal in the same organisation is linked before the user chooses whether this is separate work. The check compares normalised titles and IDs. It cannot catch every near duplicate or concurrent creation. A partially signed offer remains in the queue. An expired or information-only offer stays out. Coverage is counted by deal ID. The document selector starts blank, excludes other deals and clears after linking. A stale link is refused at the write.

The deal board, creation form and full deal page ask for review before a move to Won. This includes keyboard moves and quick edits. The review shows missing evidence and warns about possible automatic mail. The existing override remains available. Moving to Won does not prove signature, invoice readiness or payment. The review is a UI guard. It does not change the rules for direct API clients.

**Check.** [Pipeline and offers](sales.feature) and [win decisions](dealDecisions.feature) cover ten cases. In a staff trial, trace an expired offer through a new revision without modifying the original. Check current owner notification, non-signer visibility, missing sign-in codes and the signed offer’s exact invoice reference. Those end-to-end outcomes remain open.

[Salesforce Path](https://trailhead.salesforce.com/content/learn/modules/leads_opportunities_lightning_experience/visualize-success-with-path-and-kanban) puts relevant fields beside the stage. [HubSpot pipeline rules](https://knowledge.hubspot.com/object-settings/set-up-pipeline-rules) illustrate why creation, movement and skipped stages need consistent decisions.

## Go-To-Market

**Job.** Find a change in momentum, inspect the organisations and contacts behind it, verify an introduction and decide who should follow up. Record relationships, partner activity, assets and channel spend without creating customer accounts by accident.

**Interaction.** The network uses daily organisation, contact and pair counts. A booking and a non-cancelled meeting date are separate signals. The meeting date does not establish attendance. A shared event suggests a relationship. A reviewer selects the two exact organisations and verifies direction. A prospect can have a map name without a customer account. Search errors differ from zero matches. Selecting a partner is deliberate and ambiguous spend is held. Deleting a relationship or cost asks for confirmation.

**Check.** [Four GTM cases](gtm.feature) cover duplicate names, permission boundaries, attribution and cancellation. Ask a reviewer to find the same pair on the map and in a list, identify the dates behind its score and distinguish inferred from verified links. Test changed meetings and ambiguous domains with synthetic signals. Live mailbox and calendar connections are outside this review.

[Neo4j Bloom](https://neo4j.com/docs/bloom-user-guide/current/bloom-visual-tour/bloom-scene-interactions/) lets users narrow a graph to related nodes. [HubSpot’s domain matching rules](https://knowledge.hubspot.com/object-settings/automatically-create-and-associate-companies-with-contacts) show why shared domains need review.

## Communications

**Job.** Prepare an announcement or campaign, check language and audience, test, request approval and choose immediate or scheduled delivery. During delivery, pause, resume or cancel and inspect exclusions.

**Interaction.** [Campaign actions](../../communications/campaignActions.ts) derive from saved status, grants, pending requests, edits and the author’s identity. Saving changes to an approved campaign returns it to draft. A failed save cannot submit an earlier version. A separate sender normally approves. An urgent service exception requires a recorded explanation. A past schedule is refused. A future schedule and an immediate send have different confirmations. [Audience rules](../../communications/AudienceRules.tsx) show the contact source and the filters behind the estimate. A saved view must belong to the organisation table and be readable by the author. A role filter on a saved view requires organisation members only. Submitting for review stores the rules in force at that point. A later change to the view cannot change those submitted rules. Eligibility and membership can still change before delivery.

Both the composer and the audience preview show [the same totals and exclusion reasons](../../communications/AudienceEstimate.tsx). Late audience samples cannot replace newer ones. Already delivered messages cannot be recalled.

**Check.** [Eight campaign cases](communications.feature) cover editing, review, timing and recovery. Rehearse a bilingual test, an exclusion added after approval, an announcement, an automated flow and an interrupted delivery in a safe environment. Check the recipient ledger. A successful request alone cannot establish delivery.

[Mailchimp’s preview and test process](https://mailchimp.com/help/preview-and-test-your-email-campaign/) separates testing from sending. [Amazon SES suppression lists](https://docs.aws.amazon.com/ses/latest/dg/sending-email-suppression-list.html) illustrate why excluded recipients need an explanation.

## Renewals

**Job.** Find subscriptions, usage caps, certificates and compliance items that need attention. Check what is due and who owns the next step. Open the source, then return to the same queue.

**Interaction.** The queue link keeps the selected time window. Account IDs distinguish customers with the same display name. Training staff can inspect a certificate without opening a person’s account. A read-only reviewer cannot revoke it. An unavailable source is identified separately from an empty queue.

**Check.** [Two renewal cases](renewals.feature) exercise the exact subscription and certificate paths. Give a reviewer a lapsed subscription and an expiring certificate. Check the difference between contacting the owner, drafting a renewal, changing a plan and scheduling an end date. Verify who owns the follow-up and when it is due. This change does not add automated renewal decisions.

[HubSpot tasks](https://knowledge.hubspot.com/tasks/create-tasks) connect an owner, deadline and record. [Stripe’s cancellation examples](https://docs.stripe.com/billing/subscriptions/cancel) distinguish a future end date from an ended subscription.

## Accounting

**Job.** Explain a balance using its invoice, exact account, terms, payment source and reminders. Check plans, usage, revenue, commissions and payouts separately.

**Interaction.** An ageing band opens the exact invoice. Going back restores the band. An old link gives an unavailable message. A failed invoice lookup cannot report zero outstanding. Free accounts have their own filter. A reminder is logged against the selected invoice. The ledger no longer offers “Mark paid”. That action previously called an account-level operation that created a different invoice. The managed billing form explicitly reviews creation of a new invoice, including a new paid invoice for money already received.

**Check.** [Five accounting cases](accounting.feature) cover drill-through, missing data, review, cancellation and reminders. Ask Finance to reconcile a partial payment and a credit against a payout. Verify payer, amount, reference and evidence. Existing-invoice settlement, provider delivery, dunning, tax handling and partner rules require separate verification. A new paid invoice must never stand in for reconciling an existing one.

[Mollie distinguishes creating a sales invoice](https://docs.mollie.com/reference/create-sales-invoice) from [updating an identified invoice](https://docs.mollie.com/reference/update-sales-invoice). [Stripe illustrates partial payments](https://docs.stripe.com/invoicing/partial-payments) and [credit notes](https://docs.stripe.com/invoicing/dashboard/credit-notes).

## Analytics

**Job.** Investigate a rating or cost change. Review evidence, follow up through Support or inspect the specific billing account.

**Interaction.** A feedback reviewer does not request the billing rollup. Cost drill-through uses the selected account ID. A support handoff starts internally. A customer-facing message starts blank. Feedback review alone cannot create a ticket. If creation is uncertain, retry with the same ID. If the ticket exists and only the link failed, retry the link. These retry states last while the form remains open.

**Check.** [Two analytics cases](analytics.feature) and [four follow-up cases](feedback.feature) check the account and handoff paths. Rehearse a reload during linking, a deleted account and a budget exception. Confirm the basis and period of the number before acting.

[Power BI drill-through guidance](https://learn.microsoft.com/en-us/power-bi/guidance/report-drillthrough) shows how the originating selection can scope a detailed report.

## Access

**Job.** Find a person, explain their current access, grant or revoke a policy, review keys, end a support visit or inspect the audit trail.

**Interaction.** The matrix shows actual read and write counts for partial or temporary grants. A staff type appears only for an exact match with permanent write access. Applying a role needs a specific person, a server-defined bundle and a reason. Changing person clears the earlier choice and reason. A preview distinguishes new continuing write grants from retained grants. A single policy starts read-only. An optional end date shows the UTC cut-off. Missing role definitions block role application. A company system record describes an external entitlement. It cannot grant dashboard access.

**Check.** [Two access cases](access.feature) and [four role cases](roles.feature) complement the existing server grant tests. In staging, rehearse a lost device, revocation during a visit, an expired grant, an API key linked to a revoked grant and protecting the last granter. A person at an unlocked signed-in laptop can still copy visible information and act within current permissions. Neither a hidden button nor a confirmation alone protects against that person.

[Microsoft Entra’s approval workflow](https://learn.microsoft.com/en-us/entra/id-governance/privileged-identity-management/pim-approval-workflow) shows the identity, access request and reason a reviewer needs.

## Running and reviewing the cases

From `dembrane/frontend`, run the suites that read the 48 examples.

```sh
pnpm exec vitest run \
  src/features/staff/workflows/workflowJourneys.test.tsx \
  src/features/staff/workflows/GtmWorkflowView.test.tsx \
  src/features/staff/sales-crm/sales-crm.test.tsx \
  src/features/staff/communications/communications.test.tsx \
  src/features/staff/support-enhancements/support-enhancements.test.tsx \
  src/features/staff/access-matrix/access-matrix.test.tsx \
  src/features/support/staff/TicketPanes.test.tsx \
  src/features/support/staff/StaffNewTicketModal.test.tsx
```

For a staff trial, give people the goal and a synthetic record, without naming the menu or button. Ask them to predict the result before committing and find the saved evidence afterwards. Record the first choice, completion without help, time, corrections, recovery after interruption and whether a confident answer was wrong. Repeat with a reader and a writer, using the keyboard as well as a pointer. Include a small screen and a second language where supported.

Stop a release if someone can send a private note, act on the wrong record, confuse a failed request with success or make a financial or access change that was not reviewed. Check delivery and effective access independently. The [GOV.UK usability benchmarking guide](https://www.gov.uk/service-manual/measuring-success/usability-benchmarking-a-website-or-whole-service), [W3C guidance on avoiding financial and data errors](https://www.w3.org/WAI/WCAG22/Understanding/error-prevention-legal-financial-data.html) and [alternatives to dragging](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html) describe practical checks.

The [separate transfer rehearsal](../../../../../../platform/packages/staff/specs/legacy-evidence.md) covers historical originals, identity matching, deduplication, conflicting claims and reversal. Keep those decisions separate from live deal changes.
