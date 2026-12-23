---
title: Iemands tweestapsverificatie resetten
description: Wanneer dembrane-support de tweestapsverificatie van een persoon mag resetten, wat je eerst controleert, hoe je het doet en hoe je aanwijst welke collega's het kunnen.
audience: staff
---

# Iemands tweestapsverificatie resetten

Wie zowel de authenticator-app als de herstelcodes kwijt is, vraagt meestal een eigenaar van de
organisatie om de tweestapsverificatie te resetten. Als geen enkele eigenaar dat mag, bijvoorbeeld
omdat de persoon bij meer dan één organisatie hoort, doet dembrane-support het. Alleen aangewezen
collega's kunnen dat.

## Bel de persoon eerst

Bel de persoon op een nummer dat je al kent, voordat je iets reset. Gebruik niet een nummer dat
met het verzoek meekwam: wie het vraagt, is misschien niet wie die zegt te zijn.

## Wie het kan

Je hebt dit allemaal nodig:

- Staff-toegang.
- Het id van je inlogaccount staat in `STAFF_TWO_STEP_RESET_ACCOUNTS` (zie
  [Een collega aanwijzen](#een-collega-aanwijzen)).
- Je eigen tweestapsverificatie staat minstens 7 dagen aan.
- Je bent minder dan 10 minuten geleden ingelogd en hebt daarbij je tweestapscode ingevoerd.

Je eigen verificatie kun je niet resetten.

## De reset uitvoeren

Er is geen scherm voor deze reset. Je voert hem uit vanaf het dashboard, in je eigen sessie.

1. Log uit en log opnieuw in op het dashboard, met je tweestapscode.
2. Open de ontwikkelaarsconsole van de browser op het dashboard.
3. Plak dit, met het e-mailadres van de persoon in de eerste regel, en druk op Enter.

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

`200` betekent dat het gelukt is. De persoon is uitgelogd, de tweestapsverificatie staat uit en de
persoon krijgt een e-mail. De eigenaren van de organisaties van de persoon horen het ook, en bij
een staff-account ook de andere staff. Vraag de persoon om in te loggen en tweestapsverificatie
opnieuw in te stellen.

Wordt het geweigerd, dan zegt de `code` in het antwoord waarom:

| Code | Wat je doet |
|---|---|
| `two_step.reset_not_named` | Je staat niet in de lijst. Vraag een collega die er wel in staat. |
| `two_step.code_needed` | Log opnieuw in en voer je tweestapscode in. |
| `auth.sign_in_again` | Je login is ouder dan 10 minuten. Log opnieuw in. |
| `two_step.set_up_recently` | Je eigen tweestapsverificatie is nog geen 7 dagen oud. Vraag een collega uit de lijst. |
| `two_step.reset_self` | Het is je eigen account. Vraag een collega uit de lijst. |
| `privacy.person_not_found` | Er is geen account met dat adres. |

## Een collega aanwijzen

De lijst bevat id's van inlogaccounts, nooit namen of adressen, omdat de instellingen van de
deployment openbaar zijn.

1. De collega logt in op het dashboard, opent de ontwikkelaarsconsole van de browser en voert uit:

```js
const api = window.__ECHO_RUNTIME__?.apiBase ?? "https://api.dembrane.com/api";
(await (await fetch(`${api}/auth/get-session`, { credentials: "include" })).json()).user.id;
```

   De collega stuurt je alleen het id dat dit laat zien.
2. Zet in echo-gitops `STAFF_TWO_STEP_RESET_ACCOUNTS` voor de API op de id's, gescheiden door
   komma's, en deploy. Elke omgeving heeft eigen id's.
3. De collega zet de eigen tweestapsverificatie aan, als die nog niet aan staat. Resetten kan vanaf
   7 dagen daarna.

Is de lijst niet ingesteld of leeg, dan kan niemand vanuit support resetten. Door een waarde die
geen id is, start de API niet. De eigenaren en beheerders van een organisatie resetten hun eigen
leden zoals voorheen.
