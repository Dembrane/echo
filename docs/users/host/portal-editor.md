---
title: Setting up the portal
description: Set up Welcome, Privacy, Conversation cards, Verify and Finish, and check a project before switching portals.
audience: host
---

# Setting up the portal

Open **Portal editor** in your project. The five pages are **Welcome**, **Privacy**,
**Conversation cards**, **Verify** and **Finish**. Changes save automatically. Observers
can review the settings.

On desktop, the phone beside the options shows your changes. On a phone, tap **Preview**.
You can try the screens without recording. The link and QR code are in **Overview** under
**Take part**.

## Check which portal the project uses

New projects start with cards. On an existing project, the banner **This project uses the
original portal** means participants still see that version. The phone previews the new
experience. **Review upgrade** shows how the existing text will appear and whether your
custom Explore prompt is active.

Check the introduction, repeated questions and any long paragraphs. The preview keeps the
order and recognises most questions written on separate lines. **Keep current portal** leaves the project
as it is. **Upgrade this project** switches new conversations to cards and keeps the original
source text and participant link. Edit the cards after switching if you want to regroup
them. See [a walkthrough with two questions](./portal-walkthrough.md).

## "Welcome"

### "Language"

Choose from English, Dutch, German, Spanish, French, Italian, Ukrainian and Czech.

- It is the language the portal opens in, and the language of summaries and generated titles.
- The language is part of the share link and of the QR code. If you change it, share the link
  again: a code you printed earlier still opens the portal in the old language.
- For transcription it is a hint. dembrane writes down what is spoken, also when people
  switch language, and uses the hint when the audio leaves room for doubt.
- A Ukrainian or Czech portal shows the tutorial and privacy cards in English.

### "Tutorial cards"

| Option | Participants see |
|---|---|
| No tutorial (the default) | The privacy card only. |
| "Basic (essential tutorial slides)" | Six short cards about dembrane and how to take part, then the privacy card. |
| "Advanced (tips and best practices)" | The basic cards and the privacy card, then three tips: "Reduce background noise", "Strong internet connection" and "Don't lock your device!". |

For a room of first-time users, "Advanced" says what you would otherwise have to say
yourself.

### Page title and conversation label

The page title appears in the recording instructions. Use **Conversation label** to ask
groups to label their conversation. For example, ask for a table number. You can change
the wording above the field. If the project asks for neither a label nor tags, the portal
skips that form.

If **Ask for email?** is on, participants can leave addresses when they finish. Look for
**Participant email** under **Edit conversation**.

### "Tags"

Type a tag and press "Add tag". Separate several with commas to add them in one go. Drag tags
to put them in order. Participants pick from them on the start screen, and you can filter the
conversation list and group the Monitor by tag. A tag for each table or each session is a
good start.

Deleting a tag removes it from the conversations that carry it.

### Automatic titles in the original portal

**Auto-generate titles** creates a short title after summarisation. **Custom title prompt**
guides the wording. The label the participant entered stays separate. In a project with
cards, set the title participants check under **Verify**.

## "Privacy"

### "Legal basis"

This sets the legal basis under the GDPR for the personal data in this project, and with it
the privacy card.

| Value | What participants see |
|---|---|
| "Client-managed" | A card that says the organiser is responsible for how the data is used, with the button "I understand". |
| "Consent" | The same card, with a tick box "I consent to my conversation being recorded and processed." and a link to your privacy policy. Nobody can continue without ticking it. |

A project uses the workspace's default unless a workspace admin presses "Override for this
project". With no default anywhere, "Client-managed" applies. "Consent" needs a "Privacy
policy URL". Only workspace admins can change the legal basis, and the editor adds a warning
worth following: "Only change this setting in consultation with the responsible person(s) for
data protection within your organisation." More in
[data ownership and compliance](../../features/data-ownership-and-compliance.md).

### "Anonymize transcripts" (Beta)

With "Enable transcript anonymization" on, new transcripts have personal information (names,
emails, phone numbers, addresses) replaced with placeholders such as `<redacted_name>`.

- For an anonymised conversation you cannot play the audio, download the audio or
  retranscribe.
