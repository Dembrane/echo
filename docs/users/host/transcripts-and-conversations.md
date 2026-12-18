---
title: Review, edit and export transcripts
description: Find conversations, check statuses, read transcripts and summaries, assign tags, retranscribe, move, delete and export Markdown transcripts or MP3 audio.
audience: host
generated_by: docs generator
---

# Review, edit and export transcripts

Every spoken recording, typed response and uploaded audio file becomes a conversation with a transcript and a summary. Open "Conversations" in the project sidebar for the full list, or skim recent entries on "Overview".

![Conversations list with search, sort, tag filters and Select conversations](../../assets/screenshots/host-conversations-list.png)

Audio from the portal arrives in 30-second pieces and is transcribed as it comes in. Whilst transcription runs, "Conversations" in the sidebar shows a progress ring. Once the participant presses "Finish" (or after 5 minutes with no new audio), dembrane writes the summary.

## 1. Find and filter conversations

On the "Conversations" page:

- Use "Search" to look across titles, participant names, emails and summaries.
- Use "Sort" to order by newest, oldest, name or length.
- Filter by "Tags" or toggle "Verified" to show only conversations with approved Verify outcomes.

To search inside transcript text across every project you can open, use "Search" at the top of the sidebar or press Ctrl K (⌘K on Mac).

For the full list of status badges and what each one means, see [conversations and transcripts](../../features/conversations-and-transcripts.md).

## 2. Read a transcript and summary

Open any row to view the conversation page:

- "Summary" sits at the top. Copy it, or press "Regenerate summary" to replace it with a fresh version written by the language model.
- "Activity" pairs the questions participants saw with what they said. Check the time range
  before quoting anyone. A recording clip can start before a card appeared. Open a revision
  to see the earlier wording, feedback and decision. Older recordings can have gaps.
- The receipt shows approved items. Regenerating the automatic summary leaves them unchanged.
  An abridged transcript, when available, uses passages from the recording in their original order.
- "Transcript" sits below, with one timestamped block per piece of audio. Toggle "Show audio player" to listen to any block alongside the text.

![Conversation page showing Summary, Transcript controls and bottom actions](../../assets/screenshots/host-transcript-view.png)

A summary is a quick way to orient yourself. When an exact point matters, read the transcript and check the audio.

## 3. Edit details, tags or retranscribe

- Edit metadata: press the edit icon ("Manage") on a row in the list to open "Edit conversation". Change "Name", "Title", "Tags" or "Summary"; changes save automatically.
- Assign tags: create tags in the [portal editor](./portal-editor.md) first, then assign them in "Edit conversation" (or let participants pick them at the start, or let "Auto-generate titles" assign up to three).
- Improve a transcript: you cannot edit transcript text directly. Instead, add missing names or jargon to "Key terms" under "Project brief" in the sidebar, then press the circular arrow next to "Transcript" ("Retranscribe conversation") to create a fresh copy from the same audio. The arrow is greyed out when there is nothing to retranscribe: a text-only conversation, one without audio, one whose audio went over the free plan's recording limit, or an anonymised one. Observers can't retranscribe. Hover or tap the arrow to see which applies. See [fix missing or inaccurate transcripts and summaries](./troubleshooting-transcripts-and-summaries.md).

## 4. Ask about a selection

Press "Select conversations" on the "Conversations" page, tick the conversations you want, and press "Ask about these" to open a chat scoped to just those conversations. See [chat and Ask](./chat-and-ask.md).

## 5. Move, delete or export

At the bottom of a conversation page you will find:

- "Move to another project": moves one conversation (with its tags, chats and outcomes) to another project you can edit. Conversations cannot move into or out of an external-client workspace.
- "Delete conversation": permanently removes the conversation (admins and members only). Deleting a conversation does not return hours to the free plan's 5 hours per month; deleted audio remains counted under "Deleted" in project usage.

To export transcripts or audio:

| What you want | Where to click | What you get |
|---|---|---|
| One transcript | "Download transcript" icon next to "Transcript" | A Markdown file |
| All transcripts in a project | "Manage", "Export", "Download all transcripts" | A zip archive with one Markdown file per conversation |
| One audio recording | "Download audio" at the bottom of the conversation | An MP3 file (button is disabled for anonymised or text-only conversations, which have no audio to download) |

For anonymised conversations, audio playback, audio download and retranscription are switched off to protect participant privacy. For more on export formats, see [export and data portability](../../features/export-and-data-portability.md).

## Related

- [Fix missing or inaccurate transcripts and summaries](./troubleshooting-transcripts-and-summaries.md): add key terms, retranscribe and resolve errors.
- [Collect recordings, uploads and text](./collecting-conversations.md): how conversations enter a project.
- [Chat and Ask](./chat-and-ask.md): ask questions across your conversations.
- [Conversations and transcripts](../../features/conversations-and-transcripts.md): canonical feature reference.
- [Export and data portability](../../features/export-and-data-portability.md): every way to export your data.
