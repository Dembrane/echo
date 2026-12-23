---
title: Create a project from a template or agenda
description: How to start a new project from a template or existing agenda, add context and key terms, and rename, clone, move or delete a project afterwards.
audience: host
generated_by: docs generator
---

# Create a project from a template or agenda

A project holds everything for one topic or session: the participant portal, the conversations, and the chats and reports you make from them. Make a separate project for each event, research question or group you want to keep apart.

Workspace admins and members can create projects. If you have the "External" or "Observer" role, ask a workspace admin to create one for you.

## 1. Open Create project

When you sign in, dembrane opens on the Organisation overview, which lists your workspaces under "Workspaces". Click a workspace card to open that workspace first.

Once inside a workspace, you can start a new project in two ways:

- On the workspace home, press "Create" and choose "Quick project" (skips straight to a blank form) or "Project from a template".
- In the workspace sidebar, press "Create project".

A brand-new workspace with no projects yet opens straight onto the Create project screen.

## 2. Pick a template or drop an agenda

Under "Start from a template", pick "Quick start" for a plain project, or choose a session format such as "Table conversations", "Focus group", "Interviews" or "Strategy session". Press "See all templates" to browse the full list.

If you already have an agenda, invitation or run sheet, drop it in the box below the templates instead. dembrane reads the text once and prepares a draft setup for you.

![Create project form starting from Quick start](../../assets/screenshots/host-create-project-step1.png)

## 3. Fill in the project form

Only "Project name" is required. Point at or tap any "(i)" info tip beside a label for quick guidance.

1. "Project name": name the project after your topic, event or question, for example "Rivertown Park Consultation". Participants do not see this name in the portal, though it is printed on the host guide.
2. "Project context": describe what the project is about, who is taking part and what you want to learn. dembrane gives this context to the language model when it writes summaries, answers chat questions and replies to participants.
3. Press "Suggest key terms" (directly below "Project context") to have dembrane propose names, places and jargon from your context or supporting material. Proposed terms appear under "Key terms to add" and are not added until you press "Accept all" (or click individual term chips).
4. Add supporting material if you have it:
   - "Add from a file": upload PDF, Word, PowerPoint or text files (up to 5 files of 10 MB each).
   - "Paste text": paste notes, an agenda or an invitation.
   - "Add a link": paste a link to an invitation or project page; dembrane reads it once.
5. Open "More options" if you want to add or edit "Key terms" by hand, choose who can see the project ("Open to the workspace" or "Private", which needs the Innovator plan or higher), or switch on "Set up with the assistant after creating" where offered.
6. Press "Create project".

> [!NOTE]
> Files you add during setup stay on your device. Only their extracted text is sent to dembrane's model provider to prepare the setup, so avoid dropping confidential material you may not share.

![Filled Create project form with fictional project name and context](../../assets/screenshots/host-create-project.png)

You land on the project's "Overview" page, ready to share. A new project starts with the portal open, "Ask for name?" switched on, no tutorial cards, and the language set to match your dashboard (Dutch when you use dembrane in Dutch, English in every other case). Check the language in the [portal editor](./portal-editor.md) before sharing the link.

## Find and edit settings afterwards

Once the project exists, its settings live in three places in the project sidebar:

| What you want to change | Where in the project sidebar |
|---|---|
| Name, "Project context", "Project goal", "Key terms" (with "Suggest key terms"), "Methodology", "Assistant memory" | "Project brief" |
| Language, welcome text, privacy card, tags, Explore and Verify | "Portal editor" |
| Who can see the project ("Open to the workspace" or "Private") | "Manage", then "Access" |
| Webhooks, experimental features, moving, cloning or deleting | "Manage", then "Advanced" |

On "Overview", the "Jump to" card also gives quick shortcuts for "Set key terms" and "Set project context".

## Rename, pin, clone, move or delete a project

- Rename: click the pencil icon next to the title on "Overview", or choose "Rename project" from the three-dot menu on the workspace project list.
- Pin: pin up to 3 projects per workspace. Pins are shared so everyone in the workspace sees the same projects at the top.
- Clone: open "Manage", "Advanced", then "Actions" and press "Clone project". Settings and tags are copied; conversations, chats and reports are not.
- Move: open "Manage", "Advanced", then "Move to another workspace". You must be an admin of both workspaces, and projects in an external-client workspace cannot move out of it. To move several projects at once, press "Select" on the workspace project list, tick them and press "Move projects".
- Delete: workspace admins can delete a project under "Manage", "Advanced", "Actions", "Delete project". dembrane asks you to confirm twice.

> [!WARNING]
> Deleting a project removes its conversations, transcripts, chats and reports. You can restore it from the workspace's [deleted data](./deleted-data.md) until your organisation's time to restore has passed.

For the full reference on project visibility, permissions and defaults, see [projects](../../features/projects.md).

## Related

- [Run your first listening session](./getting-started.md): end-to-end tutorial for your first project.
- [Customise the participant portal](./portal-editor.md): language, welcome text, privacy and tags.
- [Collect recordings, uploads and text](./collecting-conversations.md): sharing the QR code and uploading audio.
- [Projects](../../features/projects.md): canonical feature reference.
- [Roles and permissions](../../features/roles-and-permissions.md): who can create, move and delete projects.
