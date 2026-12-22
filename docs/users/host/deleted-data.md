---
title: Deleted data
description: Restore what was deleted, delete conversations in bulk, and see what was permanently deleted, with a deletion statement.
audience: host
---

# Deleted data

A deleted conversation, project or workspace disappears at once, and can be restored.

Where permanent deletion is switched on, you have a number of days to restore it (7 unless
your organisation changed it). After that dembrane permanently deletes it. Items deleted
before permanent deletion was switched on have no time limit.

Where permanent deletion is not switched on, nothing is permanently deleted: every deleted
item is kept, with its audio and transcript, and can be restored however long ago it was
deleted. The "Deleted data" page says so.

Workspace admins find "Deleted data" in the workspace settings. Organisation admins find it in
the organisation settings, under "Security and privacy", on the "Deleted data" page, with the
deleted workspaces.

## Restore or delete now

- "Restore" brings an item back. A conversation of a deleted project comes back with the
  project. Restore the project first if the conversation was deleted on its own.
- "Delete permanently" is there where permanent deletion is switched on. It skips the
  remaining days and cannot be undone.
- "Undo bulk delete" restores everything one bulk delete took.

## Delete conversations in bulk

Choose projects, tags or "Conversation ended before", press "Count conversations", then type
the number to confirm. Only conversations that match every filter are deleted.

## What permanent deletion removes

The audio, the transcripts, the summary, verified outcomes and the tags on the conversation.

What was made from it stays, without it:

- Reports stay, with a note that they were built partly on data that has since been deleted.
  Links to the conversation are removed. What a report says in its own words stays.
- Analysis and maps lose its quotes and links, and show the same note until they are built
  again. Findings drawn from this conversation alone are deleted.
- Its part of the popcorn and canvas screens is cleared.
- Chats that used only this conversation are deleted. A chat that also used others stays,
  without the messages that cite the deleted one.

To delete the reports too, tick "Also delete reports that used it" when you delete. It is off
unless you tick it, and covers the reports generated while the conversation existed. The tick
box shows where permanent deletion is switched on, and the choice cannot be changed later.
Conversations deleted before the tick box existed keep their reports.

Deleting a whole project or workspace deletes all its reports, analysis and maps.

A conversation made with "Retranscribe" is a conversation of its own and keeps its copy of the
audio until you delete it too.

## Time to restore

An organisation admin sets 0 to 30 days. Where permanent deletion is not switched on, the
number takes effect once it is. With 0 nothing can be restored, and items are permanently
deleted within a day. A change also applies to items that are already deleted: a shorter time
can end the time to restore of items at once. Shortening it shows how many items that
deletes, asks you to type your organisation's name, needs a login from the last 10 minutes
and emails every owner.

## Deletion log and statement

The log shows each permanently deleted item with its ID, type, date and who asked. A workspace
admin chooses what else it keeps: nothing (the default), the creation date, length, language
and project ID, or also the title. A title can contain a name.

"Download CSV" exports what the filters show. "Statement" gives a PDF in English or Dutch
that lists what one deletion removed, what was made from it and deleted or changed, and the
date by which database backups and deleted copies in storage expire.
