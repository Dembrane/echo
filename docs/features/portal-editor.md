---
title: The portal editor
description: Every setting a host has for the participant portal, page by page. Check the portal version and set up Welcome, Privacy, Conversation cards, Verify and Finish.
audience: host
---

# The portal editor

Open **Portal editor** in the project sidebar. Choose **Welcome**, **Privacy**,
**Conversation cards**, **Verify** or **Finish**.

New projects start with cards. On a project with the original portal, **Review upgrade**
shows the existing questions and Explore settings. The preview shows the new experience.
**Keep current portal** closes the review. **Upgrade this project** switches new
conversations to cards. The link, saved question text and custom prompt stay the same.
See [a walkthrough of the participant portal](../users/host/portal-walkthrough.md).

Each page shows its options as rows, one open at a time. A closed row shows its current
value in one line. "Next" and "Back" move through them, and clicking a row opens it. Options
that only matter when another one is on (the name box's label, the custom title prompt, the
custom reply prompt) appear only then. The open page and option are in the address, so a
link or a reload opens the same option.

Changes save automatically, a second after you stop typing. Observers can look but not
change anything.

Next to the options, a phone shows the participant screen the open option changes, with
your changes before they are saved, and outlines the part that changes. Pick another screen
of the page above the phone. On a phone, "Preview" opens it under the options. Explore
replies and Verify drafts in the preview are made-up examples, labelled as such.

The project's key terms are set in "Brief", next to its name, goal and context. The Verify
page shows them read-only.

The QR code and the link are not in the editor. They are on the project's "Overview", in
the "Take part" card. See [recording](./recording.md).

## "Welcome"

| Setting | What it does |
|---|---|
| "Language" | The language the portal opens in, the hint given to transcription, and the language of summaries. The list has English, Dutch, German, Spanish, French, Italian, Ukrainian and Czech. |
| "Page title" | The heading in the recording instructions. |
| "Conversation label" | Ask for a label and set the wording above the field. |
| "Tags" | Offer a choice of labels. Drag to reorder them. Deleting a tag removes it from conversations too. |
| "Ask for email?" | Offer an email sign-up on the thank-you page. |
| "Auto-generate titles" | In the original portal, give conversations short titles after summarisation. "Custom title prompt" guides the wording. |
| "Tutorial cards" | Which cards participants go through before they start: none (the default, privacy card only), "Basic" or "Advanced". |

## "Privacy"

"Legal basis" sets which privacy card participants get (see below). "Anonymize
transcripts" (Beta) replaces personal information in new transcripts with placeholders. It
also switches off audio playback, audio download and retranscription for those
conversations. Read [transcription](./transcription.md) before you switch it on. While it is
open, the preview shows a made-up excerpt before and after.

## Legal basis

"Legal basis" sets the GDPR legal basis under which personal data is processed for the
project. It changes the privacy card participants see before they record.

| Option | What it means |
|---|---|
| "Client-managed" | Your organisation is responsible for how the data is used, and dembrane processes it on your behalf. The privacy card says so and has one button. This applies when nothing else is set. |
| "Consent" | Participants must tick "I consent to my conversation being recorded and processed." before they can continue, and they get a link to your privacy policy. You must fill in "Privacy policy URL", or the option cannot be saved. |
| "dembrane events" | dembrane itself records and analyses the conversation, on the basis of its legitimate interest. It is only offered to accounts with a dembrane.com email address. |

How it is set:

- Only workspace admins and owners can change it.
- A workspace has a default, in the workspace settings. A project follows that default
  until you choose "Override for this project". "Remove override" goes back to the default.
- A badge shows where the current value comes from: "Overridden for this project",
  "Workspace default", "Account default" or "No default set (client-managed applies)".

> [!IMPORTANT]
> Only change this setting in consultation with the person responsible for data protection
> in your organisation. The editor shows the same warning.

## Conversation cards

Card 1 explains recording. **Add card** adds a question or instruction. **Add Explore**
adds a follow-up based on the conversation so far. The arrows move either type. Hosts
can add twelve written cards and five follow-ups. A longer imported guide keeps all
its cards. When an existing project has Explore on, it starts with one follow-up
after the host’s questions.

Explore has three modes, **One question**, **Brainstorm ideas** and **Custom**. The
custom mode uses the saved **Reply prompt**. **Cross-pollination** allows context from
other conversations in the project. With it off, both Explore and the participant map
use this group’s own conversation.

On the original portal, **Page content** holds the full text. Participants request
Explore themselves.

## Verify

**Enable Verify** lets the group check the wording of its contribution. On the card
portal the last step leads to Verify. With Verify off it ends the recording.
**Remind at finish** also offers review when participants stop early.

Choose the title, summary, participant details and individual points to check. The
summary uses the selected topics. **Your own topics** lets the host add a label,
prompt and emoji. **Key terms** links to **Brief**. The [portal setup guide](../users/host/portal-editor.md)
explains each option.

In the original portal, participants can open Explore or Verify after a minute of
recording. They choose a topic and can approve an outcome.

## "Finish"

| Setting | Where participants see it |
|---|---|
| "Thank you page content" | After they finish, above the receipt when one is available. |
| "Invite participants to start their own project" | In the receipt sharing menu and at the end of the map. Off by default. |
| "Report notifications" | One switch, "Enable report notifications". It appears only when "Ask for email?" is on. With it on, the thank you page tells participants that they will only get a message when you generate a report. |
| "dembrane event invitation" | A card at the end of the thank you page that invites participants to run their own event with dembrane. The switch "Show the invitation" is on by default. |

"Page content" and "Thank you page content" take formatted text. In the thank you text you
can write `{{CONVERSATION_ID}}` and `{{PROJECT_ID}}`. They are replaced with the real
values, for example inside a link to a follow-up survey.

On the free plan the invitation cannot be switched off. The switch reads "Switching it off
comes with a paid plan."

## Related

- [The participant portal](./portal-and-participant-experience.md): what each setting looks
  like to a participant.
- [Recording](./recording.md): the QR code, the link and the host guide.
- [Transcription](./transcription.md): language, key terms and anonymisation in detail.
- [Projects](./projects.md): the settings that are not in the portal editor.
- [Data ownership and compliance](./data-ownership-and-compliance.md): the background to
  the legal basis.
- [The portal editor for hosts](../users/host/portal-editor.md): a walk through the editor.
