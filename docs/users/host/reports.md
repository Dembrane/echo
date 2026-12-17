---
title: Reports for hosts
description: How a host generates a report from a project's conversations, edits it, schedules it and shares it on a public page.
audience: host
---

# Reports for hosts

**Report** creates an article from the conversations in your project. You can edit it
and share it with a link. If your sidebar also shows **Report map**, you can [publish a
map of approved points](#report-map). The project has one public report link.

## Generate a report

1. Open your project and choose "Report" in the sidebar. If the project already has a report,
   press "Create report" to get the same choices.
2. Pick a "Language": Nederlands, English, Deutsch, Français, Italiano, Español, Ukrainian or
   Czech.
3. If you want, steer it under "Guide the report". Choose up to 2 focus areas: "Focus on the
   process", "Focus on outcomes", "Identify key themes", "Extract recommendations", "Summarize
   sentiment", "Agreements & disagreements", "Or write your own".
4. Press "Generate now".
5. Wait for "Generating your report...". You can leave the page. When the report is done you
   get the "Inbox" notification "Your report is ready". No email is sent to you.

What goes into it:

- Every conversation that has content. The form tells you how many. You cannot pick
  conversations, a template or a length.
- A report has a size limit. In a large project it is written from the conversation summaries,
  and the conversations that were updated longest ago are left out. The report does not say
  which ones.
- One report per project is generated at a time. A second request answers "Report already
  generating".

## Edit it, and keep earlier ones

- "Edit mode" lets you change the text. It saves on its own while you type.
- Each generation is a new report in the list "Reports". Nothing is regenerated in place, so
  your earlier reports stay. Badges tell them apart: "Latest", "Published", "Scheduled",
  "Generating", "Guided", "Archived".
- When conversations came in after a report was made, "Create report" carries the hint "New
  conversations added since this report".
- "Copy report content" copies the text. "Delete report" cannot be undone.

## Schedule a report

Scheduling is marked Beta and runs one time. Choose "Schedule", then set a "Date" and a "Time".

- The time must be at least 10 minutes ahead. The report starts within 5 minutes of it.
- You can schedule before any conversation exists. Conversations added before the chosen time
  are included.
- A scheduled report shows "Report scheduled" with "Generate now", "Reschedule" and "Cancel
  schedule". You cannot reschedule within 10 minutes of the scheduled time.

## Share it

A report is private until you publish it. Press "Share" and switch on "Public page": "Anyone
with the link can read it. No login, and no transcripts."

- A project has one public report at a time. Publishing a report takes the previous one off
  the public page.
- The link belongs to the project, not to one report. A link you shared earlier shows
  whichever report is public now.
- While the page is public the panel offers a QR code, "Copy link", "Open link", "Download QR
  code" and "Download as PDF". The PDF is made by your browser's print window.
- "Include portal link" ends the report with an invitation to add your voice.
- Switching "Public page" off takes the report back. The link then shows "This report is not
  yet available."

Under the report, hosts see "Analytics": how many people opened it, and a chart of
conversations and views per day.

## Tell participants by email

Participants can leave an email address at the end of their conversation when "Ask for email?"
is on in the [portal editor](./portal-editor.md).

- The emails go out when a report goes from private to published. Editing a published report
  sends nothing.
- You confirm first. "Publish report" shows how many participants will get an email, and
  nothing is sent until you press "Publish".
- The email has the subject "A report featuring your input is ready", a "View report" button
  and a link to unsubscribe.

## Report map

If **Report map** is available, open it to see the points groups approved. Choose
**Version history** to open an earlier map. **Generate again** creates a separate
private version. The current public report stays live while you review the new one.

Anyone who can read the map can copy its public link once it has been published.
With the External role, you can prepare a private version for a member or admin to
publish. Observers can read the map and its history.

1. Check what the map says, including different views and any personal details in the
   wording. The public map leaves out source quotes, transcripts and participant details.
2. Choose **Share** and then **Publish**. Publishing replaces the project’s public
   report and can send subscribers an email.
3. **Copy link** gives you the address that follows the current public report.
   **Copy embed code** gives you an iframe to paste into an HTTPS page. It shows this
   version only.
4. Choose **Unpublish** to withdraw the map. A withdrawn or replaced version stops
   appearing in the iframe the next time it loads. Copy fresh embed code when you want
   to show a different version.

If you lose the connection while publishing, reopen **Version history** and check
which version is published before trying again.

## Who can do what

| Action | Role |
|---|---|
| Read reports | Everyone on the workspace except "Billing" |
| Generate and schedule | "Admin", "Member", "External" |
| Edit the text, switch "Include portal link", take a report back | "Admin", "Member", "External" |
| Publish, cancel a schedule | "Admin", "Member" |
| Delete | "Admin" |

Reports need no paid plan. On the free plan a report uses your account's monthly AI
allowance. From 80% the report form shows how much is used. When it is used up, "Generate
now" or scheduling opens the upgrade popup with the date AI comes back, and a scheduled
report that is due does not run: it shows "This month's AI budget is used up.". A report
that has started always finishes. See [tiers, billing and usage](./tiers-billing-and-usage.md).

## Related

- [Reports feature reference](../../features/reports.md): every detail of generating and
  publishing.
- [Setting up the portal](./portal-editor.md): where "Ask for email?" lives.
- [Chat & Ask](./chat-and-ask.md): ask your own questions before or after you report.
- [Present and Map](./present-and-map.md): show results live instead of in writing.
- [Export and data portability](../../features/export-and-data-portability.md): when someone
  needs the transcripts and not the findings.
- [Tiers, billing and usage](./tiers-billing-and-usage.md): the free plan's limits.
