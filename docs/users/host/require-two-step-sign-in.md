---
title: Require two-step sign-in
description: Ask everyone in your organisation to confirm their login with a second step, and let them set it up right after they log in.
audience: host
---

# Require two-step sign-in

Your organisation can require two-step sign-in. It covers the organisation and all its
workspaces. It is off until an owner or admin turns it on.

In dembrane, open your organisation's settings, choose "Security and privacy" and open
"Sign-in" in the menu.

## How members meet it

Under "How members meet it" you choose between two options. The second appears once your
organisation has connected [Microsoft sign-in](./sign-in-with-microsoft.md).

- **Authenticator app or Microsoft**: dembrane's two-step sign-in (a six-digit code from an
  authenticator app, with recovery codes), or a Microsoft login that reports a second step. Not
  every Microsoft login reports it. When one does not, the person uses dembrane's two-step
  sign-in.
- **Microsoft only**: everyone with an address on your verified domains has to log in with
  Microsoft, as described under [Require it](./sign-in-with-microsoft.md#require-it). Members
  with another email address, such as guests and outside advisers, use an authenticator app.

"Our Microsoft requires two-step sign-in, so every Microsoft login counts" makes every Microsoft
login count. Tick it only if your Microsoft asks every one of your people for a second step.
dembrane records who confirmed it and when.

To choose "Microsoft only", a domain has to be verified, your own test sign-in has to have
passed, and dembrane has to know that your Microsoft asks for a second step: either that box is
ticked or your test sign-in reported one. The page says which of these is missing.

A Google login, an emailed code or a password alone does not count.

## Turn it on

Turn on two-step sign-in for yourself first; the switch asks you to if you have not. Then choose
"Two-step sign-in is required". Before you confirm, dembrane shows how many members do not have
it yet.

"Times a member can skip setup" says how often someone may put it off: none, or one to five
times. The default is two. A skip lasts until midnight, Central European time, on all of that
person's devices.

The "Sign-in" page lists each member as set up, with skips left, or not set up.

## What members see

After logging in, a member without two-step sign-in sees the setup: a QR code to scan, the code
from their app, then their recovery codes. While they have skips left they can choose "Skip for
today".

Once the skips are used up, they set it up before the organisation opens. They stay logged in,
and can still open their account settings, help and their other organisations.

Agents and API keys follow the person they belong to. They never see the setup step, so for them
each day counts as a skip, from the day the requirement was turned on or the day the person
joined, if that is later. With two skips allowed they work for those two days, and then wait until
the person has set two-step sign-in up.

Participants who record without an account are not affected.

Someone who logs in with an emailed code or Google, and has no password, can set up two-step
sign-in within 10 minutes of logging in.

While an organisation requires it, its members cannot switch two-step sign-in off.

## Someone lost their phone

They can log in with one of their recovery codes. Without those, an owner of the organisation
can choose "Reset" next to their name. This removes their authenticator and recovery codes and
logs them out everywhere; they set it up again at their next login. The person and every owner
get an email.

An organisation's only owner who has lost both their phone and their recovery codes contacts
dembrane support.

Someone who also belongs to another organisation has no "Reset" button, because their two-step
sign-in is used there too. Ask dembrane support to reset it.

## Lowering the protection

Turning the requirement off, allowing more skips and counting every Microsoft login ask you to
type your organisation's name, need a login from the last 10 minutes, and email every owner.
Going back from "Microsoft only" asks for the same, with your verified domain to type.

Turning the requirement off while "Microsoft only" is chosen leaves Microsoft sign-in required.
To stop that too, use "Stop requiring Microsoft" at the end of the page.
