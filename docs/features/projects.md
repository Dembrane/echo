---
title: Projects
description: A project holds a set of conversations and everything made from them. How to create one, where its settings live, and how to share, clone, move and delete it.
audience: host
generated_by: echo-docs-refresh-2026-12
---

# Projects

A project holds the conversations that belong together and everything made from them:
transcripts, summaries, chats and reports. A good rule is one question or one engagement per
project. If you would report on it as one thing, it is one project.

Projects live in a [workspace](./organisations-and-workspaces.md). The workspace home lists
them, with a "Search projects" box and a "Create" button above it.

## Who can do what

| You want to | Workspace role you need |
|---|---|
| Open a project and read its conversations | Any role except billing |
| Change settings, the portal, tags and summaries | Owner, admin, member or external |
| Create or clone a project | Owner, admin or member |
| Delete or move a project, or make it private | Owner or admin |

The full table is on [roles and permissions](./roles-and-permissions.md).

## Create a project

Choose "+ Create project" in the workspace sidebar, or "Create" above the search box on the
workspace home, then "Quick project" or "Project from a template". On a phone the button is
a plus. Home, the page that asks "What would you like to do?", has the same "Create" button;
if you can create projects in more than one workspace, it first asks "Which workspace?". A
workspace you have just created has no projects yet, so it opens on this page; "Cancel"
takes you to its empty overview.

1. Choose how to start. Under "Start from a template", the first card, "Quick start", makes
   a plain project: nothing is set up for you, and you can change every setting later. The
   cards after it are templates, such as "Table conversations" or "Focus group", that set the
   project up for that kind of session. "See all templates" shows every template with filters.
   Under the cards you can drop an agenda, invitation or run sheet instead, so dembrane
   proposes the setup for you. "Quick project" skips this step and starts from "Quick start".
2. Fill in "Project name" and, if you like, "Project context". The context says what the
   project is about and what you want to learn. dembrane uses it when it writes summaries,
   answers in chat and replies to participants. You can also choose "Suggest key terms" from
   your context, or add background material with "Add from a file" (PDF, Word, PowerPoint or
   text, up to 5 files of 10 MB), "Paste text" or "Add a link". The "i" beside a label says
   more about that field when you point at it or tap it.
3. Choose "Create project". "More options" holds "Key terms", who can see the project
   ("Open to the workspace" or "Private", which needs Innovator or higher), "Set up with the
   assistant after creating" where it is offered, and a summary to check. You can skip all
   of it.

You land on the project's "Overview", or in a chat with the assistant if you switched that
on.

A new project can take conversations at once. It asks participants for a name, shows no
tutorial, and takes its language from your own interface language: Dutch if you use dembrane
in Dutch, English in every other case. Change any of this in the
[portal editor](./portal-editor.md).

## What the project language does

The language is one setting, "Language" in the portal editor, with three effects:

- The portal opens in that language when people use your link or QR code.
- Transcription gets it as a hint. It does not force the output language: the model is told
  to trust the audio and to transcribe what is spoken, other languages included.
- Summaries, generated titles and verification outcomes are written in it.

## Inside a project

The project sidebar is the map of a project:

