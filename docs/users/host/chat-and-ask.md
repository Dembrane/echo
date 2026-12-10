---
title: Ask questions about your conversations
description: How to query your project's conversations on the Ask screen, use templates, switch to the Agentic assistant and check sources.
audience: host
generated_by: echo-docs-refresh-2026-12
---

# Ask questions about your conversations

"Ask" is the chat screen of a project. Pick conversations, ask a question, and a language model
answers from what people said in them. It does not replace reading the transcripts. It helps
you find what is worth reading.

![The Ask screen showing template chips, the conversation picker and the Agentic option](../../assets/screenshots/host-chat.png)

| You want to… | Use |
|---|---|
| Find quotes, details and summaries in conversations you pick | The default chat (Specific Details mode) |
| Work through a larger question across many conversations, step by step | "Try Agentic instead" (Beta) |
| Ask the same thing of many conversations in a fixed format | Templates |

Ask does not write a report, generate a map or edit a presentation. Use
[generate and publish a report](./reports.md),
[present live results to a room](./present-results.md) and
[explore themes and claims on the Map](./explore-argument-map.md) for those.

People with the "Admin", "Member" or "External" role can use Ask. Observers do not see it in
the sidebar.

## Start a chat

1. Open your project and choose "Ask" in the sidebar. The screen opens with "Where would you
   like to start?".
2. Press "Select conversations", tick the ones you want to ask about (or use "Select all
   visible"), and close the modal with the "Close" (`X`) button to return to the question box.
3. Type your question and press "Send" or Enter. Shift + Enter adds a line. Once the chat
   starts, the heading changes to "Chat" and the box reads "Type a message or press / for
   templates...".

You can also start from "Start a chat" on the project's "Overview" page, or tick conversations
on "Conversations" and press "Ask about these".

The default chat runs in Specific Details mode (even though that mode name is not printed on
the entry box). Good to know:

- Nothing is selected for you. The chat answers only from the conversations you attached.
- The language model reads the full transcripts of those conversations, any outcomes
  participants approved during verification, and your project's name, language, context and key
  terms. Clear context in "Project brief" makes every answer sharper.
- A chat holds a limited amount of transcript. The bar above the box shows how much each
  conversation takes. In a large project, attach the conversations that matter for your
  question.
- You can add more conversations later in the same chat. For a different set, start a new chat.
- Replies are plain text without source links. Ask for quotes and verify them in the
  [transcript](./transcripts-and-conversations.md). The notice under the box puts it plainly:
  "dembrane uses AI and can make mistakes. Please double-check responses with participants."
- Stay on the page until the reply finishes. Leaving earlier loses an unfinished reply. "Stop"
  keeps what has already been written.

Your chats appear under "Chats", with a "Search chats" field. Each chat takes its title from
your first question, and its menu lets you "Rename" or "Delete" it.

## Good first questions

Start broad, narrow down, then ask for evidence:

1. "What are the main themes?"
2. "What concerns came up about the bus route?"
3. "Show me the quotes."

After each reply, up to three follow-up questions appear above the box under "Suggested:".

## Use templates

A template is a saved prompt you drop into the question box.

- Above the box, pinned template chips start with "Summarize", "Compare & Contrast" and
  "Meeting Notes". Press the gear icon beside them (or type `/` in an empty box) to manage
  templates and pin up to five.
- "Create template" asks for a "Template name" and a "Prompt". You can also choose "Save as
  template" on a question you already sent.
- Switch on "Share with workspace" (requires "Member" or "Admin") to make a template available
  to everyone in the workspace.
- Picking a template shows "Template applied" with "Undo".

Give the language model a short structure in square brackets so answers across conversations
stay comparable:

```
For each conversation, give me:
[Title]
[Description, max 100 words]
[One quote taken directly from the transcript, in the original language, with an English translation]
```

## Use the Agentic assistant

For questions that span a large project, press "Try Agentic instead" (Beta) under the question
box, then "Start a new chat".

How it differs from the default chat:

- It builds a "Plan" of up to six steps and ticks them off as it works.
- It reads across the whole project without the default chat's transcript limit, using any
  conversations you selected as a focus. It can also read summaries, reports, tags, settings
  and earlier chats.
- It keeps working if you close the page and sends a notice to your "Inbox" when done.
- Claims carry numbered source links. Click a number, then "Open conversation", to jump to the
  cited part of the transcript.
- Any proposed change to project settings, tags, verification prompts or the project goal arrives
  as a card. Nothing changes until you press "Accept" or "Apply".
- You can dictate a prompt with the voice button (up to five minutes, transcribed into the box
  for you to review before sending).

An empty Agentic chat offers starters ("List my conversations", "What themes came up?",
"Improve my setup") and built-in templates such as "Project Meta Summary". Press "Cancel" to
stop a run.

### What the assistant remembers

The assistant saves short notes across chats in three places:

| Notes about | Where you see them | Who sees them |
|---|---|---|
| You | User settings, "Assistant" | Only you |
| The project | "Project brief", "Assistant memory" | Everyone who chats in the project |
| The workspace | Workspace settings, "Assistant memory" | Everyone in the workspace |

You cannot edit a note, only "Remove" it so the assistant stops using it. Workspace admins can
also add [standing context](./managing-your-workspace.md#give-the-assistant-standing-context).

## Limits and privacy

Both chat modes are available on every plan. On the free plan, chat and the assistant draw from
your account's monthly allowance (see [check usage, plans and invoices](./tiers-billing-and-usage.md)).

Answers in both modes come from Gemini language models served through Google Vertex AI's EU
data residency endpoint.

Every reply has "Good response" and "Poor response" buttons to send quality feedback to the
dembrane team.

## Related

- [Chat & Ask feature reference](../../features/chat-and-ask.md): full reference for both modes and limits.
- [How language models work in dembrane](../../explanation/how-language-models-work.md): choosing between Ask, Agentic, Present, Map and Reports.
- [Generate and publish a report](./reports.md): turn the whole project into a written article.
- [Present live results to a room](./present-results.md): show live outcomes on a big screen.
- [Explore themes and claims on the Map](./explore-argument-map.md): inspect arguments and quotes visually.
- [Transcripts and conversations](./transcripts-and-conversations.md): check quotes in full context.
- [Contact support and manage support access](./getting-help.md): report an issue or ask for help.
