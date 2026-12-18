---
title: De staffconsole
description: Waar de staffconsole van dembrane is, waar elk onderdeel voor dient, hoe de acties op een account en een werkruimte zijn ingedeeld, en wat er wordt vastgelegd.
audience: staff
generated_by: docs generator
source_hash: sha256:ffd6a79cd280b2bbb0b627f5bdf2dd7f157909c6e4709eab69d251e438968d32
---

# De staffconsole

De staffconsole staat op `/admin` in het dashboard. Je gebruikt je gewone inlog. Open hem met
"Personeel" in het gebruikersmenu of "Beheerdersdashboard" in de zijbalk. Het scherm heet
"Beheerder".

Wie geen staff is, ziet "Alleen personeel" en de regel "Dit gedeelte is voor dembrane-personeel.
Denk je dat je toegang zou moeten hebben? Mail dan support@dembrane.com." Staff-toegang krijgen
medewerkers van dembrane van de engineers van dembrane, en geen enkel scherm in het product kan die
geven.

## De onderdelen

| Onderdeel | Wat je daar doet | Gids |
|---|---|---|
| "Gebruik en facturering" | Elk factuuraccount voor een maand zien: niveau, uren, plekken en prognose. De acties op een account of een werkruimte openen. | [Gebruik, facturatie en betalingen](./usage-and-billing-rollup.nl-NL.md) |
| "Payments" | Recente betalingen met kaart en incasso volgen over alle accounts. | [Gebruik, facturatie en betalingen](./usage-and-billing-rollup.nl-NL.md#payments) |
| "Accounts" | Een klantaccount runnen: de demo, de offerte, documenten om te ondertekenen, taken en vragen. | [Klantaccounts](./customer-accounts.nl-NL.md) |
| "Ondersteuning" | Werken in de supportinbox voor staff (`/admin/support`): tickets sorteren, eigenaren toewijzen, interne notities achterlaten en verzoeken oplossen. | [Supporttickets](./support-tickets.nl-NL.md) |
| "Training" | Trainingen plannen en licenties toekennen. | [Trainingen en licenties](./trainings-and-licences.nl-NL.md) |
| "Free tier limits" | Wijzigen wat elk gratis account krijgt: audio, projecten, de interval van popcorn, het maandelijkse AI-budget (standaard EUR 5) en de schakelaar om het AI-budget uit te zetten. | [Abonnementen en kortingen](./discounts-trials-and-tiers.nl-NL.md#limieten-van-het-gratis-niveau) |
| "AI-kosten" | Zien wat AI deze maand of vorige maand kostte per factuuraccount, op elk niveau, met de budgetten van de gratis accounts. | [Gebruik, facturatie en betalingen](./usage-and-billing-rollup.nl-NL.md#ai-kosten) |
| "Feedback op antwoord" | De duimpjes lezen die hosts geven bij antwoorden in de chat. | [Feedback op antwoord](#feedback-op-antwoord) |

"Beheerde facturatie" staat niet in de zijbalk. Open het op `/admin/managed-billing`. Zie
[beheerde facturatie](./managed-and-offline-billing.nl-NL.md).

## Acties op een account en op een werkruimte

De meeste wijzigingen beginnen op "Gebruik en facturering". Elke rij daar is één factuuraccount.
Op "AI-kosten" opent de knop met drie puntjes bij een rij dezelfde accountacties.

- De knop met drie puntjes aan het eind van een rij opent de accountacties.
- Klap de rij open om de werkruimtes te zien. Elke werkruimte heeft een eigen knop met drie
  puntjes voor de werkruimteacties.

| Waar | Wat erin staat |
|---|---|
| Accountacties | "Partnerorganisatie" (bij een organisatieaccount), "Niveau wijzigen", "Facturatiemodus", "Korting", "AI-budget", en "Werkruimtes in dit account" met een knop "Werkruimte-acties" per werkruimte. |
| Werkruimte-acties | "Aansluiten voor support". Bij een werkruimte die op een eigen account wordt gefactureerd ook "Niveau wijzigen" en "Facturatiemodus". |

Een werkruimte op het abonnement van haar organisatie heeft geen eigen niveau. De werkruimteacties
zeggen: "Deze werkruimte deelt de facturering van de organisatie. Pas het niveau aan op het
organisatieaccount, daar geldt hij voor elke interne werkruimte in de organisatie."

Waar elke actie wordt uitgelegd:

- "Niveau wijzigen", "Korting", "AI-budget" en "Partnerorganisatie": [abonnementen en kortingen](./discounts-trials-and-tiers.nl-NL.md).
- "Facturatiemodus": [beheerde facturatie](./managed-and-offline-billing.nl-NL.md).
- "Aansluiten voor support": [supporttoegang](./support-access.nl-NL.md).

> [!WARNING]
> Deze acties gelden meteen en de klant ziet de meeste ervan. Het scherm voor het niveau zegt het
> duidelijk: "Een downgrade beperkt functies direct."

## Wat er wordt vastgelegd, en wat je niet kunt zien

Elke actie van staff wordt in een auditspoor geschreven voordat die wordt uitgevoerd.

De console opent geen projecten, gesprekken of rapporten van een klant. Daarvoor heb je een
[supportsessie](./support-access.nl-NL.md) nodig, en alleen de klant kan die toestaan.

## Feedback op antwoord

Hosts kunnen een antwoord in de chat een duim omhoog of omlaag geven. "Feedback op antwoord" toont
die beoordelingen met "Datum", "Beoordeling", "Vraag" en "Organisatie".

- Filter met "Beoordeling", "Reden", "Modus" en "Datumbereik".
- Open een rij om "Feedback van de host" (hun opmerking) en "Gesprek" te lezen: de vraag die ze
  stelden en het antwoord dat ze beoordeelden.

Een duim omlaag vraagt de host om een reden en vertelt: "Je feedback en dit antwoord gaan naar het
dembrane-team."

## Gerelateerd

- [Voor staff](./index.nl-NL.md): elke taak voor staff en de pagina erbij.
- [Gebruik, facturatie en betalingen](./usage-and-billing-rollup.nl-NL.md): het scherm waar je begint.
- [Supporttoegang](./support-access.nl-NL.md): de enige manier om in de werkruimte van een klant te komen.
- [Chat en Stel vraag](../../features/chat-and-ask.nl-NL.md): waar hosts de duimpjes geven die je hier leest.
- [Rollen en beleid in de code](../developer-internal/roles-and-policies.nl-NL.md): de rechten van staff, voor engineers.
