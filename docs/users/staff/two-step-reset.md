---
title: Reset someone's two-step sign-in
description: When dembrane support may reset a person's two-step sign-in, what to check first, how to do it, and how to name the colleagues who can.
audience: staff
---

# Reset someone's two-step sign-in

Someone who lost both their authenticator app and their recovery codes usually asks an owner of
their organisation to reset two-step sign-in. When no single owner may, for example because the
person belongs to more than one organisation, dembrane support does it. Only named colleagues can.

## Call the person first

Before you reset anything, call the person on a number you already know. Do not use a number that
came with the request: whoever is asking may not be who they say they are.

## Who can do it

You need all of these:

- Staff access.
- Your sign-in account id is listed in `STAFF_TWO_STEP_RESET_ACCOUNTS` (see
  [Name a colleague](#name-a-colleague)).
- Your own two-step sign-in has been on for at least 7 days.
- You logged in less than 10 minutes ago, and entered your two-step code when you did.

You cannot reset your own.

## Do the reset

No screen offers this reset. You run it from the dashboard, in your own session.

1. Log out, and log in to the dashboard again with your two-step code.
2. Open the browser's developer console on the dashboard.
3. Paste this, with the person's email address in the first line, and press Enter.

```js
const email = "person@example.org";
const api = window.__ECHO_RUNTIME__?.apiBase ?? "https://api.dembrane.com/api";
const res = await fetch(`${api}/v2/admin/people/two-step/reset`, {
  method: "POST",
  credentials: "include",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, confirm: email }),
});
[res.status, await res.json()];
```

`200` means it is done. The person is signed out, their two-step sign-in is off, and they get an
email. The owners of their organisations are told too, and for a staff account so are the other
staff. Ask the person to log in and set two-step sign-in up again.

If it is refused, the `code` in the answer says why:

| Code | What to do |
|---|---|
| `two_step.reset_not_named` | You are not listed. Ask a colleague who is. |
| `two_step.code_needed` | Log in again and enter your two-step code. |
| `auth.sign_in_again` | Your login is more than 10 minutes old. Log in again. |
| `two_step.set_up_recently` | Your own two-step sign-in is less than 7 days old. Ask a listed colleague. |
| `two_step.reset_self` | It is your own account. Ask a listed colleague. |
| `privacy.person_not_found` | No account has that address. |

## Name a colleague

The list holds sign-in account ids, never names or addresses, because the deployment settings
are public.

1. The colleague logs in to the dashboard, opens the browser's developer console and runs:

```js
const api = window.__ECHO_RUNTIME__?.apiBase ?? "https://api.dembrane.com/api";
(await (await fetch(`${api}/auth/get-session`, { credentials: "include" })).json()).user.id;
```

   They send you only the id this shows.
2. In echo-gitops, set `STAFF_TWO_STEP_RESET_ACCOUNTS` for the API to the ids, separated by
   commas, and deploy. Each environment has its own ids.
3. The colleague turns their own two-step sign-in on, if it is not on yet. They can reset from 7
   days after that.

When the list is unset or empty, nobody can reset from support. A value that is not an id stops
the API from starting. An organisation's owners and admins reset their own members as before.
