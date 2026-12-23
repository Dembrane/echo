---
title: Log in with Microsoft
description: Let the people in your organisation log in to dembrane with their work account from Microsoft Entra ID, and require it for your email domains.
audience: host
---

# Log in with Microsoft

Your organisation can connect its own Microsoft Entra ID tenant to dembrane. People then log in
with "Log in with Microsoft" and their work account. You can also require it for your email
domains.

You need two things:

- Someone who can register an app in Microsoft Entra, and someone who can add a DNS record for
  your email domain.
- The role of owner or admin of your organisation in dembrane.

## What dembrane reads, and what it keeps

When someone logs in, dembrane asks Microsoft who they are, and nothing else. During setup it
also asks Microsoft which tenant your domain belongs to, and checks that your client ID and
secret work.

- It asks for the scopes `openid`, `profile` and `email`.
- It reads these claims from the ID token: `oid`, `tid`, `email`, `preferred_username`, `name`
  and `nonce`. It also checks the token's issuer, audience and expiry.
- There is no Microsoft Graph call and no SCIM provisioning.
- No tokens are stored: not the ID token, no access token and no refresh token.

dembrane keeps your tenant ID, your client ID, the client secret (encrypted, never shown
again), the expiry date you enter and, for each person who logs in this way, the pair of tenant
ID and object ID that identifies their Microsoft account.

`preferred_username` is used only when the token has no `email` claim and the username is an
address on one of your verified domains.

## Set it up

In dembrane, open your organisation's settings, choose "Security and privacy" and open
"Sign-in" in the menu. Choose "Set up Microsoft sign-in". Setup has its own page with four
steps. You can leave and come back with "Continue setup".

"Stop setup" removes the domain and the app details you entered, and ends any setup link.

## 1. Email domain

1. Enter your domain, such as `example.org`, and choose "Add domain".
2. dembrane asks Microsoft for the tenant that belongs to the domain. Compare it with "Tenant
   ID" on the "Overview" page of Microsoft Entra ID and choose "Add domain" again. If Microsoft
   has no organisation for the domain, enter the "Directory (tenant) ID" yourself.
3. Add the TXT record shown to your domain's DNS. Its name is `_dembrane.` followed by your
   domain, and its value starts with `dembrane-verification=`.

dembrane looks for the record every 15 minutes for 7 days and sends a notice in your inbox when
it finds it. "Check DNS record" looks straight away, and after 7 days starts the checks again.
You can go on with step 2 while you wait.

A domain belongs to one organisation in dembrane. Public email services cannot be added.
Subdomains count separately: add each one people use.

## 2. App in Microsoft Entra

Your Microsoft Entra admin registers an app for dembrane. There are two ways to get its details
into dembrane:

- "Make setup link": send the link to your Entra admin. They need no dembrane account. The link
  shows the steps below, your redirect URI and your tenant ID, and takes the client ID, the
  client secret and its expiry date. It works once, for 7 days, and is shown to you once. You
  get a notice when it is used. "Revoke link" ends it.
- "Enter the details yourself": register the app, then enter the "Application (client) ID", the
  "Client secret value" and the "Secret expiry date" and choose "Save".

When the details are saved, dembrane checks the client ID and secret with Microsoft.

In the Microsoft Entra admin center:

1. Open "App registrations" and choose "New registration".
2. Give it a name people will recognise, such as "dembrane".
3. Under "Supported account types", choose "Accounts in this organizational directory only"
   (single tenant).
4. Under "Redirect URI", choose the platform "Web" and paste the redirect URI from dembrane.
   Choose "Register".
5. On "Overview", check that the "Directory (tenant) ID" matches the one in step 1, and copy
   the "Application (client) ID".
6. Open "Certificates & secrets", choose "New client secret", pick how long it lasts and copy
   its "Value" straight away. Microsoft shows it once. The "Secret ID" is not the value.
7. Open "Token configuration", choose "Add optional claim", token type "ID", and add `email` and
   `auth_time`.
8. Open "API permissions". Remove the default `User.Read`. Add the delegated permissions
   `openid`, `profile` and `email`, then grant admin consent for your organisation.

Each person needs a value in the "Email" field of their Microsoft Entra user. A cloud-only user
without a mailbox may have none.

### Optional: choose who may log in

Under "Enterprise applications", open the same app. In "Properties", switch "Assignment
required?" to "Yes", then add people or groups under "Users and groups". Anyone else is refused
by Microsoft.

Two-step sign-in happens in Microsoft, following your own policies. dembrane does not ask
for its own two-step sign-in code at a Microsoft login. When an organisation
[requires two-step sign-in](./require-two-step-sign-in.md) and the login does not count, dembrane
asks for it before that organisation opens.

