---
title: Releasing support ticketing
description: The release checklist for support ticketing. Deploy order, the expand-only migrations, the config to set before the tag, how the previous release keeps working during rollout, how to roll back, the checks on staging and after the deploy, and the contract step in the next release.
audience: developer-internal
---

# Releasing support ticketing

> EU prod already runs this release (`d9d6061`). DO prod is the only rollout left: it runs v3.7.0, which has none of support ticketing.

Support ticketing ships in two releases. The first only adds: new columns, indexes and views. The previous release keeps working against the same database the whole time. The release after it removes what the previous release needed. This page is the checklist for both.

## What the first release carries

| Migration | What it does |
|---|---|
| `0060_expand_support_ticket` | Renames `account_ticket` and `account_ticket_message` to `support_ticket` and `support_ticket_message`, adds the support columns, and leaves updatable views named `account_ticket` and `account_ticket_message` |
| `0061_expand_support_ticket_forwarded_at` | Adds `forwarded_at`. Existing tickets count as forwarded |
| `0062_expand_support_ticket_version` | Adds `version` and the list indexes |
| `0063_expand_support_ticket_requester_seen_at` | Adds `requester_seen_at`, which marks when the requester last opened a ticket. Existing tickets count as seen when it runs, so no earlier answer shows as unread |
| `0067_expand_support_access_offer` | Adds `support_access_until`: until when a ticket's offer lets staff join its workspace. Existing tickets offer nothing |

The same `migrate` also runs `0064` to `0066` (conversation landscape, conversation consent and share gates), from other work merged since v3.7.0. All three are expand-only too.

All five support migrations are expand-only. None drops a table or a column, so none needs an archive before it runs.

0062 creates its indexes without `CONCURRENTLY`. At that point `support_ticket` holds only the former account questions, thousands of rows at most, so each index builds fast and blocks writes to the table only briefly.

0063 stamps every existing ticket in one `UPDATE`. At that size it also holds its row locks only briefly. Run again, it changes nothing.

