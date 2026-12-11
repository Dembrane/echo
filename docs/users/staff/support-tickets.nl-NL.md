---
title: Supporttickets
description: Hoe dembrane-medewerkers werken in de supportinbox van de staffconsole: wachtrijen, toewijzen, interne notities, Context kopiëren, tickets oplossen, en vanuit een ticket in een werkruimte komen.
audience: staff
generated_by: docs generator
source_hash: sha256:b92d1a41fd846351251d697e8227650bafea33834d827153347f29af061ef10f
---

# Supporttickets

"Ondersteuning" (`/admin/support`) in de [staffconsole](./admin-panel-overview.nl-NL.md) is de inbox voor
elk supportticket van klanten, met vragen over accounts, meldingen vanuit het dashboard, en tickets
die zijn geopend vanuit de assistent of MCP.

De inbox is gebouwd voor een desktopscherm. Op een telefoon toont die een opmerking met de vraag
hem aan een bureau te openen.

## Een ticket vinden

Kies links een wachtrij:

- "Niet toegewezen": open tickets nog zonder eigenaar.
- "Alle openstaande": elk open ticket in het team.
- "Van mij": open tickets die aan jou zijn toegewezen.
- "Wacht op dembrane": tickets waarbij de klant als laatste iets zei.
- "Beantwoord": tickets waar staff heeft geantwoord en op de klant wacht.
- "Opgelost": afgehandelde tickets.

Je kunt ook filteren op categorie, zoeken in alle wachtrijen, of filteren op één organisatie
(bijvoorbeeld via de link `"All support tickets"` op een [accountkaart](./customer-accounts.nl-NL.md)).

## Toewijzen

Nieuwe tickets worden automatisch toegewezen aan de actieve medewerker die is ingesteld in
`SUPPORT_DEFAULT_ASSIGNEE_EMAIL` (die krijgt een melding in de app, geen e-mail). Is die instelling
leeg of past die niet bij een actief medewerkersaccount, dan komen nieuwe tickets in "Niet
toegewezen".

- Wijs elk ticket vanuit de kop opnieuw toe aan een andere medewerker, of haal de toewijzing weg.
- Reageert een klant op een niet-toegewezen ticket, dan verschijnt er een bericht in Slack zodat
  het team het ziet.
- Reageert een klant op een toegewezen ticket, dan krijgt alleen de toegewezen medewerker een
  e-mail.

## Antwoorden, interne notities en oplossen

Open een ticket om het gesprek te lezen en antwoord in het invoervak onderaan.

| Modus of actie | Wat het doet |
|---|---|
| Tabblad "Beantwoorden" | Stuurt een openbaar antwoord naar de klant en mailt een link naar het ticket. |
| Tabblad "Interne notitie" | Bewaart een notitie die alleen dembrane-medewerkers zien ("Alleen het team ziet een notitie."). Mailt de klant nooit. |
| "Beantwoorden en oplossen" | Stuurt je openbare antwoord en markeert het ticket als opgelost, in één e-mail. |
| "Resolve" | Markeert het ticket als opgelost zonder nieuw antwoord (stuurt één e-mail dat het ticket is opgelost). |

Antwoorden op een opgelost ticket opent het opnieuw. Je kunt afbeeldingen toevoegen aan openbare
antwoorden en interne notities (ook door schermafbeeldingen te plakken).

Sneltoetsen in de inbox: `Ctrl+Enter` (`⌘+Enter` op macOS) verstuurt, `K` gaat naar het volgende
ticket, `J` naar het vorige, en `Esc` gaat terug naar de lijst.

## Context kopiëren

Kies "Context kopiëren" in de kop van het ticket om het volledige ticket (metadata, link en
gesprek) als Markdown naar je klembord te kopiëren. Gebruik het als je een bug of vraag aan een
engineer overdraagt of context in een andere tool plakt.

## Vanuit een ticket in een werkruimte komen

Opent een werkruimtebeheerder een ticket, dan ziet die een schakelaar "dembrane support toegang
geven tot deze werkruimte" (standaard uit; beschikbaar voor werkruimtebeheerders). Zet die hem aan,
dan geeft het ticket dembrane support een aanbod van 24 uur om direct in die werkruimte te komen.

1. Open het paneel "Context" van het ticket.
2. Onder "Aansluiten voor support" zie je `"The customer let dembrane support in until ..."`.
3. Kies "Aansluiten voor support (24 uur)" om meteen een supportsessie van 24 uur te starten, zonder
   extra goedkeuring en ongeacht de schakelaar voor supporttoegang van de werkruimte.

Kom je binnen via een lopend aanbod bij een ticket, dan kun je wijzigingen maken in de werkruimte,
net als bij een goedgekeurd toegangsverzoek. Zodra je binnen bent, gaan vergrendelde links in de
context van het ticket open, zodat je precies het project, het gesprek of de pagina kunt openen
waar de klant vandaan kwam. Zie [supporttoegang](./support-access.nl-NL.md) voor wat een sessie wel en
niet kan.

## Gerelateerd

- [De staffconsole](./admin-panel-overview.nl-NL.md): waar "Ondersteuning" in de zijbalk staat.
- [Supporttoegang](./support-access.nl-NL.md): alle drie de manieren om in de werkruimte van een klant te komen.
- [Klantaccounts](./customer-accounts.nl-NL.md): de accountkaart en de link naar de tickets van een organisatie.
- [Supporttoegang voor staff](../../features/staff-support-access.nl-NL.md): hoe klanten supporttoegang regelen.
