# Matching signed agreements during the first weeks of the transfer

Use this procedure to reconcile customer records with Finance and Legal. The [executable examples](legacy-evidence.feature) run on synthetic data. The [archive guide](../../accounts/archive.md) covers the separate commands for collecting originals, checking a batch and filing approved copies for clients.

**File the original once and review each link separately.** An organisation can have several workspaces. The signer may have left. A partner can pay for an agreement without owning the customer’s data. An expired agreement can still be valid evidence of a past obligation.

Do not use [outside acceptance](../../accounts/src/outside.ts) for the transfer. It dates a new acceptance, completes signing work, emits a signed event and can request invoices. [Closing a live deal](../../accounts/src/crm-deals-storage.ts) can start a mail flow. [Live deal status](../../accounts/src/deal-stage.ts) uses invoice dates relative to signing. Backdating a signature can associate the wrong invoice. A historical link must leave all three behaviours untouched.

## What a reviewer needs to see

| Question | Required evidence | Stop and route for review when |
| --- | --- | --- |
| Which original is this? | Source system, tenant, document ID, revision, original byte count and SHA-256, retrieval time and source pointer. Keep each provenance record. | The same key has different bytes or metadata, a row is missing, a file is unreadable or the protected source manifest disagrees. Engineering reconciles the batch. |
| What did the parties sign? | Executed offer, purchase order, DPA, annexes, terms and SLA versions, amendments and replacements. Keep the original language, signed and effective dates, signing evidence and any expiry. | A template, a pre-signed copy, pasted text or an unsigned revision is the only evidence. Legal verifies missing signatures, paper scans and ambiguous precedence. |
| Which legal organisation? | A verified source ID mapped to one canonical organisation, corroborated by the signed party and an independent identifier. For the pilot, use jurisdiction, registry and exact registration number, including leading zeroes, where available. | IDs disagree, several entities share a domain or identifier, a rename could be a different party, or no verified mapping exists. Operations checks the source. Legal resolves changes of entity. |
| Which workspace or workspaces? | Explicit organisation-wide scope or an exact set of scoped workspace IDs whose current ownership matches the intended party. | A workspace is missing, duplicated, shared, transferred or belongs to a different customer. Do not select the first workspace or silently use all workspaces. |
| Who signed and who can administer it today? | Preserve the historical signer as recorded. Check a current admin against verified person IDs and live, unexpired membership for the exact organisation or workspace. | A shared mailbox, two accounts, a former employee, a suspended identity or a missing current admin requires a separate identity or authority review. No invitations or promotions. |
| Who pays? | Named bill-to party, exact offer reference and independently verified invoice and provider IDs. Keep accounting evidence and workspace ownership separate. | A payer differs from the client, payment is partial, a credit exists or the evidence disagrees. Finance reconciles the ledger. Hold partner cases until handoff rules are agreed. |

Compare mappings across sources before approving a batch. Hold both sides if two legal identifiers point to one organisation, one identifier points to two organisations, or the same workspace has conflicting owners. A disputed source revision also blocks copies under other names. Independent tenants may use the same local ID. Each must supply its own verified mapping.

Keep missing values explicit. An unavailable source is different from a successful search with zero results. An organisation with zero workspaces may still have a valid organisation-wide agreement. An unknown scope remains unresolved.

## First weeks

### Before copying anything

1. Appoint a transfer owner, an independent reviewer and a contact in Finance and Legal. Agree the sources, purpose, access list, retention and deletion dates for working copies, and the handling of erasures, restrictions and legal holds. Get approval separately for any historical mailbox access. Do not connect a mailbox for this exercise.
2. Inventory signed files in the contract archive and task attachments. Compare the customer mapping, former account IDs, organisation and workspace exports, contract register, invoices and provider ledger. Record per-source counts, cut-off times, export versions, inaccessible files and excluded items. Keep provider records read-only.
3. Save a protected manifest directly from each source **before** spreadsheet edits or sorting. Bind every row’s source key to the original digest and relevant metadata. Join columns by stable scoped keys. A checksum generated from a shifted spreadsheet cannot reveal the shift.
4. Use restricted storage for originals and a separate review area for proposed mappings. Reviewers see identifiers, relevant differences and hold reasons first. Open a single original only when needed. Do not copy document text, access links or personal details into logs, issue trackers or public validation services.

### Week 1. Inventory, deduplicate and propose

