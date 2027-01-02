---
title: Customise the participant portal
description: Configure what participants see and are asked when they open your portal link. Set the language, welcome prompt, privacy card, tags, Explore and Verify.
audience: host
generated_by: docs generator
---

# Customise the participant portal

The portal editor controls what participants see on their phone and how their recording is handled. Open "Portal editor" in the project sidebar. Changes save automatically a second after you stop typing.

Opening "Portal editor" replaces the project sidebar with the editor's six pages, in the order participants meet them: "Welcome", "Privacy", "About", "Explore", "Verify" and "Finish". A live phone preview sits beside the options so you can check every change before sharing.

> [!TIP]
> The QR code and share link live on the project's "Overview" page, not inside the portal editor. To get back to "Overview", click the back arrow beside "Portal editor" at the top of the sidebar, or click your project name in the top breadcrumb.

![Portal editor Welcome screen with live mobile preview](../../assets/screenshots/host-portal-editor.png)

For a first session, three settings matter most: "Language", "Page title" with "Page content", and your "Key terms" (which you set under "Project brief" in the project sidebar). Observers can view portal settings but cannot change them.

## 1. Set the Welcome screen

"Welcome" shows its options as collapsible rows, one open at a time (starting with "Language" open and the other rows collapsed showing their current value, such as "Nothing yet"). Click any row to expand it, or step through them with "Next" and "Back":

1. "Language": choose from English, Dutch, German, Spanish, French, Italian, Ukrainian and Czech.
   - This sets the portal interface language, the language of summaries and generated titles, and a hint for transcription (dembrane still transcribes whatever language is spoken).
   - The language is baked into the share link and QR code. If you change it later, share or print the new QR code.
   - Ukrainian and Czech show the tutorial and privacy cards in English. Italian portal text is translated, though the dropdown still shows the partial-language note alongside Ukrainian and Czech.
2. "Page title": the heading at the top of the recording screen.
3. "Page content": the formatted text under the title that stays visible whilst participants talk. Put your main question or prompt here; dembrane also reads it when writing summaries.
4. "Tutorial cards": under "Select tutorial", choose between "Default - no tutorial (only privacy statements)", "Basic (essential tutorial slides)" or "Advanced (tips and best practices)". For a room of first-time users, "Advanced" covers background noise, internet connection and keeping the screen awake.

## 2. Configure Privacy

1. "Legal basis": sets the GDPR legal basis and the privacy card participants see before recording.
   - "Client-managed" (default when nothing else is set): states that your organisation is responsible for how data is used, with an "I understand" button.
   - "Consent": adds a required tick box ("I consent to my conversation being recorded and processed.") and a link to your "Privacy policy URL".
   - Only workspace admins can change the legal basis or press "Override for this project". Consult your organisation's data protection lead before changing it. See [data ownership and compliance](../../features/data-ownership-and-compliance.md).
2. "Anonymize transcripts" (Beta): switch on "Enable transcript anonymization" to replace personal details (names, emails, phone numbers, addresses) in new transcripts with placeholders such as `<redacted_name>`.
   - Anonymised conversations have no audio playback, no audio download and cannot be retranscribed.
   - Names you listed as key terms are replaced too.
   - Switch this on before your session starts; it cannot be undone once processed.

## 3. Choose what to ask on About

- "Ask for name?" (on by default): asks participants for a "Session name" before recording. Use "What the name box asks for" to customise the label (for example "Table number or group name").
- "Tags": add tags participants can pick on the start screen, such as table numbers or workshop tracks. Separate several with commas and drag to reorder. Deleting a tag removes it from any conversations that carry it.
- "Group tags into categories": ask one question per kind of tag, such as age group or level. Add a category, then move tags into it. See [tag categories](../../features/portal-editor.md#tag-categories).
- "Auto-generate titles" (Beta): writes a short topic title for each conversation after it is summarised, and assigns up to three of your existing tags. Use "Custom title prompt" to steer the style.
- "Ask for email?": adds an optional email field on the thank you page so participants can stay in the loop.

## 4. Enable Explore (optional, Beta)

Switch on "Enable Explore" to let participants ask a language model for a written follow-up after 60 seconds of recording whilst their recording continues:

1. Pick a "Mode": "One question", "Brainstorm ideas" or "Custom" (which opens a "Reply prompt" field).
2. Leave "Cross-pollination" on to let replies draw on summaries of other conversations in the project, or switch it off to keep replies strictly to the participant's own conversation.
3. Press "Try it" to test how Explore responds on a sample conversation directly inside the editor.

After each reply, Explore pauses for 2 minutes before the participant can ask again.

## 5. Enable Verify (optional, Beta)

Switch on "Enable Verify" to let participants turn what they said into a short written outcome, revise it and approve it before finishing:

1. Tick the built-in "Verify topics" participants can pick from (at least one stays ticked), or press "Add topic" to create your own with a label, prompt and emoji.
2. Optionally switch on "Remind users to verify before finishing" so anyone who has not verified yet is prompted to verify or skip when they press "Finish".
3. Press "Try it" to test Verify on a sample conversation inside the editor.

"Key terms" appears here read-only so you can check what Verify drafts will spell by; click the link to "Project brief" to edit them. Only approved outcomes appear on the conversation page under "Outcomes". See [refining and verifying](../participant/refining-and-verifying.md).

## 6. Customise the Finish screen

- "Thank you page content": add formatted text shown after "Finish". You can include `{{CONVERSATION_ID}}` and `{{PROJECT_ID}}` to pass identifiers into a follow-up survey link.
- "Report notifications" (shown when "Ask for email?" is on): switch on "Enable report notifications" to let participants know they will only hear from you when a report is published.
- "dembrane event invitation": shows a card inviting participants to run their own event. Paid plans can switch "Show the invitation" off.

## Check the preview and return to Overview

Use the "Screen" selector above the phone preview to switch between the screens relevant to the editor page you are on (for example, "Start screen", "Tutorial cards" and "Recording screen" on "Welcome"). When everything reads cleanly, click the back arrow beside "Portal editor" at the top of the sidebar (or your project name in the top breadcrumb) to return to "Overview" and copy your link or download the QR code from the "Take part" card.

For the full reference of every portal setting, see [the portal editor](../../features/portal-editor.md).

## Related

- [Collect recordings, uploads and text](./collecting-conversations.md): share the QR code, print the host guide and brief your room.
- [Create a project from a template or agenda](./creating-a-project.md): project brief, key terms and defaults.
- [The portal editor](../../features/portal-editor.md): canonical feature reference.
- [The participant portal](../../features/portal-and-participant-experience.md): screen-by-screen participant reference.
- [Data ownership and compliance](../../features/data-ownership-and-compliance.md): legal basis and anonymisation.
