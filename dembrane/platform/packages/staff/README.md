# Staff dashboard operations

Use this checklist when rolling out the dashboard or investigating an unattended, signed-in device. The [staff access guide](../../../../docs/users/developer-internal/roles-and-policies.md#staff) covers granting and removing access.

## What a signed-in device can do

An unlocked laptop can display anything the current session is allowed to see. Someone can copy it, take screenshots, or perform ordinary writes with the user's permissions. A person using a recently confirmed session can still perform sensitive actions until the ten-minute window closes. Removing a grant stops new authorised requests. It cannot retrieve a copy already made.

| Permission | Available to a signed-in person | Separate control |
| --- | --- | --- |
| `staff:support` | Ticket subjects, short public previews on in-product requests, case messages, attachments and private notes on opening the case | Public replies require write access. Opening a customer workspace requires a separate visit. |
| `staff:accounts` | CRM, account documents, question headers and one account's public question on demand | No access to private support notes, the GTM signal map or domain queue through this grant. |
| `staff:gtm_signals` | Organisation names, links, weekly momentum, recent daily totals and up to 25 known contacts per selected organisation | A person with only this grant can inspect the map without opening an account. CRM evidence on the account page also requires `staff:accounts`. |
| `staff:gtm_match` | Pages of 20 new domains or reviewed prospects with up to three website matches per domain | A decision requires write access and recent confirmation. It can affect the map and historical totals. |
| `staff:billing`, `staff:set_tier` | Read billing, payment records and account settings as granted | Staff changes to billing, payments, tiers, budgets and free limits require recent confirmation, including on customer billing routes. |
| `staff:workspaces` | Provision an internal workspace on behalf of a customer | Provisioning requires recent confirmation. Write access also permits exceeding free-tier organisation, workspace and project limits. Transcription without a project or a named purpose is limited to 30 requests per hour. The longest-serving active customer owner becomes workspace owner. Without one, the customer's admin must create it. Only a customer admin can accept a partner agreement. |
| `staff:webhooks` | Redirect an internal sales project to the configured inbox or restore its URL | Requires recent confirmation, project access and `workspace:webhooks`. Keys cannot use this permission. |
| `staff:grant`, `staff:privacy`, publication or sending permissions | Potential to delegate access, disclose or delete personal data, share records, publish content or contact customers | Grant only the necessary permissions. Review sensitive actions in `packages/access/src/staff.ts` before assigning them. |

The browser has no mailbox credential, mailbox search, historical import control or provider cursor. A dashboard user cannot trigger an inbox scan. A browser signed in separately to a mail provider is outside this boundary.

### How staff find records

A workflow groups work around a job. A table lists records of a given kind. A saved view stores a filter or presentation of that table. The `workflow` URL parameter keeps the relevant shortcuts visible and confers no permissions. Opening Deals from Sales or Renewals uses the same records and saved views.

Some records describe relationships. `staff_policy_grant` links staff members and policies. `company_system_access` records a person's access to a company system. The Access workflow links to each of these tables separately. A demo maker's generated membership is tied to one account grant and demo by `staff_demo_workspace_access`. The client registry lives in `frontend/src/features/staff/shell/workflowTables.ts`. The API independently checks table permissions in `src/table-permissions.ts`.

### Limits and incident response

- The API rechecks effective access on each request. The dashboard rechecks identity on mount, focus and every minute while active. When the viewer or grants change, it clears staff query data. Background tabs can remain visible longer.
- Onboarding, training and partner alerts require the relevant live grant, including when reading older notices. Only staff with a current `staff:support` write grant can receive case assignments. Staff email links back to a case without including its text. A queued link may still arrive after access ends.
- Staff intake sends only routing information and a link to the configured support inbox. For customer requests, set `SUPPORT_FORWARD_CONTENT=pointer` when customer text must stay in the deployment. The default `full` setting can forward the opening message, address and context. Check the recipient and clear or review earlier queued payloads before enabling forwarding.
- Confirming also covers workspace administration, AI routing changes, initiating or completing partner handoffs, commission changes, bulk suppressions, publishing or extending an announcement and starting or scheduling live automations. Staff can still pause a campaign, disable an automation or end a notice. A service key with the live automation scope can run unattended.
- The API charges the same staff identity across sessions and keys. In 15 minutes it permits 120 ticket or related detail requests, 60 covered list requests, 120 searches, 30 network reads, 30 contact lookups, 30 domain pages and 20 domain decisions. These are separate counters. One list request can return many rows.
- Personal exports and erasures, access matrix exports and audit exports share a three-request hourly limit. Confirmation allows five attempts per five minutes. These limits apply to the operations listed in `apps/api/src/middleware/staff-guard.ts`.
- For a lost device, sign out the affected sessions and revoke exposed keys. For a departed staff member, use the role revocation command. Check active visits, outstanding public links, role changes, exports, campaign actions, new keys and domain decisions since the last known safe sign-in. Check the underlying records as well as `staff_audit_event`.
- A valid dashboard session can still read the records its owner needs. A compromised collector, API host or database has a different risk profile. Review those systems separately before connecting any mailbox.

## Upgrade an existing environment

1. Rehearse on an isolated database. Keep external delivery and incoming readers off. Stop every writer of `gtm_touch` before migration 0088. Plan a forward recovery because the roll-up deliberately discards individual events.
2. Run the normal migrate job with `MIGRATE_HOLD_CONTRACT=1`. This applies expansions and leaves the old table in place. Migration 0084 records the original grants of existing administrators. Review them individually. A new role alone grants nothing. Migrations 0088 and 0095 register domain review and signal reading without assigning either to existing staff.
3. Check that internal notes are absent from translations and person exports. Migration 0085 clears old translation caches. Review existing support and shared-room administrators. Migration 0086 retires old direct memberships only where the creation records identify the staff visit. Review ambiguous memberships with the customer owner before removing any. Check older `workspace.create` events for assignments that left a staff creator as the permanent owner. Have the customer confirm the correct owner before removing an old assignment.
4. Check the sharing source, current client and target for older recording links. Migrations 0087 and 0094 remove ineligible links. Check current links before distributing them again. Public resource links default to 30 days and have a hard 90-day maximum, including older links. Room activity expires after 12 calendar months. An older lifetime total spanning the cutoff can undercount recent opens because its individual dates are unavailable.
5. Check the migrated counts and pending domain queue. Migration 0088 drains the old events into daily counts. Legacy email direction is unknown. Unreviewed domains are hidden from the network and age out in 30 days. Confirm that there are no late writes and `SELECT count(*) FROM gtm_touch` returns zero. Investigate any remainder before proceeding.
6. On an existing environment outside local, test or preview, use the archive job with the approved destination and the same database. Archive the empty table only. Supply `ARCHIVE_DEST` and `DATABASE_URL` through the deployment environment and unset `SOURCE_DATABASE_URL`. From `dembrane/platform`, run `ARCHIVE_FOR=0089_contract_retire_gtm_touch packages/db/scripts/archive-tables.sh gtm_touch`. Verify its manifest and the migration entry in `drizzle.contract_archive`. Release the contract hold and run the migrate job again. Migration 0089 drains any final writes under an exclusive lock and drops the table. Do not restart the old writer.
7. Review campaigns already in progress before enabling delivery. Migration 0091 preserves frozen audiences. Reconcile provider receipts before retrying an interrupted send. A provider can accept mail just before the worker loses its database connection. Migration 0092 backfills only dated win events. Supply verified new recurring revenue for payback reporting. Migration 0093 adds the per-session confirmation time.
8. Check demo makers after migration 0096. It binds generated memberships to their original `staff:accounts` write grant. Without that grant it closes access identified by a seed event. Independently assigned and edited memberships remain. Review older rows whose origin is unclear. Verify that a removed maker stays removed after a regrant and the customer can still open the demo.
9. Verify `STAFF_ORG_ID` before enabling sales transcripts. The API and worker require an internal source outside any shared client room. The worker rechecks project ownership, the recording and the published subscription before delivery. Older queued transcripts without a verifiable source are skipped. Keep the inbox disabled until the destination and scope have been reviewed.
10. Test the actual roles with synthetic people. Check the next request after revocation, then sign in again. Confirm only the intended workflow shortcuts and shared tables appear. Recheck the same table's saved views from two workflows. Check that the hourly retention worker runs, including with the signal reader off. Investigate any `staff retention failed` log.

If verification fails, stop delivery and ingestion, revoke affected access and fix the affected service before resuming. Avoid rolling a worker back to a build that writes retired tables, reverting a schema by hand or replaying a campaign to reconstruct its audience.

## GTM data contract

The API accepts a signed projection from a separate service. This repository does not connect to a provider. Leave `GTM_SIGNAL_SECRET` unset until the collector is approved. API keys cannot read the map.

- The collector owns its provider credential and progress checkpoint. For each UTC interval, supply the messages and new bookings in that interval **and** the current non-cancelled occurrences due in the interval. Checking only calendar changes would miss meetings booked earlier. Fetch only the metadata needed to project each record. Never send titles, descriptions, bodies, thread histories, attachments, addresses, provider IDs or exact times to echo.
- Use `projectGtmSignals` in `src/gtm-signals.ts` on the provider side. The interval excludes its start and includes its end. Use the same stable identity across copies of an email and the original occurrence identity across reschedules. A booking on Monday for Wednesday contributes once on Monday and once on Wednesday. Two phases on the same day both count. Cancellation suppresses the occurrence. The occurrence records a scheduled start. Attendance is unknown.
- Preserve the exact bytes signed by `signGtmBatch`. The service sends `POST /api/v2/admin/gtm/touches` with `x-gtm-signature` and a dedicated hashed key holding only `staff:gtm_ingest`. A dashboard session and a legacy session key are refused. Advance the source checkpoint only after acknowledgement. Retries reuse stable identifiers. Inputs outside the 14-day window need operational review, never a browser-triggered rescan.
- An event with more than eight external domains or 24 addresses is excluded. Common personal email domains and internal addresses are filtered. A new domain can be matched, ignored or given a verified prospect name. The last option creates a network node only. A prospect can later be matched or ignored. Matching grants no tenant access.
- The collector and API share a dedicated signing and pseudonymisation secret. Keep it separate from email delivery and login secrets. For rotation, pause ingestion, establish an agreed cutoff and purge or expire old contact identifiers before retiring the old key. Resume strictly after the cutoff with the new key. Replaying under a new key can double-count signals and old contact identifiers cannot be recomputed after the key is lost.

| Record | Purpose | Retention |
| --- | --- | --- |
| `gtm_seen` | Deduplicate a keyed event and phase without linking it to participants | 14 UTC days including the signal day |
| `gtm_contact_daily` | Per-domain counts by keyed contact and kind | Two 28-day periods |
| `gtm_activity_daily`, `gtm_pair_daily` | Daily organisation and unordered pair counts, including previously unknown links | 260 display weeks and 16 weeks of history for momentum |
| `gtm_domain` | Restricted matching, exclusion and prospect state | Pending domains expire after 30 days. Prospects expire with their activity. Matches and exclusions persist. |

Reviewers see raw candidate domains. The network shows only reviewed names. Contact identifiers are pseudonymous. The contact panel resolves only current CRM contacts of the selected organisation. A shared event indicates contact. Verify commercial relationships separately. Historical overlaps involving several domains later matched to one organisation can be approximate because the original recipient groups are discarded.

## Support mail gate

No general mailbox reader or historical importer is included. Keep the one-time import separate from ongoing processing. Before approval, document which mailboxes, time range and case fields are needed, who can read them and when temporary copies are deleted. Test rejected messages, false positives, erasure, retries, revocation and a lost progress checkpoint using synthetic mail.

For future intake, classify one new message at the source. Discard unrelated content. Send only a likely support case with a short, relevant excerpt and an opaque link for handling a reply. The existing `staff:support_open` permission can open a ticket or append an internal note, but does not classify messages or deduplicate mailbox delivery. Keep automatic replies, quoted histories, provider search and general attachment access outside the dashboard.
