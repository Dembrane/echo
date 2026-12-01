---
title: Deleted data
description: Restore what was deleted, delete conversations in bulk, and see what was permanently deleted, with a deletion statement.
audience: host
---

# Deleted data

A deleted conversation, project or workspace disappears at once. It can be restored for a
number of days (7 unless your organisation changed it). After that dembrane permanently
deletes it, where permanent deletion is switched on. The page says so when it is not.

Workspace admins find "Deleted data" in the workspace settings. Organisation admins find it in
the organisation settings, with the deleted workspaces.

## Restore or delete now

- "Restore" brings an item back. A conversation of a deleted project comes back with the
  project. Restore the project first if the conversation was deleted on its own.
- "Delete permanently" skips the remaining days. It cannot be undone.
- "Undo bulk delete" restores everything one bulk delete took.

## Delete conversations in bulk

Choose projects, tags or "Conversation ended before", press "Count conversations", then type
the number to confirm. Only conversations that match every filter are deleted.

## What permanent deletion removes

The audio, the transcripts, the summary, verified outcomes and the tags on the conversation.
Also what was made from it:

- every report written while the conversation was part of the project
- the project's analysis and maps, which are built again on the next run
- its part of the popcorn and canvas screens
- chats that used only this conversation. A chat that also used others stays, without the
  messages that cite the deleted one.

A conversation made with "Retranscribe" is a conversation of its own and keeps its copy of the
audio until you delete it too.

## Time to restore

An organisation admin sets 0 to 30 days. With 0 nothing can be restored, and items are
permanently deleted within a day. A change also applies to items that are already deleted.

## Deletion log and statement

The log shows each permanently deleted item with its ID, type, date and who asked. A workspace
admin chooses what else it keeps: nothing (the default), the creation date, length, language
and project ID, or also the title. A title can contain a name.

"Download CSV" exports what the filters show. "Statement" gives a PDF in English or Dutch
that lists everything one deletion removed and the date the last backup copy expires.
