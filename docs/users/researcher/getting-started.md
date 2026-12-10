---
title: Analyse uploaded interviews from start to finish
description: Tutorial for researchers: create a project, enable anonymisation, upload interview recordings, query with citations and export transcripts.
audience: host
generated_by: echo-docs-refresh-2026-12
---

# Analyse uploaded interviews from start to finish

This tutorial takes you through a complete qualitative research workflow in dembrane: turning
a batch of existing interview recordings into searchable, anonymised transcripts, checking
themes with verbatim citations and exporting your dataset.

You need a dembrane account with "Member" or "Admin" access to a workspace, and at least one
audio file (for example, MP3, WAV, M4A or Apple Voice Memos `.qta`).

## 1. Create a project with research context and key terms

1. In your workspace sidebar, press "+ Create project".
2. Pick the "Interviews" template (or "Upload recordings").
3. Enter a "Project name" and write a concise "Project context" describing your research
   question, who you interviewed and the setting. You can also drop an interview guide or
   protocol under "Add from a file" (PDF, Word, PowerPoint or text, up to 5 files of 10 MB).
4. Press "Suggest key terms" so dembrane extracts specialist terms, place names or acronyms
   from your context. Open "More options" to review or add to "Key terms".
5. Press "Create project".

Clear context and key terms improve transcription spelling and make later queries sharper. You
can update both at any time under "Project brief" in the project sidebar.

## 2. Configure privacy and anonymisation before uploading

If your study requires redacted transcripts, turn on anonymisation **before** uploading audio:

1. Open "Portal editor" > "Privacy".
2. Check "Legal basis" (only workspace admins can change it).
3. Switch on "Anonymize transcripts" (Beta).

When anonymisation is on, personal data (names, emails, phone numbers, IBANs, Dutch postcodes
and 8-to-9-digit numbers) is replaced with placeholders such as `<redacted_name>` during
transcription. Audio playback, audio download and retranscription are disabled on anonymised
conversations, and this setting cannot be undone for conversations already processed.

Return to your project by clicking the project name in the top breadcrumb.

## 3. Upload your recordings and check the transcripts

1. Open "Conversations" in the project sidebar and press "Upload" at the top right.
2. Select your audio files. Transcription starts automatically.
3. Open a finished conversation to inspect the "Summary" and "Transcript".

![A conversation view showing Summary, Transcript and download, copy and retranscribe actions](../../assets/screenshots/host-transcript-view.png)

If specialist terms were misheard (on non-anonymised projects), add those terms under "Project
brief" > "Key terms", then press the retranscribe icon on the conversation. Add tags to group
interviews by cohort, site or round.

## 4. Query your interviews with citations

Open "Ask" in the project sidebar.

![The Ask screen showing template chips, the conversation picker and the Agentic option](../../assets/screenshots/host-chat.png)

- **For a handful of interviews:** press "Select conversations", pick the interviews you want
  and ask focused questions (or apply a template such as "Compare & Contrast"). Ask for
  verbatim quotes and double-check them in the transcript.
- **Across a large set of interviews:** press "Try Agentic instead" (Beta) under the box, then
  "Start a new chat". Agentic reads across the entire project, plans its steps and attaches
  numbered source links to every claim. Click any source number, then "Open conversation", to
  jump straight to the cited passage.

## 5. Inspect themes on the Map or in Analysis

Open "Map" in the project sidebar and press "Generate map" to see how arguments cluster across
your interviews. Click any point to open "Spotlight" and read its word-for-word quotes. To
audit every extracted finding with its evidence trail, open "Present" and press "Open in
Analysis".

## 6. Export transcripts or connect your own agent

- **Markdown export:** open "Manage" > "Export" and press "Download all transcripts" to get a
  clean Markdown archive for coding tools or archival storage.
- **MCP (Claude, ChatGPT and other clients):** if an organisation admin has enabled "MCP
  access", open "Connect your agent" to query your dembrane projects directly from your
  preferred research environment. See
  [MCP & bring your own LLM](../../features/mcp-and-bring-your-own-llm.md).

## Related

- [For researchers](./index.md): all research guides in one place.
- [Ask questions about your conversations](../host/chat-and-ask.md): templates, Agentic mode and assistant memory.
- [Explore themes and claims on the Map](../host/explore-argument-map.md): clusters, trees and fact-checking.
- [How language models work in dembrane](../../explanation/how-language-models-work.md): grounding, traceability and choosing the right tool.
- [Export & data portability](../../features/export-and-data-portability.md): what is included in a Markdown export.