- **Intake.** Verify byte counts and digests before and after transfer. Retain the signed file and any signature containers, timestamps, certificate chain and validation report. Verify electronic signatures in an approved environment. Record the provenance of scans separately. A digest checks whether bytes changed. It cannot establish who signed. See [the Digital Preservation Coalition on fixity](https://www.dpconline.org/handbook/technical-solutions-and-tools/fixity-and-checksums) and [NARA on preserving signed records](https://www.archives.gov/records-mgmt/policy/electronic-signature-technology.html).
- **Build a crosswalk.** Map each source system, tenant, object type and external ID to one canonical ID with its evidence, decision, reviewer and version. Keep old IDs as aliases. Retain original spellings. Normalise spacing, case and domains only for candidate discovery. Never remove significant punctuation, leading zeroes or email aliases from evidence. A failed search is a retry, never a request to create a new organisation.
- **Compare candidates side by side.** Show the source and proposed organisation IDs, conflicting fields, current and proposed workspace links, role differences and affected documents, offers, invoices and memberships. Offer “Use existing”, “Keep separate”, “Needs evidence” and “Escalate”. Record why a candidate was rejected. Do not merge customer accounts, move projects or grant access from this screen. [OpenRefine describes this kind of reconciliation](https://openrefine.org/docs/manual/reconciling).
- **Run a dry batch.** Each input row must be either previously filed, a repeat within this batch, held or proposed. The four counts must add up to the source total. Count distinct originals and revisions separately. A conflicting claim on the same bytes blocks all competing links before approval. Review connected duplicates together, including both ends of a proposed merge. A shared alias cannot justify a chain of merges.

### Week 2. Review a small pilot

Use a sample covering simple matches, amendments, several workspaces, no workspace, ambiguous signers, duplicate entities, restrictions and partners. Include known non-matches. One person proposes a link and another checks the original and the proposed target. Hold unresolved items. A live pilot requires a separately approved implementation and a successful rehearsal in staging.

Recheck source and mapping versions, permissions, restrictions and the complete competing claims just before committing. Save only an append-only filing decision linking approved evidence to its target. Store batch ID, actor, time, reason, previous link, new link and evidence reference. A changed proposal requires a fresh review. After a timeout, look up the exact source revision and operation ID before retrying.

Reconcile the source manifest, distinct files and link counts independently each day. Compare before and after snapshots of active deals, invoices, memberships, grants, plans, workspace ownership, signing tasks, mail, webhooks and queued jobs. **Stop the batch** on any unexplained difference, unauthorised disclosure, missing original, cross-customer link or live side effect. Isolate the affected scope and have the transfer owner investigate before resuming.

### Week 3 and subsequent batches

Repeat only reviewed batches. Record late changes against a per-source cut-off, including corrections and withdrawals. Advance the cut-off only after reconciliation. Assign every hold an owner and review date. Keep the old source available for reconciliation until the agreed handover.

Independently sample accepted links **and** held or unmatched items across source types. Record incorrect links among checked links and missed true links among independently established matches. Report denominators, limits and unresolved cases. A high match rate alone says little about accuracy. See [the UK guidance on linkage quality](https://www.gov.uk/government/publications/joined-up-data-in-government-the-future-of-data-linking-methods/quality-assessment-in-data-linkage).

For a wrong link, restrict visibility first, identify affected records and any access, then append a withdrawal against the exact filing version. Preserve the original and the audit trail. Repeated withdrawals do nothing. Never undo someone else’s newer correction. Re-review before relinking. Any actual account merge, membership repair or billing correction needs its own approved change and reversal plan.

At handover, account for every source record, remaining exception and original. Reconcile again, verify the reversal drill and obtain operational, Finance and Legal sign-off. Remove temporary access and working copies on the agreed schedule. Record deletion evidence and any approved retention exceptions.

## Run the synthetic rehearsal

From `dembrane/platform`, run `bun test packages/staff/test/legacy-evidence.test.ts`.

The [reference model](../test/legacy-evidence.ts) accepts already verified facts. It cannot verify signatures, enforce production permissions, find duplicate people in real data or prove that a live importer is isolated. The [thirty examples](legacy-evidence.feature) cover individual decisions, including contradictory source mappings and independent tenants that reuse an ID. The [batch test](../test/legacy-evidence.test.ts) checks twelve rows in three orders. Three proposed source links identify two originals, one row repeats and eight wait for review. Replaying the reviewed batch proposes no further links. The tests also cover stale approvals, admin scope, source shifts and undo.

Treat these results as expected behaviour for the import team. Real access control, independent approval, archival storage, concurrent writes, recovery, leakage checks and measured match quality remain release requirements.