| Entry | What it is |
|---|---|
| "Overview" | The project's home: the "Take part" card with the QR code and the link, the list of conversations, a summary of the portal settings, and shortcuts such as "Upload audio" and "Host guide" |
| "Project brief" | [What the project is about](./project-brief.md): name, context, goal, key terms, methodology and the assistant's memory |
| "Ask" | [Chat](./chat-and-ask.md) with the project's conversations. Hidden for observers |
| "Conversations" | The [recordings and uploads](./conversations-and-transcripts.md) |
| "Portal editor" | [What participants see](./portal-editor.md) in the portal, one page per part of the portal, with a live preview |
| "Monitor" (Beta) | A [live view](./live-monitor.md) of recording sessions |
| "Present" (Beta) | The page you prepare and open the [room's screen](./present.md) from |
| "Map" (Beta) | The [argument map](./argument-map.md) of the project |
| "Report" | Written [reports](./reports.md) |
| "Manage" | "Access", "Usage", "Export" and "Advanced" (project [webhooks](./webhooks-and-integrations.md) for workspace admins and owners, the experimental switch, moving and deleting) |

## Where each setting lives

| Setting | Where | What it does |
|---|---|---|
| "Name" | "[Project brief](./project-brief.md)", or "Rename project" in the project's menu on the workspace home | The name in the dashboard. Participants do not see it in the portal. It is printed on the host guide. |
| "Project context" | "[Project brief](./project-brief.md)" | What the project is about. Used for summaries, chat answers and replies to participants. |
| "Project goal" | "[Project brief](./project-brief.md)" | Free text with a revision history. It guides reports and the assistant's suggestions. |
| "Key terms" | "[Project brief](./project-brief.md)" | The names and words transcription should spell right. Includes "Suggest key terms". The Verify drafts spell by them too. |
| "Methodology" | "[Project brief](./project-brief.md)" | The way the project is set up and guided, chosen from the methodologies your workspace can see. |
| "Assistant memory" | "[Project brief](./project-brief.md)" | Notes the assistant keeps for this project. |
| "Experimental" | "Manage", "Advanced" | One switch, "Living canvas and popcorn" (Beta), which turns on [canvases](./canvas.md) for the project. |
| "Language", "Tags" and every portal option | [Portal editor](./portal-editor.md) | What participants see and how transcription is guided. |
| Visibility | "Access" | Who on the workspace can see the project. |

## Who can see a project

A project is either "Open to the workspace" or "Private".

- Open: everyone on the workspace can see it and work in it as far as their role allows.
- Private: only the workspace's admins and owners, and the people you share it with, can
  see it. A share opens the project and nothing more. What the person can do in it still
  comes from their workspace role.

A workspace admin or owner changes this on the "Access" tab, with "Make private", "Share
with someone" and "Share with whole workspace". Making a project private and sharing it
need Innovator or higher. Opening it to the workspace again never needs a plan.

You share by email address. Someone who is not on the workspace yet gets an invite, and the
project is shared when they join. A person with the billing role cannot open projects, so
give them another role first.

## Find, pin and rename

- "Search projects" filters the list by name. To search conversations, transcripts and chats
  across projects, use "Search" in the sidebar.
- You can pin up to three projects per workspace. Pins are shared: everyone on the workspace
  sees the same "Pinned" section. External and observer roles cannot pin.
- The three dots on a project row hold "Rename project" and "Configure portal".

## Clone, move and delete

All three are under "Manage", "Advanced".

- "Clone project" makes a copy in the same workspace. Settings and tags are copied.
  Reports, chats and conversations are not.
- "Move to another workspace" moves the project with its conversations and reports. Members
  of the current workspace lose access. You must be admin or owner of both workspaces, and
  both must share the same billing and data ownership. A workspace run for an external
  client stands on its own, so a project cannot move into or out of it this way.
- To move several projects, choose "Select" on the workspace home, tick the projects, then
  "Move projects". If one of them is not allowed to move, none move.
- "Delete project" asks you to confirm twice and cannot be undone. Only owners and admins
  see the button.

## Related

- [Project brief](./project-brief.md): name, context, goal, key terms, methodology and assistant memory.
- [Organisations and workspaces](./organisations-and-workspaces.md): where a project lives.
- [The portal editor](./portal-editor.md): what participants see when they record.
- [Recording](./recording.md): the QR code, the link, the host guide and audio upload.
- [Conversations and transcripts](./conversations-and-transcripts.md): what fills a project.
- [Roles and permissions](./roles-and-permissions.md) and
  [tiers and billing](./tiers-and-billing.md): who can do what, and what each plan includes.
- [Creating a project](../users/host/creating-a-project.md): the same steps as a host guide.
