---
title: How language models work in dembrane
description: How dembrane uses language models across Ask, Agentic, Present, Map and Reports, how findings stay traceable to transcripts and why dembrane never pre-writes consensus.
audience: all
generated_by: echo-docs-refresh-2026-12
---

# How language models work in dembrane

dembrane uses language models to transcribe speech, summarise conversations and help groups make
sense of what was said. Models in dembrane are tools for surfacing and navigating human
dialogue, not oracles that decide what a group thinks.

## Choosing the right tool for your question

Different parts of dembrane use language models in different ways. Pick the tool that matches
what you need:

| Tool | Best for | What it reads | Traceability |
|---|---|---|---|
| **Ask** (default Specific Details chat) | Focused questions, quotes and comparisons across a selected set of conversations | Full transcripts and verified outcomes of the conversations you select (within the chat's transcript limit) | Plain text; ask for verbatim quotes and check them in the transcript |
| **Ask** ("Try Agentic instead", Beta) | Larger, multi-step questions across an entire project or setup help | Whole project: transcripts, summaries, reports, tags, settings and earlier chats | Numbered source links that jump straight to the cited passage in the transcript |
| **Present** (Beta) | Showing live findings to a room during a session ("Popcorn", "Tensions", "Map", "Stakeholders") | Project conversations, refreshed on a schedule while live or via "Ready by" | Every finding can be edited, hidden or withdrawn under "Review results" and inspected in "Analysis" |
| **Map** (Beta) | Exploring themes, clusters, argument trees and checking factual claims | Every conversation with a transcript in the project | Each argument carries 1 to 5 word-for-word quotes linked to their source conversations |
| **Report** | Handing a finished session back to participants and stakeholders as one written article | Every conversation with content (or summaries on very large projects) | Editable before publishing; summarises the whole project rather than citing individual lines |

## Grounding and traceability

Every analytical feature in dembrane is built to keep the listening checkable:

- **Transcripts stay primary.** Summaries, maps and chat answers are starting points to help
  you find what deserves closer reading, not replacements for the transcripts themselves.
- **Quotes link back to voices.** In Agentic chat, Map and Analysis, claims and arguments link
  directly to the underlying conversation passages so you can verify meaning in context.
- **Human review stays in the loop.** Before sharing with a room or the public, you can edit
  report text, reword or withdraw presentation findings (with an edit history) and check
  external sources on any fact-checked claim.
- **Claims stop at the record.** Traceability makes it possible to check what was said and how
  an insight was derived. It does not by itself make a decision legitimate; legitimacy comes
  from the people running and taking part in the process.

## Why dembrane never pre-writes consensus

Some tools try to draft a single consensus statement on behalf of a group, or smooth over
disagreement before participants see it. dembrane deliberately does not do that.

Language models do not know what a room is willing to live with, and softening disagreement
hides the trade-offs people actually need to work through. That is why Present surfaces
"Tensions" alongside "Popcorn" and "Arguments", and why the people in the room remain the
authors of their own conclusions.

## Where language models run

Transcription and dembrane's other language-model features run on Gemini models through Google
Vertex AI's EU data residency endpoint. Your conversations are never used to train language
models. For full privacy and compliance details, see
[data ownership & compliance](../features/data-ownership-and-compliance.md).

## Related

- [Ask questions about your conversations](../users/host/chat-and-ask.md): Specific Details vs Agentic chat.
- [Present live results to a room](../users/host/present-results.md): Popcorn, Tensions, Map and Stakeholders.
- [Explore themes and claims on the Map](../users/host/explore-argument-map.md): argument clusters and fact-checking.
- [Generate and publish a report](../users/host/reports.md): creating and editing written reports.
- [Data ownership & compliance](../features/data-ownership-and-compliance.md): privacy, GDPR legal basis and EU data residency.
