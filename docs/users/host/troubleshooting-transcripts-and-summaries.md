---
title: Fix missing or inaccurate transcripts and summaries
description: What to do when a transcript has spelling mistakes, a summary misses the point, or a conversation shows no text or an error.
audience: host
generated_by: echo-docs-refresh-2026-12
---

# Fix missing or inaccurate transcripts and summaries

Almost every transcript or summary issue falls into one of three cases: the transcript has mistakes, the summary misses the point, or there is no text at all. Find yours below.

| What you see | Go to |
|---|---|
| Names or jargon are misspelt, or passages read poorly | 1. Fix mistakes in a transcript |
| The summary is vague, off topic or in the wrong language | 2. Improve a summary |
| "Transcribing", "Empty", "Transcription error" or nothing at all | 3. Resolve missing transcripts or summaries |

## 1. Fix mistakes in a transcript

You cannot edit the text of a transcript directly. Instead, give dembrane better context and transcribe the audio again.

1. Add key terms: open "Project brief" in the project sidebar (or press "Set key terms" on "Overview") and add the names of people, places, organisations and jargon that came out wrong under "Key terms". Press Enter after each term.
2. Check the language: open "Portal editor", "Welcome" and check "Language". It acts as a hint for transcription when the audio leaves room for doubt.
3. Retranscribe: open the conversation, click the circular arrow next to the "Transcript" heading ("Retranscribe conversation", Beta), enter a "New conversation name" and press "Retranscribe".

Adding key terms does not change existing transcripts. Retranscribing creates a fresh transcript using your updated key terms.

### What retranscribing does

- It creates a new conversation from the same audio, with a fresh transcript. The original stays intact and both conversations link to each other. Delete the original once you are happy with the new one.
- You see "Retranscription started. New conversation will be available soon." Press "Go to new conversation".
- "Anonymize transcript" defaults to the project setting. If switched on, the new conversation has no audio playback, no audio download and cannot be retranscribed again.
- "Attach verified artifacts" appears when the original has approved Verify outcomes; switch it on to copy them across.
- On the free plan, retranscribing does not use up your 5 monthly audio hours, though it counts towards the monthly allowance for language-model features. When that allowance is used up, "Retranscribe" opens an upgrade prompt until the 1st of the next month.
- An anonymised conversation cannot be retranscribed.

### Marks you may see in a transcript

| Mark | Meaning |
|---|---|
| `[unclear]` or `[crosstalk]` | Words dembrane could not make out; it leaves a passage out rather than guessing. |
| `[Nothing to transcribe]` | That piece of audio contained no speech. This is not an error. |
| `<redacted_name>` and similar | The conversation is anonymised and personal details were replaced (names in your key terms are replaced too). |
| "Unable to process this chunk" | That piece of audio failed to transcribe. See section 3. |

For future sessions, keep the phone close to the speakers and away from loud background noise.

## 2. Improve a summary

A language model writes the summary from the transcript, the project's name and "Project context", your key terms, the portal's "Page title" and "Page content", and any approved Verify outcomes. It writes in the project's language.

1. Fix the transcript first (section 1). A summary can only be as good as the transcript underneath it.
2. Sharpen "Project context": open "Project brief" in the sidebar (or press "Set project context" on "Overview") and state clearly what the project is about and what you want to learn.
3. Open the conversation and press "Regenerate summary" next to "Summary", then confirm "Regenerate". The new summary replaces the previous one.

Other options:

- With "Auto-generate titles" on, regenerating also rewrites the title and can add tags.
- To write or edit the summary yourself, press "Manage" on the conversation row to open "Edit conversation" and type over the text.
- If the summary is in the wrong language, change "Language" on "Welcome" in the portal editor, then regenerate.
- A summary reading `[No transcript available]` means the conversation has no transcript text. See section 3.

## 3. Resolve missing transcripts or summaries

| What you see | What it means | What to do |
|---|---|---|
| "Transcribing" in the list, or "Transcribing..." on a block | dembrane is still processing the audio. | Wait. A piece that fails is retried for about 15 minutes before dembrane stops trying. |
| "No transcript exists for this conversation yet. Please check back later." | No audio piece has arrived yet. | During a recording, wait at least 30 seconds for the first piece. On a finished conversation, see "Empty". |
| "Empty" | In the list: no audio has arrived. On the conversation page: the conversation is finished with no text. | A recording that just started fills in on its own. A finished conversation with no audio has nothing to recover; ask the participant to record again. If it also shows "Transcription error", see the next row. |
| "Transcription error", and "Unable to process this chunk" | Part of the audio could not be transcribed. The rest was transcribed and summarised, and the recording is saved. | Retranscribe to give the full recording a fresh pass. If the same part fails again, let us know via "Give feedback". |
| "Generate summary" is greyed out | A summary needs transcript text first. | Wait for the transcript to finish, then press "Generate summary". |
| A finished conversation has no summary yet | The summary is still queued or the first attempt failed. | dembrane retries every 5 minutes, or you can press "Generate summary". |

## Still stuck?

Open the conversation and press "Give feedback" under "Help" at the bottom of the sidebar. Your current page is included so the dembrane team can find the exact conversation. You can also open a support ticket from "Support" in the same menu. See [getting help](./getting-help.md).

## Related

- [Review, edit and export transcripts](./transcripts-and-conversations.md)
- [Customise the participant portal](./portal-editor.md)
- [Collect recordings, uploads and text](./collecting-conversations.md)
- [Tiers, billing and usage](./tiers-billing-and-usage.md)
- [Getting help](./getting-help.md)