Nothing is imported. `support_request` is where the previous release kept reports from Give feedback, the assistant and the MCP report tool. The requests it already holds stay there and are answered where they are today. A request that the old worker already forwarded to sam has `forwarded_at` set, so it never becomes a ticket, during the rollout or after. It stays in `support_request` only. Only the requests that old pods write during the rollout become tickets, through the drain in [While old pods still run](#while-old-pods-still-run).

## Config to set before the tag

`SUPPORT_DEFAULT_ASSIGNEE_EMAIL` is new. Every new ticket goes to the active staff member with that email, who gets a bell for it but no email; unset, or not active staff, new tickets stay unassigned. echo-gitops sets it for the API and the worker in `prod-v3` (`helm/dembrane-web/values-prod.yaml` and `values-eu-prod.yaml`).

A customer reply on a ticket nobody is assigned to goes to sam as `echo_support_unassigned_reply_v1`, which posts it in Slack. Deploy sam's handler for that code first; otherwise sam refuses it and echo quarantines the message.

Sam posts ticket notices in #team-customer_support, so invite the sam bot to that channel first. It can only post where it is a member.

Sam's ticket command (open a ticket, add an internal note) calls the staff API with sam's staff key, which needs `staff:support_open` in its scope. A key's scope is fixed when it is minted, so re-mint sam's key for each environment: `DATABASE_URL=... bun run accounts:staff-key mint <sam staff email> <label> 365 staff:accounts,staff:support_open`. EU needs its own key, `DEMBRANE_STAFF_KEY_EU`, added to sam's secrets once it exists. Until then the command answers 403 and stops; notices still post.

- Staging. `packages/config/environments/staging.ts` sets it to `anne@dembrane.com`.

No new alert is needed. Forwarding to sam is only a heads-up: every ticket is in the staff inbox either way. When forwarding fails, the worker logs an error line whose `signal` field says why, and it shows in the daily error report like any backend error:

- `support.ticket_forward_rejected` means that sam refused one ticket for good, with a status such as 400, 409 or 422. The line carries the ticket `id`, and the `status` and `body` that sam answered. The worker stamps the ticket as forwarded so that newer tickets go on, so nothing retries it. Open the ticket in the inbox and pass it on by hand.
- `support.ticket_forward_misconfigured` means that sam answered 401, 403 or 404. The credentials are wrong or the route moved, so sam would refuse every ticket. The worker stamps nothing and stops the batch, and every run logs the line again until it is fixed. Check `SAM_INBOX_URL` and `SAM_INBOX_SECRET`, or `SUPPORT_WEBHOOK_URL` and `ECHO_SUPPORT_WEBHOOK_TOKEN` when sam's inbox is not set. Once they are right, the next run sends the backlog.

## Deploy order

1. Merge to `main`. Staging deploys it. Run the [staging checks](#on-staging-before-the-tag).
2. Tag the release. As in every deploy, `migrate` runs 0060 to 0067 before the new version takes traffic. See [deployment and releases](./deployment-and-releases.md).
3. The new pods roll out. For a while old and new pods run side by side.

## While old pods still run

- The old release reads and writes account tickets through the views. The views show account tickets only, and only their public messages.
- Old pods still write reports to `support_request`. The new release no longer forwards those directly, so the worker drains them. Each run of `support.forward-tickets` (every 2 minutes) turns up to 50 rows from the last 24 hours that are still `new` and have no `forwarded_at` into tickets with the same ids, then stamps the rows. The code is `adoptRequests` in `packages/support/src/forward.ts`.
- An old worker still runs `feedback.forward-support` until it stops, and that job forwards `support_request` rows to sam itself. So one request can reach sam twice: once from the old job, and once as a ticket from the drain. Both use the request's id, and sam deduplicates on id. If sam's dedupe misses it, the team sees one duplicate. Nothing else needs to be done.
- Account tickets that old pods open through the views have no `requester_user_id`. The new release treats the person who opened one as its requester when they wrote it as the customer. Reply and resolve emails reach them, and the ticket counts in their number of tickets waiting on them. A ticket that staff opened through an old pod has no requester, so it emails nobody. The backfill in [Right after the deploy](#right-after-the-deploy) fills in the requesters.
- Old pods never bump `version`. Their rows start at 0.

## Rolling back

Leave the migrations in place. They only added, and the previous release works on the renamed tables through the views.

1. Right before you switch the images, run this:

   ```sql
   UPDATE support_ticket SET status = 'closed' WHERE status = 'resolved' AND scope = 'account';
   ```

   The previous release has `closed` in its list of statuses and no `resolved`. Without this step, it fails to read every account question that this release resolved. This release reads `closed` as resolved, so the step is safe while new pods still serve. If you ran it earlier, run it again here: new pods resolve questions until they stop.
2. Roll back the web image and the API image together. Do not leave a new web build on old API pods, or an old web build on new API pods, for longer than the switch takes.
3. When the last new pod has stopped, run the SQL from step 1 once more. It catches questions that a new pod resolved during the switch.
4. Delete the `support.forward-tickets` schedule. DBOS stores schedules in the database, and v3.7.0 never retires this one, so it keeps firing a job no v3.7.0 worker knows and logs an error every 2 minutes. Delete it, or accept the noise until you roll forward:

   ```sql
   DELETE FROM dbos.workflow_schedules WHERE schedule_name = 'support.forward-tickets';
   ```

   Rolling forward registers it again.

Tickets the new release raised outside accounts stay in `support_ticket`. The old release does not show them. They are there again when you roll forward.

When you roll forward again, run the backfill at the end of `0060_expand_support_ticket` once more. It gives the account questions that old pods opened meanwhile their requester. Each statement only fills what is still empty, so a second run changes nothing else:

```sql
UPDATE "support_ticket" t SET requester_user_id = t.opened_by
FROM (SELECT DISTINCT ON (ticket_id) ticket_id, from_staff FROM "support_ticket_message" ORDER BY ticket_id, created_at, id) f
WHERE f.ticket_id = t.id AND NOT f.from_staff AND t.requester_user_id IS NULL AND t.opened_by IS NOT NULL;

UPDATE "support_ticket" t SET source = 'staff'
FROM (SELECT DISTINCT ON (ticket_id) ticket_id, from_staff FROM "support_ticket_message" ORDER BY ticket_id, created_at, id) f
WHERE f.ticket_id = t.id AND f.from_staff AND t.source = 'accounts';

UPDATE "support_ticket" t SET first_response_at = r.at
FROM (
	SELECT m.ticket_id, min(m.created_at) AS at
	FROM "support_ticket_message" m
	JOIN (SELECT ticket_id, min(created_at) AS asked FROM "support_ticket_message" WHERE NOT from_staff AND visibility = 'public' GROUP BY ticket_id) q ON q.ticket_id = m.ticket_id
	WHERE m.from_staff AND m.visibility = 'public' AND m.created_at > q.asked
	GROUP BY m.ticket_id
) r
WHERE r.ticket_id = t.id AND t.first_response_at IS NULL;
```

The questions that the rollback step set to `closed` stay `closed`. This release reads them as resolved, and the contract step converts them.

## Right after the deploy

- `/health` reports the new release.
- The `migrate` log shows 0060 to 0067 applied, and `support_ticket` has `support_access_until`:

  ```sql
  select column_name from information_schema.columns
  where table_name = 'support_ticket' and column_name = 'support_access_until';
  ```
- When no old pod runs any more, run the backfill at the end of `0060_expand_support_ticket` once more. It is the SQL under [Rolling back](#rolling-back) that starts with `UPDATE "support_ticket" t SET requester_user_id`. Account questions that old pods opened during the rollout then get their requester. Each statement only fills what is still empty, so this is safe to run.
- After a few minutes, no request waits unforwarded, whatever its age:

  ```sql
  select id, created_at, source from support_request
  where forwarded_at is null and status = 'new'
  order by created_at;
  ```

  The drain turns rows from the last 24 hours into tickets within minutes. A row older than 24 hours is outside the drain window, and nobody was told about it. Read it, open a ticket for the person as staff, then stamp the row:

  ```sql
  update support_request set forwarded_at = now() where id = '<id>';
  ```

- After a few minutes, every ticket is forwarded: `select count(*) from support_ticket where forwarded_at is null` returns 0.
- The logs carry none of `support.request_adopt_failed`, `support.ticket_forward_failed`, `support.ticket_forward_rejected` or `support.ticket_forward_misconfigured`. Each name is the `signal` field of a log line from `support.forward-tickets`. `support.ticket_forward_failed` is a warning: sam was busy or unreachable, and the next run retries.
- As staff, open the inbox under Admin, Support. It lists the former account tickets.

## On staging, before the tag

- Sam forward, with the real inbox. Raise a ticket from Support. Within 2 minutes its `forwarded_at` is set and sam receives `echo_support_manual_escalated_v1`.
- Reply email delivery. Raise a ticket as a person with a real mailbox. Reply as staff: the email arrives and its link opens the ticket.
- Resolve email. As staff, press **Resolve** on that ticket without a reply: one email says that the ticket is resolved. **Reply and resolve** sends one email, with the reply. When the person marks a ticket as solved, nobody gets an email.
- Unassigned reply. Reply as the customer on an unassigned ticket: sam posts one line in Slack. Assign the ticket and reply again: only the assignee gets the email.

### Support round trip

The `22-e2e-support` job runs on pushes to main and nightly. Run `.github/scripts/e2e-support.sh` from the repository root for the same check on a disposable database. It creates a customer and a staff member with only `staff:support` write access. It enrols an authenticator through the settings API and checks that the original password session has no staff access. It then signs in through the browser with a fresh code. Mail stays in memory.

For staging, set `STAGING_DASHBOARD_URL` to the staging dashboard origin. Use dedicated test accounts and synthetic content. The staff account needs a current `staff:support` write grant and an enrolled authenticator. Supply `E2E_SUPPORT_CUSTOMER_EMAIL`, `E2E_SUPPORT_CUSTOMER_PASSWORD`, `E2E_SUPPORT_STAFF_EMAIL` and `E2E_SUPPORT_STAFF_PASSWORD` through your test environment. Leave `E2E_SUPPORT_ENROL_STAFF` unset. Missing login values cause Playwright to skip the test.

From `dembrane/frontend`, run the check with the browser visible. Enter the staff test account's current authenticator code in the login form when it appears. Keep the authenticator secret out of the test environment.

```bash
E2E_BASE_URL="$STAGING_DASHBOARD_URL" \
  pnpm exec playwright test -c e2e/playwright.config.ts e2e/support-roundtrip.spec.ts --headed
```

Check that staff see the internal note and the customer receives only the public reply. The test checks the customer API response as well as the page. The unread count should rise by one and return to its original value when the customer opens the ticket.

## The contract step, next release

A migration with `_contract_` in its name, so an archive is recorded before it runs:

1. Re-run the `requester_user_id` backfill from 0060, for the tickets old pods opened during rollout.
2. Convert `closed` to `resolved`.
3. Drop the views `account_ticket` and `account_ticket_message`.

In the same release, remove the drain (`adoptRequests`) from `support.forward-tickets`. No pod writes `support_request` any more.

Later, once every old request in `support_request` is resolved, archive and drop the table in its own contract migration, with the code that still reads it.

> **Remove `adoptRequests` before dropping `support_request`.** The drain reads that table on every run of `support.forward-tickets`. Drop the table while the drain is still in the code and the job fails every 2 minutes with `relation "support_request" does not exist`. Local QA hit exactly this.

## Related

- [Deployment and releases](./deployment-and-releases.md)
- [The data model](./data-model.md)
- [Background jobs and schedules](./background-jobs-and-scheduler.md)
- [Getting help](../host/getting-help.md)
