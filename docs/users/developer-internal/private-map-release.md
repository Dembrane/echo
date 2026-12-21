---
title: Releasing the private Map
description: Invite a test project, check the host and room views, and withdraw access.
audience: developer-internal
---

# Releasing the private Map

Keep `PRESENT_MAP_PROJECTS` empty during deployment. Apply migration
`0080_expand_project_map_stories.sql` before deploying the API and dashboard.
It creates `project_map_story_revision`. Existing conversations, reports and
presentations stay in place. The [card portal release](./card-portal-release.md)
has its own rollout. A project can try the Map with either portal.

## Invite one test project

Use fictional recordings. Keep a second project off the list. Save the usual
Present link, a published report link and an embedded report for each.

1. With `ENABLE_PRESENT` on, add the test project's UUID to `PRESENT_MAP_PROJECTS`
   on every API instance. Separate multiple UUIDs with commas.
2. Sign in as a host who can edit the project, view reports and read conversations.
   Overview should still open first. Open Map from the sidebar and Ask from the
   top bar. Check the original links and the second project.
3. Try the private URLs as an observer and a signed-out visitor. Neither should
   receive the results. For projection the host also needs permission to publish
   reports, an existing presentation and a cleared sharing gate.
4. Check the published story on a test deployment with the beta Report map
   available in both the API and the dashboard. The invitation alone leaves
   the production Report map setting unchanged.

## Check the host's session

| Action | Expected result |
|---|---|
| Choose Present in the sidebar. Switch back to Map with a selection and an unsaved story. | The invited project plays Popcorn. The selection and draft survive. In the other project Present still opens the editor. |
| Open Present before anyone has contributed. | A host who can share an open portal sees its QR code. Sample projects, closed portals and projects with sharing locked show no code. |
| Approve only a title or summary. Open live Popcorn in the room, then approve a key point. | The conversation plays without adding a key point to the count. The first key point takes over on the next refresh. Saving a story or projecting a filtered selection requires key points. |
| In a project with approved contributions and no presentation, open the locked Present button or Live analysis. Choose “Set up presentation”. | Setup creates a private presentation. Playback continues. Showing the preview in the room and starting analysis each require a separate action. |
| Open Live analysis, inspect the menu and close it. | Opening the controls starts no work. “Analyse once” requests one read of the project. Scheduling a live session requires a separate choice. Map filters do not limit analysis. |
| Open Story, then Library. Check “Open report map” and “Previous reports”. | The library includes saved stories and, when the beta is enabled, published and archived report maps. Existing report and presentation links still work. |
| Select a point. Use “View settings” to switch to Conversations and back. Try Map, Popcorn and Slides in the live Map and the report map. | The same point stays in focus. The three modes share one row. The content and layout choices stay in the lower toolbar. |
| Choose “Local Map” in “View settings”. Pause over a group and choose Inspect. | The group stays highlighted as you move to the controls. Hovering makes no model request and saves nothing. On the live Map, “Show only these” keeps the selection through Popcorn and Slides. |
| Open Popcorn in Ask. Pause, open Timeline and select a dot. | The phrase and dot share a conversation colour. In List, hiding a phrase or a whole conversation changes this selection only. |
| Open a phrase, follow a related point and choose “Show on Map”. Go back. | The Map selects the point. Popcorn remembers the paused turn. A “Possible source” is a word match that needs checking. |
| From “View settings” on the live Map, choose Stakeholders. Follow a pair from the heatmap into its slide. | The count is the number of distinct conversations cited for that pair. An empty cell cannot establish that two groups have no relationship. The passages stay private. With no results, “Analyse stakeholders” requests a separate analysis and leaves the room unchanged. |
| Choose Arguments on a project with an existing analysis. Open a combined argument in Popcorn, then inspect its slide. | Check the original statements, passages and any existing fact-check. Participant approval and a factual verdict are separate. Arguments and their evidence stay off the projector. “Extract arguments”, “Save and generate title” and a new fact-check each require an explicit action. |
| Choose “Ask about this” and inspect the source list. Change project pages. | The draft stays open within the project. Sending attaches the listed conversations, including their transcripts. A changed source requires a fresh selection. |
| Try “Help me with my session”. | With Monitor off the host can use the guide. With Monitor on the suggestion can use current counts. Drafting a question makes no model request. |
| Choose “Add to story” on two different views. Reorder the steps, undo, save, then reopen from “Story library” in Ask. | The saved version restores the selected sources. A withdrawn or revised source makes the affected step unavailable. |
| Save competing edits in two tabs. | The second save offers a copy. Both hosts can reopen the earlier version. Saving keeps the story and speaker notes within the project team. |

## Check the projector

Use two windows in one signed-in browser on the same computer. Extend the
desktop and put only the room window on the projector. Keep the dashboard
and private evidence on the host's screen.

1. Hide a point in the presentation editor and include it in a rehearsal. The step must stay
   private. Use “Available to the room” for a selection the host can project.
2. From the full Map, choose Present. Compare “Published story” with “Live Map”
   if both are available. New points belong to the live view. A saved step
   and a published story keep their own sources.
3. Choose “Show in room”. Move across chapters, try Local Map, switch to Popcorn
   and pause. The other window should follow even in full screen. Explore in
   that window, advance on the host's screen and choose “Rejoin presenter” in
   the room.
4. Inspect the room response and window messages. The room reads its own
   eligible data. Private passages, speaker notes, precise speech times and
   typed searches must stay off the projector.
5. Withdraw a selected source or revoke access. The room checks every five
   seconds and clears the affected view on a failed check. It also clears
   after ten seconds without a signal from the presenter.

## Withdraw access

If private material appears or an old step stays visible, choose “Clear screen”
and close the projector window immediately. Remove the project from
`PRESENT_MAP_PROJECTS` on every API instance. Check that the private URLs deny
access and the original Present links still work. Leave the revision table in
place to preserve saved work.
