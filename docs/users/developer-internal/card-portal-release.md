---
title: Releasing the card portal
description: Check the project upgrade, recording, review, receipt sharing and report map before a release.
audience: developer-internal
---

# Releasing the card portal

Use a test workspace, fictional conversations and a mail sink. Publication can replace a live
report and notify subscribers. Keep each client’s existing project on the original portal
until its host has checked the questions and chosen to upgrade.

## Deploy and roll back

Promote all seven changes together. The early receipt changes alone would switch existing
projects to the new recorder before their host has reviewed the upgrade. The API at the
top of the stack needs the schema through `0079_expand_receipt_map_scope`.

| Migration | Check on a copy of the pre-release database |
|---|---|
| `0074` | A conversation can have one receipt. Existing outcomes are still readable. |
| `0075` | Earlier conversations open without a fabricated card history. |
| `0076` | Existing projects have `is_card_portal_enabled = false`. New inserts default to true. |
| `0077` | New projects start with Incognito mode on. Existing transcript settings do not change. |
| `0078` | Card images are scoped to a project. A retried Explore round cannot create a second reply in the same slot. |
| `0079` | With sharing off or unset, both receipt links show only their own points, even when Explore can draw on other conversations. |

1. Apply migrations in order before deploying the API and workers. Use the migration runner.
   The concurrent indexes in `0074` and `0078` must run outside a transaction.
2. Deploy the dashboard and portal after the API. In a project made before the migration,
   check the original audio, Verify and finish screens. Create a fresh project and check
   the card path. Confirm that an observer can review the upgrade and cannot apply it.
3. Before a supported event, match the booking to the project and ask the host whether
   they plan to use Verify. Show the [walkthrough](../host/portal-walkthrough.md). Check
   the actual prompt and card order with them. Avoid switching during a session.
4. Keep the report map behind its own release flag. Check both the dashboard environment
   and the API setting. The existing report editor remains available.

For a rollback, keep the additive columns and the stored outcomes. Restore the previous
application release, or set the affected project’s portal flag to false through an authorised
project update. A flag change governs new conversations. A conversation already open in the
same tab stays on its current recorder. With browser storage blocked, this guarantee lasts
only until the page reloads. Preserve receipt and activity data for a later upgrade.

## Review in order

