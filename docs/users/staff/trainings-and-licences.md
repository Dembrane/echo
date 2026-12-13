---
title: Trainings and licences
description: How dembrane staff handle training requests, schedule cohort sessions, take attendance, issue and renew practitioner certificates, and maintain training offerings.
audience: staff
---

# Trainings and licences

"Training" sits under "Programmes" in the [staff console](./index.md) (at `/staff/training`). The
screen is titled "Training & certifications" and has four tabs:

| Tab | What you do there |
|---|---|
| "Requests & engagements" | Pick up training requests from organisations, schedule them, and mark them completed. |
| "Sessions & attendance" | Schedule cohort sessions and take attendance. |
| "Practitioners & certificates" | See every certified practitioner, renew certificates, and revoke them. |
| "Offerings & curriculum" | Set up the trainings dembrane sells: price, length, syllabus, and how long a certificate lasts. |

The figures at the top ("Active practitioners", "Expiring <60d", "Open requests", "Upcoming
sessions", and "Issued YTD") are shortcuts: select one to open the matching tab and filter.

## Handle a training request

When an organisation asks for a training, it appears under "Requests & engagements" with the
status "Requested". The "Open requests" figure counts them. To add one yourself, select "Create
training".

Every action on a request is in the menu in its "Actions" column:

1. Select "Schedule" and pick the "Training date". For a training that already has a date the
   item reads "Reschedule".
2. After the training, select "Mark completed". Under "Mark as attended", tick the people who
   took part, check "Completed on" (it starts on today's date), and select "Grant licenses".
3. Each person you ticked gets a certificate that lasts 365 days from "Completed on", and the
   notice "Your training is complete".

To add someone later, open the menu again: on a completed training the item reads "Manage
attendees". People who already hold a licence are not offered a second time.

"Cancel training" marks a request cancelled. Confirm with "Cancel training", or back out with
"Keep it". A cancelled training gets "Reopen" in the same menu.

## Schedule a cohort session

A cohort session is one sitting of a training, often with people from several organisations.

1. On "Sessions & attendance", select "Schedule session".
2. Pick the "Offering", or choose "Custom cohort session". Fill in the "Session title", "Start
   date and time", and "Duration (minutes)".
3. Add the "Trainer", "Capacity", and either a "Location" or a "Video link".
4. Select "Schedule session".

If a scheduled session has not yet been held (no attendance recorded or certificates issued), you
can delete it from "Sessions & attendance".

## Take attendance and issue certificates

1. On "Sessions & attendance", select the session to open its attendance sheet.
2. Set each participant to "Registered", "Attended", "No-show", or "Excused". Someone who turned up
   without registering goes in under "Add walk-in participant".
3. Select "Save & issue certificates to attended" to save and give everyone marked attended a
   certificate in one go. "Save attendance" saves without issuing.

Each certificate gets its own code and lasts for the offering's "Validity (days)", counted from
the day you save. A custom cohort session gives 365 days. An offering with "Grants practitioner
licence" turned off saves attendance only.

Registered attendees with a dembrane account and walk-in attendees whose email matches an existing
dembrane account both receive a portable practitioner certificate when you select "Save & issue
certificates to attended". A walk-in whose email does not match any dembrane account is recorded on
the attendance sheet without a certificate.

## Renew or revoke certificates

A certificate belongs to the person, not to the organisation they trained with. It stays valid
when they move to another organisation, and when the organisation they trained with is deleted.
"Practitioners & certificates" lists everyone, with each person's "Organisations", "Certificate
code", "Issued" and "Expires" dates.

- Use "Expiring within 60d" to see who needs a refresher before their certificate runs out.
- To renew, tick the people and select "Bulk renew +1y". Each certificate gets one more year,
  counted from its current expiry date, or from today when it has already expired.
- To revoke, tick the people and select "Bulk revoke". Fill in the "Revocation reason" and
  select "Revoke certificates". Revoked practitioners lose high-risk facilitation access in
  every organisation they belong to.

You can also revoke one licence from a request: open its menu, select "Manage attendees", select
"Revoke" next to the person, and confirm with "Revoke license". If that was the last licence of a
completed training, the training goes back to scheduled or requested. Revoke only when a
licence was granted by mistake or needs to be withdrawn.

## Set up an offering

On "Offerings & curriculum", select "New offering", or select an offering to edit it. An offering
has:

- a "Title", "Delivery type" (online, in person, hybrid, or flex), and "Duration (hours)";
- "Included participants", a "Base price (EUR)", and an "Extra participant price (EUR)" for each
  person beyond that;
- "Validity (days)": how long a certificate from this offering lasts;
- "Syllabus (one module per line)";
- "Grants practitioner licence": switch it off when completing the offering should record
  attendance without issuing practitioner certificates;
- "Active offering": switch it off to stop offering it without losing its history.

## Related

- [For staff](./index.md): where "Training" sits in the staff console.
- [Customer accounts](./customer-accounts.md): Person 360° shows an individual's licences.
- [Trainings](../../features/trainings.md): trainings and licences from the customer's side.
