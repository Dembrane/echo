---
title: Explore themes and claims on the Map
description: How to generate an argument map in dembrane, read clusters and trees, check supporting quotes and fact-check claims.
audience: host
generated_by: echo-docs-refresh-2026-12
---

# Explore themes and claims on the Map

"Map" (Beta) reads your project's transcripts, extracts the arguments people made and places
related arguments close together. Use it to see how ideas cluster, trace any point back to its
exact quotes and check factual claims against external sources.

![The Map empty state with the Generate map button](../../assets/screenshots/host-map.png)

## Generate the map

1. Open your project and choose "Map" in the sidebar.
2. Press "Generate map". dembrane reads every conversation that has a transcript.
3. You can leave the page while it runs. The sidebar shows "Ready" when the map is finished.

Each project has one map. When new conversations arrive, press "Regenerate" to build a fresh
one. If regeneration fails, the previous map stays intact. A map is also generated
automatically if you enable the "Map" outcome in [Present](./present-results.md) before
creating one here.

Generating a map and fact-checking claims require the "Admin", "Member" or "External" role.
Everyone on the workspace except "Billing" can view a generated map.

## Read clusters, trees and quotes

Each point on the map represents one argument: a short statement backed by one to five
word-for-word quotes. The header shows the total (for example, "42 arguments from 12
conversations").

- Click any point to open "Spotlight". It shows the argument, its "Quotes" and its
  "Connections". Click a quote to open the source conversation in full context.
- Switch between "Cluster map" and "Argument tree", or display both "Side by side".
- Use "Color nodes by" to colour points by conversation (default), tag, valence ("Positive",
  "Negative", "Neutral" or "Not assessed") or factual status.
- Use "Filter" to narrow the map to specific tags or conversations.
- Hover over a group of three or more points until the circle closes to save a cluster. A
  language model names the cluster, and saved clusters also appear on the
  [room screen and public page](./present-results.md).

## Check factual claims

dembrane distinguishes between two kinds of statements:

- A claim: a statement about the world that evidence can support or contradict.
- An "Opinion": a preference, value judgement or personal experience.

For a claim, press "Fact-check this claim" in "Spotlight". A language model searches the web
and classifies the claim as "Likely true", "Likely false", "Contested" or "Inconclusive", with
a short justification and links to the sources it used. Always read the sources yourself before
relying on a result. Opinions cannot be fact-checked.

## Edit or withdraw an argument

The "Map" page is read-only. To reword or withdraw an argument, open "Present", go to "Review
results" and open the "Arguments" tab. Any edit or withdrawal you make there updates the map as
well.

Tensions between viewpoints are not drawn on the "Map" page; view those under the "Tensions"
outcome in [Present](./present-results.md).

## Related

- [Argument Map feature reference](../../features/argument-map.md): full reference for views, colours and fact-checking.
- [Present live results to a room](./present-results.md): show the Map and Tensions live, or edit findings under "Review results".
- [Analysis feature reference](../../features/analysis.md): review every argument with its evidence and edit history.
- [Ask questions about your conversations](./chat-and-ask.md): query transcripts directly in chat.
- [How language models work in dembrane](../../explanation/how-language-models-work.md): how dembrane grounds arguments in participant quotes.
