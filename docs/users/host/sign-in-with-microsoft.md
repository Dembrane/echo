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

- Someone who can register an app in your Microsoft Entra tenant and add a record to your
  domain's DNS.
- The role of owner or admin of your organisation in dembrane.

## What dembrane reads, and what it keeps

dembrane asks Microsoft who is logging in, and nothing else.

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

## 1. Register an app in Microsoft Entra

In dembrane, open your organisation's settings, choose "Security and privacy" and open
"Sign-in" in the menu. Under "Microsoft sign-in", copy the "Redirect URI".

In the Microsoft Entra admin center:

1. Open "App registrations" and choose "New registration".
2. Give it a name people will recognise, such as "dembrane".
3. Under "Supported account types", choose "Accounts in this organizational directory only"
   (single tenant).
4. Under "Redirect URI", choose the platform "Web" and paste the redirect URI from dembrane.
   Choose "Register".
5. On "Overview", copy the "Application (client) ID" and the "Directory (tenant) ID".
6. Open "Certificates & secrets", choose "New client secret", pick how long it lasts and copy
   its "Value" straight away. Microsoft shows it once. The "Secret ID" is not the value.
7. Open "Token configuration", choose "Add optional claim", token type "ID", and add `email`.
8. Open "API permissions". Remove the default `User.Read`. Add the delegated permissions
   `openid`, `profile` and `email`, then grant admin consent for your organisation.

Each person needs a value in the "Email" field of their Microsoft Entra user. A cloud-only user
without a mailbox may have none.

### Optional: choose who may log in

Under "Enterprise applications", open the same app. In "Properties", switch "Assignment
required?" to "Yes", then add people or groups under "Users and groups". Anyone else is refused
by Microsoft.

Two-step verification happens in Microsoft, following your own policies. dembrane does not ask
for its own two-step code after a Microsoft login.

## 2. Connect it in dembrane

1. On the "Sign-in" page, enter the "Directory (tenant) ID", the "Application (client) ID",
   the "Client secret value" and the "Secret expiry date". Choose "Save".
2. Under "Email domains", enter your domain, such as `example.org`, and choose "Add domain".
3. Add the TXT record shown to your domain's DNS. Its name is `_dembrane.` followed by your
   domain, and its value starts with `dembrane-verification=`. Choose "Check DNS record". A DNS
   change can take up to an hour.
4. Choose "Test sign-in" and log in at Microsoft with an account whose email address is on a
   verified domain. The test changes no account and keeps you logged in as you are.

A domain belongs to one organisation in dembrane. Public email services cannot be added.
Subdomains count separately: add each one people use.

## Who can log in

A Microsoft login works for someone who already has a dembrane account with the same email
address, or who has a pending invitation. It creates no accounts for anyone else and adds
nobody to your organisation by itself: invite people as you normally do.

## 3. Require Microsoft sign-in (optional)

Choose "Require Microsoft sign-in". It is available once a domain is verified and your own test
has passed since the last change to the connection. dembrane first shows how many accounts it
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

While "Owners with two-step verification can still use their password" is on, an owner of your
organisation who has two-step verification switched on can still log in with password and code,
and reset that password. On the login page they enter their address, then choose "Organisation
owner? Use your password". Emailed codes are never part of this backup.

Make sure at least one owner has two-step verification on before you require Microsoft. If you
switch the backup off and the Microsoft setup breaks, only dembrane support can switch the
requirement off for you.

Every owner gets a notice in dembrane when the requirement or the backup is switched off. An
owner who turns two-step verification off, or stops being an owner, is logged out of password
sessions and their agents lose access.

## The client secret expires

A client secret has a lifetime that you choose in Microsoft, at most 24 months. When it runs
out, nobody can log in with Microsoft until you add a new one. Owners and admins get a notice in
dembrane 30 days before the date you entered, and again when it has expired.

To replace it, create a new secret in Microsoft, choose "Edit details" in dembrane, paste the
new value with its expiry date and choose "Save". Then test again. A requirement that is on
stays on.

Changing the client ID turns the requirement off until you have tested again. Changing the
tenant ID also asks you to verify each domain again, with a new DNS record. Removing the
connection does the same.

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