- Participants are told on the recording screen that the transcript is anonymised and that
  the host cannot listen to the recording.
- Names you listed as key terms are replaced too.
- It cannot be undone for conversations that were already processed. Switch it on before the
  session starts.

## Conversation cards

Card 1 explains how to record. Choose **Add card** to write a question or instruction.
Choose **Add Explore** for a follow-up based on the conversation so far. The arrows move
either type into place. You can add up to twelve host cards and five Explore steps.
Longer imported guides keep their existing cards.

If Explore was already on, the portal places one follow-up after the existing questions.
Move it or add more to suit your session. After the last step, participants can review
what they shared or finish recording, depending on Verify.

If a long introduction and several prompts share a card, choose **Split card**. Tick
the lines that should start new cards. **Cancel** leaves the text untouched. Choose
**Split card** to save. The words stay in order and Explore follows the same text as
before.

- **One question** asks about a point the group just made.
- **Brainstorm ideas** invites new possibilities.
- **Custom** uses your **Reply prompt**. Switching modes keeps that text for later.
- **Cross-pollination** allows context from other conversations in the project. Turn it
  off to keep follow-ups and the participant map within the group’s own conversation.

In the original portal, **Page content** still holds the full text. Participants request
Explore themselves.

## Verify

With **Enable Verify** on, choose which cards participants check. The default receipt
contains a title and a summary.

| Option | What the group checks |
|---|---|
| Title | A short title. You can give instructions for writing it. |
| Summary | One summary guided by the topics you select. Add your own under **Your own topics**. |
| Who took part | Answers to the fields you chose. This card stays off the shared receipt. |
| Popcorns | Individual points, such as a need, suggestion or decision. Choose the types you want to collect. |

Use **Remind at finish** to offer review when a group stops early. Tell the group before
recording that the host can read the cards, feedback and earlier versions in **Activity**,
including points they leave off their receipt.

On the original portal, participants choose a topic and can approve an outcome.
[Checking your conversation](../participant/refining-and-verifying.md) covers both versions.

## "Finish"

### "Report notifications"

"Enable report notifications" appears when "Ask for email?" is on. With it on, the thank you
page tells participants they only get a message when you make a report, and that they can opt
out. The email itself goes out when you publish a report. See [reports](./reports.md).

### "Thank you page content" and "dembrane event invitation"

"Thank you page content" shows after "Finish". Left empty, the page says "Thank you for
participating!". In the thank you text, `{{CONVERSATION_ID}}` and `{{PROJECT_ID}}` are
replaced by the real values. That helps when you link to a follow-up form.

"dembrane event invitation" is a card at the end of the thank you page that invites
participants to run their own event with dembrane. "Show the invitation" is on by default. On
the free plan you cannot switch it off: "Switching it off comes with a paid plan."

### Start a project from a receipt

This invitation is off by default. With Verify on, use **Invite participants to
start their own project** to add a link in the sharing menu and at the end of the map. The approved shareable points give the
new project context. This setting is separate from the event invitation.

## Key terms

Key terms are in "Brief" in the project sidebar. The "Verify" page shows them read-only.
The names, places, organisations and jargon you expect to hear. Press Enter after each term.
Key terms tell transcription how to spell words it does not know, and they also reach
summaries and Explore replies. Fill them in before the session: they apply to audio
transcribed from then on.

## A good first setup

1. Set the language and page title in **Welcome**. Choose a table label and any tags.
2. Add your key terms in **Brief**.
3. Put your questions in **Conversation cards**. Read the last step.
4. Choose what participants will check under **Verify**.
5. Try the phone preview, then share the code from **Overview**.

## Related

- [Collecting conversations](./collecting-conversations.md): sharing the portal and briefing participants.
- [Creating a project](./creating-a-project.md): the settings a new project starts with.
- [Transcripts & conversations](./transcripts-and-conversations.md): tags, titles and outcomes in the dashboard.
- [The portal editor](../../features/portal-editor.md): the feature reference.
- [The participant portal](../../features/portal-and-participant-experience.md): what participants go through.
- [Data ownership and compliance](../../features/data-ownership-and-compliance.md): legal basis and anonymisation.
