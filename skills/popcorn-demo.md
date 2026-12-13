---
name: popcorn-demo
description: Make a clearly synthetic Popcorn sales demo for an organisation from its website and a short brief, using echo's demo builder through the staff API. Use for fictional demo projects to show a prospect.
---

# Popcorn demo

echo builds the demo itself: it reads a few pages of the website, writes a research report, authors fictional conversations, seeds an organisation with the contact as admin, runs Popcorn extraction and reviews the result. The agent only starts it, follows it and publishes it. Needs a staff API key (see `data-export.md`).

```sh
API=https://api.dembrane.com
H=(-H "Authorization: Bearer $DEMBRANE_STAFF_KEY" -H "content-type: application/json")
```

## 1. Start

```sh
curl -sf "${H[@]}" -X POST "$API/api/v2/admin/accounts/demos" -d @- <<'JSON' | tee demo.json | jq '{id, status}'
{
  "organisation_name": "Example Housing",
  "website_url": "https://www.example.org",
  "brief": "What the demo should show, in a few sentences.",
  "language": "nl",
  "example": "Optional: an event or situation to set it in.",
  "contact_name": "Name of the contact",
  "contact_email": "contact@example.org",
  "sign_in": false
}
JSON
```

`language` is `en` or `nl`. `sign_in: true` invites the contact to sign in with an email code when the demo is published. An optional `offer` prepares an offer draft on the organisation; staff send it later.

For someone who already uses dembrane, first ask where they work. The check is staff only and reads the email from the body, never the URL:

```sh
curl -sf "${H[@]}" -X POST "$API/api/v2/admin/accounts/demos/check" \
  -d '{"contact_email": "contact@example.org", "organisation_name": "Example Housing"}' | jq
```

`contact` is null without an email, else `has_account`, `name` and `organisations` (the live organisations they are a member of, with `role` and `account_stage`, prospects last). `organisations_named` lists other live organisations with that name, and `demos` the five newest earlier demos for that email or name, with `same_contact` and `same_organisation`. Nothing in the answer blocks building: tell a person about a repeat and let them decide.

To put the demo in one of their organisations, add `"org_id": "<organisation id>"` to the start. The contact must have an account and be a live member of it, the organisation must not be deleted, and `offer` cannot come with it; otherwise the answer is a 422 naming `org_id` (or `offer`) and nothing is made. The demo then gets a workspace of its own in that organisation, named after `organisation_name`, with the project pinned in it and owned by the contact. No organisation, account manager, stage or onboarding is added, and the contact's role there does not change. `existing_organisation` in the status names the organisation from the first answer on. An `org_id` wins over a shared staff demo workspace.

At the seed step, echo adds the maker to the demo workspace only if they have an active @dembrane.com account and the same `staff:accounts` write grant they held when the demo started. The project, portal editor and brief are available through the dashboard. The maker cannot invite members, export the workspace or change billing through this access. The membership is recorded as `staff_demo`. It takes no seat and grants no organisation role.

The `demo.seeded` event names the maker under `staff_member_added_to_workspace` when echo adds them. Publishing keeps that access until the customer removes it or the original grant ends. A new grant does not restore old demo access. The seed leaves an existing membership or removal alone. If the maker is also the contact, the ordinary contact release rules apply. Seeding into the shared staff workspace adds nobody.

## 2. Follow

```sh
ID=$(jq -r .id demo.json)
curl -sf "${H[@]}" "$API/api/v2/admin/accounts/demos/$ID" | jq '{status, steps: [.steps[] | {name, status, error}], links}'
```

Steps run `fetch`, `research`, `author`, `seed`, `extract`, `review`. Poll until `status` is `draft` or `failed`. On `failed`, read the step's `error`, then `POST $API/api/v2/admin/accounts/demos/$ID/retry`: it resumes at the failed step. `GET $API/api/v2/admin/accounts/demos` lists every demo.

## 3. Review before publishing

Open `links.projects` (the demo in the dashboard; the staff member who started it can open it, a held one included) and read `research` in the status. Check that the first screen says the stories are invented, that no real person is quoted or named as saying anything, and that nothing is presented as a real finding. A person decides whether it is good enough to show.

## 4. Publish

```sh
curl -sf "${H[@]}" -X POST "$API/api/v2/admin/accounts/demos/$ID/publish" -d '{}' | jq '{status, links}'
```

Pass `{"sign_in": true}` or `false` to override the choice made at the start. With sign-in, the contact also becomes an admin of the demo's workspace and the demo project is pinned there, so their organisation page shows it on every visit. Return `links.public` (the live presentation per language), `links.account` and `links.continue_url`. Do not send outreach unless a person says send.

In an existing organisation (`existing_organisation` is set) the workspace is hidden from everyone there, its owner included, until a publish with `sign_in: true`. That publish hands it over: the workspace opens to the organisation, the contact joins it as admin (unless they had a row there before, removed or not), and they get one email, "Your demo is ready", whose button and `links.continue_url` open the demo project through the sign-in. A publish with `sign_in: false` only makes the public link live and keeps the workspace hidden. A staff key cannot send the email, so a person publishes with sign-in. Sending an offer to the organisation or enabling it does not hand the demo over. A publish with `sign_in: true` checks the organisation and the contact again: if the organisation was deleted or the contact is no longer a live member, it answers 409 with a sentence that says why and publishes nothing. While the demo is a draft, support access to its workspace cannot be requested (409).