Start with [receipts](https://github.com/Dembrane/echo/pull/1450), then review the
[participant map](https://github.com/Dembrane/echo/pull/1451),
[report map](https://github.com/Dembrane/echo/pull/1507),
[conversation history](https://github.com/Dembrane/echo/pull/1508),
[Explore and Verify](https://github.com/Dembrane/echo/pull/1509),
[report evidence](https://github.com/Dembrane/echo/pull/1510) and
[playlist and upgrade](https://github.com/Dembrane/echo/pull/1511).
Each change is based on the previous one. After a squash merge, update the next branch
against the new main and check that its diff contains only its own changes.
Use the final branch for end-to-end testing.

## Recording and review

| Check | Expected behaviour |
|---|---|
| Create a blank project and a copy. | A blank project has one opening question, three Explore rounds, Verify and a receipt. The copy keeps the source questions. "Create a dembrane portal" starts off for both. |
| Change the event invitation on a free plan, then on a paid plan. | Free workspaces always show it. Paid workspaces can hide it. Check the API and the editor. |
| Put an image on a host question and copy the project. | The description and access to the image survive the copy. A different project cannot fetch it by guessing its ID. |
| Answer each Explore question before moving on. Change one round's prompt and test a timed step. | Each round uses the latest eligible speech and its own settings. An expired step advances. A retry or a return to a previous question does not consume an extra round. |
| Select "Verify this answer" on a host question and collect demographic fields. Reopen a project with an existing short answer. | Each linked review card uses the intended question. Check that unrelated speech and reactions to the question do not become answers. |
| Upgrade a guide with an introduction, repeated questions and custom Explore instructions. | Review and cancel send no writes. Confirmation changes the flag only. Original wording, order and saved prompt survive. |
| Split a long guide at two lines in reverse order. | Cancel leaves the guide intact. Saving retains all the words in source order. Explore still follows the same passage after reload. |
| Put Explore between two host questions. Go back, then forward. | The same follow-up reappears. The next host question still follows it. The final action opens Verify or finishes recording. |
| Start a recording and switch the project setting in another tab. | The original recorder stays mounted. An unavailable project query must not pin the wrong version. |
| Move between cards, revisit one and request a rewrite. | Activity shows the order of visits, versions and feedback. A clip crossing a boundary carries a warning. A missing boundary must not be presented as precise. |
| Open Agenda during a question and while editing a review card. | Recording continues. Activity ends the current card visit and starts a new visit on return. The draft survives. |
| Pause on a slow connection. Resume, wrap up or enter Verify. | The last upload is tracked. Choosing review prepares the receipt during upload when possible. Resuming or finishing early does not start speculative model calls. |
| Swipe left after speaking a correction, then edit and save the draft. | The rewrite uses feedback on this version. The saved card still needs a right swipe or explicit approval. |
| Wrap up with zero, some or all cards approved. Repeat using Stop during Verify. | An early exit takes two choices. The receipt counts approvals out of all retained cards. Only a complete, nonempty receipt gets a check mark. Unverified items stay off the shared copy. |
| Return an empty title, invalid structured draft or refusal. | Repair a malformed draft once. Keep successful blocks. Do not repair a content refusal or repeat an aborted request. |
| Change two approved items, then save after another device changes one. | The server rejects the stale batch together. Local edits remain available for comparison. No earlier version is overwritten. |
| Use an iPhone 15 Pro in Safari. Start, switch apps, return and speak. Also try audio interruption and a denied microphone. | Check the live level, timer, uploads and playback separately. A stopped meter must not report false silence. Verify that Stop releases the microphone. |

The browser automation uses a generated audio signal. WebKit at phone dimensions covers
the suspended meter path. A physical phone is still needed for Safari audio routing,
screen locking and interruptions.

## Where to review the code

- **Session state.** `PortalVersion` pins the recorder. `talkSteps` reads each Explore
  position as the number of preceding host cards. An enabled project with no saved order
  gets a final follow-up. Check the step ID and round together when replaying a reply.
- **Timing.** Follow the audio outlet, `useCardVisit`, `ReceiptDeck` and the receipt reducer.
  A return to a card creates a visit. Keep audio upload, displayed card, draft generation
  and approval as distinct events. Recover queued audio independently of screen changes.
- **Concurrent edits.** The receipt sequence orders responses. Each card revision and the
  prior decision guard a batch save. Check the guards again under the database lock after
  any redaction work. A rewrite in progress must not race a typed edit.
- **Prompt cost.** In `conversations/src/v1/reply.ts`, check the current conversation and
  peer budgets separately. The live conversation has a 4,096-token limit. Allow up to
  12 unnamed peer excerpts of 320 tokens each, within 3,072 tokens in total. Keep peer
  tags out. The fast receipt path in `verify/src/service.ts` has a
  75-second deadline shared by attempts. The provider handles transport retries.
  Count logical drafts, provider attempts, tokens and time to the first usable card.
  Keep transcripts, prompts, device tokens and share links out of logs.
- **Prompt quality.** Compare a concrete title and two to four short claims against the
  transcript. In a test with five groups, let three favour a later bus, one object and one
  take no position. A report can say three of five groups favoured it when the source
  supports that count. Preserve the objection and the group without a position. Never
  turn repeated mentions, map clusters or the Explore sample into votes.
- **Abridged transcript.** The selector returns passage numbers. Rebuild the reading
  from the matching source in order and run `lintAbridgement`. Reject additions,
  reordered words and reuse of the same word occurrence. Check context and negation
  separately. A word check alone cannot establish meaning.

## Sharing and reports

Open the receipt link in a separate browser session. Confirm that only approved shareable
items appear. Check that the **Who took part** card, private transcripts, drafts, feedback
and edit controls are absent. Review the text and quotes for names. Enter the map from the
receipt and from a direct link. In both cases check that the browser sends no share key in
the referrer. A direct receipt link must also omit the form widget.
Check that a disabled project invitation stays absent in the sharing menu and on the map.

Turn off the map and try its direct link. Then enable it without other conversations.
Check that only approved points from this receipt are present, including in the distance
data. Enable other conversations and repeat the check after withdrawing a point. Search
across two dates and multiple categories. Only matching dates and categories should remain.
The map should connect the matching points. Clearing search should restore the full view.

## Report map

Generate a second map. The first public version stays available until the host publishes a
replacement. Check the returned decimal string ID and simulate losing the response after the
database commit. Reconcile the selected version before offering a retry. The ordinary link
follows the current public report. A frame requests only its pinned version. Reload the frame
after withdrawal and confirm it shows no report. A private or multi-project map must never
be publicly readable.

Open the same report as an observer and as an external editor. Both can read and copy a
published link. An observer cannot generate or withdraw a report. An external editor can
generate a private version, change the portal link or withdraw a report. Publishing a
replacement requires `report:publish`. Check individual grants and restricted support
sessions too. An older client cannot add points to a public map without publication
rights. A queued update must stop if its target changed from private to public or back.

## Related

- [Portal walkthrough for hosts](../host/portal-walkthrough.md)
- [Local development](./local-development.md)
- [Deployment and releases](./deployment-and-releases.md)
