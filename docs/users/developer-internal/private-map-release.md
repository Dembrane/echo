---
title: Releasing the private Map
description: Invite a test project, rehearse a story, check the room screen and withdraw access.
audience: developer-internal
---

# Releasing the private Map

Ship the API and dashboard together with `PRESENT_MAP_PROJECTS` empty. Keep the
[card portal release](./card-portal-release.md) separate from the invitation.
A host can try the Map with an existing portal. A portal upgrade leaves the list
of invited projects unchanged.

## Invite one test project

Use fictional recordings. Keep one unlisted project as a comparison. Save the
usual Present link, a published report link and an embedded report for each.

1. With `ENABLE_PRESENT` on, add the test project's UUID to the API setting
   `PRESENT_MAP_PROJECTS`. Separate multiple UUIDs with commas. Apply the
   configuration to every API instance.
2. Sign in as a host with permission to edit the project, view reports and read
   conversations. Check that the invitation appears in Present and Ask. An
   observer, a signed-out visitor and the unlisted project must have no access
   to the private results, including by direct request.
3. For projection, use a project with an existing presentation, a cleared
   sharing gate and a host who can publish reports. Approving a participant's
   point alone cannot grant permission to project it.

## Walk through a session

1. Open “Try the Map privately” from the results in Present or “Tell a story”
   in Ask. Check an older recording and a verified receipt. A conversation
   without an approved title has a numbered label. A phrase from Present
   stays distinct from a verified point even when the words match.
2. Find a request for a bench in the shade. Choose “Add this view to story”.
   Add a second view showing why the wheelchair route needs to stay clear.
   Reorder the steps, undo the move and rehearse. Keep the tab open. Leaving
   or reloading it discards the rehearsal.
3. In Analysis, open “Stakeholder relationships” if results exist. Follow a
   cited pair from the grid to the network. A count measures distinct
   conversations cited for that pair. One passage can support several pairs.
   An empty cell cannot tell you whether the groups have a relationship.
4. In Ask, try “Help me with my session”. Check that the host can use the
   guide with Monitor disabled. With Monitor on, the suggestion can use
   current counts. Drafting a question leaves it in the composer until sent.

Opening the Map, rehearsing and asking for the session tip should create no
presentation, recording, analysis job, model request or publication. Check
that an existing booking still works and that all three saved links behave
as before.

## Check the projector

Use two windows in one signed-in browser on the same computer. Extend the
desktop and put only the room window on the projector. Keep the dashboard
and private evidence on the host's screen.

| Action | Expected result |
|---|---|
| Hide a point in Present and include it in a rehearsal. | The step is private. The host can make a new view with “Only show points available to the room”. |
| Choose “Preview for the room”, then “Show in room”. | A separate window shows the checked view. Watch it follow the host to the next step. Check that the room response contains no private passages, host labels or precise recording times. |
| Withdraw or revise a source, remove access or disconnect the presenter. | The affected step clears on the next failed check. The room checks every five seconds and clears after ten seconds without a signal from the presenter. |
| Choose “Clear screen”. | The room clears. The host retains the rehearsal. |

## Withdraw access

If private material appears or an old step stays visible, clear the screen and
close the projector window immediately. Remove the project from
`PRESENT_MAP_PROJECTS` on all API instances. Check the private URLs again and
return to the usual Present screen. Removing an invitation requires no project
edit, report publication or data migration.