## 3. Test it yourself

Choose "Test sign-in" and log in at Microsoft with an account whose email address is on a
verified domain. The test changes no account and keeps you logged in as you are.

## 4. Finish

Choose "Finish setup". People on your domain can now use Microsoft next to their password.

## Require it

Requiring Microsoft is part of [two-step sign-in](./require-two-step-sign-in.md): on the
"Sign-in" page, turn on "Two-step sign-in is required" and under "How members meet it" choose
"Microsoft only".

It is available once a domain is verified, your own test has passed since the last change to the
connection, and either "Our Microsoft requires two-step sign-in, so every Microsoft login counts"
is ticked or your test sign-in reported a second step. dembrane first shows how many accounts it
affects, including accounts that are not in your organisation.

From then on, for every address on your verified domains:

- passwords, emailed codes, new sign-ups, password reset and Google login are refused.

Switching it on logs those accounts out everywhere they did not log in with Microsoft,
including you if you used a password. Agents connected to those accounts lose their access.
The same happens to the accounts on a domain you verify while the requirement is on, and to
owners when you remove their backup. Owners covered by [the backup](#the-backup-for-owners)
stay logged in.

> [!IMPORTANT]
> The dembrane mobile app logs in with a password. People on a domain that requires Microsoft
> cannot log in to the mobile app.

### The backup for owners

While "Owners with two-step sign-in can still use their password" is on, an owner of your
organisation who has two-step sign-in switched on can still log in with password and code,
and reset that password. On the login page they enter their address, then choose "Organisation
owner? Use your password". Emailed codes are never part of this backup.

Make sure at least one owner has two-step sign-in on before you require Microsoft. If you
switch the backup off and the Microsoft setup breaks, only dembrane support can switch the
requirement off for you.

An owner who turns two-step sign-in off, or stops being an owner, is logged out of
password sessions and their agents lose access.

## Who can log in

A Microsoft login works for someone who already has a dembrane account with the same email
address, or who has a pending invitation. It creates no accounts for anyone else and adds
nobody to your organisation by itself: invite people as you normally do.

## Remove or turn off

Once Microsoft sign-in is set up, the end of the "Sign-in" page has "Remove or turn off":

- "Stop requiring Microsoft", while it is required and two-step sign-in is not. While two-step
  sign-in is required, choose "Authenticator app or Microsoft" instead.
- "Remove backup", while it is required and the backup for owners is on.
- "Remove" for each verified domain while it is required. While it is not, only the last
  verified domain is here, and the others have "Remove" under "Email domains".
- "Remove connection".

While Microsoft is required, each of these:

- shows who it affects;
- asks you to type the domain you are removing; for the others your verified domain, or your
  organisation's name when several are verified;
- needs a login from the last 10 minutes, and otherwise offers "Log in again";
- sends every owner an email and a notice in their inbox.

While it is not required, removing a domain or the connection asks you to confirm once.

Adding a domain while Microsoft is required also asks you to confirm once: when its DNS record
is found, people on it are logged out and can only log in with Microsoft.

Removing the connection means each domain needs verifying again, with a new DNS record.

## The client secret expires

A client secret has a lifetime that you choose in Microsoft, at most 24 months. When it runs
out, nobody can log in with Microsoft until you add a new one. Owners and admins get a notice in
dembrane 30 days before the date you entered, and again when it has expired.

To replace it, create a new secret in Microsoft, choose "Edit details" in dembrane, paste the
new value with its expiry date and choose "Save". Then test again. A requirement that is on
stays on. While Microsoft is required, "Edit details" needs a login from the last 10 minutes.

Changing the client ID turns the requirement off until you have tested again. Changing the
tenant ID also asks you to verify each domain again. While Microsoft is required, saving either
change asks you to confirm in the same way as under [Remove or turn off](#remove-or-turn-off).

Logging out of dembrane does not log you out of Microsoft.

## If a login fails

| What the login page says | What to do |
|---|---|
| The account is from another organisation or is a personal account | Log in with the work account of the connected tenant. |
| There is no dembrane account or invitation | Invite the address to your organisation or a workspace. |
| The email domain is not set up | Verify that domain under "Email domains". |
| Microsoft did not share your email address | Fill in the user's "Email" field in Microsoft Entra. |
| You have not been given access in Microsoft | Assign the person under "Enterprise applications", "Users and groups". |
| Your IT admin still needs to approve dembrane | Grant admin consent under "API permissions". |
| Microsoft sign-in is not set up correctly | Check the client ID, the secret value and the redirect URI, then test again. |
| Microsoft sign-in has expired | Add a new client secret. |
| The login took too long or was already used | Start again, and finish at Microsoft within five minutes. |
